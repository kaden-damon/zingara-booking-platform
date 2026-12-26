import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff,staffList} from '../lib/staff';
import {addIssueImage,issueDesk,issueImage,issueUploadAccess,updateIssue} from '../lib/issues';
import {issueNotifications} from '../lib/communications-issues';
import type {Access} from '../lib/access';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const access=(id:string):Access=>({user:{id,name:id,role:id==='owner'?'owner':'reviewer'},check(){},checkFresh(){}});
const owner=access('owner'),manager=access('manager'),reporter=access('reporter'),moved=access('moved'),legacy=access('legacy');
function assign(actor:Access,venue='cape-town',role='box-office'){
  const before=staffList(owner.user).find(a=>a.id===actor.user.id);
  assert.ok(before);
  return changeStaff(owner,{target:actor.user.id,version:before.version,revision:before.revision,role,venues:[venue]});
}
for(const account of [owner,manager,reporter,moved,legacy]){
  const {user}=account;
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'fiction','unused','paired')")
    .run(user.id,user.name,user.role);
  if(account!==owner)assign(account,'cape-town',account===manager?'venue-manager':'box-office');
}
const create=(a:Access)=>{
  const body={title:'Fictional issue',description:'Local only',category:'tickets_qr',venue:'cape-town',priority:'normal',request:randomUUID()};
  const saved=updateIssue(a,body);
  assert.ok('id' in saved);
  return {id:saved.id,body};
};
const close=(id:string)=>updateIssue(manager,{id,priority:'normal',adminNotes:'Private manager notes',
  resolutionVerified:true,scheduledAt:'',revision:1,status:'completed',resolutionNotes:'Please open your ticket again.',request:randomUUID()},true);
const inbox=(actor:Access,id:string)=>issueNotifications(actor.user,{}).notices.find(n=>n.issue===id);

test('replaced reporter credentials cannot inherit private issue history, media, edits or an old personal inbox',async()=>{
  const pending=create(reporter);
  const bytes=await sharp({create:{width:16,height:16,channels:3,background:'#44aabb'}}).png().toBuffer();
  const image=await addIssueImage(reporter,pending.id,bytes,'image/png');
  const resolved=create(reporter);
  close(resolved.id);
  assert.equal(inbox(reporter,resolved.id)?.outcome,'local inbox');
  assert.equal(inbox(owner,resolved.id)?.outcome,'local inbox');
  const desk=issueDesk(reporter.user,{id:pending.id});
  assert.equal(desk.item?.allowUpload,true);
  assert.doesNotMatch(JSON.stringify(desk),/reporterGeneration|ccGeneration/);
  const stored=store.prepare('SELECT data FROM issue_changes WHERE id=? AND revision=1');
  const original=stored.get(pending.id);
  store.prepare("UPDATE auth_accounts SET salt='replacement',version=version+1 WHERE id=?").run(reporter.user.id);
  assert.throws(()=>issueDesk(reporter.user,{}),{status:403});
  assign(reporter);
  assert.equal(issueDesk(reporter.user,{}).items.length,0);
  assert.throws(()=>issueDesk(reporter.user,{id:pending.id}),{status:404});
  assert.throws(()=>issueImage(reporter,pending.id,image.id),{status:404});
  assert.throws(()=>issueUploadAccess(reporter,pending.id),{status:404});
  assert.throws(()=>updateIssue(reporter,pending.body),{status:409});
  assert.equal(inbox(reporter,resolved.id),undefined);
  close(pending.id);
  const notice=issueDesk(manager.user,{id:pending.id}).notice;
  assert.equal(notice?.outcome,'recipient unavailable');
  assert.equal(notice?.message,'');
  assert.equal(inbox(reporter,pending.id),undefined);
  assert.equal(inbox(owner,pending.id)?.message,'');
  assert.deepEqual(stored.get(pending.id),original);
  assert.deepEqual(Buffer.from(issueImage(manager,pending.id,image.id)),bytes);
  const current=create(reporter);
  close(current.id);
  assert.equal(inbox(reporter,current.id)?.outcome,'local inbox');
  assert.deepEqual(issueDesk(reporter.user,{}).items.map(r=>r.id),[current.id]);
});

test('a reporter who lost venue access before closure receives no notice even when their account remains enabled',()=>{
  const {id}=create(moved);
  assign(moved,'johannesburg');
  close(id);
  assert.throws(()=>issueDesk(moved.user,{id}),{status:404});
  const unavailable=inbox(owner,id);
  assert.equal(unavailable?.outcome,'recipient unavailable');
  assert.equal(unavailable?.message,'');
  assign(moved);
  assert.equal(inbox(moved,id),undefined);
  const next=create(moved);
  close(next.id);
  assert.ok(inbox(moved,next.id)?.message);
});

test('manager authority preserves business records but never confers personal upload or ownership on legacy items',()=>{
  const source=create(legacy);
  const old=randomUUID();
  store.prepare(`INSERT INTO issue_changes
    SELECT ?,revision,venue,actor,reporter,?,fingerprint,
      json_set(json_remove(data,'$.reporterGeneration'),'$.id',?,'$.reference','BUG-FICTION')
    FROM issue_changes WHERE id=?`).run(old,randomUUID(),old,source.id);
  assert.deepEqual(issueDesk(legacy.user,{}).items.map(r=>r.id),[source.id]);
  assert.throws(()=>issueDesk(legacy.user,{id:old}),{status:404});
  assign(legacy,'cape-town','venue-manager');
  assert.ok(issueDesk(legacy.user,{}).items.some(r=>r.id===old));
  assert.deepEqual(issueDesk(legacy.user,{mine:'1'}).items.map(r=>r.id),[source.id]);
  assert.equal(issueDesk(legacy.user,{id:old}).item?.allowUpload,false);
  assert.throws(()=>issueUploadAccess(legacy,old),{status:409});
  close(old);
  const checked=issueDesk(manager.user,{id:old});
  assert.equal(checked.notice?.outcome,'recipient unavailable');
  assert.equal(checked.notice?.message,'');
  assert.equal(checked.history.length,2);
  assert.equal(inbox(legacy,old),undefined);
  assert.doesNotMatch(JSON.stringify(checked),/reporterGeneration|ccGeneration/);
});

test('owner CC is bound to the original recipient even across a restored account with the same ID and version',()=>{
  const {id}=create(reporter);
  close(id);
  assert.equal(inbox(owner,id)?.cc,'owner');
  store.prepare("UPDATE auth_accounts SET salt='new-identity' WHERE id='owner'").run();
  assert.equal(inbox(owner,id),undefined);
  assert.equal(inbox(reporter,id)?.outcome,'local inbox');
  assert.equal(issueDesk(owner.user,{id}).item?.status,'completed');
  const next=create(reporter);
  close(next.id);
  assert.equal(inbox(owner,next.id)?.cc,'owner');
  assert.equal(store.prepare('PRAGMA foreign_key_check').all().length,0);
});
