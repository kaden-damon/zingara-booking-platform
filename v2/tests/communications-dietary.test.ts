import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings,type BookingAddon} from '@/lib/zingaraDemo';
import {amendmentDigest} from '../lib/amend-proof';
import {installAmendments} from '../lib/amend';
import {transferBooking,transferOptions} from '../lib/register-transfer';
import {atomic,audit,db} from '../lib/db';
import {installAuth,validLogin} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {reviewGuest,placeGuest,reserveGuest,ownOrder} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {captureDietaryConfirmation,captureDietaryChange,dietaryContent,heldDietary} from '../lib/communications-dietary';
import {operationalDesk} from '../lib/communications-operational';
import {dispatchScheduled} from '../lib/communications';
import {expireHolds} from '../lib/checkout';
import {changeBookingLock} from '../lib/booking-locks';
import {reinstate} from '../lib/reinstate';
import {paymentRecord,recordEft} from '../lib/payments';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const owner={user:{id:'owner',name:'Owner',role:'owner' as const},check(){},checkFresh(){}};
const alias={id:'profile',role:'reviewer' as const,name:'Fatima'};
installAuth(store);
store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('owner','Owner','owner','local','unused','paired')");
store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','local','unused','paired')").run(alias.id,alias.name);
const venue='johannesburg';
changeStaff(owner,{target:alias.id,version:1,revision:0,role:'venue-manager',venues:[venue]});
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
store.exec("INSERT INTO shows VALUES(1,'johannesburg','2099-03-03','19:30','active',0,'{}','{}','{}')");
const draft:GuestDraft={kind:'booking',showId:1,venue,zone:'golden-circle',guests:3,first:'Pat',last:'Guest',
  email:'fixture@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'Other Guest',
  requests:'No extra salt',meals:{'dietary-kosher':1,'dietary-strictly-halaal':1},consent:true,ageVersion:ageRestrictionPolicy.version};
const held=(ref:string)=>heldDietary(owner.user).find(r=>r.subject.endsWith(ref));
const details=(ref:string)=>heldDietary(owner.user,held(ref)?.event).find(r=>r.subject.endsWith(ref))?.body;
const reserve=(d:GuestDraft=draft)=>reserveGuest('guest',d,randomUUID(),reviewGuest(d).version,true);
const submit=(d:GuestDraft=draft)=>placeGuest('guest',d,randomUUID(),reviewGuest(d).version,true).ref;
const lookup=(ref:string)=>Number(store.prepare('SELECT id FROM bookings WHERE ref=?').get(ref)?.id);

test('only a confirmed saved restricted order produces one held claim without staff impersonation, identifying audit data or silent replay',()=>{
  const source=readFileSync('../src/lib/email/dietaryOrderNotification.ts','utf8');
  const destination=source.match(/const fatimaStaffProfileId = "([^"]+)"/)?.[1];
  assert.ok(destination&&readFileSync('./lib/communications-dietary.ts','utf8').includes("'"+destination+"'"));
  assert.equal(validLogin(destination),false);
  const pending=reserve();
  assert.equal(held(pending),undefined);
  const notes=submit({...draft,meals:{},requests:'Two kosher meals requested'});
  assert.equal(held(notes),undefined);
  const ref=submit();
  const booking=lookup(ref);
  assert.equal(held(ref)?.body,null);
  const preview=details(ref)!;
  assert.equal(preview.subject,'Zingara | Dietary Order — '+ref);
  assert.match(preview.message,/^Hi Fatima,\nA confirmed booking includes a dietary meal order.\nBooking: ZNG-[A-Z0-9]{6}\nCustomer: Pat Guest\nVenue: johannesburg\nPerformance: 2099-03-03 at 19:30\nAll dietary meals: .+\nStrictly Halaal: 1\nKosher: 1\nConfirmed change: Strictly Halaal \+1, Kosher \+1$/);
  assert.equal(preview.message.includes('No extra salt'),false);
  assert.throws(()=>heldDietary(alias),{status:403});
  assert.equal(operationalDesk(alias).history.length,0);
  assert.equal(operationalDesk(owner.user).history.length,0);
  assert.throws(()=>captureDietaryConfirmation(booking),{status:409});
  atomic(()=>captureDietaryConfirmation(booking));
  dispatchScheduled();
  assert.equal(heldDietary(owner.user).length,1);
  const notice=store.prepare("SELECT detail,audience FROM staff_operational_notices WHERE topic='dietary-order'").get()!;
  assert.equal(notice.audience,'[]');
  assert.deepEqual(Object.keys(JSON.parse(String(notice.detail))).sort(),['booking','proof']);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='notification.dietary-held'").get(ref)?.n,1);
  const orders=JSON.parse(String(store.prepare('SELECT details FROM bookings WHERE ref=?').get(ref)?.details)).addons;
  const order={ref,name:'Guest',company:'',venue,date:'2099-03-03',time:'19:30',addons:orders,dietary:''} as const;
  assert.equal(dietaryContent(order,orders),null);
  assert.equal(dietaryContent({...order,addons:[]},orders),null);
  const newOrder=[...orders,{...orders[0]}];
  const added=dietaryContent({...order,addons:newOrder},orders)!;
  assert.match(added.message,/Confirmed change: (Strictly Halaal|Kosher) \+1$/);
  store.prepare('UPDATE bookings SET archived=1 WHERE id=?').run(booking);
  assert.equal(details(ref),null);
  store.prepare("UPDATE bookings SET archived=0,details=json_set(details,'$.customer.name','Different Guest') WHERE id=?").run(booking);
  assert.equal(details(ref),null);
  assert.deepEqual(operationalDesk(alias).history,[]);
  expireHolds(Date.now()+86400000);
});

test('an interrupted staff capture cannot reverse the sale and retries only the same evidence',()=>{
  store.exec("CREATE TRIGGER deny_dietary BEFORE INSERT ON staff_operational_notices WHEN NEW.topic='dietary-order' BEGIN SELECT RAISE(ABORT,'unavailable'); END");
  const ref=submit(),changed=submit();
  store.exec('DROP TRIGGER deny_dietary');
  assert.equal(held(ref),undefined);
  assert.equal(ownOrder('guest',ref).tickets.length,3);
  store.prepare('UPDATE bookings SET archived=1 WHERE ref=?').run(changed);
  dispatchScheduled();
  dispatchScheduled();
  assert.ok(details(ref));
  assert.equal(held(changed),undefined);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='notification.dietary-reviewed'").get()?.n,2);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='notification.dietary-held'").get(ref)?.n,1);
});

test('a reinstated unpaid checkout captures the order only when the approved minimum has been received',()=>{
  const ref=reserve(),id=lookup(ref);
  const hold=store.prepare('SELECT expires,due FROM checkout_holds WHERE booking_id=?').get(id)!;
  assert.equal(expireHolds(Number(hold.expires)),1);
  const editor=randomUUID(),lockId=changeBookingLock(owner,{ref,action:'acquire',editor}).lock!.id;
  const input={ref,editor,lockId,action:'preview'};
  const preview=reinstate(owner,input);
  assert.ok('revision' in preview&&preview.unpaid);
  reinstate(owner,{...input,revision:preview.revision,action:'reinstate',request:randomUUID()});
  const payment=(cents:number)=>recordEft(owner,{confirmed:true,note:'Checked test receipt',ref,amount:(cents/100).toFixed(2),received:'2026-01-01',
    version:paymentRecord(owner.user,ref).version,bank:randomUUID(),request:randomUUID()});
  assert.equal(held(ref),undefined);
  payment(Number(hold.due)-1);
  assert.equal(held(ref),undefined);
  payment(1);
  assert.ok(details(ref));
  assert.equal(ownOrder('guest',ref).tickets.length,3);
});

// Synthetic amendment rows exercise the notice independently of the editor.
const mealRows=(ref:string):BookingAddon[]=>JSON.parse(String(store.prepare('SELECT details FROM bookings WHERE ref=?').get(ref)!.details)).addons;
const claimsFor=(ref:string)=>heldDietary(owner.user).filter(claim=>claim.subject.endsWith(ref));
const messageFor=(event:string)=>heldDietary(owner.user,event).find(order=>order.event===event)?.body?.message;
function changeMeals(ref:string,items:BookingAddon[],options:{skip?:boolean;actor?:string;proof?:string;show?:number}={}){
  installAmendments();
  return atomic(()=>{
    const booking=lookup(ref),previous=mealRows(ref);
    const actor='owner',request=randomUUID(),fingerprint=amendmentDigest([ref,items]);
    const initial=JSON.stringify({items:previous}),result=JSON.stringify({items});
    const proof=options.proof??amendmentDigest([booking,actor,request,fingerprint,initial,result]);
    store.prepare("UPDATE bookings SET details=json_set(details,'$.addons',json(?),'$.guestAmendment',?) WHERE id=?")
      .run(JSON.stringify(items),request,booking);
    audit(options.actor??actor,'booking.addons-updated',ref,{request,proof,show:options.show??1});
    const event=Number(store.prepare('SELECT last_insert_rowid() id').get()!.id);
    store.prepare(`INSERT INTO booking_amendments(booking_id,request,fingerprint,actor,event,before_state,after_state)
      VALUES(?,?,?,?,?,?,?)`).run(booking,request,fingerprint,actor,event,initial,result);
    if(!options.skip)captureDietaryChange(booking,event,previous);
    return {booking,previous,event,key:booking+':addons-'+event};
  });
}
const kosher=(quantity:number):BookingAddon=>({id:'dietary-kosher',name:'Kosher',quantity,unitPrice:500,price:quantity*500});
const halaal=(quantity:number):BookingAddon=>({id:'dietary-strictly-halaal',name:'Strictly Halaal',quantity,unitPrice:200,price:quantity*200});

test('a saved restricted increase is held exactly once with the verified delta, separate from original confirmation',()=>{
  const ref=submit(),booking=lookup(ref);
  const original=booking+':booking-confirmed';
  assert.match(messageFor(original)!,/Strictly Halaal \+1, Kosher \+1$/);
  const first=changeMeals(ref,[kosher(2)]);
  assert.equal(messageFor(original),undefined);
  assert.match(messageFor(first.key)!,/Kosher: 2\nConfirmed change: Kosher \+1$/);
  assert.equal(claimsFor(ref).length,2);
  assert.throws(()=>captureDietaryChange(booking,first.event,first.previous),{status:409});
  atomic(()=>{
    captureDietaryChange(booking,first.event,first.previous);
    captureDietaryConfirmation(booking);
  });
  dispatchScheduled();
  assert.equal(claimsFor(ref).length,2);
  const second=changeMeals(ref,[kosher(1),halaal(2)]);
  assert.match(messageFor(second.key)!,/Strictly Halaal: 2\nKosher: 1\nConfirmed change: Strictly Halaal \+2$/);
  const noIncrease=changeMeals(ref,[kosher(1),halaal(2),{id:'custom-kosher-charge',name:'Kosher charge',quantity:1,price:50}]);
  assert.equal(messageFor(noIncrease.key),undefined);
  assert.equal(messageFor(second.key),undefined);
  changeMeals(ref,[kosher(1)]);
  changeMeals(ref,[]);
  atomic(()=>captureDietaryChange(booking,second.event,second.previous));
  assert.equal(claimsFor(ref).length,3);
  const row=store.prepare("SELECT detail,audience FROM staff_operational_notices WHERE topic='dietary-order' AND event=?").get(second.key)!;
  assert.equal(row.audience,'[]');
  assert.deepEqual(Object.keys(JSON.parse(String(row.detail))).sort(),['booking','change','proof']);
  assert.throws(()=>heldDietary(alias,second.key),{status:403});
  assert.equal(operationalDesk(alias).history.length,0);
});

test('no trusted increase follows from caller-supplied counts, a different booking or inconsistent amendment evidence',()=>{
  const blank=()=>submit({...draft,meals:{}});
  const ref=blank(),other=blank();
  const change=changeMeals(ref,[kosher(2)],{skip:true});
  atomic(()=>{
    captureDietaryChange(lookup(other),change.event,change.previous);
    captureDietaryChange(change.booking,change.event,[kosher(1)]);
    captureDietaryChange(change.booking,change.event+1,change.previous);
    captureDietaryConfirmation(change.booking);
  });
  assert.equal(claimsFor(ref).length,0);
  assert.equal(claimsFor(other).length,0);
  atomic(()=>captureDietaryChange(change.booking,change.event,change.previous));
  assert.match(messageFor(change.key)!,/Confirmed change: Kosher \+2$/);
  assert.equal(claimsFor(ref).length,1);
  for(const options of [{actor:'other'},{proof:'changed'},{show:2}]){
    const wrong=blank();
    changeMeals(wrong,[kosher(2)],options);
    assert.equal(claimsFor(wrong).length,0);
  }
  const noPayment=blank();
  store.prepare("UPDATE receipts SET status='cancelled' WHERE booking_id=?").run(lookup(noPayment));
  changeMeals(noPayment,[kosher(1)]);
  assert.equal(claimsFor(noPayment).length,0);
});

test('interrupted add-on capture recovers the exact immutable delta once and suppresses superseded or cancelled claims',()=>{
  const blank=()=>submit({...draft,meals:{}});
  const ref=blank(),superseded=blank(),cancelled=blank();
  store.exec("CREATE TRIGGER deny_change BEFORE INSERT ON staff_operational_notices WHEN NEW.topic='dietary-order' BEGIN SELECT RAISE(ABORT,'unavailable'); END");
  const current=changeMeals(ref,[kosher(1),halaal(1)]);
  const prior=changeMeals(superseded,[kosher(1)]);
  const stale=changeMeals(cancelled,[kosher(1)]);
  store.exec('DROP TRIGGER deny_change');
  assert.equal(claimsFor(ref).length,0);
  assert.deepEqual(mealRows(ref),[kosher(1),halaal(1)]);
  changeMeals(superseded,[]);
  store.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(stale.booking);
  dispatchScheduled();
  dispatchScheduled();
  assert.equal(claimsFor(ref).length,1);
  assert.match(messageFor(current.key)!,/Confirmed change: Strictly Halaal \+1, Kosher \+1$/);
  assert.equal(messageFor(prior.key),undefined);
  assert.equal(claimsFor(superseded).length,0);
  assert.equal(claimsFor(cancelled).length,0);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='notification.dietary-held'").get(ref)?.n,1);
});

test('increases after a recorded transfer belong to its destination and require an unbroken performance history',()=>{
  const blank=()=>submit({...draft,meals:{}});
  const ref=blank();
  store.exec("INSERT INTO shows VALUES(3,'johannesburg','2099-03-11','19:30','active',0,'{}','{}','{}')");
  const options=transferOptions(owner.user,ref);
  const next=options.shows.find(s=>s.id===3)!;
  transferBooking(owner,{ref,revision:options.revision,destination:3,signature:next.signature,request:randomUUID()});
  assert.equal(claimsFor(ref).length,0);
  const change=changeMeals(ref,[kosher(2)],{show:3});
  assert.match(messageFor(change.key)!,/Performance: 2099-03-11 at 19:30[\s\S]*Confirmed change: Kosher \+2$/);
  const switched=blank();
  store.prepare('UPDATE bookings SET show_id=3 WHERE ref=?').run(switched);
  changeMeals(switched,[kosher(1)],{show:3});
  assert.equal(claimsFor(switched).length,0);
});
