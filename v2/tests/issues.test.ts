import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {staffList,changeStaff} from '../lib/staff';
import {addIssueImage,issueImage,issueDesk,updateIssue} from '../lib/issues';
process.env.Z2_MEMORY='1';
const store=db();
installAuth(store);
for(const id of ['owner','reporter','peer','supervisor','foreign'])store.prepare(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor)
  VALUES(?,?,?,'local','unused','paired')`).run(id,id,id==='owner'?'owner':'reviewer');
const access=(id:string)=>({user:{id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=access('owner'),reporter=access('reporter'),manager=access('supervisor');
for(const {id:target,version,revision} of staffList(owner.user))changeStaff(owner,{target,version,revision,
  role:['supervisor','foreign'].includes(target)?'venue-manager':'box-office',venues:[target==='foreign'?'johannesburg':'cape-town']});
const input={title:'Fictional ticket',description:'Fictional details',category:'tickets_qr',venue:'cape-town',priority:'normal',request:randomUUID()};
const created=updateIssue(reporter,input);
if(!('id' in created))throw Error();
const id=created.id;
const complete={id,priority:'high',adminNotes:'Internal',scheduledAt:'',resolutionVerified:true,revision:1,
  resolutionNotes:'The correct ticket is available. Reopen the booking.',status:'completed',request:randomUUID()};

test('Reporter, venue and management authority, bound retry, no forged timestamps or invented completion',()=>{
  assert.deepEqual(updateIssue(reporter,input),{id,replay:true});
  assert.throws(()=>updateIssue(reporter,{...input,title:'Edited'}),{status:409});
  for(const actor of ['peer','foreign']){
    assert.equal(issueDesk(access(actor).user,{}).items.length,0);
    assert.throws(()=>issueDesk(access(actor).user,{id}),{status:404});
  }
  assert.throws(()=>updateIssue(reporter,complete,true),{status:403});
  for(const override of [{completedAt:'2001-01-01'},{resolutionVerified:false},{resolutionNotes:'API deployed.'},{resolutionNotes:'One. Two. Three.'}]){
    assert.throws(()=>updateIssue(manager,{...complete,...override},true),{status:400});
  }
  assert.equal(issueDesk(manager.user,{id}).item?.status,'logged');
});
test('Private image is decoded, stripped, deduplicated and inaccessible outside scope',async()=>{
  const bytes=await sharp({create:{width:16,height:12,channels:3,background:'#883377'}}).png().toBuffer();
  const image=await addIssueImage(reporter,id,bytes,'image/png');
  assert.deepEqual(await addIssueImage(reporter,id,bytes,'image/png'),image);
  await assert.rejects(addIssueImage(reporter,id,bytes,'image/webp'),{status:400});
  assert.throws(()=>issueImage(access('foreign'),id,image.id),{status:404});
  assert.equal((await sharp(issueImage(manager,id,image.id)).metadata()).width,16);
  assert.equal(issueDesk(reporter.user,{id}).evidence.length,1);
});
test('A late revocation rolls back completion and notice. Verified closure freezes one local copy across edits and reopen',()=>{
  let checks=0;
  assert.throws(()=>updateIssue({...manager,checkFresh(){if(++checks===2)throw Error('revoked')}},complete,true),/revoked/);
  assert.equal(issueDesk(reporter.user,{id}).notice,null);
  updateIssue(manager,complete,true);
  const saved=issueDesk(reporter.user,{id});
  assert.equal(saved.item?.verifiedBy,manager.user.id);
  assert.equal(saved.item?.adminNotes,'');
  assert.equal(saved.notice?.cc,'owner');
  assert.ok(String(saved.notice?.message).includes(complete.resolutionNotes));
  assert.equal(issueDesk(manager.user,{id}).item?.adminNotes,'Internal');
  assert.deepEqual(updateIssue(manager,complete,true),{id,replay:true});
  assert.throws(()=>updateIssue(manager,{...complete,request:randomUUID()},true),{status:409});
  for(const [i,status] of ['completed','in_progress','completed'].entries()){
    updateIssue(manager,{...complete,request:randomUUID(),status,revision:i+2,resolutionNotes:'Updated.'},true);
    assert.deepEqual(issueDesk(reporter.user,{id}).notice,saved.notice);
  }
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='issue.notification' AND target=?").get(id)?.n,1);
  assert.throws(()=>store.exec('DELETE FROM issue_notices'));
});
test('Preference suppression retains outcome, avoids self-CC and discloses no queued content',()=>{
  updateIssue(owner,{action:'preference',enabled:false,revision:0});
  const result=updateIssue(owner,{...input,request:randomUUID()});
  assert.ok('id' in result);
  updateIssue(manager,{...complete,id:result.id,request:randomUUID()},true);
  const report=issueDesk(owner.user,{id:result.id});
  assert.equal(report.notice?.outcome,'suppressed');
  assert.equal(report.notice?.cc,null);
  assert.equal(report.notice?.message,'');
});
