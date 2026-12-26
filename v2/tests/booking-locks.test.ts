import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,mkdirSync,mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import type {Access} from '../lib/access';
import {authStore,installAuth,idleTtl,sessionTtl} from '../lib/auth-store';
import {BookingLockError,changeBookingLock} from '../lib/booking-locks';
import {db,atomic,audit} from '../lib/db';
import {maintenanceState,saveMaintenance} from '../lib/maintenance';
import {readBookingContact,saveBookingContact,saveLockedBookingContact} from '../lib/register-edits';
import {reassignCustomer,type CustomerChoices} from '../lib/reassign-customer';
import {customerDetail,installCustomers} from '../lib/customers';
import {customerExtract} from '../lib/customer-export';
import {projectionKey} from '../lib/customer-fields';
import {changeStaff} from '../lib/staff';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
store.exec(`INSERT INTO environment VALUES('zingara-2-local','local','{}');
  INSERT INTO shows VALUES
  (1,'cape-town','2099-02-01','19:30','active',0,'{}','{}','{}'),
  (2,'johannesburg','2099-02-02','19:30','active',0,'{}','{}','{}');
  INSERT INTO customers VALUES(1,'Fictional guest',NULL);`);
const access=(id:string):Access=>({user:{id,name:'Local '+id,role:id==='owner'?'owner':'reviewer'},check(){},checkFresh(){}});
const owner=access('owner'),one=access('one'),two=access('two'),manager=access('manager'),guest=access('guest');
for(const {user} of [owner,one,two,manager,guest])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(user.id,user.name,user.role);
for(const {user} of [one,two,manager])
  changeStaff(owner,{target:user.id,version:1,revision:0,venues:['cape-town'],role:user===manager.user?'venue-manager':'box-office'});
let index=0;
function setup(show=1){
  const ref='ZNG-LOCK'+String(++index).padStart(2,'0');
  store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,imported)
    VALUES(?,?,1,'online',2,'confirmed','fully_paid','middle-ring',42000,42000,0,1)`).run(ref,show);
  const edit=(notes:string)=>{
    const base=readBookingContact(owner.user,ref);
    return {...base,values:{...base.values,notes},request:randomUUID()};
  };
  function tab(access:Access){
    const editor=randomUUID();
    const run=(action:string,lockId?:string,extra:Record<string,unknown>={})=>
      changeBookingLock(access,{ref,action,editor,...lockId?{lockId}:{},...extra});
    const save=(id:string,change:ReturnType<typeof edit>)=>
      saveLockedBookingContact(access.user,{...change,lockId:id,editor},access.check);
    return {run,save,editor};
  }
  return {ref,edit,tab};
}

test('HTTP save always needs a live tab. Direct trusted edits require no competitor. Retried commits stay single.',()=>{
  const {ref,edit,tab}=setup();
  const draft=edit('First');
  assert.throws(()=>saveLockedBookingContact(owner.user,draft,owner.check),BookingLockError);
  assert.throws(()=>saveLockedBookingContact(owner.user,{...draft,editor:randomUUID(),lockId:randomUUID()},owner.check),BookingLockError);
  assert.equal(saveBookingContact(owner.user,draft,owner.check).values.notes,'First');
  const a=tab(one),b=tab(two);
  const {id}=a.run('acquire').lock!;
  const change=edit('Confirmed');
  assert.throws(()=>saveBookingContact(one.user,change,one.check),BookingLockError);
  assert.throws(()=>saveBookingContact(owner.user,change,owner.check),BookingLockError);
  assert.throws(()=>saveLockedBookingContact(one.user,{...change,editor:a.editor},one.check),BookingLockError);
  assert.throws(()=>saveLockedBookingContact(one.user,{...change,lockId:id},one.check),BookingLockError);
  assert.throws(()=>b.save(id,change),BookingLockError);
  const saved=a.save(id,change);
  assert.deepEqual(a.save(id,change),saved);
  assert.equal(a.run('release',id).status,'released');
  assert.equal(a.run('release',id).status,'released');
  assert.throws(()=>a.save(id,change),BookingLockError);
  assert.throws(()=>a.save(id,edit('No lock')),BookingLockError);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='booking.metadata-edit' AND target=?").get(ref)?.n,2);
  assert.equal(readBookingContact(owner.user,ref).values.notes,'Confirmed');
});

test('a lost commit reply can be recovered after explicit reclaim only by the original editor with a live replacement lease',()=>{
  const {ref,edit,tab}=setup();
  const first=tab(one),second=tab(one);
  const original=first.run('acquire').lock!;
  const change=edit('Saved once');
  const saved=first.save(original.id,change);
  const peer=second.run('reclaim',original.id,{expectedLastActivityAt:original.lastActivityAt}).lock!;
  assert.throws(()=>first.save(original.id,change),BookingLockError);
  assert.throws(()=>second.save(peer.id,change),{status:409});
  const resumed=first.run('reclaim',peer.id,{expectedLastActivityAt:peer.lastActivityAt}).lock!;
  assert.notEqual(resumed.id,original.id);
  assert.throws(()=>first.save(original.id,change),BookingLockError);
  assert.deepEqual(first.save(resumed.id,change),saved);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='booking.metadata-edit' AND target=?").get(ref)?.n,1);
});

test('same account, independent tabs, guarded reclaim, old heartbeat and late close never steal a live editor',()=>{
  const {edit,tab}=setup();
  const a=tab(one),b=tab(one);
  const original=a.run('acquire').lock!;
  const observed=b.run('acquire');
  assert.equal(observed.status,'recoverable');
  assert.equal(observed.lock?.lastActivityAt,original.lastActivityAt);
  assert.equal(b.run('heartbeat',original.id).status,'recoverable');
  assert.throws(()=>b.save(original.id,edit('No takeover')),BookingLockError);
  const renewed=a.run('heartbeat',original.id).lock!;
  assert.ok(renewed.lastActivityAt>original.lastActivityAt);
  assert.equal(b.run('reclaim',original.id,{expectedLastActivityAt:original.lastActivityAt}).status,'recoverable');
  const fresh=b.run('reclaim',original.id,{expectedLastActivityAt:renewed.lastActivityAt});
  assert.equal(fresh.status,'acquired');
  assert.notEqual(fresh.lock?.id,original.id);
  const stale=edit('Losing change');
  const latest=b.save(fresh.lock!.id,edit('Saved in second tab'));
  assert.throws(()=>a.save(original.id,stale),BookingLockError);
  assert.equal(a.run('heartbeat',original.id).status,'recoverable');
  assert.equal(a.run('release',original.id).status,'recoverable');
  assert.equal(b.run('heartbeat',fresh.lock!.id).status,'acquired');
  assert.throws(()=>b.save(fresh.lock!.id,stale),{status:409,latest});
});

test('requester may withdraw, holder may decline or transfer to just the exact requesting tab',()=>{
  const {ref,edit,tab}=setup();
  const a=tab(one),b=tab(two),peer=tab(two),c=tab(manager);
  const {id}=a.run('acquire').lock!;
  assert.equal(b.run('acquire').status,'blocked');
  const first=b.run('request-takeover',id).lock!;
  assert.ok(first.requestedByMe&&first.takeoverId);
  assert.equal(first.takeoverRequestedByName,two.user.name);
  assert.equal(peer.run('request-takeover',id).lock?.requestedByMe,false);
  assert.equal(c.run('request-takeover',id).lock?.takeoverId,first.takeoverId);
  assert.equal(peer.run('release',id,{takeoverId:first.takeoverId}).status,'blocked');
  assert.equal(b.run('release',id,{takeoverId:first.takeoverId}).status,'released');
  assert.equal(a.run('heartbeat',id).lock?.takeoverId,null);
  const second=c.run('request-takeover',id).lock!;
  assert.throws(()=>a.run('accept-takeover',id,{takeoverId:first.takeoverId}),{status:409});
  assert.throws(()=>c.run('accept-takeover',id,{takeoverId:second.takeoverId}),{status:403});
  const declined=a.run('decline-takeover',id,{takeoverId:second.takeoverId});
  assert.equal(declined.status,'declined');
  assert.equal(declined.lock?.takeoverId,null);
  const third=b.run('request-takeover',id).lock!;
  assert.throws(()=>tab(one).run('accept-takeover',id,{takeoverId:third.takeoverId}),{status:403});
  const accepted=a.run('accept-takeover',id,{takeoverId:third.takeoverId});
  assert.equal(accepted.status,'accepted');
  assert.equal(accepted.lock?.staffName,two.user.name);
  const granted=b.run('acquire');
  assert.equal(granted.lock?.id,accepted.lock?.id);
  assert.equal(granted.status,'acquired');
  assert.equal(peer.run('acquire').status,'recoverable');
  assert.equal(a.run('release',id).status,'blocked');
  assert.throws(()=>a.save(id,edit('Previous holder')),BookingLockError);
  b.save(granted.lock!.id,edit('Handoff'));
  const evidence=JSON.stringify([first,second,third,granted,accepted,
    store.prepare("SELECT * FROM events WHERE target=?").all(ref),store.prepare('SELECT * FROM booking_edit_locks').all()]);
  assert.ok(!evidence.includes(a.editor)&&!evidence.includes(b.editor));
  assert.match(evidence,/takeover-accept/);
  assert.match(evidence,/takeover-withdrawn/);
});

test('five-minute expiry, manager recovery only after expiry and no resurrection by delayed heartbeats',t=>{
  const now=Date.parse('2027-01-01T00:00:00Z');
  t.mock.timers.enable({apis:['Date'],now});
  const {edit,tab}=setup();
  const a=tab(one),b=tab(two),m=tab(manager);
  const lock=a.run('acquire').lock!;
  assert.equal(lock.expiresAt-now,300000);
  assert.equal(m.run('acquire').lock?.canForce,true);
  assert.equal(b.run('acquire').lock?.canForce,false);
  const expected={expectedLastActivityAt:lock.lastActivityAt};
  assert.throws(()=>m.run('force-takeover',lock.id,expected),{status:409});
  t.mock.timers.setTime(lock.expiresAt);
  assert.throws(()=>a.save(lock.id,edit('Expired')),BookingLockError);
  assert.throws(()=>b.run('force-takeover',lock.id,expected),{status:403});
  assert.throws(()=>m.run('force-takeover',lock.id,{expectedLastActivityAt:now-1}),{status:409});
  const next=m.run('force-takeover',lock.id,expected);
  assert.equal(next.status,'acquired');
  assert.equal(a.run('heartbeat',lock.id).status,'blocked');
  t.mock.timers.setTime(next.lock!.expiresAt);
  assert.equal(m.run('heartbeat',next.lock!.id).status,'missing');
  assert.equal(b.run('acquire').status,'acquired');
});

test('scope and active grant are rechecked after waiting, on transfer, revocation, archival and maintenance',()=>{
  const foreign=setup(2);
  assert.throws(()=>foreign.tab(one).run('acquire'),{status:403});
  const {ref,tab,edit}=setup();
  assert.throws(()=>tab(guest).run('acquire'),{status:403});
  const a=tab(one),b=tab(two);
  const {id}=a.run('acquire').lock!;
  const pending=b.run('request-takeover',id).lock!;
  store.exec("UPDATE staff_grants SET revision=revision+1 WHERE actor='two'");
  assert.throws(()=>a.run('accept-takeover',id,{takeoverId:pending.takeoverId}),{status:409});
  assert.equal(a.run('heartbeat',id).lock?.takeoverId,null);
  const pause=(enabled:boolean)=>{
    const {revision,config}=maintenanceState();
    config.staff.enabled=enabled;
    saveMaintenance(owner,{revision,config,confirmed:true});
  };
  pause(true);
  try{assert.throws(()=>a.run('heartbeat',id),{status:503})}finally{pause(false)}
  store.exec("UPDATE staff_grants SET revision=revision+1 WHERE actor='one'");
  assert.throws(()=>a.save(id,edit('Previous grant')),BookingLockError);
  assert.equal(a.run('heartbeat',id).status,'missing');
  const reacquired=a.run('acquire').lock!;
  store.prepare('UPDATE bookings SET show_id=2 WHERE ref=?').run(ref);
  assert.throws(()=>a.run('heartbeat',reacquired.id),{status:403});
  const fresh=tab(owner).run('acquire');
  assert.equal(fresh.status,'acquired');
  store.prepare('UPDATE bookings SET archived=1 WHERE ref=?').run(ref);
  assert.equal(tab(owner).run('acquire').status,'missing');
  assert.throws(()=>changeBookingLock(owner,{action:'acquire',ref,editor:randomUUID(),actor:'one'}),{status:400});
  assert.throws(()=>changeBookingLock(owner,{action:'acquire',ref,editor:''}),{status:400});
});

test('heartbeat does not keep the login session alive and late expiry rolls back the entire metadata save',t=>{
  const now=Date.parse('2027-01-01T00:00:00Z');
  t.mock.timers.enable({apis:['Date'],now});
  const {ref,tab,edit}=setup();
  const session=randomBytes(32).toString('base64url');
  const ticket=createHash('sha256').update(session).digest('hex');
  store.prepare("INSERT INTO auth_sessions VALUES(?,'one',?,?)").run(ticket,now+sessionTtl,now);
  const auth=authStore({db,atomic,audit,key:()=>randomBytes(32)});
  const passive=tab(auth.access(session,false)!);
  const {id}=passive.run('acquire').lock!;
  for(let elapsed=60000;elapsed<idleTtl;elapsed+=60000){
    t.mock.timers.setTime(now+elapsed);
    assert.equal(passive.run('heartbeat',id).status,'acquired');
  }
  assert.equal(store.prepare('SELECT seen FROM auth_sessions WHERE ticket=?').get(ticket)?.seen,now);
  t.mock.timers.setTime(now+idleTtl);
  assert.throws(()=>passive.run('heartbeat',id),{status:401});
  let checks=0;
  const save={...edit('Must roll back'),lockId:id,editor:passive.editor};
  assert.throws(()=>saveLockedBookingContact(one.user,save,()=>{
    if(++checks===2)t.mock.timers.tick(300000);
  }),BookingLockError);
  assert.equal(readBookingContact(owner.user,ref).values.notes,'');
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.metadata-edit'").get(ref)?.n,0);
});

test('two independent writers racing for the same booking produce one editor and one saved change',async()=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'z2-locks-'));
  const children:ReturnType<typeof spawn>[]=[];
  const {ref}=setup();
  try{
    const path=join(tmp.path,'.state');
    mkdirSync(path,{mode:0o700});
    const file=join(path,'qa.sqlite');
    store.prepare('VACUUM INTO ?').run(file);
    chmodSync(file,0o600);
    const target=new DatabaseSync(file);
    target.exec('PRAGMA journal_mode=WAL');
    target.close();
    const results=[];
    for(const access of [one,two]){
      const child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',`
        import {randomUUID} from 'node:crypto';
        import {readBookingContact,saveLockedBookingContact} from './lib/register-edits.ts';
        import {changeBookingLock,BookingLockError} from './lib/booking-locks.ts';
        process.chdir(process.argv[1]);
        const user=JSON.parse(process.argv[2]),ref=process.argv[3],editor=randomUUID();
        const access={user,check(){},checkFresh(){}};
        const snapshot=readBookingContact(user,ref);
        process.stdout.write('ready');
        process.stdin.once('data',()=>{
          const result=changeBookingLock(access,{ref,action:'acquire',editor});
          const command={...snapshot,editor,lockId:result.lock.id,request:randomUUID(),values:{...snapshot.values,notes:user.id}};
          try{
            const saved=saveLockedBookingContact(user,command,access.check);
            const replay=saveLockedBookingContact(user,command,access.check);
            process.exitCode=result.status==='acquired'&&saved.revision===replay.revision?0:2;
          }catch(error){
            process.exitCode=result.status==='blocked'&&error instanceof BookingLockError?1:3;
          }
        });
      `,tmp.path,JSON.stringify(access.user),ref],{
        stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH,NODE_ENV:'test',Z2_QA:'1',Z2_MEMORY:'0'}});
      children.push(child);
      const done=once(child,'exit').then(([status])=>status);
      const ready=Promise.race([once(child.stdout,'data').then(([data])=>String(data)),done.then(()=>'closed')]);
      assert.equal(await ready,'ready');
      results.push(done);
    }
    for(const child of children)child.stdin!.end('go');
    assert.deepEqual((await Promise.all(results)).sort(),[0,1]);
    const audit=new DatabaseSync(file,{readOnly:true});
    try{
      assert.equal(audit.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok');
      assert.deepEqual(audit.prepare('PRAGMA foreign_key_check').all(),[]);
      const edits=audit.prepare(`SELECT l.actor,json_extract(e.current,'$.notes') notes
        FROM bookings b JOIN booking_edit_locks l ON l.booking_id=b.id JOIN booking_edits e ON e.booking_id=b.id WHERE b.ref=?`).all(ref);
      assert.equal(edits.length,1);
      assert.equal(edits[0].notes,edits[0].actor);
    }finally{audit.close()}
  }finally{
    for(const child of children)if(child.exitCode===null&&!child.killed)child.kill();
    tmp.remove();
  }
});

test('Management relinks CRM history, export and back without moving source proof, guest contacts or money',()=>{
  installCustomers();
  const {ref,tab}=setup();
  const original=()=>store.prepare('SELECT * FROM bookings WHERE ref=?').get(ref);
  const before=original()!;
  const target=Number(store.prepare("INSERT INTO customers(name) VALUES('Fictional Match')").run().lastInsertRowid);
  store.prepare("INSERT INTO customer_profiles VALUES(?,'cape-town','{}',1,0,NULL)").run(target);
  const other=Number(store.prepare("INSERT INTO customers(name) VALUES('Fictional Other')").run().lastInsertRowid);
  store.prepare("INSERT INTO customer_profiles VALUES(?,'johannesburg','{}',1,0,NULL)").run(other);
  const managerTab=tab(manager);
  const identity={ref,editor:managerTab.editor,lockId:managerTab.run('acquire').lock!.id};
  const search={...identity,action:'search',query:'Fictional'};
  const choices=()=>reassignCustomer(manager,search) as CustomerChoices;
  assert.throws(()=>reassignCustomer(one,search),{status:403});
  assert.throws(()=>reassignCustomer(owner,search),BookingLockError);
  const make=(id:number)=>{
    const {matches,revision}=choices();
    assert.equal(matches.some(x=>x.id===other),false);
    return {...identity,action:'save',revision,customer:id,stamp:matches.find(x=>x.id===id)!.stamp,
      request:randomUUID(),reason:'Correct association'};
  };
  const stale=make(target);
  store.prepare('UPDATE booking_edit_locks SET activity=? WHERE id=?').run(Date.now()-180000,identity.lockId);
  assert.throws(()=>reassignCustomer(manager,stale),BookingLockError);
  assert.equal(managerTab.run('heartbeat',identity.lockId).status,'acquired');
  assert.throws(()=>reassignCustomer(manager,{...stale,reason:'no'}),{status:400});
  assert.throws(()=>reassignCustomer(manager,{...stale,customer:other}),{status:404});
  store.prepare("UPDATE customer_profiles SET revision=2,archived=1 WHERE customer=?").run(target);
  assert.throws(()=>reassignCustomer(manager,stale),{status:409});
  store.prepare("UPDATE customer_profiles SET revision=3,archived=0 WHERE customer=?").run(target);
  assert.throws(()=>reassignCustomer(manager,stale),{status:409});
  const change=make(target);
  const history=(id:number)=>customerDetail(manager.user,'customers',id).history.filter(x=>x.ref===ref);
  let checks=0;
  assert.throws(()=>reassignCustomer({...manager,check(){if(++checks===2)throw Error('revoked')}},change),/revoked/);
  assert.equal(history(target).length,0);
  assert.equal(history(1).length,1);
  const saved=reassignCustomer(manager,change);
  assert.deepEqual(reassignCustomer(manager,change),saved);
  assert.throws(()=>reassignCustomer(manager,{...change,reason:'Another reason'}),{status:409});
  assert.equal(history(1).length,0);
  assert.equal(history(target).length,1);
  assert.equal(history(target)[0].purchaser,'Fictional guest');
  assert.equal(customerDetail(manager.user,'customers',target).customer!.visits,1);
  const report=customerExtract(owner,{action:'export',columns:['name','bookings','guests','value'],format:'csv',
    venue:'cape-town',scopes:['all'],archived:'active',from:'',to:'',kind:'all',marketing:false,selectedIds:[projectionKey(target)],search:''});
  assert.deepEqual(report.rows,[['Fictional Match',1,2,420]]);
  assert.deepEqual(original(),before);
  const reverse=make(1);
  reassignCustomer(manager,reverse);
  assert.equal(history(1).length,1);
  assert.equal(history(target).length,0);
  assert.throws(()=>reassignCustomer(manager,change),{status:409});
  assert.equal(store.prepare('SELECT count(*) n FROM booking_customer_changes WHERE booking_id=?').get(before.id)?.n,2);
  assert.throws(()=>store.prepare('DELETE FROM booking_customer_changes WHERE booking_id=?').run(before.id),/retained/);
  managerTab.run('release',identity.lockId);
  assert.throws(()=>reassignCustomer(manager,reverse),BookingLockError);
  assert.deepEqual(original(),before);
});

test('a destination manager cannot read a private prior link or edit a profile still visible through source history',()=>{
  installCustomers();
  const managerB=access('destination-manager');
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')")
    .run(managerB.user.id,managerB.user.name,managerB.user.role);
  changeStaff(owner,{target:managerB.user.id,version:1,revision:0,venues:['johannesburg'],role:'box-office-manager'});
  const {ref,tab}=setup();
  const target=Number(store.prepare("INSERT INTO customers(name) VALUES('Private linked person')").run().lastInsertRowid);
  store.prepare("INSERT INTO customer_profiles VALUES(?,'cape-town','{}',1,0,NULL)").run(target);
  const a=tab(manager);
  const lease={ref,editor:a.editor,lockId:a.run('acquire').lock!.id};
  const first=reassignCustomer(manager,{...lease,action:'search',query:'Private linked'}) as CustomerChoices;
  reassignCustomer(manager,{...lease,action:'save',customer:target,revision:first.revision,stamp:first.matches[0].stamp,
    reason:'Correct link before transfer',request:randomUUID()});
  a.run('release',lease.lockId);
  // Model the post-transfer association in this minimal fixture. The real move
  // and cross-venue editor lifecycle are exercised by register-transfer.test.
  store.prepare('UPDATE bookings SET show_id=2 WHERE ref=?').run(ref);
  const b=tab(managerB);
  const destination={ref,editor:b.editor,lockId:b.run('acquire').lock!.id};
  const found=reassignCustomer(managerB,{...destination,action:'search',query:'Private linked'}) as CustomerChoices;
  assert.equal(found.current,'Restricted profile');
  assert.equal(found.matches.length,0);
  assert.equal(customerDetail(manager.user,'customers',1).customer!.restricted,1);
  assert.equal(customerDetail(manager.user,'customers',target).customer!.restricted,1);
  assert.throws(()=>customerDetail(managerB.user,'customers',target),{status:404});
  b.run('release',destination.lockId);
});
