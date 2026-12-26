import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {changeStaff} from '../lib/staff';
import {changeBookingLock,requiredHolder} from '../lib/booking-locks';
import {readFloor,saveFloor} from '../lib/floor-store';
import {editOf} from '../lib/floor-model';
import {zoneChoices} from '../lib/floor-zone';
import {manageFloor} from '../lib/floor-operations';
import {dailyManifest} from '../lib/manifest';
import {ownOrder,placeGuest,reserveGuest,reviewGuest,ticketPass} from '../lib/guest';
import {decideLocalCheckout} from '../lib/checkout';
import {amendGuests,type AmendmentPreview} from '../lib/amend';
import type {GuestDraft} from '../lib/guest-types';
import {processAdmission} from '../lib/admission';
import {performanceById} from '../lib/availability';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const access=(id:string)=>({user:{id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=access('owner'),manager=access('manager'),other=access('other'),floor=access('floor'),office=access('office');
for(const {user} of [owner,manager,other,floor,office]){
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(user.id,user.name,user.role);
  if(user.role!=='owner')changeStaff(owner,{target:user.id,version:1,revision:0,
    role:user.id==='floor'?'floor-manager':user.id==='office'?'box-office-staff':'venue-manager',
    venues:[user.id==='other'?'johannesburg':'cape-town']});
}
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','now',?)").run(JSON.stringify(config));
const gc='golden-circle',mr='middle-ring';
const pricing=(price:number)=>JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{[gc]:1250,[mr]:price}});
function fixture(show:number,assigned=false,price=1050){
  store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,?,'{}','{}')").run(show,'2099-02-0'+show,pricing(price));
  for(const [zone,code,max] of [[gc,'401',6],[mr,'200',4]] as const)
    store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,?,?,?,'available',1,1,0)")
      .run(show,code,zone,max);
  const draft:GuestDraft={kind:'booking',showId:show,venue:'cape-town',zone:gc,guests:4,first:'Pat',last:'Guest',
    email:'someone@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',
    requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const {ref,tickets}=placeGuest('guest',draft,randomUUID(),reviewGuest(draft).version,true);
  const original=readFloor(manager.user,show),party=original.parties[0].id;
  if(assigned)saveFloor(manager.user,{show,revision:original.revision,key:randomUUID(),
    edits:[{...editOf(original.units.find(t=>t.code==='401')!),assignment:party}]});
  const editor=randomUUID();
  const lockId=changeBookingLock(manager,{ref,action:'acquire',editor}).lock!.id;
  const holder=requiredHolder(editor,lockId);
  const page=()=>readFloor(manager.user,show);
  const terms=()=>[store.prepare(`SELECT guests,total,paid,balance,payment,subtotal,discount,gratuity,addons,details FROM bookings WHERE id=?`).get(party),
    store.prepare('SELECT * FROM receipts WHERE booking_id=?').all(party),store.prepare('SELECT * FROM tickets WHERE booking_id=?').all(party)];
  const select=()=>({show,revision:page().revision,party,editor,lockId});
  function review(){
    const selected=select();
    const data=zoneChoices(manager,selected);
    const choice=data.targets[0];
    assert.ok(choice);
    const input={show,revision:selected.revision,key:randomUUID(),action:'move-zone' as const,party,target:choice.id,
      decision:choice.decision,snapshot:choice.snapshot,confirm:true as const};
    return {data,choice,input};
  }
  return {draft,ref,tickets,terms,party,page,select,review,holder,release:()=>changeBookingLock(manager,{ref,action:'release',editor,lockId})};
}

test('whole Standard move preserves paid value, original ticket proof, guest view and a single floor claim in both directions',()=>{
  const show=1,f=fixture(show,true),before=f.terms(),offers=()=>performanceById(show)!.offers;
  const previous=offers();
  const code=ticketPass('guest',f.ref,f.tickets[0].id).code!;
  const {choice,input}=f.review();
  assert.equal(choice.decision,'retain-price');
  assert.equal(choice.difference,-80000);
  assert.match(choice.confirmation,/No change/);
  const saved=manageFloor(manager.user,input,manager.check,f.holder);
  assert.equal(saved.parties[0].zone,mr);
  assert.deepEqual(saved.parties[0].claims,['200']);
  assert.equal(saved.units.find(t=>t.code==='401')!.status,'available');
  assert.deepEqual(manageFloor(manager.user,input,manager.check,f.holder),saved);
  assert.deepEqual(f.terms(),before);
  assert.equal(ownOrder('guest',f.ref).section,'Middle Ring');
  assert.equal(ticketPass('guest',f.ref,f.tickets[0].id).code,code);
  assert.equal(processAdmission(owner,{action:'inspect',show,entry:code}).record.zone,'Middle Ring');
  assert.equal(dailyManifest(owner.user,show)!.rows[0].area,'Middle Ring');
  assert.equal(offers().find(o=>o.zone===mr)!.remaining,previous.find(o=>o.zone===mr)!.remaining-4);
  const back=f.review();
  assert.equal(back.choice.decision,'same-price');
  const moved=manageFloor(manager.user,back.input,manager.check,f.holder);
  assert.deepEqual(moved.parties[0].claims,['401']);
  assert.deepEqual(f.terms(),before);
  assert.deepEqual(offers(),previous);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE actor='manager' AND action='booking.zone-change' AND target=?").get(f.ref)?.n,2);
});

test('zone choice is bound to holder, target, available inventory, original terms and quoted price; failure rolls back',()=>{
  const show=2,f=fixture(show,false,1450),before=f.terms(),original=f.page();
  const {choice,input}=f.review();
  assert.equal(choice.decision,'comp-upgrade');
  assert.equal(choice.difference,80000);
  const save=(change=input)=>manageFloor(manager.user,change,manager.check,f.holder);
  for(const user of [other,floor,office]){
    assert.throws(()=>zoneChoices(user,f.select()),{status:403});
    assert.throws(()=>manageFloor(user.user,input,user.check,f.holder),{status:403});
  }
  assert.throws(()=>manageFloor(owner.user,input,owner.check,f.holder),{status:409});
  assert.throws(()=>save({...input,decision:'retain-price'}),{status:409});
  assert.throws(()=>save({...input,snapshot:'wrong'}),{status:409});
  assert.throws(()=>save({...input,target:original.units.find(t=>t.zone===gc)!.id}),{status:409});
  const modify=store.prepare('UPDATE shows SET pricing=? WHERE id=?');
  modify.run(pricing(1300),show);
  assert.throws(()=>save(),{status:409});
  modify.run(pricing(1450),show);
  const block=store.prepare('UPDATE tables SET status=? WHERE id=?');
  block.run('disabled',input.target);
  assert.throws(()=>save(),{status:409});
  block.run('available',input.target);
  let n=0;
  assert.throws(()=>manageFloor(manager.user,input,()=>{if(++n===2)throw new Error('expired');},f.holder),/expired/);
  assert.deepEqual(f.page(),original);
  assert.deepEqual(f.terms(),before);
  assert.equal(ownOrder('guest',f.ref).section,'Golden Circle');
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.zone-change'").get(f.ref)?.n,0);
  assert.equal(save().parties[0].zone,mr);
  assert.deepEqual(f.terms(),before);
  f.release();
  assert.throws(()=>save(),{status:409});
});

test('live competing guest holds stale the quote; an approved move retains the original contractual basis for later guest changes',()=>{
  const show=3,f=fixture(show),previous=f.review();
  const key=randomUUID(),draft:GuestDraft={...f.draft,zone:mr};
  reserveGuest('neighbour',draft,key,reviewGuest(draft).version,true);
  assert.throws(()=>manageFloor(manager.user,previous.input,manager.check,f.holder),{status:409});
  assert.equal(f.page().parties.find(p=>p.id===f.party)?.zone,gc);
  decideLocalCheckout('neighbour',key,'cancelled');
  const changed=manageFloor(manager.user,f.review().input,manager.check,f.holder);
  assert.equal(changed.parties.find(p=>p.id===f.party)?.zone,mr);
  f.release();
  const editor=randomUUID(),ref=f.ref;
  const lease=changeBookingLock(owner,{ref,action:'acquire',editor}).lock!;
  const review={action:'preview',editor,lockId:lease.id,ref,guests:3,previous:4,disposition:'outstanding-balance'};
  const preview=amendGuests(owner,review) as AmendmentPreview;
  assert.equal(preview.total,375000);
  amendGuests(owner,{...review,action:'save',reason:'Fictional adjustment',request:randomUUID(),revision:preview.revision});
  const moved=ownOrder('guest',ref);
  assert.equal(moved.section,'Middle Ring');
  assert.equal(moved.total,375000);
  assert.equal(moved.tickets.length,3);
  assert.equal(f.page().parties.find(p=>p.id===f.party)?.zoneReview,undefined);
});

test('unverified ledger components and ticket use invalidate an in-progress move',()=>{
  const show=4,f=fixture(show,true),review=f.review();
  const save=()=>manageFloor(manager.user,review.input,manager.check,f.holder);
  store.prepare('UPDATE bookings SET subtotal=subtotal-1 WHERE id=?').run(f.party);
  assert.throws(save,{status:409});
  store.prepare('UPDATE bookings SET subtotal=subtotal+1 WHERE id=?').run(f.party);
  const scan={show,entry:f.ref,action:'inspect'};
  const {record}=processAdmission(owner,scan);
  processAdmission(owner,{...scan,action:'admit',version:record.version,request:randomUUID(),selection:f.tickets[0].id});
  assert.throws(save,{status:409});
  const p=f.page().parties.find(p=>p.id===f.party)!;
  assert.deepEqual(p.claims,['401']);
  assert.equal(p.zone,gc);
});
