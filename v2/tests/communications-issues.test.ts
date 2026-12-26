import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {staffList,changeStaff} from '../lib/staff';
import {updateIssue} from '../lib/issues';
import {issueNotifications} from '../lib/communications-issues';
import {mailbox} from '../lib/communications';
import type {Access} from '../lib/access';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const access=(id:string):Access=>({user:{id,name:id,role:id==='owner'?'owner':'reviewer'},check(){},checkFresh(){}});
const owner=access('owner'),reporter=access('reporter'),manager=access('manager');
installAuth(store);
for(const id of ['owner','reporter','manager','peer','other'])store.prepare(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor)
  VALUES(?,?,?,'local','unused','paired')`).run(id,id,id==='owner'?'owner':'reviewer');
for(const {id:target,version,revision} of staffList(owner.user))changeStaff(owner,{target,version,revision,
  role:target==='manager'||target==='other'?'venue-manager':target==='reporter'?'concierge':'box-office',
  venues:[target==='other'?'johannesburg':'cape-town']});
function report(access:Access,title:string){
  const created=updateIssue(access,{request:randomUUID(),venue:'cape-town',title,category:'tickets_qr',priority:'normal',description:'Fictional details'});
  assert.ok('id' in created);
  return created.id;
}
function resolve(id:string,revision=1,status='completed'){
  return updateIssue(manager,{id,priority:'normal',adminNotes:'Restricted note',scheduledAt:'',resolutionVerified:true,revision,status,
    resolutionNotes:revision===1?'Your ticket has been restored.':'Corrected.',request:randomUUID()},true);
}
const history=(actor:Access)=>issueNotifications(actor.user,{}).notices;

test('Issue inbox separates reporter and CC from other staff, respects venue and retains first verified resolution only',()=>{
  assert.equal(history(owner).length,0);
  assert.throws(()=>history(access('visitor')),{status:403});
  const id=report(reporter,'Ticket unavailable');
  assert.equal(history(reporter).length,0);
  resolve(id);
  const [first]=history(reporter);
  assert.equal(first.issue,id);
  assert.equal(first.outcome,'local inbox');
  assert.equal(first.cc,'owner');
  assert.match(first.message,/Your ticket has been restored/);
  assert.equal(JSON.stringify(first).includes('Restricted note'),false);
  assert.deepEqual(history(owner),[first]);
  assert.equal(history(manager).length,0);
  assert.equal(history(access('peer')).length,0);
  assert.equal(history(access('other')).length,0);
  assert.equal(mailbox(reporter.user,{},true).count,0);
  assert.equal(issueNotifications(reporter.user,{q:'TICKET UNAVAILABLE'}).notices.length,1);
  assert.equal(issueNotifications(owner.user,{q:'%'}).notices.length,0);
  assert.equal(issueNotifications(owner.user,{venue:'johannesburg'}).notices.length,0);
  resolve(id,2,'in_progress');resolve(id,3);
  assert.deepEqual(history(reporter),[first]);
  updateIssue(owner,{action:'preference',revision:0,enabled:false});
  const own=report(owner,'Owner ticket');
  resolve(own);
  const [off]=issueNotifications(owner.user,{outcome:'suppressed'}).notices;
  assert.equal(off.cc,null);
  assert.equal(off.message,'');
  assert.equal(off.issue,own);
  const moved=report(reporter,'Account removed');
  store.prepare("UPDATE staff_grants SET venues='[\"johannesburg\"]' WHERE actor='reporter'").run();
  assert.equal(history(reporter).length,0);
  store.prepare("UPDATE auth_accounts SET enabled=0 WHERE id='reporter'").run();
  resolve(moved);
  assert.throws(()=>history(reporter),{status:403});
  const unavailable=issueNotifications(owner.user,{outcome:'recipient unavailable'}).notices;
  assert.equal(unavailable.length,1);
  assert.equal(unavailable[0].message,'');
  for(let n=0;n<21;n++)resolve(report(owner,'Page sample'));
  const before=store.prepare('SELECT total_changes() n').get()?.n;
  const one=issueNotifications(owner.user,{q:'Page sample'}),two=issueNotifications(owner.user,{q:'Page sample',page:'2'});
  assert.equal(one.more,true);assert.equal(two.more,false);
  assert.equal(one.notices.length,20);assert.equal(two.notices.length,1);
  assert.equal(new Set([...one.notices,...two.notices].map(n=>n.issue)).size,21);
  assert.equal(store.prepare('SELECT total_changes() n').get()?.n,before);
});
