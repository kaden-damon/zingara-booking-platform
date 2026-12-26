import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {AuthError,installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {floorDetails} from '../lib/floor-details';
import {readFloor} from '../lib/floor-store';
import {ownOrder,placeGuest,renameTicket,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {readBookingContact,saveBookingContact} from '../lib/register-edits';
import {staffList} from '../lib/staff';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings.johannesburg,{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES ('zingara-2-local','now',?)").run(JSON.stringify(config));
installAuth(store);
store.exec(`INSERT INTO shows VALUES(1,'cape-town','2099-01-02','18:00','active',0,'{}','{}','{}'),
  (2,'johannesburg','2099-01-03','17:00','active',0,'{}','{}','{}');
  INSERT INTO customers VALUES(1,'Original purchaser',NULL);
  INSERT INTO bookings(id,ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,addons,imported,details)
    VALUES(1,'ZNG-IMPORT',1,1,'corporate-direct',4,'confirmed','fully_paid','middle-ring',100000,100000,0,50000,1,'{"corporate":true}'),
      (2,'ZNG-SECOND',1,1,'online',2,'pending_payment','pending_payment','middle-ring',100000,0,100000,0,1,'{}');
  INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES ('staff','Staff','reviewer','local','unused','paired');`);
const owner={user:{id:'owner',name:'Owner',role:'owner'} as const,check(){},checkFresh(){}};
const staff={...owner,user:{id:'staff',name:'Staff',role:'reviewer'} as const};
staffList(owner.user);
store.prepare("INSERT INTO staff_grants VALUES('staff',1,'venue-manager','[\"cape-town\"]',1)").run();
const grant=(role:string)=>store.prepare("UPDATE staff_grants SET role=? WHERE actor='staff'").run(role);
const select=(ref:string)=>{
  const row=store.prepare('SELECT show_id,id FROM bookings WHERE ref=?').get(ref)!;
  const {revision}=readFloor(owner.user,Number(row.show_id));
  return new URLSearchParams({show:String(row.show_id),party:String(row.id),reference:ref,revision:String(revision)});
};
const book=(attending:string)=>{
  const draft:GuestDraft={kind:'booking',venue:'johannesburg',showId:2,guests:3,zone:'golden-circle',
    email:'buyer@example.invalid',phone:'+27 82 123 4567',first:'Original',last:'Booker',company:'',
    requests:'Wheelchair access. Is vegan available?',attending,callback:false,meals:{'dietary-kosher':2},
    ageVersion:ageRestrictionPolicy.version,consent:true};
  return placeGuest('booker',draft,randomUUID(),reviewGuest(draft).version,true);
};
const update=(ref:string,changes:Record<string,string>)=>{
  const current=readBookingContact(owner.user,ref);
  saveBookingContact(owner.user,{...current,values:{...current.values,...changes},request:randomUUID()},owner.check);
};

test('saved meal quantities stay distinct from requests, booking notes and financial evidence',()=>{
  const order=book('Avery Guest');
  const params=select(order.ref);
  const original=floorDetails(owner,params);
  assert.deepEqual(original,{
    show:2,revision:Number(params.get('revision')),party:Number(params.get('party')),reference:order.ref,
    bookingStatus:'Confirmed',paymentStatus:'Deposit paid',attending:'Avery Guest',
    meals:[{name:'Kosher',quantity:2}],requests:'Wheelchair access. Is vegan available?',notes:'',dietary:'',imported:false,
  });
  assert.throws(()=>floorDetails(staff,params),{status:403});
  update(order.ref,{notes:'Dietary: No peanuts\nAisle seat',requests:'Please call before the show'});
  store.exec('PRAGMA query_only=ON');
  try{
    assert.deepEqual(floorDetails(owner,params),{...original,dietary:'No peanuts',notes:'Aisle seat',requests:'Please call before the show'});
  }finally{store.exec('PRAGMA query_only=OFF')}
});

test('only a named ticket can supplement a missing attendee, never an automatic purchaser label',()=>{
  const order=book('');
  const params=select(order.ref);
  assert.equal(floorDetails(owner,params).attending,'');
  const ticket=order.tickets[1];
  renameTicket('booker',order.ref,ticket.id,ticket.revision,'Other Guest');
  assert.equal(floorDetails(owner,params).attending,'Other Guest');
  update(order.ref,{attending:'Explicit Guest'});
  assert.equal(floorDetails(owner,params).attending,'Explicit Guest');
});

test('saving an unchanged purchaser label or only a contact never asserts attendance',()=>{
  const {ref,tickets}=book('');
  const params=select(ref),lead=tickets[0];
  const save=(revision:number,email='')=>renameTicket('booker',ref,lead.id,revision,lead.name,undefined,{email,mobile:''}).tickets[0];
  const events=()=>store.prepare("SELECT action FROM events WHERE target=? AND action LIKE 'ticket.%' ORDER BY id")
    .all(ref).map(e=>e.action);
  assert.equal(lead.name,'Original Booker');
  assert.deepEqual(save(lead.revision),lead);
  assert.deepEqual(events(),[]);
  assert.equal(floorDetails(owner,params).attending,'');
  const email='contact@example.invalid';
  const corrected=save(lead.revision,email);
  assert.equal(corrected.revision,lead.revision+1);
  assert.deepEqual(save(lead.revision,email),corrected);
  assert.deepEqual(save(corrected.revision,email.toUpperCase()),corrected);
  assert.throws(()=>save(lead.revision,'other@example.invalid'),{status:409});
  assert.deepEqual(events(),['ticket.contact-edited']);
  assert.equal(floorDetails(owner,params).attending,'');
  update(ref,{name:'Corrected Booker'});
  const refreshed=ownOrder('booker',ref).tickets[0];
  assert.equal(refreshed.name,'Corrected Booker');
  assert.equal(refreshed.email,email);
  assert.equal(floorDetails(owner,params).attending,'');
  assert.throws(()=>renameTicket('booker',ref,lead.id,lead.revision,refreshed.name),{status:409});
  renameTicket('booker',ref,lead.id,refreshed.revision,'Confirmed Attendee');
  assert.equal(floorDetails(owner,params).attending,'Confirmed Attendee');
  assert.deepEqual(events(),['ticket.contact-edited','ticket.name-edited']);
});

test('imported corrections stay booking-specific and no order is inferred from money or text',()=>{
  const params=select('ZNG-IMPORT');
  assert.equal(floorDetails(staff,params).meals,null);
  update('ZNG-IMPORT',{attending:'Guest 1',requests:'Kosher × 2',notes:'Dietary: Gluten free'});
  const draft=floorDetails(staff,params);
  assert.equal(draft.attending,'');
  assert.equal(draft.requests,'Kosher × 2');
  assert.equal(draft.dietary,'Gluten free');
  assert.equal(draft.meals,null);
  update('ZNG-IMPORT',{attending:'Lee Guest'});
  assert.equal(floorDetails(staff,params).attending,'Lee Guest');
  const second=floorDetails(staff,select('ZNG-SECOND'));
  assert.equal(second.bookingStatus,'Pending payment');
  assert.equal(second.attending,'');
  assert.equal(second.requests,'');
  assert.equal(second.dietary,'');
  assert.equal(second.meals,null);
});

test('floor-only, bookings-only, revoked staff and an expired session cannot read details',()=>{
  const params=select('ZNG-IMPORT');
  try{
    for(const role of ['floor-manager','box-office-manager','']){
      grant(role);
      assert.throws(()=>floorDetails(staff,params),{status:403});
    }
    grant('floor-manager');
    assert.deepEqual(readFloor(staff.user,1).parties,[]);
    grant('venue-manager');
    store.exec("UPDATE auth_accounts SET enabled=0 WHERE id='staff'");
    assert.throws(()=>floorDetails(staff,params),{status:403});
    let checks=0;
    assert.throws(()=>floorDetails({...owner,check(){if(++checks===2)throw new AuthError(401)}},params),{status:401});
    assert.equal(checks,2);
    assert.equal(store.isTransaction,false);
  }finally{
    store.exec("UPDATE auth_accounts SET enabled=1 WHERE id='staff'");
    grant('venue-manager');
  }
});

test('selection binds show, revision, party, reference, live booking and performance state',()=>{
  const params=select('ZNG-IMPORT');
  for(const [key,value,status] of [['show','2',409],['revision','9',409],['party','2',409],['reference','ZNG-SECOND',409],
    ['show','01',400],['revision','-1',400],['party','0',400],['party','9007199254740993',400],['reference','',400]] as const){
    const invalid=new URLSearchParams(params);
    invalid.set(key,value);
    assert.throws(()=>floorDetails(owner,invalid),{status});
  }
  assert.throws(()=>floorDetails(owner,new URLSearchParams(params+'&show=1')),{status:400});
  try{
    store.exec('UPDATE bookings SET archived=1 WHERE id=1');
    assert.throws(()=>floorDetails(owner,params),{status:409});
    store.exec("UPDATE bookings SET archived=0,status='cancelled' WHERE id=1");
    assert.throws(()=>floorDetails(owner,params),{status:409});
    store.exec("UPDATE bookings SET status='confirmed',show_id=2 WHERE id=1");
    assert.throws(()=>floorDetails(staff,params),{status:409});
    store.exec("UPDATE bookings SET show_id=1 WHERE id=1;UPDATE shows SET status='venue_closure' WHERE id=1");
    assert.throws(()=>floorDetails(staff,params),{status:404});
  }finally{
    store.exec("UPDATE bookings SET archived=0,status='confirmed',show_id=1 WHERE id=1;UPDATE shows SET status='active' WHERE id=1");
  }
});
