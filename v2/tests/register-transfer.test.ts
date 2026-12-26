import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {physicalTableDefinitions} from '@/lib/physicalTables';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {db,audit} from '../lib/db';
import {placeGuest,reviewGuest,ownOrder,ownOrders} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {transferBooking,transferOptions} from '../lib/register-transfer';
import {bookingActivity,lookup,register} from '../lib/register';
import {readFloor,saveFloor} from '../lib/floor-store';
import {editOf,seatFits} from '../lib/floor-model';
import {performanceById} from '../lib/availability';
import {changeRule,dispatch,installCommunications,mailbox,rules} from '../lib/communications';
import {attendanceFor,saveAttendance} from '../lib/attendance';
import {paymentRecord,recordEft} from '../lib/payments';
import {reminderDue} from '../lib/guest-copy';
import {readBookingContact,saveBookingContact} from '../lib/register-edits';
import {admissionCode,processAdmission} from '../lib/admission';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const owner={id:'owner',name:'Owner',role:'owner'} as const;
const access={user:owner,check:()=>{},checkFresh:()=>{}};
const reviewer={id:'guest',name:'Guest',role:'reviewer'} as const;
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','now',?)").run(JSON.stringify(config));
const show=store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30',?,?,?,'{}','{}')");
const stock=store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,?,?,?,'available',1,1,0)");
for(let id=1;id<=26;id++){
  const state:Record<number,string>={8:'inactive',9:'sold_out',10:'venue_closure',11:'archived',12:'special_event',13:'blackout',14:'blackout'};
  show.run(id,id%2?'cape-town':'johannesburg','2099-02-'+String(id).padStart(2,'0'),state[id]??'active',id===14?1:0,
    JSON.stringify({enabled:true,paymentPolicy:id===15||id===16?'full-payment-only':'standard',zonePrices:{'golden-circle':1250}}));
  for(const table of physicalTableDefinitions)stock.run(id,table.code,table.zoneId,table.defaultCapacity);
}
const submit=(showId:number,meals:Record<string,number>={})=>{
  const draft:GuestDraft={kind:'booking',venue:showId%2?'cape-town':'johannesburg',showId,guests:2,zone:'golden-circle',
    email:'transfer@example.invalid',phone:'+27821234567',first:'Booking',last:'Test',company:'',requests:'',
    attending:'',callback:false,meals,ageVersion:ageRestrictionPolicy.version,consent:true};
  return placeGuest('booker',draft,randomUUID(),reviewGuest(draft).version,true);
};
const command=(ref:string,destination:number)=>{
  const options=transferOptions(owner,ref);
  const show=options.shows.find(s=>s.id===destination);
  assert.ok(show);
  return {ref,destination,signature:show.signature,revision:options.revision,request:randomUUID()};
};
const attach=(ref:string)=>{
  const booking=lookup(ref)!.booking;
  const plan=readFloor(owner,booking.show_id);
  const party=plan.parties.find(p=>p.id===booking.id)!;
  const seat=plan.units.find(t=>seatFits(t,party))!;
  saveFloor(owner,{key:randomUUID(),show:plan.show,revision:plan.revision,edits:[{...editOf(seat),assignment:booking.id}]});
  return seat.code;
};
const remaining=(show:number)=>performanceById(show)!.offers.find(o=>o.zone==='golden-circle')!.remaining;
const money=(ref:string)=>store.prepare('SELECT customer_id,source,total,paid,balance,payment,details,guests FROM bookings WHERE ref=?').get(ref);

test('moving a seated order carries an exact table only, updates both calendars, drawer, guest history and tickets and preserves each cent',()=>{
  const order=submit(1),ref=order.ref;
  const code=attach(ref);
  const before=money(ref),receipts=lookup(ref)!.receipts;
  const passes=order.tickets.map(t=>admissionCode(t.id,1));
  assert.ok(passes.length===2&&passes.every(Boolean));
  const seats=[remaining(1),remaining(2)];
  const request=command(ref,2);
  assert.throws(()=>transferOptions(reviewer,ref),{status:403});
  assert.throws(()=>transferBooking({...access,user:reviewer},request),{status:403});
  const result=transferBooking(access,request);
  assert.equal(result.table,code);
  assert.equal(transferBooking(access,request).replay,true);
  assert.throws(()=>transferBooking(access,{...request,destination:3}),{status:409});
  assert.equal(lookup(ref)!.booking.show_id,2);
  assert.ok(order.tickets.every(t=>!admissionCode(t.id,1)));
  assert.ok(order.tickets.every((t,i)=>admissionCode(t.id,2)===passes[i]));
  assert.deepEqual(money(ref),before);
  assert.deepEqual(lookup(ref)!.receipts,receipts);
  assert.deepEqual(ownOrder('booker',ref).tickets,order.tickets);
  assert.equal(ownOrders('booker')[0].summary.showId,2);
  assert.equal(ownOrder('booker',ref).venue,'johannesburg');
  assert.deepEqual([remaining(1),remaining(2)],[seats[0]+2,seats[1]-2]);
  assert.equal(readFloor(owner,1).parties.find(p=>p.ref===ref),undefined);
  assert.equal(readFloor(owner,2).parties.find(p=>p.ref===ref)?.claims?.[0],code);
  const history=bookingActivity(owner,ref)!.activity;
  assert.equal(history.filter(e=>e.transfer).length,1);
  assert.equal(history[0].transfer?.before.venue,'cape-town');
  assert.equal(history[0].transfer?.after.venue,'johannesburg');
  assert.equal(history.filter(e=>e.action==='floor.saved').length,3);
  assert.equal(history.filter(e=>e.released).length,1);
});

test('an occupied exact match goes to the queue without taking another table or disturbing the incumbent',()=>{
  const first=submit(3),other=submit(4);
  assert.equal(attach(first.ref),attach(other.ref));
  const saved=lookup(other.ref)!.tables;
  const before=command(first.ref,4);
  assert.equal(transferBooking(access,before).table,null);
  assert.deepEqual(lookup(other.ref)!.tables,saved);
  assert.deepEqual(lookup(first.ref)!.tables,[]);
  assert.ok(readFloor(owner,4).parties.find(p=>p.ref===first.ref)?.eligible);
  transferBooking(access,command(first.ref,5));
  assert.throws(()=>transferBooking(access,before),{status:409});
});

test('destination controls separate internal availability, buyout protection, payment and dietary eligibility',()=>{
  const regular=submit(6),full=submit(15),kosher=submit(6,{'dietary-kosher':1});
  const ids=transferOptions(owner,regular.ref).shows.map(s=>s.id);
  for(const allowed of [8,9,13])assert.ok(ids.includes(allowed));
  for(const blocked of [6,10,11,12,14,15,16])assert.ok(!ids.includes(blocked));
  assert.ok(!transferOptions(owner,kosher.ref).shows.some(s=>s.venue==='cape-town'));
  assert.equal(transferBooking(access,command(full.ref,16)).show,16);
  assert.equal(transferBooking(access,command(regular.ref,13)).show,13);
  const stale=command(regular.ref,8);
  store.exec("UPDATE shows SET status='archived' WHERE id=8");
  assert.throws(()=>transferBooking(access,stale),{status:409});
});

test('post-release capacity failures and late access revocation roll the full operation back',()=>{
  const order=submit(17),ref=order.ref;
  attach(ref);
  const before=lookup(ref),events=bookingActivity(owner,ref);
  const request=command(ref,18);
  store.exec(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance)
    VALUES('oversubscribed',18,1,'online',999,'confirmed','deposit_paid','golden-circle',100,20,80)`);
  assert.throws(()=>transferBooking(access,request),/insufficient seating/);
  assert.deepEqual(lookup(ref),before);
  assert.deepEqual(bookingActivity(owner,ref),events);
  assert.equal(ownOrders('booker')[0].summary.showId,17);
  store.exec("UPDATE bookings SET status='cancelled' WHERE ref='oversubscribed'");
  let checks=0;
  assert.throws(()=>transferBooking({...access,checkFresh(){throw Error('sign in again')}},request),/sign in again/);
  assert.throws(()=>transferBooking({...access,checkFresh:()=>{if(++checks===2)throw Error('revoked')}},request),/revoked/);
  assert.deepEqual(lookup(ref),before);
  assert.deepEqual(bookingActivity(owner,ref),events);
  assert.equal(ownOrders('booker')[0].summary.showId,17);
  assert.ok(readFloor(owner,17).parties.find(p=>p.ref===ref)?.source);
  assert.ok(order.tickets.every(t=>admissionCode(t.id,17)&&!admissionCode(t.id,18)));
  assert.ok(!readFloor(owner,18).parties.some(p=>p.ref===ref));
});

test('stale table, ticket use, receipt evidence and pair quota rechecks fail closed',()=>{
  const order=submit(19),ref=order.ref;
  const stale=command(ref,20);
  attach(ref);
  assert.throws(()=>transferBooking(access,stale),{status:409});
  const fresh=command(ref,20);
  const add=store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance)
    VALUES(?,20,1,'online',2,'confirmed','deposit_paid','middle-ring',100,20,80)`);
  for(let i=0;i<20;i++)add.run('limit-'+i);
  assert.throws(()=>transferBooking(access,fresh),/two-guest limit/);
  store.prepare("UPDATE tickets SET status='checked_in' WHERE id=?").run(order.tickets[0].id);
  assert.throws(()=>transferBooking(access,fresh),/tickets/);
  assert.equal(lookup(ref)!.booking.show_id,19);
  const paid=submit(7);
  const pending=command(paid.ref,1);
  store.prepare('UPDATE receipts SET amount=1 WHERE booking_id=?').run(lookup(paid.ref)!.booking.id);
  assert.throws(()=>transferBooking(access,pending),/payments/);
});

test('current-show attendance governs filters, prior evidence survives and returning cannot revive a previous attendance URL',()=>{
  installCommunications();
  const order=submit(7),ref=order.ref;
  audit('booker','attendance.confirmed',ref,{show:7,version:1});
  assert.equal(register({q:ref,attendance:'confirmed'}).total,1);
  assert.equal(lookup(ref)!.booking.attendance,'confirmed');
  audit('booker','attendance.declined',ref,{show:7,version:2});
  assert.equal(register({q:ref,attendance:'confirmed'}).total,0);
  assert.equal(register({q:ref,attendance:'declined'}).total,1);
  transferBooking(access,command(ref,1));
  assert.equal(register({q:ref,attendance:'awaiting'}).total,1);
  assert.equal(lookup(ref)!.booking.attendance,null);
  assert.throws(()=>transferBooking(access,command(ref,7)),/previous attendance/);
  assert.equal(bookingActivity(owner,ref)!.activity.filter(r=>r.action.startsWith('attendance.')).length,2);
});

test('the transferred deposit ticket is accepted once at its new show and partial admission prevents a later move',()=>{
  const order=submit(1),ref=order.ref;
  const entry=admissionCode(order.tickets[0].id,1);
  assert.ok(entry);
  const old={action:'inspect',show:1,entry};
  const previous=processAdmission(access,old);
  assert.ok(previous.record.balance>0);
  transferBooking(access,command(ref,2));
  assert.throws(()=>processAdmission(access,old),{status:404});
  const pending=command(ref,3);
  const inspect=processAdmission(access,{...old,show:2});
  assert.equal(inspect.record.balance,previous.record.balance);
  const request={entry,action:'admit',show:2,version:inspect.record.version,selection:order.tickets[0].id,request:randomUUID()};
  assert.equal(processAdmission(access,request).record.entered,1);
  assert.equal(processAdmission(access,request).replay,true);
  assert.throws(()=>transferBooking(access,pending),{status:409});
  assert.throws(()=>transferOptions(owner,ref),{status:409});
  assert.equal(lookup(ref)!.booking.show_id,2);
  assert.equal(lookup(ref)!.booking.status,'confirmed');
  assert.equal(bookingActivity(owner,ref)?.activity.filter(e=>e.action==='ticket.admitted').length,1);
});

test('transfers must preserve admission eligibility even if an insufficient deposit balances with the receipts',()=>{
  const order=submit(1),ref=order.ref;
  const id=lookup(ref)!.booking.id;
  const proposed=command(ref,2);
  store.prepare('UPDATE receipts SET amount=100 WHERE booking_id=?').run(id);
  store.prepare('UPDATE bookings SET paid=100,balance=total-100 WHERE id=?').run(id);
  assert.throws(()=>transferOptions(owner,ref),{status:409});
  assert.throws(()=>transferBooking(access,proposed),{status:409});
  assert.equal(lookup(ref)!.booking.show_id,1);
});

test('an existing paid meal survives a performance transfer inside the ordering cutoff',()=>{
  const order=submit(6,{'dietary-kosher':1});
  const before=money(order.ref);
  const tomorrow=new Date(Date.now()+24*60*60*1000).toISOString().slice(0,10);
  const change=store.prepare('UPDATE shows SET date=? WHERE id=2');
  change.run(tomorrow);
  try{
    assert.equal(transferBooking(access,command(order.ref,2)).show,2);
    assert.deepEqual(money(order.ref),before);
    assert.equal(bookingActivity(owner,order.ref)?.service.meals[0].quantity,1);
  }finally{change.run('2099-02-02')}
});

const booker={...reviewer,id:'booker'};
function contact(ref:string,email:string){
  const snapshot=readBookingContact(owner,ref);
  saveBookingContact(owner,{...snapshot,values:{...snapshot.values,email},request:randomUUID()},access.check);
}
function delivery(ref:string,topic:string,show:number){
  const row=store.prepare(`SELECT outbox_id,state,attempts,body FROM message_deliveries
    WHERE ref=? AND topic=? AND show_id=?`).get(ref,topic,show);
  assert.ok(row);
  return row;
}

test('failed confirmation and payment retries follow a transfer, even after another failure and a revoked retry',()=>{
  dispatch();
  const {ref}=submit(21);
  const payment=paymentRecord(owner,ref);
  recordEft(access,{ref,version:payment.version,request:randomUUID(),amount:'10.00',
    bank:'Synthetic transfer test',received:'2026-01-01'});
  const receipts=lookup(ref)!.receipts;
  contact(ref,'');
  assert.equal(dispatch().failed,2);
  const topics=['booking-confirmation','payment-received'];
  const ids=topics.map(topic=>{
    const row=delivery(ref,topic,21);
    assert.equal(row.state,'failed');
    return Number(row.outbox_id);
  });
  transferBooking(access,command(ref,22));
  for(const [i,id] of ids.entries()){
    assert.equal(dispatch(Date.now(),access,id).failed,1);
    const failed=delivery(ref,topics[i],22);
    assert.equal(failed.state,'failed');
    assert.equal(failed.attempts,2);
    assert.equal(failed.body,null);
  }
  contact(ref,'destination@example.invalid');
  assert.throws(()=>dispatch(Date.now(),{...access,user:reviewer},ids[0]),{status:403});
  let checks=0;
  assert.throws(()=>dispatch(Date.now(),{...access,checkFresh:()=>{
    if(++checks===2)throw Error('revoked');
  }},ids[0]),/revoked/);
  assert.equal(mailbox(booker,{q:ref},true).count,0);
  for(const [i,id] of ids.entries()){
    assert.equal(dispatch(Date.now(),access,id).delivered,1);
    const sent=delivery(ref,topics[i],22);
    assert.equal(sent.attempts,3);
    assert.equal(sent.outbox_id,id);
    const message=mailbox(booker,{q:ref,id:String(id)},true).body!;
    assert.equal(message.to,'destination@example.invalid');
    assert.ok(message.message.includes('Johannesburg')&&message.message.includes('22 February 2099'));
    assert.throws(()=>dispatch(Date.now(),access,id),{status:409});
  }
  assert.equal(mailbox(booker,{q:ref},true).count,2);
  assert.deepEqual(lookup(ref)!.receipts,receipts);
});

for(const late of [false,true]){
  test('failed source reminder retried '+(late?'after':'before')+' destination delivery stays suppressed on its original performance',()=>{
    const source=late?25:23,destination=source+1;
    const original=submit(source),ref=original.ref;
    const rule=rules().find(r=>r.topic==='pre-show')!;
    if(!rule.enabled)changeRule(access,{topic:rule.topic,revision:rule.revision,enabled:true});
    dispatch();
    contact(ref,'');
    const due=reminderDue(original.date,original.venue);
    assert.equal(dispatch(due).failed,1);
    const old=delivery(ref,'pre-show',source);
    assert.equal(old.state,'failed');
    transferBooking(access,command(ref,destination));
    contact(ref,'guest@example.invalid');
    const moved=ownOrder('booker',ref);
    const next=reminderDue(moved.date,moved.venue);
    const retry=()=>{
      const when=late?next+1:due+1;
      assert.equal(dispatch(when,access,Number(old.outbox_id)).suppressed,1);
      const suppressed=delivery(ref,'pre-show',source);
      assert.equal(suppressed.state,'suppressed');
      assert.equal(suppressed.attempts,2);
      assert.equal(suppressed.body,null);
      assert.throws(()=>dispatch(when,access,Number(old.outbox_id)),{status:409});
    };
    if(!late)retry();
    const answer=(show:number)=>saveAttendance('booker',{ref,show,answer:'confirmed',version:0},access.check);
    for(const show of [source,destination]){
      assert.equal(attendanceFor('booker',ref,show),null);
      assert.throws(()=>answer(show),{status:404});
    }
    assert.equal(mailbox(booker,{q:ref,topic:'pre-show'},true).count,0);
    assert.equal(dispatch(next).delivered,2);
    assert.equal(delivery(ref,'booking-transfer',destination).state,'delivered');
    const sent=delivery(ref,'pre-show',destination);
    assert.equal(sent.state,'delivered');
    assert.ok(String(sent.body).includes('&show='+destination+'&attendance=confirmed'));
    if(late)retry();
    assert.deepEqual(delivery(ref,'pre-show',destination),sent);
    assert.throws(()=>answer(source),{status:404});
    assert.equal(answer(destination).answer,'confirmed');
    assert.equal(dispatch(next+2).delivered,0);
    const messages=mailbox(owner,{q:ref,topic:'pre-show'},false);
    assert.equal(messages.count,2);
    assert.equal(messages.rows.find(r=>r.id===old.outbox_id)?.attendance,null);
    assert.equal(messages.rows.find(r=>r.id===sent.outbox_id)?.attendance,'attendance.confirmed');
    assert.equal(mailbox(booker,{q:ref,topic:'pre-show'},true).count,1);
  });
}

import {manageBooking,cancellations} from '../lib/management';
import {ticketPass} from '../lib/guest';
const customer={...access,user:booker};
const mobile='082 123 4567';
test('customer move and cancellation bind account, verified mobile, live inventory, saved receipt and a single floor party',()=>{
  const order=submit(5),{ref}=order;
  const original=attach(ref);
  const before=money(ref);
  const ticket=order.tickets[0].id;
  const opts={ref,action:'move-options',mobile};
  assert.throws(()=>manageBooking({...access,user:reviewer},opts),{status:404});
  assert.throws(()=>manageBooking(customer,{...opts,mobile:'082 222 3333'}),{status:404});
  assert.throws(()=>manageBooking(customer,opts,true),{status:403});
  const result=manageBooking(customer,opts);
  assert.ok('shows' in result);
  assert.ok(result.shows.every(s=>s.venue==='cape-town'&&s.id!==15&&s.id!==5));
  const chosen=result.shows.find(s=>s.id===19)!;
  const change={ref,action:'move-confirm',mobile,destination:chosen.id,request:randomUUID(),revision:result.revision,signature:chosen.signature};
  store.prepare('UPDATE shows SET controls=? WHERE id=?').run('{"golden-circle":false}',chosen.id);
  assert.throws(()=>manageBooking(customer,change),{status:409});
  assert.deepEqual(lookup(ref)?.tables.map(t=>t.code),[original]);
  store.prepare('UPDATE shows SET controls=? WHERE id=?').run('{}',chosen.id);
  assert.deepEqual(manageBooking(customer,change),{show:19,replay:false});
  assert.deepEqual(manageBooking(customer,change),{show:19,replay:true});
  assert.equal(ownOrder('booker',ref).showId,19);
  assert.deepEqual(money(ref),before);
  const quote=manageBooking(customer,{ref,action:'cancellation-preview',mobile});
  assert.ok('policy' in quote);
  assert.equal(quote.policy.refundableAmount,order.payment/100);
  assert.equal(quote.policy.refundState,'manual-refund-required');
  assert.equal(quote.policy.transactionFeeAmount,order.fee/100);
  const cancel={ref,action:'cancel',revision:quote.revision,mobile,request:randomUUID(),reason:'Travel plans changed'};
  assert.throws(()=>manageBooking(customer,{...cancel,reason:''}),{status:400});
  assert.deepEqual(manageBooking(customer,cancel),{ref,replay:false});
  assert.deepEqual(manageBooking(customer,cancel),{ref,replay:true});
  assert.throws(()=>manageBooking(customer,{...cancel,reason:'Another reason'}),{status:409});
  assert.deepEqual(money(ref),before);
  assert.equal(lookup(ref)?.tables.length,0);
  assert.deepEqual(ownOrder('booker',ref).cancellation,quote.policy);
  assert.throws(()=>ticketPass('booker',ref,ticket));
  assert.throws(()=>processAdmission(access,{entry:ref,show:19,action:'inspect'}));
  assert.equal(paymentRecord(owner,ref).eligible,false);
  assert.equal(bookingActivity(owner,ref)?.activity.filter(e=>e.action==='booking.cancel').length,1);
  assert.equal(store.prepare("SELECT count(*) n FROM outbox WHERE json_extract(payload,'$.ref')=? AND topic='cancellation-refund'").get(ref)?.n,1);
  assert.throws(()=>cancellations(booker),{status:403});
  const review={action:'review',ref,note:'Review the recorded receipt.',request:randomUUID(),version:0};
  assert.deepEqual(manageBooking(access,review,true),{replay:false});
  assert.deepEqual(manageBooking(access,review,true),{replay:true});
  assert.throws(()=>manageBooking(access,{...review,request:randomUUID()},true),{status:409});
  assert.equal(cancellations(owner,ref)[0].notes.length,1);
  assert.throws(()=>store.exec('DELETE FROM cancellations'),/retained/);
  dispatch();
  assert.equal(delivery(ref,'cancellation-refund',19).state,'delivered');
  assert.equal(delivery(ref,'booking-transfer',19).state,'suppressed');
});
test('inside the cancellation window the original Standard deposit is retained, only the recorded EFT above it enters review',()=>{
  const order=submit(23),{ref}=order;
  const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
  store.prepare('UPDATE shows SET date=? WHERE id=23').run(tomorrow);
  const preview=()=>manageBooking(access,{ref,action:'cancellation-preview'},true);
  const first=preview();
  assert.ok('policy' in first);
  assert.equal(first.policy.fullRefundWindow,false);
  assert.equal(first.policy.refundableAmount,0);
  assert.equal(first.policy.forfeitedAmount,1100);
  recordEft(access,{ref,version:paymentRecord(owner,ref).version,request:randomUUID(),
    amount:'13.01',received:'2026-01-01',bank:'Fictional late cancellation'});
  const command={ref,action:'cancel',request:randomUUID(),revision:first.revision};
  assert.throws(()=>manageBooking(access,command,true),{status:409});
  const latest=preview();assert.ok('policy' in latest);
  assert.equal(latest.policy.refundableAmount,13.01);
  assert.equal(latest.policy.forfeitedAmount,1100);
  let checks=0;
  const request={...command,revision:latest.revision};
  assert.throws(()=>manageBooking({...access,checkFresh(){if(++checks===3)throw Error('revoked')}},request,true),/revoked/);
  assert.equal(ownOrder('booker',ref).status,'confirmed');
  assert.equal(cancellations(owner,ref).length,0);
  manageBooking(access,request,true);
  assert.equal(ownOrder('booker',ref).status,'cancelled');
  assert.equal(ownOrder('booker',ref).payment,111301);
});
test('self-service cannot bypass a partial admission and failed mobile checks consume the five-minute limit',()=>{
  const order=submit(7),{ref}=order;
  const quote=manageBooking(customer,{ref,action:'cancellation-preview',mobile});
  assert.ok('policy' in quote);
  const inspect=processAdmission(access,{entry:ref,show:7,action:'inspect'});
  processAdmission(access,{entry:ref,show:7,action:'admit',request:randomUUID(),selection:order.tickets[0].id,version:inspect.record.version});
  assert.throws(()=>manageBooking(customer,{ref,action:'cancel',mobile,reason:'Change of plan',revision:quote.revision,request:randomUUID()}),{status:409});
  for(let index=0;index<8;index++)assert.throws(()=>manageBooking(customer,{ref,action:'move-options',mobile:'invalid'}),{status:404});
  assert.throws(()=>manageBooking(customer,{ref,action:'move-options',mobile}),{status:429});
  assert.equal(ownOrder('booker',ref).status,'confirmed');
});
