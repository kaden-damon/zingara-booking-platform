import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {audit,db} from '../lib/db';
import {placeGuest,reviewGuest,ownOrder,renameTicket} from '../lib/guest';
import {bookingActivity,filtersFromParams,lookup,register,registerAddonOptions,registerQuery,selectedAddons} from '../lib/register';
import {report,reportFilters,exportRows,exportParameters} from '../lib/reports';
import {bookingGuestSql,bookingNameSql,installBookingEdits,readBookingContact,saveBookingContact} from '../lib/register-edits';
import type {BookingContact} from '../lib/register-fields';
import type {GuestDraft} from '../lib/guest-types';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES ('zingara-2-local','now',?)").run(JSON.stringify(config));
store.exec(`INSERT INTO shows VALUES(1,'cape-town','2099-01-02','18:00','active',0,'{}','{}','{}'),
  (2,'johannesburg','2099-01-03','17:00','active',0,'{}','{}','{}');
  INSERT INTO customers VALUES(1,'Shared Original',null);
  INSERT INTO bookings (id,ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,archived,imported,details,created)
    VALUES(1,'ZNG-IMPORT',1,1,'corporate-direct',4,'confirmed','comp_vip','middle-ring',0,0,0,0,1,'{"origin":"corporate","corporate":true}','2026-12-01'),
      (2,'ZNG-SECOND',2,1,'online',2,'confirmed','deposit_paid','middle-ring',215000,110000,105000,0,1,'{"origin":"data_import"}','2026-12-02'),
      (3,'ZNG-HIDDEN',1,1,'online',3,'cancelled','cancelled','middle-ring',0,0,0,1,1,'{}','2026-12-02');
  INSERT INTO tables(id,show_id,code,zone,status,physical,configured,override) VALUES
    (1,1,'400','middle-ring','booked',1,1,0),(2,1,'401','middle-ring','available',1,1,0);`);
const owner={id:'owner',name:'Owner',role:'owner'} as const;
const reviewer={id:'guest',name:'Guest',role:'reviewer'} as const;
const check=()=>{};
const read=(ref:string)=>readBookingContact(owner,ref);
const edit=(ref:string,changes:Partial<BookingContact>)=>{
  const current=read(ref);
  return {...current,request:randomUUID(),values:{...current.values,...changes}};
};
const save=(change:ReturnType<typeof edit>)=>saveBookingContact(owner,change,check);
const make=()=>{
  const draft:GuestDraft={kind:'booking',venue:'johannesburg',showId:2,guests:3,zone:'golden-circle',
    email:'guest@example.invalid',phone:'+27 82 123 4567',first:'Original',last:'Booker',company:'',
    requests:'Aisle',attending:'Guest One',callback:false,meals:{'dietary-kosher':1},
    ageVersion:ageRestrictionPolicy.version,consent:true};
  return placeGuest('booker',draft,randomUUID(),reviewGuest(draft).version,true);
};
const observed=(ref:string)=>store.prepare(`SELECT ${bookingNameSql()} purchaser,${bookingGuestSql()} guest
  FROM bookings b JOIN customers c ON c.id=b.customer_id WHERE b.ref=?`).get(ref);

test('archived, reviewer, unavailable and forged operations cannot change the ledger',()=>{
  const cmd=edit('ZNG-IMPORT',{notes:'Access ramp'});
  assert.throws(()=>readBookingContact(reviewer,cmd.ref),{status:403});
  assert.throws(()=>saveBookingContact(reviewer,cmd,check),{status:403});
  assert.throws(()=>save(edit('ZNG-HIDDEN',{notes:'Blocked'})),{status:409});
  assert.throws(()=>save({...cmd,ref:'ZNG-NONE'}),{status:404});
  for(const data of [null,{},[],{...cmd,actor:'another'},{...cmd,request:'bad'},
    {...cmd,values:{...cmd.values,total:0}},{...cmd,values:{...cmd.values,name:null}},
    edit(cmd.ref,{email:'invalid'}),edit(cmd.ref,{phone:'99'}),
    edit(cmd.ref,{attending:'a'.repeat(121)}),edit(cmd.ref,{attending:'Bad\nName'}),
    edit(cmd.ref,{notes:'x'.repeat(2001)}),edit(cmd.ref,{requests:'hidden\x00text'})]){
    assert.throws(()=>saveBookingContact(owner,data,check),{status:400});
  }
  assert.equal(store.prepare('SELECT count(*) n FROM events').get()?.n,0);
  assert.equal(store.prepare("SELECT 1 FROM sqlite_schema WHERE name='booking_edits'").get(),undefined);
});

test('scoped imported edits leave snapshots, shared identities and money untouched',()=>{
  const ref='ZNG-IMPORT';
  const before=store.prepare('SELECT * FROM bookings ORDER BY id').all();
  const customers=store.prepare('SELECT * FROM customers').all();
  assert.equal(observed(ref)?.guest,'Shared Original');
  const cmd=edit(ref,{name:'Amended Contact',phone:'082 123 4567',email:'BOOKER@example.invalid',attending:'New Attendee',
    requests:'Vegetarian meal',notes:'Use the side entrance'});
  const after=save(cmd);
  assert.equal(after.values.phone,'+27821234567');
  assert.equal(after.values.email,'booker@example.invalid');
  assert.notEqual(after.revision,cmd.revision);
  assert.equal(observed(ref)?.purchaser,'Amended Contact');
  assert.equal(observed(ref)?.guest,'New Attendee');
  assert.equal(lookup(ref)?.booking.name,'Amended Contact');
  assert.equal(lookup('ZNG-SECOND')?.booking.name,'Shared Original');
  for(const q of ['Amended Contact','New Attendee','booker@example.invalid','+27821234567']){
    const filter={q,source:'corporate_conversion',status:'confirmed',venue:'cape-town'};
    assert.deepEqual(register(filter).rows.map(b=>b.ref),[ref]);
    const query=registerQuery(filter);
    const all=store.prepare('SELECT '+query.fields+query.source).all(...query.parameters);
    assert.equal(all.length,1);
    assert.equal(all[0].name,'Amended Contact');
  }
  assert.deepEqual(register({q:'Shared Original'}).rows.map(r=>r.ref),['ZNG-SECOND']);
  assert.deepEqual(store.prepare('SELECT * FROM bookings ORDER BY id').all(),before);
  assert.deepEqual(store.prepare('SELECT * FROM customers').all(),customers);
  const history=bookingActivity(owner,ref)!;
  assert.equal(history.service.requests,'Vegetarian meal');
  assert.equal(history.service.attending,'New Attendee');
  assert.equal(history.activity[0].actor,owner.id);
  assert.deepEqual(history.activity[0].changes[0],{key:'name',before:'Shared Original',after:'Amended Contact'});
  assert.doesNotMatch(JSON.stringify(store.prepare('SELECT * FROM events').all()),/Attendee|Vegetarian|side entrance|example.invalid/);
  assert.throws(()=>store.exec("UPDATE booking_edits SET current='{}'"),/cannot be changed/);
  assert.throws(()=>store.exec('DELETE FROM booking_edits'),/cannot be deleted/);
});

test('retries are idempotent and distinguish a later save, request-key substitution and actor change',()=>{
  const ref='ZNG-SECOND';
  const cmd=edit(ref,{notes:'Entry one'}),other=edit(ref,{requests:'No nuts'});
  const after=save(cmd);
  assert.deepEqual(save(cmd),after);
  assert.throws(()=>save({...cmd,values:{...cmd.values,notes:'Substitution'}}),{status:409});
  assert.throws(()=>saveBookingContact({...owner,id:'other'},cmd,check),{status:409});
  assert.throws(()=>save(other),{status:409,latest:after});
  assert.equal(bookingActivity(owner,ref)?.activity.length,1);
  assert.deepEqual(save(edit(ref,{})),after);
  assert.equal(bookingActivity(owner,ref)?.activity.length,1);
  const next=save(edit(ref,{requests:'No nuts'}));
  assert.throws(()=>save(cmd),{status:409,latest:next});
  assert.equal(read(ref).values.notes,'Entry one');
  assert.equal(read(ref).values.requests,'No nuts');
});

test('native order carries service and contact changes across reads while preserving meals and explicit ticket names',()=>{
  const order=make(),ref=order.ref;
  const money=()=>store.prepare(`SELECT subtotal,total,paid,balance,addons,gratuity,discount,guests,customer_id,
    json_extract(details,'$.addons') meals,json_extract(details,'$.pricingProvenance') pricing,
    json_extract(details,'$.termsAcceptedAt') terms FROM bookings WHERE ref=?`).get(ref);
  const before=money();
  const receipts=store.prepare('SELECT * FROM receipts').all(),messages=store.prepare('SELECT * FROM outbox').all();
  const [first,second]=order.tickets;
  renameTicket('booker',ref,second.id,second.revision,'Other Guest');
  save(edit(ref,{attending:'Rae Buyer',requests:'Window',email:'new-contact@example.invalid'}));
  assert.equal(ownOrder('booker',ref).tickets[0].name,'Rae Buyer');
  assert.throws(()=>renameTicket('booker',ref,first.id,first.revision,'Stale'),{status:409});
  const current=ownOrder('booker',ref).tickets[0];
  renameTicket('booker',ref,first.id,current.revision,'Rae Buyer');
  save(edit(ref,{attending:'',name:'Corrected Booker'}));
  const next=ownOrder('booker',ref);
  assert.equal(next.tickets[0].name,'Rae Buyer');
  assert.equal(next.tickets[1].name,'Other Guest');
  assert.deepEqual(next.tickets.map(t=>t.id),order.tickets.map(t=>t.id));
  assert.equal(observed(ref)?.guest,'Corrected Booker');
  assert.equal(bookingActivity(owner,ref)?.service.meals[0].quantity,1);
  assert.equal(bookingActivity(owner,ref)?.service.requests,'Window');
  assert.equal(store.prepare("SELECT json_extract(details,'$.customer.email') email FROM bookings WHERE ref=?").get(ref)?.email,'new-contact@example.invalid');
  assert.deepEqual(money(),before);
  assert.deepEqual(store.prepare('SELECT * FROM receipts').all(),receipts);
  assert.deepEqual(store.prepare('SELECT * FROM outbox').all(),messages);
  assert.throws(()=>ownOrder('owner',ref),{status:404});
});

test('a lead guest can update their attendee identity without an earlier retry restoring the old name',()=>{
  const order=make(),ref=order.ref;
  const cmd=edit(ref,{attending:'First Attendee'});
  save(cmd);
  const stale=edit(ref,{notes:'Do not overwrite the guest'});
  const first=ownOrder('booker',ref).tickets[0];
  const revised=renameTicket('booker',ref,first.id,first.revision,'Revised Attendee');
  const latest=read(ref);
  assert.equal(latest.values.attending,'Revised Attendee');
  assert.equal(observed(ref)?.guest,'Revised Attendee');
  assert.equal(observed(ref)?.purchaser,'Original Booker');
  assert.equal(bookingActivity(owner,ref)?.service.attending,'Revised Attendee');
  assert.throws(()=>save(cmd),{status:409,latest});
  assert.throws(()=>save(stale),{status:409,latest});
  renameTicket('booker',ref,first.id,revised.tickets[0].revision,'Revised Attendee',check,{email:'attendee@example.invalid'});
  assert.equal(bookingActivity(owner,ref)?.activity[0].action,'ticket.contact-edited');
  save(edit(ref,{notes:'Arrival confirmed'}));
  assert.equal(ownOrder('booker',ref).tickets[0].email,'attendee@example.invalid');
  assert.equal(read(ref).values.email,'guest@example.invalid');
});

test('late audit error or session revocation rolls back contact, ticket and activity together',()=>{
  const order=make(),ref=order.ref;
  const before=read(ref),activity=bookingActivity(owner,ref);
  const cmd=edit(ref,{attending:'Must roll back'});
  const unchanged=()=>{
    assert.equal(store.isTransaction,false);
    assert.deepEqual(read(ref),before);
    assert.deepEqual(ownOrder('booker',ref).tickets,order.tickets);
    assert.deepEqual(bookingActivity(owner,ref),activity);
  };
  let count=0;
  assert.throws(()=>saveBookingContact(owner,cmd,()=>{if(++count===2)throw new Error('expired')}),/expired/);
  unchanged();
  store.exec("CREATE TRIGGER fail_history BEFORE INSERT ON booking_edits BEGIN SELECT RAISE(ABORT,'history unavailable'); END");
  try{assert.throws(()=>save(cmd),/history unavailable/)}finally{store.exec('DROP TRIGGER fail_history')}
  unchanged();
  store.prepare("UPDATE bookings SET paid=paid+1,balance=balance-1 WHERE ref=?").run(ref);
  assert.throws(()=>save(cmd),{status:409});
  assert.notEqual(read(ref).revision,before.revision);
});

test('positive add-ons match names, IDs and old catalogue aliases once across register, report and export',()=>{
  const order=make();
  const filter=filtersFromParams({q:order.ref,addon:['Kosher','Strictly Halaal','Kosher']});
  assert.deepEqual(selectedAddons(filter.addons),['kosher','strictly halaal']);
  const roundTrip=reportFilters(Object.fromEntries(new URLSearchParams(filter)));
  assert.deepEqual(roundTrip,filter);
  const verify=()=>{
    assert.equal(register(filter).total,1);
    assert.equal(report(owner,roundTrip,'performance').sum.count,1);
    assert.equal(exportRows(owner,exportParameters({filters:roundTrip,format:'csv'}).filters).length,1);
  };
  verify();
  const set=store.prepare("UPDATE bookings SET details=json_set(details,'$.addons',json(?)) WHERE ref=?");
  set.run(JSON.stringify([{id:'other',name:'  KoSher    Meals ',quantity:1},
    {id:'dietary-strictly-halaal',name:'Unlisted meal',quantity:1},
    {id:'private',name:'Custom service',quantity:2}]),order.ref);
  verify();
  assert.ok(registerAddonOptions().some(choice=>choice.label==='Custom service'));
  for(const addon of ['custom service','kosher','strictly halaal']){
    assert.equal(register(filtersFromParams({q:order.ref,addon})).total,1);
  }
  set.run(JSON.stringify([{id:'dietary-kosher',name:'Kosher',quantity:0}]),order.ref);
  assert.equal(register(filter).total,0);
  assert.equal(register(filtersFromParams({addon:'Kosher',q:'ZNG-IMPORT'})).total,0);
  for(const addons of ['bad json','null','[42]',JSON.stringify(['x'.repeat(201)])]){
    assert.equal(register(filtersFromParams({addons})).total,0);
  }
  assert.deepEqual(filtersFromParams({addons:'[]'}),{});
});

test('date boundaries, status, venue, sales source and report scope share one parameterised query',()=>{
  const order=make();
  store.prepare("UPDATE bookings SET created='2026-12-04 22:00:00' WHERE ref=?").run(order.ref);
  const parsed=filtersFromParams({performanceFrom:'2099-01-03',performanceTo:'2099-01-03',createdFrom:'2026-12-05',
    createdTo:'2026-12-05',status:'confirmed',source:'customer_public',venue:'johannesburg',q:' '+order.ref+' ',rogue:'unknown'});
  assert.ok(!('rogue' in parsed));
  assert.deepEqual(register(parsed).rows.map(r=>r.ref),[order.ref]);
  assert.equal(register({...parsed,createdFrom:'2026-12-04',createdTo:'2026-12-04'}).total,0);
  assert.equal(register({...parsed,performanceTo:'2099-01-02'}).total,0);
  assert.equal(register({...parsed,createdFrom:'not-a-day'}).total,0);
  assert.equal(register({...parsed,source:'staff_internal'}).total,0);
  assert.equal(register({...parsed,status:'refunded'}).total,0);
  assert.equal(register({source:'data_import'}).rows[0].ref,'ZNG-SECOND');
  assert.equal(register({q:"' OR 1=1 --"}).total,0);
});

test('activity records assignments, moves, release, payment and balance without leaking other entries',()=>{
  installBookingEdits(store);
  const ref='ZNG-IMPORT';
  audit('owner','floor.saved','1',{bookings:[{id:1,table:1}]});
  audit('owner','floor.saved','1',{bookings:[{id:1,table:2,from:1}]});
  audit('owner','floor.saved','1',{bookings:[{id:1,table:2,released:true}]});
  audit('owner','booking.settled',ref,{paid:2000,fee:0,before:{balance:2000},after:{balance:0},note:'hidden'});
  const [payment,released,moved,assigned]=bookingActivity(owner,ref)!.activity;
  assert.deepEqual([payment.paid,payment.fee,payment.beforeBalance,payment.afterBalance],[2000,0,2000,0]);
  assert.equal(released.released,1);
  assert.equal(released.tableCode,'401');
  assert.deepEqual([moved.fromCode,moved.tableCode],['400','401']);
  assert.equal(assigned.tableCode,'400');
  assert.doesNotMatch(JSON.stringify(payment),/hidden|notes/);
});
