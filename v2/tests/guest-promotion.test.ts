import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {reviewGuest,placeGuest,reserveGuest,resumeGuest,ticketPass} from '../lib/guest';
import {decideLocalCheckout,expireHolds} from '../lib/checkout';
import {changePromotion} from '../lib/promotions-settings';
import {verifyTicketBooking,processAdmission} from '../lib/admission';
import {db} from '../lib/db';
import type {GuestDraft} from '../lib/guest-types';

process.env.Z2_MEMORY='1';
const store=db();
const settings=structuredClone(defaultVenueSettings);
const venue='cape-town';
settings.operationalSettings.publicBookings[venue]={...settings.operationalSettings.publicBookings[venue],enabled:true,opensAt:null};
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(settings));
store.prepare("INSERT INTO shows VALUES(1,?,'2099-01-06','19:30','active',0,?,'{}','{}')")
  .run(venue,JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}}));
const owner={user:{id:'owner',role:'owner' as const,name:'Owner'},check(){},checkFresh(){}};
const draft=(promoCode:string):GuestDraft=>({kind:'booking',showId:1,venue,zone:'golden-circle',guests:3,
  first:'Pat',last:'Guest',email:'guest@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,
  attending:'',requests:'',meals:{},promoCode,consent:true,ageVersion:ageRestrictionPolicy.version});
function activate(code:string,discountValue=10){
  const input={action:'create',name:'Fictional',code,discountType:'percentage',discountValue,usageLimit:1,location:venue,
    showId:1,validFrom:'',validUntil:''};
  const saved=changePromotion(owner,input);
  assert.throws(()=>reviewGuest(draft(code)),/not valid/);
  return changePromotion(owner,{action:'activate',...saved});
}
test('Two current quotes for the last redemption. A failed decision releases its claim and the original single-use price survives a late edit',()=>{
  const active=activate('QAONLY1'),d=draft('qaonly1');
  const quote=reviewGuest(d),other=reviewGuest(d);
  assert.deepEqual([quote.summary.discount,quote.summary.total,quote.summary.payment,quote.summary.fee],[37500,337500,165000,1000]);
  const first=randomUUID(),second=randomUUID();
  reserveGuest('a',d,first,quote.version,true);
  assert.throws(()=>reserveGuest('b',d,second,other.version,true),/not valid/);
  decideLocalCheckout('a',first,'failed');
  reserveGuest('b',d,second,other.version,true);
  decideLocalCheckout('b',second,'approved');
  changePromotion(owner,{action:'disable',...active});
  const confirmed=resumeGuest('b',second);
  assert.equal(confirmed.total,337500);
  verifyTicketBooking(confirmed.ref,1);
  assert.equal(placeGuest('b',d,second,other.version,true).ref,confirmed.ref);
  const rows=store.prepare('SELECT state,subtotal,discount FROM promo_redemptions ORDER BY booking_id').all();
  assert.deepEqual(rows.map(r=>[r.state,r.subtotal,r.discount]),[['expired',375000,37500],['confirmed',375000,37500]]);
});
test('Stale code before approval cannot charge. Expiry releases the reserved use',()=>{
  const active=activate('QAONLY2'),d=draft('QAONLY2'),key=randomUUID(),quote=reviewGuest(d);
  reserveGuest('a',d,key,quote.version,true);
  const disabled=changePromotion(owner,{action:'disable',...active});
  assert.throws(()=>resumeGuest('a',key),{status:409});
  assert.equal(expireHolds(Date.now()+31*60000),1);
  changePromotion(owner,{action:'activate',...disabled});
  assert.throws(()=>reserveGuest('a',d,randomUUID(),quote.version,true),{status:409});
  assert.equal(reviewGuest(d).summary.discount,37500);
});
test('A full promo has no checkout or fee. Receipt, order, source proof and ticket checks are mandatory for admission',()=>{
  const active=activate('QAONLY3',100),d=draft('QAONLY3'),key=randomUUID(),quote=reviewGuest(d);
  const saved=placeGuest('a',d,key,quote.version,true);
  assert.deepEqual([saved.total,saved.balance,saved.fee,saved.payment],[0,0,0,0]);
  assert.equal(placeGuest('a',d,key,quote.version,true).ref,saved.ref);
  const id=store.prepare('SELECT id FROM bookings WHERE ref=?').get(saved.ref)!.id;
  assert.deepEqual(store.prepare('SELECT topic FROM outbox WHERE booking_id=?').all(id).map(r=>r.topic),['booking-confirmation']);
  for(const table of ['checkout_holds','checkout_decisions'])
    assert.equal(store.prepare('SELECT count(*) n FROM '+table+' WHERE booking_id=?').get(id)!.n,0);
  changePromotion(owner,{action:'disable',...active});
  verifyTicketBooking(saved.ref,1);
  const entry=ticketPass('a',saved.ref,saved.tickets[0].id).code;
  assert.ok(entry);
  store.prepare('UPDATE receipts SET fee=1 WHERE booking_id=?').run(id);
  assert.throws(()=>verifyTicketBooking(saved.ref,1));
  store.prepare('UPDATE receipts SET fee=0 WHERE booking_id=?').run(id);
  const {record}=processAdmission(owner,{action:'inspect',entry,show:1});
  assert.equal(record.balance,0);
  const command={action:'admit',entry,show:1,selection:record.matched,version:record.version,request:randomUUID()};
  assert.equal(processAdmission(owner,command).admitted,1);
  assert.throws(()=>processAdmission(owner,{...command,request:randomUUID()}));
  assert.throws(()=>reviewGuest(d));
});
