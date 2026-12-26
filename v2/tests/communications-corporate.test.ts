import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {type Access} from '../lib/access';
import {type Venue} from '../lib/common';
import {installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {staffList} from '../lib/staff';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {changeRule,dispatch,mailbox,rules} from '../lib/communications';
import {saveNotice,staffNotices} from '../lib/communications-staff';
import {renderGuestMessage} from '../lib/guest-copy';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const settings=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)Object.assign(settings.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(settings));
store.exec(`INSERT INTO shows VALUES(1,'cape-town','2099-01-09','19:30','active',0,'{}','{}','{}'),
  (2,'johannesburg','2099-02-10','19:30','active',0,'{}','{}','{}')`);
const owner:Access={user:{id:'owner',role:'owner',name:'Owner'},check(){},checkFresh(){}};
const person=(id:string):Access=>({...owner,user:{id,name:id,role:'reviewer'}});
const primary=person('lead'),copy=person('assistant'),other=person('other'),foreign=person('jhb');
staffList(owner.user);
for(const {user} of [owner,primary,copy,other,foreign]){
  store.prepare('INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,?,?,?)').run(user.id,user.name,user.role,'fixture','unused','paired');
  if(user.role==='reviewer')store.prepare("INSERT INTO staff_grants VALUES(?,1,'box-office',?,1)")
    .run(user.id,JSON.stringify([user.id==='jhb'?'johannesburg':'cape-town']));
}
const topic='corporate-staff';
const cc={id:'assistant',copy:'cc',version:1},to={id:'lead',copy:'to',version:1};
const route={action:'route',topic,revision:0,venue:'cape-town',recipients:[to,cc]};
const active=()=>rules().find(r=>r.topic===topic)!;
function submit(venue:Venue='cape-town',callback=false){
  const request=randomUUID(),actor='guest-'+request.slice(0,6);
  const draft:GuestDraft={kind:'corporate',venue,showId:venue==='cape-town'?1:2,zone:'golden-circle',guests:22,
    first:'Dawn',last:'River',email:actor+'@example.invalid',phone:'0821234567',company:'Fictional Studio',
    callback,requests:'Step-free access',attending:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version,
    corporate:{location:venue,alternativeDate:'2099-02-15',occasion:'Other',otherOccasion:'Autumn awards',
      dietary:{Vegan:2,Other:1},other:'No onions',extras:['VIP Bar'],bar:'R500 pp'}};
  const {version}=reviewGuest(draft);
  const {ref}=placeGuest(actor,draft,request,version,true);
  assert.equal(placeGuest(actor,draft,request,version,true).ref,ref);
  assert.equal(store.prepare("SELECT count(*) n FROM outbox WHERE json_extract(payload,'$.ref')=?").get(ref)!.n,2);
  return {ref,actor};
}
const state=(ref:string)=>store.prepare('SELECT state,reason,body,outbox_id FROM message_deliveries WHERE ref=? AND topic=?').get(ref,topic)!;
const copies=(ref:string)=>store.prepare('SELECT actor,copy FROM staff_notice_copies WHERE event=? ORDER BY actor').all(ref).map(r=>[r.actor,r.copy]);
test('management-only, off by default and no retroactive staff copies on activation or route changes',()=>{
  assert.equal(active().enabled,false);
  assert.ok(!staffNotices(owner.user).subscriptions.some(item=>String(item.topic)===topic));
  assert.throws(()=>saveNotice(primary,{action:'subscription',topic,enabled:true,revision:0}),{status:403});
  assert.throws(()=>saveNotice(primary,route),{status:403});
  assert.throws(()=>saveNotice(owner,{...route,recipients:[cc]}),{status:400});
  assert.throws(()=>saveNotice(owner,{...route,recipients:[{...to,id:'jhb'}]}),{status:400});
  const disabled=submit();
  dispatch();
  assert.equal(state(disabled.ref).state,'suppressed');
  assert.equal(mailbox(person(disabled.actor).user,{q:disabled.ref},true).count,1);
  const staleRule=submit();
  changeRule(owner,{topic,enabled:true,revision:0});
  const noRoute=submit();
  dispatch();
  assert.match(String(state(staleRule.ref).reason),/settings changed/i);
  assert.equal(state(noRoute.ref).state,'suppressed');
  const early=submit();
  saveNotice(owner,route);
  dispatch();
  assert.equal(state(early.ref).state,'suppressed');
  assert.equal(state(early.ref).body,null);
  assert.deepEqual(copies(early.ref),[]);
});
test('venue-bound copy includes actual quantities and source, separate from customer acknowledgement, delivered once',()=>{
  const {ref,actor}=submit();
  saveNotice(owner,{...route,venue:'johannesburg',recipients:[{...to,id:'jhb'}]});
  const alt=submit('johannesburg',true);
  let checks=0;
  assert.throws(()=>dispatch(Date.now(),{...owner,checkFresh(){if(++checks===2)throw Error('revoked')}}),/revoked/);
  assert.equal(state(ref),undefined);
  assert.deepEqual(copies(ref),[]);
  dispatch();dispatch();
  assert.deepEqual(copies(ref),[['assistant','cc'],['lead','to']]);
  assert.deepEqual(copies(alt.ref),[['jhb','to']]);
  const local=JSON.parse(String(state(ref).body));
  assert.equal(local.subject,'New Cape Town Corporate enquiry · '+ref);
  assert.equal(local.to,'Box Office · Cape Town');
  assert.match(local.message,/A new Corporate booking enquiry has been submitted\./);
  assert.match(local.message,/Dietary requirements: Vegan: 2, Other: 1, No onions/);
  assert.match(local.message,/Bar tab: R500 pp\nAdd-ons: VIP Bar\nNotes: Step-free access/);
  assert.match(local.message,/Preferred: 2099-01-09\nAlternative: 2099-02-15/);
  assert.match(local.message,/Occasion: Autumn awards/);
  assert.doesNotMatch(local.message,/https?:|Your tickets|R550/);
  const joburg=JSON.parse(String(state(alt.ref).body));
  assert.equal(joburg.subject,'New Johannesburg Corporate enquiry · '+alt.ref);
  assert.match(joburg.message,/A new agent contact enquiry has been submitted/);
  assert.equal(staffNotices(copy.user).history[0].event,ref);
  assert.equal(staffNotices(foreign.user).history[0].event,alt.ref);
  for(const access of [owner,primary,copy]){
    const box=mailbox(access.user,{q:ref,topic,id:String(state(ref).outbox_id)},false);
    assert.deepEqual(box.body,local);
    assert.equal(mailbox(access.user,{q:ref,topic},true).count,0);
  }
  for(const access of [other,foreign])assert.equal(mailbox(access.user,{q:ref,topic},false).count,0);
  assert.equal(mailbox(person(actor).user,{q:ref},true).rows[0].topic,'corporate-acknowledgement');
  assert.equal(mailbox(person('local-box-office').user,{topic},true).count,0);
  assert.equal(mailbox(person(actor).user,{q:ref,topic},true).count,0);
  for(const table of ['bookings','receipts','tickets'])assert.equal(store.prepare('SELECT count(*) n FROM '+table).get()!.n,0);
});
test('venue mismatch, replaced account, revoked recipient and repeated processing cannot leak or reassign a staff notice',()=>{
  const mismatch=submit();
  store.prepare("UPDATE guest_orders SET enquiry=json_set(enquiry,'$.corporate.location','johannesburg') WHERE ref=?").run(mismatch.ref);
  assert.throws(()=>renderGuestMessage(mismatch.ref,'corporate-staff'),/location/);
  dispatch();
  assert.equal(state(mismatch.ref).state,'failed');
  assert.equal(state(mismatch.ref).body,null);
  assert.deepEqual(copies(mismatch.ref),[]);
  const gone=submit();
  store.exec("UPDATE auth_accounts SET version=version+1 WHERE id='lead';UPDATE staff_grants SET account_version=2 WHERE actor='lead'");
  dispatch();
  assert.equal(state(gone.ref).state,'suppressed');
  assert.deepEqual(copies(gone.ref),[]);
  assert.equal(staffNotices(primary.user).history.length,0);
  assert.equal(mailbox(primary.user,{topic},false).count,0);
  assert.equal(staffNotices(copy.user).history.length,1);
  const next=submit();
  saveNotice(owner,{...route,revision:1,recipients:[{...to,version:2}]});
  dispatch();
  assert.deepEqual(copies(next.ref),[]);
  const pending=submit();
  store.exec("UPDATE auth_accounts SET enabled=0 WHERE id='lead'");
  dispatch();
  assert.deepEqual(copies(pending.ref),[]);
  assert.throws(()=>staffNotices(primary.user),{status:403});
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});
