import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {adminIpUndertaking} from '@/lib/adminIpUndertaking';
import {platformPresenceActiveWindowMs} from '@/lib/platformPresence';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {type Access} from '../lib/access';
import {db,audit} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {staffList,changeStaff,acceptTerms} from '../lib/staff';
import {operationsOverview} from '../lib/operations-overview';
import {reserveGuest,resumeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {decideLocalCheckout,expireHolds} from '../lib/checkout';
import {actOnLink,linkPanel} from '../lib/balance-links';
import {dispatch,installCommunications} from '../lib/communications';
import {maintenanceState,saveMaintenance} from '../lib/maintenance';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const owner:Access={user:{id:'owner',name:'Local owner',role:'owner'},check(){},checkFresh(){}};
const user=(id:string):Access=>({...owner,user:{id,name:id,role:'reviewer'}});
const asOwner=(extra:Record<string,string>={},now=Date.now())=>operationsOverview(owner.user,extra,now);
const revision=()=>store.prepare('SELECT total_changes() writes,(SELECT count(*) FROM sqlite_schema) schema_n').get();

test('Owner only, no implicit installations, unsupported observations stay unknown and invalid filters fail closed',()=>{
  const before=revision();
  const snapshot=asOwner();
  assert.equal(snapshot.staff,null);
  assert.equal(snapshot.publicGuests,null);
  assert.equal(snapshot.anonymousJourneys,null);
  assert.equal(snapshot.payment.activeLinks,null);
  assert.equal(snapshot.payment.activeWindows,null);
  assert.equal(snapshot.payment.payfastInProgress,null);
  assert.equal(snapshot.payment.awaitingProviderConfirmation,null);
  assert.equal(snapshot.payment.pendingPreparations24h,null);
  assert.equal(snapshot.payment.receivedItnsPending,null);
  assert.equal(snapshot.queue.messages,null);
  assert.equal(snapshot.queue.issues,null);
  assert.equal(snapshot.health.foreignKeys,true);
  assert.equal(snapshot.health.lastReport,null);
  assert.deepEqual(revision(),before);
  assert.throws(()=>operationsOverview(user('guest').user),{status:403});
  assert.throws(()=>operationsOverview({...owner.user,id:'other'}),{status:403});
  for(const params of [{period:['7d']},{period:'month'},{booking:'%'},{booking:['ZNG-ABCDEF']}])
    assert.throws(()=>operationsOverview(owner.user,params),{status:400});
});

test('Unique recent authenticated staff require current grant, venue scope, enrolment, enabled account and accepted terms',()=>{
  installAuth(store);
  const now=Date.now(),recent=now-500;
  const accept=(access:Access)=>acceptTerms(access,{accepted:true,version:adminIpUndertaking.version});
  for(const {user:actor} of [owner,...['box','admin','guest','unaccepted','inactive','left','expired','old'].map(user)])
    store.prepare('INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,?,?,?)')
      .run(actor.id,actor.name,actor.role,'local','private-verifier','private-factor');
  for(const {id,revision,version} of staffList(owner.user)){
    if(id==='guest')continue;
    changeStaff(owner,{target:id,revision,version,role:id==='admin'?'super-admin':'box-office',venues:['cape-town']});
    if(id!=='unaccepted')accept(user(id));
  }
  accept(owner);
  function visit(id:string,seen=recent,expires=now+60000){
    store.prepare('INSERT INTO auth_sessions VALUES(?,?,?,?)').run('internal-session-'+randomUUID(),id,expires,seen);
  }
  for(const id of ['owner','admin','box','guest','unaccepted','inactive','left'])visit(id);
  visit('box',now-1000);
  visit('expired',recent,now);
  visit('old',now-platformPresenceActiveWindowMs);
  store.exec("UPDATE auth_accounts SET enabled=0 WHERE id='inactive';UPDATE auth_accounts SET version=2 WHERE id='left'");
  const before=revision();
  const data=asOwner({},now);
  assert.equal(data.staff?.count,3);
  assert.deepEqual(data.staff?.staff.find(a=>a.name==='box'),{name:'box',role:'Box Office',assigned:['Cape Town'],seen:new Date(recent).toISOString()});
  assert.ok(!JSON.stringify(data).match(/internal-session|private-verifier|private-factor/));
  assert.equal(data.publicGuests,null);
  assert.throws(()=>operationsOverview(user('admin').user),{status:403});
  assert.deepEqual(revision(),before);
  store.exec("UPDATE auth_accounts SET factor=NULL WHERE id='box'");
  assert.equal(asOwner({},now).staff?.count,2);
});

test('Checkout approval, fulfilment, ticket records, local inbox, payable link and overdue hold reflect independent evidence',()=>{
  const venue='cape-town';
  const settings=structuredClone(defaultVenueSettings);
  settings.operationalSettings.publicBookings[venue]={...settings.operationalSettings.publicBookings[venue],enabled:true,opensAt:null};
  store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(settings));
  store.prepare("INSERT INTO shows VALUES(1,?,'2099-01-05','19:30','active',0,?,'{}','{}')")
    .run(venue,JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}}));
  const draft:GuestDraft={kind:'booking',showId:1,venue,zone:'golden-circle',guests:3,first:'Pat',last:'Example',
    email:'guest@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',meals:{},
    consent:true,ageVersion:ageRestrictionPolicy.version};
  const reserve=(key:string)=>reserveGuest('guest',draft,key,reviewGuest(draft).version,true);
  const key=randomUUID(),ref=reserve(key);
  const recent=()=>asOwner({period:'24h',booking:ref.toLowerCase()});
  assert.equal(recent().payment.activeWindows,1);
  assert.equal(recent().milestones[0].decision,null);
  assert.equal(recent().payment.outstandingBookings,1);
  decideLocalCheckout('guest',key,'approved');
  const snapshot=recent();
  assert.equal(snapshot.payment.awaitingFulfilment,1);
  assert.equal(snapshot.milestones[0].receipts,0);
  assert.equal(snapshot.milestones[0].decision,'approved');
  assert.equal(snapshot.milestones[0].issued,0);
  assert.equal(snapshot.milestones[0].confirmation,null);
  assert.equal(snapshot.payment.awaitingProviderConfirmation,null);
  resumeGuest('guest',key);
  installCommunications();
  const paid=recent();
  assert.equal(paid.payment.awaitingFulfilment,0);
  assert.equal(paid.payment.activeWindows,0);
  assert.equal(paid.milestones[0].receipts,1);
  assert.equal(paid.milestones[0].issued,3);
  assert.equal(paid.milestones[0].confirmation,null);
  assert.equal(paid.queue.messages?.pending,2);
  dispatch();
  assert.equal(recent().milestones[0].confirmation,'delivered');
  assert.equal(recent().queue.messages?.delivered,2);
  const {id}=actOnLink(owner,{action:'create',ref,revision:linkPanel(owner.user,ref)!.revision,request:randomUUID()});
  assert.equal(recent().payment.activeLinks,1);
  assert.ok(!JSON.stringify(recent()).includes(id));
  actOnLink(user('guest'),{id,action:'pay',ref,request:randomUUID()});
  assert.equal(recent().payment.activeLinks,0);
  assert.equal(recent().payment.outstandingBookings,0);
  assert.equal(recent().milestones[0].receipts,2);
  const failed=randomUUID();reserve(failed);
  decideLocalCheckout('guest',failed,'failed');
  assert.equal(recent().health.checkoutFailures,1);
  reserve(randomUUID());
  const deadline=Date.now()+31*60000;
  const before=revision();
  const elapsed=asOwner({},deadline);
  assert.equal(elapsed.payment.overdue,1);
  assert.equal(elapsed.payment.expiredHolds,0);
  assert.deepEqual(revision(),before);
  assert.equal(expireHolds(deadline),1);
  assert.equal(recent().payment.expiredHolds,1);
  assert.equal(recent().payment.overdue,0);
  assert.equal(recent().milestones.length,1);
});

test('Full evidence totals ignore the bounded local display, omit archived/cancelled and respect SAST diagnostic ranges',()=>{
  store.exec(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<680)
    INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,archived,imported)
    SELECT 'ZNG-S'||n,1,1,'online',3,CASE WHEN n<=20 THEN 'cancelled' ELSE 'confirmed' END,'deposit_paid','golden-circle',
      100000,1000,99000,n>670,1 FROM seq`);
  assert.equal(asOwner({period:'7d',booking:'ZNG-XXXXXX'}).payment.outstandingBookings,650);
  assert.equal(asOwner().payment.imported,650);
  const before=Date.parse('2026-11-30T22:00:01Z');
  store.exec(`INSERT INTO events(actor,action,target,data,created) VALUES
    ('system','report.blocked','private','{}','2026-11-30 21:59:59'),
    ('system','report.failed','private','{}','2026-11-30 22:00:00')`);
  assert.equal(asOwner({period:'today'},before).health.reportFailures,1);
  assert.equal(asOwner({period:'today'},before).health.busyReports,0);
  assert.equal(asOwner({period:'24h'},before).health.busyReports,1);
  audit('owner','report.started','analytics-heavy-report',{expires:Date.now()+60000});
  assert.equal(asOwner().health.lastReport,'Lease active');
  assert.equal(asOwner({},Date.now()+61000).health.lastReport,'Lease expired');
  audit('owner','report.finished','analytics-heavy-report');
  const {config,revision:version}=maintenanceState();
  config.staff.enabled=true;
  saveMaintenance(owner,{revision:version,config,confirmed:true});
  const count=revision();
  store.exec('PRAGMA query_only=ON');
  const result=asOwner();
  store.exec('PRAGMA query_only=OFF');
  assert.equal(result.health.lastReport,'Finished');
  assert.equal(result.maintenance?.staff,true);
  assert.equal(result.queue.newEnquiries,0);
  assert.deepEqual(revision(),count);
});
