import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {staffList,changeStaff} from '../lib/staff';
import type {Access} from '../lib/access';
import {saveInvoice,accountsDesk} from '../lib/accounts';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {reinstate} from '../lib/reinstate';
import {expireHolds} from '../lib/checkout';
import {readPayments} from '../lib/calendar-financial';
import {ticketPass,ownOrder,reserveGuest} from '../lib/guest';
import {changeBookingLock} from '../lib/booking-locks';
import {manageBooking,cancellations} from '../lib/management';
import {refundEvidence} from '../lib/refund-review';
import {bookingActivity} from '../lib/register';
import {paymentRecord,recordEft,collectionRecord,correctEft,recordGratuity} from '../lib/payments';
import {actOnLink,linkPanel} from '../lib/balance-links';
import {sampleHistory,importHistory,reconciliationDesk} from '../lib/reconciliation';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const access:Access={user:{id:'owner',name:'Owner',role:'owner'},check(){},checkFresh(){}};
const staff:Access={...access,user:{id:'finance',name:'Fictional',role:'reviewer'}};
store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('finance','QA','reviewer','local','unused','paired')");
const venue='cape-town';
const grant=(role:string)=>{
  const {id,version,revision}=staffList(access.user)[0];
  changeStaff(access,{target:id,version,revision,role,venues:[venue]});
};
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
store.exec("INSERT INTO shows VALUES(1,'cape-town','2099-06-01','19:30','active',0,'{}','{}','{}')");
function order(){
  const draft:GuestDraft={kind:'booking',showId:1,venue,zone:'golden-circle',guests:3,first:'QA',last:'Fictional',
    email:'fixture@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',
    meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  return placeGuest(access.user.id,draft,randomUUID(),reviewGuest(draft).version,true);
}
function invoice(){
  return {action:'draft',ref:'',version:0,request:randomUUID(),venue,guests:'12',customerName:'Fictional Theatre',
    customerEmail:'company@example.invalid',billingAddress:'1 Fictional Lane',documentDate:'2026-12-26',amountType:'inclusive',
    lines:[{description:'Admission',quantity:'2',taxRatePercent:'15',unitPrice:'115.00'},
      {description:'Discount',quantity:'1',unitPrice:'-11.50',taxRatePercent:'15'}]};
}

test('Finance sees only assigned venue, exact ZAR VAT and immutable versions survive a retry, lost access or stale writer',()=>{
  const input=invoice();
  assert.throws(()=>saveInvoice(staff,input),{status:403});
  grant('finance');
  assert.throws(()=>saveInvoice(staff,{...input,venue:'johannesburg'}),{status:403});
  const {ref}=saveInvoice(staff,input);
  const first=accountsDesk(staff,{ref}).selected!;
  assert.deepEqual([first.version,first.subtotalCents,first.taxCents,first.totalCents],[1,19000,2850,21850]);
  assert.equal(saveInvoice(staff,input).replay,true);
  const revise={...input,ref,version:1,customerName:'Fictional revised',request:randomUUID()};
  assert.throws(()=>saveInvoice(staff,{...revise,request:input.request}),{status:409});
  let checks=0;
  assert.throws(()=>saveInvoice({...staff,checkFresh(){if(++checks===3)throw Error('expired')}},revise),/expired/);
  assert.equal(accountsDesk(staff,{ref}).latest,1);
  assert.equal(saveInvoice(staff,revise).version,2);
  assert.throws(()=>saveInvoice(staff,{...revise,request:randomUUID()}),{status:409});
  assert.deepEqual(accountsDesk(access,{ref,version:'1'}).selected,first);
  assert.equal(accountsDesk(staff,{}).invoices.length,1);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='accounts.draft'").get()?.n,2);
  assert.throws(()=>store.exec('UPDATE invoice_drafts SET version=9'),/Immutable/);
  assert.throws(()=>store.exec('DELETE FROM invoice_drafts'),/retained/);
  grant('box-office');
  assert.throws(()=>accountsDesk(staff,{ref}),{status:403});
});
test('invoice amounts come from booking terms without the R10 fee, no local role can convert, post or invent a linked document',()=>{
  const {ref,total,payment}=order();
  const evidence=accountsDesk(access,{booking:ref}).source!;
  assert.equal(evidence.totalCents,total);
  assert.equal(evidence.paid,payment);
  assert.equal(evidence.position,'partially_paid');
  assert.ok(!evidence.lines.some(l=>l.mappingCategory==='booking_fee'));
  for(const extra of [{sourceBookingReference:ref},{sourceBookingId:1},{sourceCorporateRequestId:ref},
    {action:'convert'},{action:'post'},{action:'credit'},{totalCents:1},{staffProfileId:randomUUID()},{documentDate:'2025-02-29'}]){
    assert.throws(()=>saveInvoice(access,{...invoice(),...extra}),{status:400});
  }
  const changed=store.prepare('UPDATE bookings SET subtotal=subtotal+? WHERE ref=?');
  changed.run(1,ref);
  assert.throws(()=>accountsDesk(access,{booking:ref}),{status:409});
  changed.run(-1,ref);
});

test('cancelled receipts preserve gross, fee and refund obligation. Manual, unauthorised, altered and stale reviews cannot post money',()=>{
  for(const manual of [true,false]){
    const {ref,payment}=order();
    if(manual)recordEft(access,{confirmed:true,note:'Checked test receipt',ref,received:'2026-01-01',amount:'10.11',version:paymentRecord(access.user,ref).version,
      bank:randomUUID(),request:randomUUID()});
    const preview=manageBooking(access,{ref,action:'cancellation-preview'},true);
    assert.ok('revision' in preview);
    manageBooking(access,{ref,action:'cancel',revision:preview.revision,reason:'Fictional cancellation',request:randomUUID()},true);
    const saved=paymentRecord(access.user,ref);
    const e=refundEvidence(access,ref);
    assert.deepEqual([e.review,e.onlineGross,e.singleGross,e.fees,e.manual,e.eligible],
      [payment+(manual?1011:0),payment+1000,manual?null:payment+1000,1000,manual?1011:0,false]);
    const input={ref,action:'review',version:0,request:randomUUID(),note:'Fictional receipts checked'};
    assert.throws(()=>manageBooking(staff,input,true),{status:403});
    assert.throws(()=>manageBooking(access,{...input,action:'refund'},true));
    assert.deepEqual(manageBooking(access,input,true),{replay:false});
    assert.deepEqual(manageBooking(access,input,true),{replay:true});
    assert.throws(()=>manageBooking(access,{...input,request:randomUUID()},true),{status:409});
    assert.deepEqual(paymentRecord(access.user,ref).receipts,saved.receipts);
    store.prepare('UPDATE receipts SET fee=fee+1 WHERE booking_id=?').run(saved.booking.id);
    assert.throws(()=>refundEvidence(access,ref),{status:409});
  }
});
test('checkout and later balance produce two distinct statement identities without exporting a payment link or guest request',async()=>{
  const {ref}=order();
  const {id}=actOnLink(access,{ref,request:randomUUID(),action:'create',revision:linkPanel(access.user,ref)!.revision});
  const request=randomUUID();
  actOnLink(access,{ref,request,action:'pay',id});
  const csv=sampleHistory(access,venue);
  assert.ok(!csv.includes(id)&&!csv.includes(request));
  const {id:file}=await importHistory(access,{venue,csv,fictional:true});
  const rows=reconciliationDesk(access,{venue,id:String(file)}).rows.filter(row=>row.ref===ref);
  assert.deepEqual(rows.map(r=>r.result),['matched','matched']);
  assert.equal(new Set(rows.map(r=>r.receipt)).size,2);
});

test('paid reinstatement keeps original admission credentials and cancellation history, enforces capacity, scope, lock, rollback and retry',()=>{
  store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('owner','QA','owner','local','unused','paired')");
  const original=order(),{ref}=original;
  const identity=original.tickets[0].id,code=ticketPass(access.user.id,ref,identity).code;
  assert.ok(code);
  const cancel=(reason:string)=>{
    const preview=manageBooking(access,{ref,action:'cancellation-preview'},true);
    assert.ok('revision' in preview);
    manageBooking(access,{ref,action:'cancel',reason,revision:preview.revision,request:randomUUID()},true);
  };
  cancel('Original cancellation');
  const editor=randomUUID();
  const lock=changeBookingLock(access,{action:'acquire',ref,editor}).lock!;
  const params={ref,editor,lockId:lock.id,action:'preview'};
  const preview=reinstate(access,params);
  assert.ok('revision' in preview);
  const save={...params,action:'reinstate',request:randomUUID(),revision:preview.revision};
  grant('finance');
  assert.throws(()=>reinstate(staff,save),{status:403});
  assert.throws(()=>reinstate(access,{...save,editor:randomUUID()}),{status:409});
  assert.throws(()=>reinstate(access,{...save,revision:'1'.repeat(64)}),{status:409});
  let checks=0;
  assert.throws(()=>reinstate({...access,checkFresh(){if(++checks===2)throw Error('expired')}},save),/expired/);
  assert.equal(ownOrder(access.user.id,ref).status,'cancelled');
  const extra=store.prepare("INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance) VALUES('ZNG-STOCK1',1,1,'online',?,'confirmed','fully_paid','golden-circle',0,0,0)").run(999);
  assert.throws(()=>reinstate(access,save),{status:409});
  store.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(extra.lastInsertRowid);
  assert.deepEqual(reinstate(access,save),{ref,replay:false});
  assert.deepEqual(reinstate(access,save),{ref,replay:true});
  assert.equal(ticketPass(access.user.id,ref,identity).code===code,true);
  assert.equal(cancellations(access.user,ref).length,0);
  assert.equal(ownOrder(access.user.id,ref).balance,original.balance);
  assert.equal(store.prepare('SELECT count(*) n FROM reinstatements').get()?.n,1);
  changeBookingLock(access,{ref,editor,lockId:lock.id,action:'release'});
  cancel('Second cancellation');
  assert.equal(cancellations(access.user,ref)[0].reason,'Second cancellation');
  assert.equal(store.prepare("SELECT reason FROM cancellations WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)").get(ref)?.reason,'Original cancellation');
  assert.equal(reinstate(access,save).ref,ref);
  assert.equal(ownOrder(access.user.id,ref).status,'cancelled');
  assert.throws(()=>manageBooking(access,{ref,action:'review',note:'Stale review',version:0,request:randomUUID()},true),{status:409});
  assert.equal(refundEvidence(access,ref).review,original.payment);
});

test('a proven expired checkout may release an unpaid booking without issuing tickets or reusing the checkout',()=>{
  const draft:GuestDraft={kind:'booking',showId:1,venue,zone:'golden-circle',guests:3,first:'Private',last:'Fixture',
    email:'expired@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',
    meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const ref=reserveGuest('guest',draft,randomUUID(),reviewGuest(draft).version,true);
  const {id,expires,due}=store.prepare('SELECT b.id,h.expires,h.due FROM bookings b JOIN checkout_holds h ON h.booking_id=b.id WHERE b.ref=?').get(ref)!;
  assert.equal(expireHolds(Number(expires)),1);
  const editor=randomUUID(),lockId=changeBookingLock(access,{ref,action:'acquire',editor}).lock!.id;
  const input={ref,editor,lockId,action:'preview'};
  const result=reinstate(access,input);
  assert.ok('revision' in result&&result.unpaid&&result.balance>0);
  const save={...input,action:'reinstate',request:randomUUID(),revision:result.revision};
  const extra=store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'pre-show','{}')").run(id);
  assert.throws(()=>reinstate(access,save),{status:409});
  store.prepare('DELETE FROM outbox WHERE id=?').run(extra.lastInsertRowid);
  assert.deepEqual(reinstate(access,save),{ref,replay:false});
  assert.deepEqual(reinstate(access,save),{ref,replay:true});
  assert.equal(ownOrder('guest',ref).tickets.length,0);
  assert.equal(paymentRecord(access.user,ref).unpaidOverride,due);
  const pay=(amount:string)=>recordEft(access,{confirmed:true,note:'Checked test receipt',ref,amount,received:'2026-01-01',version:paymentRecord(access.user,ref).version,
      bank:randomUUID(),request:randomUUID()});
  pay('1649.99');
  assert.equal(ownOrder('guest',ref).tickets.length,0);
  assert.equal(ownOrder('guest',ref).manageable,false);
  assert.equal(paymentRecord(access.user,ref).unpaidOverride,1);
  pay('0.01');
  assert.equal(ownOrder('guest',ref).tickets.filter(t=>t.issued).length,3);
  assert.equal(ownOrder('guest',ref).fee,0);
  const receipts=readPayments([{id:String(id),amountPaid:1650}]);
  assert.deepEqual(receipts.map(r=>r.method),['eft','eft']);
  assert.equal(store.prepare('SELECT outcome FROM checkout_decisions WHERE booking_id=?').get(id)?.outcome,'expired');
});

test('payment links collect a released hold in two verified instalments, never authorising the expired checkout',async()=>{
  const draft:GuestDraft={kind:'booking',showId:1,venue,zone:'golden-circle',guests:3,first:'Restored',last:'Fixture',
    email:'restored@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',
    meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const buyer={...access,user:{...access.user,id:'restored'}};
  const ref=reserveGuest(buyer.user.id,draft,randomUUID(),reviewGuest(draft).version,true);
  const {id,expires}=store.prepare('SELECT b.id,h.expires FROM bookings b JOIN checkout_holds h ON h.booking_id=b.id WHERE b.ref=?').get(ref)!;
  assert.equal(expireHolds(Number(expires)),1);
  const create=(guests:number)=>actOnLink(access,{ref,guests,action:'create-guest-deposit',request:randomUUID(),revision:linkPanel(access.user,ref)!.revision});
  assert.throws(()=>create(1),{status:409});
  const editor=randomUUID(),lockId=changeBookingLock(access,{ref,action:'acquire',editor}).lock!.id;
  const input={ref,editor,lockId,action:'preview'};
  const result=reinstate(access,input);
  assert.ok('revision' in result&&result.unpaid);
  reinstate(access,{...input,action:'reinstate',request:randomUUID(),revision:result.revision});
  const first=create(1);
  assert.equal(ownOrder(buyer.user.id,ref).balanceLink,first.id);
  const pay={ref,action:'pay',id:first.id,request:randomUUID()};
  assert.throws(()=>actOnLink(access,pay),{status:404});
  actOnLink(buyer,pay);
  assert.equal(paymentRecord(access.user,ref).unpaidOverride,110000);
  assert.equal(ownOrder(buyer.user.id,ref).tickets.length,0);
  const next={...pay,id:create(2).id,request:randomUUID()};
  let checks=0;
  assert.throws(()=>actOnLink({...buyer,check(){if(++checks===2)throw Error('expired')}},next),/expired/);
  assert.equal(ownOrder(buyer.user.id,ref).tickets.length,0);
  actOnLink(buyer,next);
  assert.equal(actOnLink(buyer,next).replay,true);
  assert.equal(ownOrder(buyer.user.id,ref).tickets.filter(t=>t.issued).length,3);
  assert.equal(ownOrder(buyer.user.id,ref).fee,2000);
  assert.deepEqual(readPayments([{id:String(id),amountPaid:1650}]).map(r=>[r.amount,r.transactionFeeAmount]),[[550,10],[1100,10]]);
  assert.equal(store.prepare('SELECT outcome FROM checkout_decisions WHERE booking_id=?').get(id)?.outcome,'expired');
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.tickets-restored'").get(ref)?.n,1);
  const csv=sampleHistory(access,venue);
  assert.ok(!csv.includes(first.id)&&!csv.includes(next.id));
  const {id:file}=await importHistory(access,{venue,csv,fictional:true});
  assert.deepEqual(reconciliationDesk(access,{venue,id:String(file)}).rows.filter(r=>r.ref===ref).map(r=>r.result),['matched','matched']);
});

test('a local manager collects with evidence in scope without seeing the private ledger or inheriting named grants',()=>{
  const {ref}=order();
  const assign=(role:string,venue:string)=>{
    const {id,version,revision}=staffList(access.user).find(a=>a.id===staff.user.id)!;
    changeStaff(access,{target:id,version,revision,role,venues:[venue]});
  };
  assign('box-office-manager','johannesburg');
  assert.throws(()=>collectionRecord(staff.user,ref),{status:403});
  assert.throws(()=>linkPanel(staff.user,ref),{status:403});
  assign('box-office-manager',venue);
  const {version}=collectionRecord(staff.user,ref);
  const input={ref,version,request:randomUUID(),received:'2026-01-01',amount:'100.01',bank:randomUUID()};
  assert.throws(()=>recordEft(staff,input),{status:400});
  assert.throws(()=>recordEft(access,input),{status:400});
  const cmd={...input,note:'Receipt checked'};
  assert.throws(()=>recordEft(staff,cmd),{status:400});
  const authorised={...cmd,confirmed:true};
  const first=recordEft(staff,authorised);
  assert.equal(recordEft(staff,authorised).replay,true);
  assert.throws(()=>correctEft(staff,{ref,receipt:first.receipt}),{status:403});
  assert.throws(()=>paymentRecord(staff.user,ref),{status:403});
  assert.equal(collectionRecord(staff.user,ref).receipts.at(-1)?.bank,null);
  assert.equal(paymentRecord(access.user,ref).receipts.at(-1)?.bank,input.bank);
  const panel=linkPanel(staff.user,ref)!;
  assert.equal(panel.canSend,true);
  const create={action:'create-guest-deposit',guests:1,ref,request:randomUUID(),revision:panel.revision};
  const {id}=actOnLink(staff,create);
  assert.equal(actOnLink(staff,{action:'send',ref,id,request:randomUUID()}).replay,false);
  assert.throws(()=>actOnLink(staff,{action:'revoke',ref,id,request:randomUUID()}),{status:403});
  assign('box-office-manager','johannesburg');
  assert.throws(()=>recordEft(staff,authorised),{status:403});
  assert.throws(()=>actOnLink(staff,create),{status:403});
  assign('box-office',venue);
  assert.throws(()=>collectionRecord(staff.user,ref),{status:403});
  assert.throws(()=>recordEft(staff,authorised),{status:403});
});

test('a scoped booking manager may cancel, without acquiring refund, private payment or cross-venue authority',()=>{
  const {ref}=order();
  const scope=(venue:string)=>{
    const {id,version,revision}=staffList(access.user).find(a=>a.id===staff.user.id)!;
    changeStaff(access,{target:id,version,revision,role:'box-office',venues:[venue]});
  };
  const preview=()=>manageBooking(staff,{ref,action:'cancellation-preview'},true);
  scope('johannesburg');
  assert.throws(preview,{status:403});
  scope(venue);
  const state=preview();
  assert.ok('policy' in state);
  const before=paymentRecord(access.user,ref);
  const request={ref,action:'cancel',revision:state.revision,request:randomUUID()};
  assert.throws(()=>manageBooking(staff,request,true),{status:400});
  const cancel=()=>manageBooking(staff,{...request,reason:'Fictional customer request'},true);
  assert.deepEqual(cancel(),{ref,replay:false});
  assert.deepEqual(cancel(),{ref,replay:true});
  assert.equal(ownOrder(access.user.id,ref).status,'cancelled');
  assert.deepEqual(paymentRecord(access.user,ref).receipts,before.receipts);
  assert.throws(()=>manageBooking(staff,{action:'refund-evidence',ref},true),{status:403});
  assert.throws(()=>paymentRecord(staff.user,ref),{status:403});
  scope('johannesburg');
  assert.throws(cancel,{status:403});
});
test('a different guest-count deposit atomically replaces the active request, while retries and identical amounts do not',()=>{
  const {ref}=order();
  const initial=linkPanel(access.user,ref)!;
  const command=(guests:number)=>({action:'create-guest-deposit',guests,request:randomUUID(),ref,revision:initial.revision});
  const first=actOnLink(access,command(1));
  assert.throws(()=>actOnLink(access,command(1)),{status:409});
  assert.throws(()=>actOnLink(access,command(8)),{status:409});
  assert.equal(ownOrder(access.user.id,ref).balanceLink,first.id);
  const change=command(2),second=actOnLink(access,change);
  assert.equal(actOnLink(access,change).replay,true);
  assert.equal(ownOrder(access.user.id,ref).balanceLink,second.id);
  assert.throws(()=>actOnLink(access,{action:'pay',ref,request:randomUUID(),id:first.id}),{status:409});
  assert.deepEqual(linkPanel(access.user,ref)?.items.map(l=>l.status),['active','revoked']);
});

test('optional gratuity evidence binds the current total and actor, without creating a payment, disclosure change or new ticket',()=>{
  const {ref}=order();
  const before=paymentRecord(access.user,ref),read=()=>paymentRecord(access.user,ref);
  const orderBefore=ownOrder(access.user.id,ref);
  const agree={action:'gratuity',ref,request:randomUUID(),version:before.version,accepted:true};
  assert.equal(before.gratuity?.accepted,null);
  grant('finance');
  assert.throws(()=>recordGratuity(staff,agree),{status:403});
  assert.throws(()=>recordGratuity(access,{...agree,total:1}),{status:400});
  assert.throws(()=>recordGratuity(access,{...agree,accepted:'true'}),{status:400});
  let checks=0;
  assert.throws(()=>recordGratuity({...access,checkFresh(){if(++checks===2)throw Error('expired')}},agree),/expired/);
  assert.equal(read().gratuity?.accepted,null);
  assert.equal(recordGratuity(access,agree).replay,false);
  assert.equal(recordGratuity(access,agree).replay,true);
  assert.throws(()=>recordGratuity(access,{...agree,accepted:false}),{status:409});
  assert.equal(read().gratuity?.accepted,true);
  assert.deepEqual(ownOrder(access.user.id,ref),orderBefore);
  grant('box-office-manager');
  const retract={...agree,accepted:false,request:randomUUID()};
  assert.throws(()=>recordGratuity(staff,retract),{status:409});
  recordGratuity(staff,{...retract,version:read().version});
  const after=read();
  assert.equal(after.gratuity?.accepted,false);
  assert.deepEqual([after.booking.paid,after.booking.total,after.booking.balance,after.receipts],
    [before.booking.paid,before.booking.total,before.booking.balance,before.receipts]);
  const history=bookingActivity(access.user,ref)!.activity.filter(e=>e.action==='booking.gratuity-recorded');
  assert.deepEqual(history.map(e=>[e.actor,e.financial?.agreed]),[[staff.user.id,0],[access.user.id,1]]);
});

test('saved-option checkout requires current manual authority even on resend and replay, and never accepts a supplied amount',()=>{
  const {ref}=order();
  grant('box-office-manager');
  const panel=linkPanel(access.user,ref)!;
  const input={ref,revision:panel.revision,action:'create-manual',request:randomUUID()};
  assert.equal(panel.manual,165000);
  assert.equal(linkPanel(staff.user,ref)?.manual,0);
  assert.throws(()=>actOnLink(staff,input),{status:403});
  assert.throws(()=>actOnLink(access,{...input,amount:1}),{status:400});
  grant('super-admin');
  const {id}=actOnLink(staff,input);
  assert.equal(actOnLink(staff,input).replay,true);
  const send={ref,action:'send',request:randomUUID(),id};
  assert.equal(actOnLink(staff,send).replay,false);
  grant('box-office-manager');
  assert.throws(()=>actOnLink(staff,input),{status:403});
  assert.throws(()=>actOnLink(staff,send),{status:403});
  assert.throws(()=>actOnLink(staff,{...send,request:randomUUID()}),{status:403});
  assert.throws(()=>actOnLink(staff,{ref,id,action:'pay',request:randomUUID()}),{status:404});
  assert.equal(linkPanel(access.user,ref)?.items[0].amount,165000);
  assert.equal(actOnLink(access,{ref,id,action:'pay',request:randomUUID()}).replay,false);
  const last=paymentRecord(access.user,ref).receipts.at(-1)!;
  assert.equal(last.amount,165000);
  assert.equal(last.fee,1000);
  assert.equal(linkPanel(access.user,ref)?.items[0].status,'used');
});
