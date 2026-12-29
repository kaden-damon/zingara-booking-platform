import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,mkdirSync,mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {getPublicDietaryAddonCatalogue} from '@/lib/bookingAddons';
import {db} from '../lib/db';
import {changeExtras,type ExtrasView} from '../lib/booking-extras';
import type {Access} from '../lib/access';
import {installAuth} from '../lib/auth-store';
import {placeGuest,reviewGuest,ownOrder,renameTicket,ticketPass} from '../lib/guest';
import {ticketDocumentRequest,type GuestDraft} from '../lib/guest-types';
import {ticketDocument} from '../lib/guest-documents';
import {processAdmission,verifyTicketBooking} from '../lib/admission';
import {recordEft,paymentRecord,collectionRecord,correctEft} from '../lib/payments';
import {linkPanel,actOnLink,ownBalance} from '../lib/balance-links';
import {manageBooking} from '../lib/management';
import {changeBookingLock,BookingLockError} from '../lib/booking-locks';
import {changeStaff,operationalProfile} from '../lib/staff';
import {lookup} from '../lib/register';
import {bookingOperationalStaffIds} from '@/lib/bookingOperationalAuthority';
import {reductionReviews,refundEvidence} from '../lib/refund-review';
import {amendGuests,checkStandardCapacity,type AmendmentPreview} from '../lib/amend';
import {verifyAmendment} from '../lib/amend-proof';
import {financialReport,readPayments} from '../lib/calendar-financial';
import {transferBooking,transferOptions} from '../lib/register-transfer';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const owner:Access={user:{name:'Fictional Owner',role:'owner',id:'owner'},check(){},checkFresh(){}};
const other:Access={...owner,user:{name:'Fictional Staff',role:'reviewer',id:'other'}};
for(const {user} of [owner,other]){
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'test','unused','paired')").run(user.id,user.name,user.role);
}
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  config.operationalSettings.publicBookings[venue]={...config.operationalSettings.publicBookings[venue],enabled:true,opensAt:null};
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const insert=store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,?,'{}','{}')");
let index=0;
function setup(guests=3,full=false,meals:Record<string,number>={}){
  const show=++index,actor='fictional-'+show;
  insert.run(show,'2099-02-20',JSON.stringify({enabled:true,paymentPolicy:full?'full-payment-only':'standard',zonePrices:{'golden-circle':1250}}));
  const venue=Object.keys(meals).length?'johannesburg':'cape-town';
  store.prepare('UPDATE shows SET venue=? WHERE id=?').run(venue,show);
  const draft:GuestDraft={kind:'booking',showId:show,venue,zone:'golden-circle',
    guests,first:'Test',last:'Guest',email:actor+'@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,
    attending:'',requests:'',meals,consent:true,ageVersion:ageRestrictionPolicy.version};
  const booking=placeGuest(actor,draft,randomUUID(),reviewGuest(draft).version,true);
  const {ref}=booking;
  const editor=randomUUID();
  const lockId=changeBookingLock(owner,{ref,action:'acquire',editor}).lock!.id;
  const current=()=>store.prepare('SELECT * FROM bookings WHERE ref=?').get(ref)!;
  const id=Number(current().id);
  const tickets=()=>store.prepare('SELECT t.id,t.status,n.name FROM tickets t JOIN guest_ticket_names n ON t.id=n.id WHERE t.booking_id=? ORDER BY t.id').all(id);
  const receipts=()=>store.prepare('SELECT * FROM receipts WHERE booking_id=? ORDER BY id').all(id);
  const preview=(next:number,allocation='review-refund')=>{
    const previous=Number(current().guests);
    const input={action:'preview',ref,editor,lockId,previous,guests:next,...next<previous?{disposition:allocation}:{}};
    const result=amendGuests(owner,input) as AmendmentPreview;
    return {result,input,save:{...input,action:'save',reason:'Fictional guest list change',revision:result.revision,request:randomUUID()}};
  };
  const eft=(amount:number)=>{
    const payment=paymentRecord(owner.user,ref);
    return recordEft(owner,{confirmed:true,note:'Checked test receipt',ref,version:payment.version,received:'2025-01-01',bank:'Test '+randomUUID(),amount:(amount/100).toFixed(2),request:randomUUID()});
  };
  const inspect=(entry=ref)=>processAdmission(owner,{action:'inspect',show,entry}).record;
  return {ref,show,booking,actor,id,tickets,receipts,current,preview,eft,inspect,editor,lockId};
}

test('increase preserves the original ticket unit, locks, fee and identities, invalidates the old link and requires the missing deposit',()=>{
  const {ref,id,show,current,actor,booking,tickets,receipts,preview,inspect,eft}=setup(2);
  assert.equal(booking.price,125000);
  const first=booking.tickets[0].id;
  const code=ticketPass(actor,ref,first).code!;
  renameTicket(actor,ref,booking.tickets[1].id,1,'Named Guest');
  const before=tickets(),paid=receipts();
  const panel=linkPanel(owner.user,ref)!;
  const link=actOnLink(owner,{action:'create',ref,request:randomUUID(),revision:panel.revision});
  store.prepare("UPDATE shows SET pricing=json_set(pricing,'$.zonePrices.golden-circle',1899) WHERE id=?").run(show);
  const {result,save}=preview(3);
  assert.deepEqual([result.total,result.additional,result.paid,result.balance,result.depositDue],[375000,125000,110000,265000,55000]);
  assert.deepEqual(tickets(),before);
  assert.equal(current().guests,2);
  assert.deepEqual(amendGuests(owner,save),{ref,guests:3,replay:false});
  assert.deepEqual(amendGuests(owner,save),{ref,guests:3,replay:true});
  assert.throws(()=>amendGuests(owner,{...save,guests:4}),{status:409});
  assert.equal(store.prepare('SELECT status FROM balance_links WHERE id=?').get(link.id)?.status,'stale');
  assert.deepEqual(tickets().slice(0,2),before);
  assert.equal(tickets().length,3);
  assert.deepEqual(receipts(),paid);
  assert.equal(verifyAmendment(id)?.depositDue,55000);
  assert.throws(()=>inspect(code),/deposit/);
  assert.equal(ticketPass(actor,ref,first).code,null);
  assert.ok(ownOrder(actor,ref).tickets.every(t=>!t.issued));
  assert.throws(()=>verifyTicketBooking(ref,show),{status:409});
  verifyTicketBooking(ref,show,{allowPendingAmendment:true});
  eft(55000);
  assert.equal(verifyAmendment(id)?.depositDue,0);
  assert.equal(ticketPass(actor,ref,first).code,code);
  assert.equal(inspect(code).balance,210000);
  assert.equal(ownOrder(actor,ref).tickets.filter(t=>t.issued).length,3);
  const evidence=readPayments([{id:String(id),amountPaid:1650}]);
  assert.deepEqual(evidence.map(p=>[p.amount,p.transactionFeeAmount]),[[1100,10],[550,0]]);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='booking.guests-amended' AND target=?").get(ref)?.n,1);
  assert.throws(()=>store.prepare('DELETE FROM booking_amendments WHERE booking_id=?').run(id),/retained/);
  assert.throws(()=>store.prepare("UPDATE booking_amendments SET after_state='{}' WHERE booking_id=?").run(id),/immutable/);
});

test('early deposit reductions keep paid value distinct from bar, refund review and remaining ticket allocations',()=>{
  for(const [disposition,bar,review,applied] of [['review-refund',0,55000,0],['bar-credit',55000,0,0],['outstanding-balance',0,0,55000]] as const){
    const {actor,booking,ref,id,preview,inspect,receipts,tickets,current}=setup();
    const removed=booking.tickets[2].id;
    const retired=ticketPass(actor,ref,removed).code!;
    const retained=ticketPass(actor,ref,booking.tickets[0].id).code!;
    const before=receipts();
    const {result,save}=preview(2,disposition);
    assert.deepEqual([result.barCredit,result.refundReview,result.applied,result.released,result.forfeited],[bar,review,applied,70000,0]);
    assert.equal(result.fullRefundWindow,true);
    amendGuests(owner,save);
    assert.deepEqual(verifyAmendment(id)?.retired,[removed]);
    assert.equal(verifyAmendment(id)?.ticketPaidAmount,110000+applied);
    const {report}=financialReport(owner,{search:ref});
    assert.equal(report.revenue.ticketSubtotal,2500);
    assert.equal(report.successfulPayments.rows[0].ticketSaleAmount,2500);
    assert.equal(report.cash.refunds,0);
    assert.deepEqual(tickets().map(t=>t.status),['valid','valid','cancelled']);
    assert.equal(ticketPass(actor,ref,removed).code,null);
    assert.throws(()=>inspect(retired),{status:404});
    assert.equal(inspect(retained).balance,140000-applied);
    assert.equal(ownOrder(actor,ref).tickets.length,2);
    assert.equal(ownOrder(actor,ref).manageable,false);
    const order=ownOrder(actor,ref);
    assert.deepEqual(order.amendment,{forfeited:0,refundReview:review,barCredit:bar,depositDue:0});
    assert.equal(order.total,order.guests*order.price+order.addons+bar+review);
    assert.deepEqual(receipts(),before);
    assert.equal(current().total,305000-applied);
    assert.equal(current().subtotal,current().total);
    assert.equal(JSON.parse(String(current().details)).valueAllocation.disposition,disposition);
    assert.throws(()=>preview(3),/financial agreement/);
    assert.throws(()=>preview(1),/financial agreement/);
  }
});

test('partial EFT first releases unpaid tickets, fully paid reductions retain every cent and never auto-refund',()=>{
  const partial=setup();
  partial.eft(5000);
  const change=partial.preview(2);
  assert.equal(change.result.released,125000);
  assert.equal(change.result.refundReview,0);
  assert.throws(()=>partial.preview(2,'bar-credit'),/valid allocation/);
  amendGuests(owner,change.save);
  assert.equal(partial.inspect().balance,80000);
  const full=setup();
  full.eft(210000);
  const paid=full.receipts();
  const reduction=full.preview(2);
  assert.equal(reduction.result.refundReview,125000);
  assert.equal(reduction.result.total,375000);
  assert.equal(reduction.result.balance,0);
  assert.throws(()=>full.preview(2,'outstanding-balance'),/valid allocation/);
  amendGuests(owner,reduction.save);
  assert.equal(full.current().payment,'fully_paid');
  assert.equal(full.inspect().balance,0);
  assert.deepEqual(full.receipts(),paid);
});

test('the five-day cutoff changes under lock, preserving the penalty and invalidating stale previews',t=>{
  const boundary=Date.parse('2099-02-15T19:30:00+02:00');
  t.mock.timers.enable({apis:['Date'],now:boundary});
  const {preview,current,inspect}=setup();
  const early=preview(2);
  assert.equal(early.result.fullRefundWindow,true);
  t.mock.timers.tick(1);
  assert.throws(()=>amendGuests(owner,early.save),{status:409});
  assert.equal(current().guests,3);
  const late=preview(2);
  assert.equal(late.result.fullRefundWindow,false);
  assert.equal(late.result.forfeited,55000);
  assert.equal(late.result.refundReview,0);
  amendGuests(owner,late.save);
  assert.equal(inspect().balance,140000);
});

test('ownership, tab lease, source, entitlement, status and immutable receipt evidence all gate the operation',()=>{
  const {preview,current,actor,ref,booking,editor,lockId}=setup();
  const {input,save}=preview(4);
  assert.throws(()=>amendGuests(other,input),{status:403});
  assert.throws(()=>amendGuests(owner,{...input,lockId:undefined}),BookingLockError);
  assert.throws(()=>amendGuests(owner,{...save,editor:randomUUID()}),BookingLockError);
  for(const extra of [{guests:0},{guests:3},{guests:20},{guests:2.5},{price:100},{waivePenalty:true},{disposition:'bar-credit'}])
    assert.throws(()=>amendGuests(owner,{...input,...extra}),{status:400});
  for(const sql of [
    "UPDATE bookings SET archived=1 WHERE id=?",
    "UPDATE bookings SET imported=1 WHERE id=?",
    "UPDATE bookings SET status='cancelled' WHERE id=?",
    "UPDATE bookings SET entitlements='[{}]' WHERE id=?",
    "UPDATE bookings SET details=json_set(details,'$.pricingProvenance.agreedPricePerPerson',1) WHERE id=?",
    "UPDATE bookings SET details=json_set(details,'$.guestAmendment','unproven') WHERE id=?",
    "UPDATE receipts SET fee=fee+1 WHERE booking_id=?",
    "UPDATE receipts SET status='refunded' WHERE booking_id=?",
    "UPDATE tickets SET status='cancelled' WHERE booking_id=?"
  ]){
    const changed=setup();
    const stale=changed.preview(4).save;
    assert.ok(store.prepare(sql).run(changed.id).changes);
    const prior=[changed.current(),changed.tickets(),changed.receipts()];
    assert.throws(()=>amendGuests(owner,stale));
    assert.deepEqual([changed.current(),changed.tickets(),changed.receipts()],prior);
  }
  renameTicket(actor,ref,booking.tickets[1].id,1,'New Alias');
  assert.throws(()=>amendGuests(owner,save),{status:409});
  const fresh=preview(4);
  changeBookingLock(owner,{ref,editor,lockId,action:'release'});
  assert.throws(()=>amendGuests(owner,fresh.save),BookingLockError);
  assert.equal(current().guests,3);
  const full=setup(3,true);
  assert.throws(()=>full.preview(4),{status:409});
});

test('a late reauthentication failure rolls back new credentials, amended amounts, stale links and evidence',()=>{
  const {preview,current,tickets,ref,id}=setup(2);
  const panel=linkPanel(owner.user,ref)!;
  actOnLink(owner,{action:'create',ref,revision:panel.revision,request:randomUUID()});
  const {save}=preview(4);
  const before=current(),passes=tickets();
  const count=()=>store.prepare('SELECT count(*) n FROM booking_amendments WHERE booking_id=?').get(id)?.n;
  const n=count();
  let checks=0;
  const revoked={...owner,checkFresh(){if(++checks===3)throw Error('session changed')}};
  assert.throws(()=>amendGuests(revoked,save),/session changed/);
  assert.deepEqual(current(),before);
  assert.deepEqual(tickets(),passes);
  assert.equal(count(),n);
  assert.equal(linkPanel(owner.user,ref)?.items[0].status,'active');
  amendGuests(owner,save);
  assert.equal(current().guests,4);
  assert.equal(count(),1);
});

test('internal sales remain independent from public settings, while capacity, pair quota, protected shows and seating block',()=>{
  const {show,preview,current}=setup();
  const status=store.prepare('UPDATE shows SET status=? WHERE id=?');
  for(const value of ['sold_out','inactive','blackout']){
    status.run(value,show);
    assert.equal(preview(4).result.additional,125000);
  }
  for(const value of ['archived','venue_closure','special_event']){
    status.run(value,show);
    assert.throws(()=>preview(4));
  }
  status.run('active',show);
  const create=store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance)
    VALUES(?,?,?,'online',?,'confirmed','fully_paid','golden-circle',1,1,0)`);
  for(let i=0;i<TWO_SEATER_BOOKING_LIMIT;i++)create.run(randomUUID(),show,current().customer_id,2);
  assert.throws(()=>checkStandardCapacity(show,{guests:0,zone:'golden-circle'},2),/two-guest/);
  const pair=preview(2);
  assert.deepEqual(pair.result.twoSeaterOverride,{pairs:TWO_SEATER_BOOKING_LIMIT,limit:TWO_SEATER_BOOKING_LIMIT,role:'super-admin'});
  assert.throws(()=>amendGuests(owner,pair.save),/two-guest/);
  create.run(randomUUID(),show,current().customer_id,999);
  assert.throws(()=>preview(4),/not enough seats/);
  const manual=setup();
  store.prepare("INSERT INTO tables VALUES(999999,?,'unknown','golden-circle',2,'booked',?,NULL,1,1,0,NULL,NULL)").run(manual.show,manual.id);
  assert.throws(()=>manual.preview(4));
  assert.equal(manual.current().guests,3);
});

test('valid add-ons are retained on increase, priced reductions remain restricted and partial admissions refuse edits',()=>{
  const meal=getPublicDietaryAddonCatalogue('johannesburg').find(a=>a.price>0)!;
  const source=setup(3,false,{[meal.id]:1});
  const before=source.current();
  assert.ok(Number(before.addons)>0);
  assert.throws(()=>source.preview(2),/add-ons/);
  const next=source.preview(4);
  amendGuests(owner,next.save);
  assert.equal(source.current().addons,before.addons);
  assert.equal(source.current().total,Number(before.total)+125000);
  const other=setup();
  const first=other.inspect();
  processAdmission(owner,{action:'admit',show:other.show,entry:other.ref,version:first.version,selection:first.tickets[0].id,request:randomUUID()});
  assert.throws(()=>other.preview(4));
});

test('following a reduction, transfer retains the live credentials only and an unrelated cancellation cannot be hidden',()=>{
  const {preview,booking,ref,actor,id,inspect,editor,lockId}=setup();
  const code=ticketPass(actor,ref,booking.tickets[0].id).code!;
  const retired=ticketPass(actor,ref,booking.tickets[2].id).code!;
  amendGuests(owner,preview(2,'bar-credit').save);
  const target=++index;
  insert.run(target,'2099-03-15','{}');
  changeBookingLock(owner,{action:'release',ref,editor,lockId});
  const options=transferOptions(owner.user,ref);
  const next=options.shows.find(s=>s.id===target)!;
  transferBooking(owner,{ref,revision:options.revision,destination:target,signature:next.signature,request:randomUUID()});
  assert.throws(()=>inspect(code));
  assert.equal(processAdmission(owner,{action:'inspect',entry:code,show:target}).record.guests,2);
  assert.throws(()=>processAdmission(owner,{action:'inspect',entry:retired,show:target}));
  store.prepare("UPDATE tickets SET status='cancelled' WHERE id=?").run(booking.tickets[0].id);
  assert.throws(()=>verifyAmendment(id),{status:409});
  assert.throws(()=>verifyTicketBooking(ref,target),{status:409});
});

test('an assigned deposit link collects only the shortfall with a separate fee and cannot be substituted or replayed',()=>{
  const {actor,id,ref,preview,inspect,current,receipts}=setup(2);
  const buyer={...other,user:{...other.user,id:actor}};
  const increase=preview(3);
  amendGuests(owner,increase.save);
  const panel=linkPanel(owner.user,ref)!;
  assert.equal(panel.deposit,55000);
  const create={ref,action:'create-deposit',revision:panel.revision,request:randomUUID()};
  assert.throws(()=>actOnLink(other,create),{status:403});
  assert.throws(()=>actOnLink(owner,{...create,amount:1}));
  const link=actOnLink(owner,create);
  assert.deepEqual(actOnLink(owner,create),{id:link.id,replay:true});
  assert.throws(()=>actOnLink(owner,{...create,request:randomUUID()}),{status:409});
  const item=ownBalance(buyer.user,link.id)!;
  assert.deepEqual([item.status,item.amount,item.fee,item.deposit],['active',55000,1000,true]);
  assert.equal(ownBalance(other.user,link.id),undefined);
  assert.equal(ownOrder(actor,ref).balanceLink,link.id);
  assert.equal(ownOrder(actor,ref).manageable,false);
  assert.equal(paymentRecord(owner.user,ref).manageable,false);
  const send={action:'send',id:link.id,ref,request:randomUUID()};
  actOnLink(owner,send);
  assert.equal(actOnLink(owner,send).replay,true);
  const messages=store.prepare("SELECT payload FROM outbox WHERE booking_id=? AND topic='balance-link'").all(id);
  assert.equal(messages.length,1);
  assert.equal(JSON.parse(String(messages[0].payload)).amount,55000);
  const pay={action:'pay',ref,id:link.id,request:randomUUID()};
  assert.throws(()=>actOnLink(other,pay),{status:404});
  assert.throws(()=>actOnLink(buyer,{...pay,ref:'ZNG-OTHER1'}),{status:404});
  assert.throws(()=>actOnLink(buyer,{...pay,amount:1}));
  assert.equal(receipts().length,1);
  actOnLink(buyer,pay);
  assert.equal(actOnLink(buyer,pay).replay,true);
  assert.throws(()=>actOnLink(buyer,{...pay,request:randomUUID()}),{status:409});
  assert.deepEqual(receipts().map(r=>[r.amount,r.fee]),[[110000,1000],[55000,1000]]);
  assert.deepEqual([current().paid,current().balance,current().payment],[165000,210000,'deposit_paid']);
  assert.equal(verifyAmendment(id)?.depositDue,0);
  assert.equal(inspect().balance,210000);
  assert.equal(ownOrder(actor,ref).manageable,true);
  assert.equal(paymentRecord(owner.user,ref).manageable,true);
  assert.equal(linkPanel(owner.user,ref)?.deposit,0);
  const change=preview(2,'bar-credit');
  assert.equal(change.result.barCredit,55000);
  amendGuests(owner,change.save);
  assert.equal(verifyAmendment(id)?.ticketPaidAmount,110000);
  assert.equal(ownOrder(actor,ref).manageable,false);
  assert.equal(paymentRecord(owner.user,ref).manageable,false);
  const cancellation={action:'cancellation-preview',ref,mobile:'+27 82 123 4567'};
  assert.throws(()=>manageBooking(owner,cancellation,true),{status:409});
  assert.throws(()=>manageBooking(buyer,cancellation),{status:404});
  assert.equal(inspect().balance,140000);
});

test('a changed shortfall invalidates the old deposit request without capturing money',()=>{
  const {actor,ref,preview,receipts}=setup(2);
  const buyer={...other,user:{...other.user,id:actor}};
  amendGuests(owner,preview(3).save);
  const initial=linkPanel(owner.user,ref)!;
  const link=actOnLink(owner,{action:'create-deposit',ref,revision:initial.revision,request:randomUUID()});
  const before=receipts();
  amendGuests(owner,preview(4).save);
  assert.equal(ownBalance(buyer.user,link.id)?.status,'stale');
  assert.equal(linkPanel(owner.user,ref)?.deposit,110000);
  assert.throws(()=>actOnLink(buyer,{action:'pay',ref,id:link.id,request:randomUUID()}),{status:409});
  assert.throws(()=>actOnLink(owner,{action:'create-deposit',ref,revision:initial.revision,request:randomUUID()}),{status:409});
  assert.deepEqual(receipts(),before);
});

test('an increased booking with the full deposit can still be cancelled using the saved basis, preserving payment evidence',()=>{
  const {actor,ref,preview,receipts,eft,current,tickets,inspect}=setup(2);
  const buyer={...other,user:{...other.user,id:actor}};
  amendGuests(owner,preview(3).save);
  const input={action:'cancellation-preview',ref,mobile:'+27821234567'};
  assert.throws(()=>manageBooking(buyer,input),{status:409});
  eft(55000);
  const before=receipts();
  const state=manageBooking(buyer,input);
  assert.ok('policy' in state);
  assert.equal(state.policy.paidAmount,1650);
  assert.equal(state.policy.automaticRefundEligible,false);
  const save={...input,action:'cancel',revision:state.revision,request:randomUUID(),reason:'Fictional change'};
  manageBooking(buyer,save);
  assert.deepEqual(receipts(),before);
  assert.equal(current().status,'cancelled');
  assert.ok(tickets().every(t=>t.status==='cancelled'));
  assert.throws(()=>inspect());
  assert.equal(ownOrder(actor,ref).status,'cancelled');
});

test('stale PDFs and ZIPs reject withdrawn identities and outstanding deposits, current retained credentials still render',async()=>{
  const {actor,ref,preview,booking,eft}=setup(2);
  const original=ticketDocumentRequest(booking,null);
  amendGuests(owner,preview(3).save);
  const increased=ownOrder(actor,ref);
  assert.deepEqual(increased.amendment,{forfeited:0,refundReview:0,barCredit:0,depositDue:55000});
  const all=ticketDocumentRequest(increased,null);
  const last=ticketDocumentRequest(increased,increased.tickets[2].id);
  await assert.rejects(ticketDocument(actor,original,()=>{}),{status:409});
  await assert.rejects(ticketDocument(actor,all,()=>{}),{status:409});
  eft(55000);
  const pdf=await ticketDocument(actor,last,()=>{});
  assert.equal(pdf.headers.get('content-type'),'application/pdf');
  amendGuests(owner,preview(2,'review-refund').save);
  await assert.rejects(ticketDocument(actor,last,()=>{}),{status:409});
  await assert.rejects(ticketDocument(actor,all,()=>{}),{status:409});
  const current=ownOrder(actor,ref);
  const zip=await ticketDocument(actor,ticketDocumentRequest(current,null),()=>{});
  assert.equal(zip.headers.get('content-type'),'application/zip');
  assert.equal(current.tickets.length,2);
  assert.equal(current.amendment?.refundReview,55000);
});

test('competing reduction allocations under the same tab produce one amendment, one retirement and one retained bucket',async()=>{
  const {id,preview}=setup();
  const commands=[preview(2,'review-refund').save,preview(2,'bar-credit').save];
  const folder=mkdtempDisposableSync(join(tmpdir(),'z2-amend-'));
  const children:ReturnType<typeof spawn>[]=[];
  try{
    const dir=join(folder.path,'.state'),file=join(dir,'qa.sqlite');
    mkdirSync(dir,{mode:0o700});
    store.prepare('VACUUM INTO ?').run(file);
    chmodSync(file,0o600);
    const initial=new DatabaseSync(file);
    initial.exec('PRAGMA journal_mode=WAL');
    initial.close();
    const attempts=commands.map(command=>{
      const child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',`
        import {amendGuests} from './lib/amend.ts';
        import {db} from './lib/db.ts';
        process.chdir(process.argv[1]);
        const user=JSON.parse(process.argv[2]),access={user,check(){},checkFresh(){}};
        try{db()}catch(error){process.stdout.write('database open failed '+error.code+' '+error.errcode);process.exit(2)}
        process.stdout.write('ready');
        process.stdin.once('data',data=>{
          try{
            const command=JSON.parse(data);
            const result=amendGuests(access,command);
            process.exitCode=!result.replay&&amendGuests(access,command).replay?0:3;
          }catch(error){process.exitCode=error.status===409?1:2}
        });
      `,folder.path,JSON.stringify(owner.user)],{stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH,NODE_ENV:'test',Z2_QA:'1',Z2_MEMORY:'0'}});
      children.push(child);
      const done=once(child,'exit').then(([code])=>code);
      const ready=Promise.race([once(child.stdout,'data').then(([data])=>String(data)),done.then(()=>'closed')]);
      return {child,command,ready,done};
    });
    assert.deepEqual(await Promise.all(attempts.map(a=>a.ready)),['ready','ready']);
    for(const attempt of attempts)attempt.child.stdin.end(JSON.stringify(attempt.command));
    assert.deepEqual((await Promise.all(attempts.map(a=>a.done))).sort(),[0,1]);
    const audit=new DatabaseSync(file,{readOnly:true});
    try{
      const saved=audit.prepare('SELECT after_state FROM booking_amendments WHERE booking_id=?').all(id);
      assert.equal(saved.length,1);
      const {retired,live,refundReview,barCredit}=JSON.parse(String(saved[0].after_state));
      assert.deepEqual([retired.length,live.length,refundReview+barCredit],[1,2,55000]);
      assert.equal(audit.prepare("SELECT count(*) n FROM tickets WHERE booking_id=? AND status='cancelled'").get(id)?.n,1);
      assert.equal(audit.prepare("SELECT count(*) n FROM receipts WHERE booking_id=?").get(id)?.n,1);
      assert.deepEqual(audit.prepare('PRAGMA foreign_key_check').all(),[]);
      assert.equal(audit.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok');
    }finally{audit.close()}
  }finally{
    for(const child of children)if(child.exitCode===null&&!child.killed)child.kill();
    folder.remove();
  }
});

test('a per-guest request rechecks the agreed rate, blocks early admission and caps the final charge',()=>{
  const {actor,id,ref,preview,current,inspect}=setup(2);
  const buyer={...other,user:{...other.user,id:actor}};
  amendGuests(owner,preview(4).save);
  const start=(guests:number)=>({ref,action:'create-guest-deposit',revision:linkPanel(owner.user,ref)!.revision,guests,request:randomUUID()});
  const request=start(1);
  for(const guests of [undefined,'1',1.5,0,-1,5,null])assert.throws(()=>actOnLink(owner,{...request,guests}));
  assert.throws(()=>actOnLink(owner,{...request,amount:300}));
  assert.throws(()=>actOnLink(other,request),{status:403});
  const first=actOnLink(owner,request);
  assert.throws(()=>actOnLink(owner,{...request,guests:2}),{status:409});
  assert.deepEqual(actOnLink(owner,request),{id:first.id,replay:true});
  const pay=(id:string)=>actOnLink(buyer,{action:'pay',ref,id,request:randomUUID()});
  assert.equal(ownBalance(buyer.user,first.id)?.amount,55000);
  pay(first.id);
  assert.equal(verifyAmendment(id)?.depositDue,55000);
  assert.throws(()=>inspect(),{status:409});
  assert.equal(ownOrder(actor,ref).tickets.some(t=>t.issued),false);
  const second=actOnLink(owner,start(4));
  pay(second.id);
  assert.equal(inspect().balance,115000);
  const last=actOnLink(owner,start(4));
  assert.equal(ownBalance(buyer.user,last.id)?.amount,115000);
  pay(last.id);
  assert.equal(current().balance,0);
  assert.equal(inspect().balance,0);
  assert.deepEqual(readPayments([{id:String(id),amountPaid:5000}]).map(p=>[p.amount,p.transactionFeeAmount]),
    [[1100,10],[550,10],[2200,10],[1150,10]]);
  assert.throws(()=>store.prepare('DELETE FROM balance_guest_deposits WHERE link=?').run(last.id),/Immutable/);
});

test('saved percentage deposits use the party fraction, never missing terms or full-only agreements',()=>{
  const {id,ref,actor}=setup(3);
  const selected=()=>actOnLink(owner,{action:'create-guest-deposit',ref,guests:2,revision:linkPanel(owner.user,ref)!.revision,request:randomUUID()});
  store.prepare("UPDATE bookings SET details=json_remove(details,'$.pricingProvenance.depositPerPerson') WHERE id=?").run(id);
  assert.throws(()=>selected(),{status:409});
  store.prepare("UPDATE bookings SET details=json_set(details,'$.depositPercentage',20,'$.paymentOption','deposit') WHERE id=?").run(id);
  const {id:link}=selected();
  assert.equal(ownBalance({...other.user,id:actor},link)?.amount,50000);
  store.prepare("UPDATE bookings SET details=json_set(details,'$.paymentPolicy','full-payment-only') WHERE id=?").run(id);
  assert.equal(ownBalance({...other.user,id:actor},link)?.status,'stale');
  assert.throws(()=>selected(),{status:409});
});

test('a verified amendment needs a distinct reason, binds it to the request and never infers a named staff exception',()=>{
  const source=setup();
  const {save,result}=source.preview(4);
  assert.equal(result.twoSeaterOverride,null);
  for(const reason of [undefined,'   ',333,'  guest\nnames  ','x'.repeat(501)]){
    assert.throws(()=>amendGuests(owner,{...save,reason}),{status:400});
  }
  assert.throws(()=>amendGuests(owner,{...save,twoSeaterOverrideReason:'Staff override'}),{status:400});
  assert.equal(source.current().guests,3);
  const reason='Additional guest confirmed';
  assert.equal(amendGuests(owner,{...save,reason:' '+reason+' '}).replay,false);
  assert.equal(amendGuests(owner,{...save,reason}).replay,true);
  assert.throws(()=>amendGuests(owner,{...save,reason:'Changed evidence'}),{status:409});
  assert.equal(store.prepare(`SELECT json_extract(e.data,'$.reason') reason FROM events e
    JOIN booking_amendments a ON e.id=a.event WHERE a.request=?`).get(save.request)?.reason,reason);
  const pair=setup();
  const review=pair.preview(2).save;
  assert.throws(()=>amendGuests(owner,{...review,twoSeaterOverrideReason:'Not needed'}),{status:400});
});

test('the live two-guest limit, role, venue and tab are rechecked before recording one separate override audit and reduction',()=>{
  const {current,ref,show,editor,lockId}=setup();
  changeBookingLock(owner,{action:'release',ref,editor,lockId});
  const target='override-staff',staff:Access={...owner,user:{id:target,name:'Fictional Manager',role:'reviewer'}};
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','test','unused','paired')")
    .run(target,staff.user.name);
  const grant=(role:string,revision:number,venue='cape-town')=>changeStaff(owner,{target,role,venues:[venue],version:1,revision});
  const insert=store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance)
    VALUES(?,?,?,'online',2,'confirmed','fully_paid','golden-circle',1,1,0)`);
  const add=()=>insert.run(randomUUID(),show,current().customer_id);
  for(let i=0;i<TWO_SEATER_BOOKING_LIMIT;i++)add();
  const review={ref,previous:3,guests:2,disposition:'review-refund',action:'preview'};
  grant('box-office',0);
  assert.throws(()=>amendGuests(staff,review),{status:403});
  grant('box-office-manager',1,'johannesburg');
  assert.throws(()=>changeBookingLock(staff,{action:'acquire',ref,editor}),{status:403});
  grant('box-office-manager',2);
  const access=changeBookingLock(staff,{action:'acquire',ref,editor});
  const input={...review,editor,lockId:access.lock!.id};
  const preview=()=>amendGuests(staff,input) as AmendmentPreview;
  const before=preview();
  assert.deepEqual(before.twoSeaterOverride,{pairs:TWO_SEATER_BOOKING_LIMIT,limit:TWO_SEATER_BOOKING_LIMIT,role:'box-office-manager'});
  const cmd={...input,action:'save',request:randomUUID(),revision:before.revision,reason:'Changed dinner party size',
    twoSeaterOverrideReason:'Manager approved the available pair'};
  const evidence=()=>store.prepare(`SELECT actor,data FROM events WHERE action='booking.two-seater-limit-override' AND target=?`).all(ref);
  for(const twoSeaterOverrideReason of [undefined,'','ab','x'.repeat(501),true])
    assert.throws(()=>amendGuests(staff,{...cmd,twoSeaterOverrideReason}),{status:400});
  assert.throws(()=>amendGuests(staff,{...cmd,reason:''}),{status:400});
  add();
  assert.throws(()=>amendGuests(staff,cmd),{status:409});
  const save={...cmd,revision:preview().revision};
  let checks=0;
  assert.throws(()=>amendGuests({...staff,checkFresh(){if(++checks===3)throw Error('session revoked')}},save),/session revoked/);
  assert.equal(current().guests,3);
  assert.equal(evidence().length,0);
  assert.equal(amendGuests(staff,save).replay,false);
  assert.equal(amendGuests(staff,save).replay,true);
  assert.throws(()=>amendGuests(staff,{...save,twoSeaterOverrideReason:'Another reason'}),{status:409});
  assert.equal(current().guests,2);
  assert.equal(evidence().length,1);
  const entry=evidence()[0],data=JSON.parse(String(entry.data));
  assert.equal(entry.actor,target);
  assert.equal(data.reason,save.twoSeaterOverrideReason);
  assert.equal(data.before.pairs,TWO_SEATER_BOOKING_LIMIT+1);
  assert.equal(data.after.pairs,TWO_SEATER_BOOKING_LIMIT+2);
  assert.equal(data.role,'box-office-manager');
  assert.equal(data.atVenue,'cape-town');
  assert.equal(data.request,save.request);
  grant('venue-manager',3);
  assert.throws(()=>amendGuests(staff,save),{status:403});
});

test('catalogue amendments keep admissions, payments, guest changes and locked evidence consistent',()=>{
  const {current,ref,editor,lockId,inspect,tickets,receipts,preview,actor}=setup();
  const original=current(),priorTickets=tickets(),priorReceipts=receipts();
  const context={ref,editor,lockId,guests:3};
  const {revision,amount,choices}=changeExtras(owner,{...context,action:'read'}) as ExtrasView;
  assert.equal(amount,0);
  assert.ok(choices.some(c=>c.id==='dietary-vegan'&&c.unit===0));
  const command={...context,action:'save',revision,request:randomUUID(),quantities:{'dietary-vegan':2}};
  for(const quantities of [{'dietary-vegan':1.1},{'dietary-vegan':0},{'unknown':1},{'vip-bar':-2},{'tarot-reading':1}]){
    assert.throws(()=>changeExtras(owner,{...command,quantities}));
  }
  assert.throws(()=>changeExtras(owner,{...command,paid:1}));
  assert.throws(()=>changeExtras(owner,{...command,editor:randomUUID()}));
  let calls=0;
  assert.throws(()=>changeExtras({...owner,check(){if(++calls===2)throw Error('revoked')}},command),/revoked/);
  assert.deepEqual(current(),original);
  assert.deepEqual(changeExtras(owner,command),{ref,replay:false});
  assert.deepEqual(changeExtras(owner,command),{ref,replay:true});
  assert.throws(()=>changeExtras(owner,{...command,quantities:{'vip-bar':2}}),{status:409});
  assert.throws(()=>changeExtras(owner,{...command,request:randomUUID()}),{status:409});
  assert.equal(JSON.parse(String(current().details)).addons[0].quantity,2);
  assert.deepEqual(tickets(),priorTickets);
  assert.deepEqual(receipts(),priorReceipts);
  assert.equal(inspect().balance,original.balance);
  assert.equal(ownOrder(actor,ref).total,original.total);
  const more=preview(4);
  amendGuests(owner,more.save);
  assert.equal(JSON.parse(String(current().details)).addons[0].quantity,2);
  assert.equal(current().total,Number(original.total)+125000);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='booking.addons-updated' AND target=?").get(ref)?.n,1);
});

test('equal-value dietary substitution holds only new orders, blocks late increases and never permits price overrides',t=>{
  const original=setup(3,false,{'dietary-strictly-halaal':2});
  const {ref,editor,lockId,current,receipts,id}=original;
  const context={ref,editor,lockId,guests:3};
  const view=changeExtras(owner,{...context,action:'read'}) as ExtrasView;
  assert.equal(view.amount,50000);
  const command={...context,action:'save',revision:view.revision,request:randomUUID(),quantities:{'dietary-kosher':1}};
  assert.throws(()=>changeExtras(owner,{...command,quantities:{'dietary-kosher':{quantity:1,unitPrice:100}}}));
  assert.throws(()=>changeExtras(owner,{...command,quantities:{}}),{status:403});
  const money=()=>[current().total,current().paid,current().addons,current().balance,receipts()];
  const before=money();
  changeExtras(owner,command);
  assert.deepEqual(money(),before);
  assert.equal(JSON.parse(String(current().details)).addons[0].id,'dietary-kosher');
  const notices=store.prepare("SELECT count(*) n FROM staff_operational_notices WHERE topic='dietary-order' AND event LIKE ?");
  assert.equal(notices.get(id+':addons-%')?.n,1);
  changeExtras(owner,command);
  assert.equal(notices.get(id+':addons-%')?.n,1);
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2099-02-17T19:30:00.000+02:00')});
  const late=setup(3,false,{'dietary-strictly-halaal':2});
  const lock={ref:late.ref,editor:late.editor,lockId:late.lockId,guests:3};
  const next=changeExtras(owner,{...lock,action:'read'}) as ExtrasView;
  t.mock.timers.tick(1);
  assert.throws(()=>changeExtras(owner,{...command,...lock,request:randomUUID(),revision:next.revision}),/72 hours/);
});

// Bind only this in-memory database. The login and venue assignment are
// fictional. The ten identifiers come from the release's immutable allowlist.
function namedFixture(source:ReturnType<typeof setup>,profile:string,venue='cape-town'){
  const {ref,editor,lockId,current}=source;
  const target='native-'+source.show;
  const staff:Access={...owner,user:{id:target,name:'Fictional Box Office',role:'reviewer'}};
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','test','unused','paired')")
    .run(target,staff.user.name);
  changeStaff(owner,{target,version:1,revision:0,role:'box-office',venues:[venue]});
  assert.equal(operationalProfile(staff.user),undefined);
  assert.throws(()=>collectionRecord(staff.user,ref),{status:403});
  changeBookingLock(owner,{action:'release',editor,lockId,ref});
  store.prepare("DELETE FROM staff_profile_bindings WHERE profile=?").run(profile);
  store.prepare("INSERT INTO staff_profile_bindings VALUES(?,?,1,1,1)").run(target,profile);
  const lease={editor,ref,lockId:changeBookingLock(staff,{action:'acquire',ref,editor}).lock!.id};
  const change=(guests:number,disposition='review-refund')=>{
    const previous=Number(current().guests);
    const preview={...lease,action:'preview',previous,guests,...guests<previous?{disposition}:{}};
    const result=amendGuests(staff,preview) as AmendmentPreview;
    return {preview,result,save:{...preview,action:'save',revision:result.revision,request:randomUUID()}};
  };
  const extras=(quantities:Record<string,number>)=>{
    const input={...lease,guests:Number(current().guests)};
    const view=changeExtras(staff,{...input,action:'read'}) as ExtrasView;
    assert.equal(view.canPrice,true);
    return {...input,action:'save',request:randomUUID(),revision:view.revision,quantities};
  };
  return {staff,lease,target,change,extras};
}

test('each bound profile saves a scoped adjustment directly, without inheriting Accounts or acting after revocation',()=>{
  for(const profile of bookingOperationalStaffIds){
    const source=setup();
    const {staff,change,target}=namedFixture(source,profile);
    const {ref}=source;
    assert.equal(operationalProfile(staff.user,'johannesburg'),undefined);
    assert.equal(operationalProfile(staff.user,'cape-town'),profile);
    assert.throws(()=>paymentRecord(staff.user,ref),{status:403});
    assert.throws(()=>reductionReviews(staff.user),{status:403});
    const {preview,save}=change(2);
    assert.throws(()=>amendGuests(staff,{...preview,profile}),{status:400});
    assert.equal(amendGuests(staff,save).replay,false);
    assert.equal(lookup(ref,staff.user)?.booking.amendable,1);
    assert.equal(lookup(ref,owner.user)?.booking.amendable,0);
    const audit=store.prepare("SELECT actor,data FROM events WHERE target=? AND action='booking.guests-amended'").get(ref)!;
    assert.equal(audit.actor,target);
    assert.equal(JSON.parse(String(audit.data)).profile,profile);
    assert.equal(JSON.parse(String(audit.data)).reason,'');
    changeStaff(owner,{target,role:'box-office',venues:['johannesburg'],version:1,revision:1});
    assert.equal(operationalProfile(staff.user),undefined);
    assert.throws(()=>amendGuests(staff,save),{status:403});
    assert.throws(()=>collectionRecord(staff.user,ref),{status:403});
  }
});

test('retained receipts survive a second reduction, notes, increase, reinstated deposit, rollback and admission',()=>{
  const source=setup(5);
  const {ref,id,current,receipts,tickets,inspect,actor}=source;
  const {staff,change,extras}=namedFixture(source,bookingOperationalStaffIds[0]);
  const original=receipts(),ids=tickets().map(t=>t.id);
  const first=change(4);
  assert.equal(first.result.refundReview,55000);
  amendGuests(staff,first.save);
  const firstReview=reductionReviews(owner.user,ref)[0];
  const approval={action:'review-reduction',ref,version:firstReview.version,request:randomUUID(),note:'Evidence inspected'};
  manageBooking(owner,approval,true);
  const second=change(3);
  assert.equal(second.result.refundReview,55000);
  assert.equal(second.result.released,125000);
  amendGuests(staff,second.save);
  assert.throws(()=>manageBooking(owner,{...approval,request:randomUUID(),version:firstReview.version+1},true),{status:409});
  const latest=reductionReviews(owner.user,ref)[0];
  assert.equal(latest.count,1);
  assert.equal(latest.notes[0].amendment,firstReview.amendment);
  assert.equal(latest.notes[0].note,approval.note);
  assert.deepEqual(verifyAmendment(id)?.retired,ids.slice(3));
  const before=change(5);
  const add=extras({'dietary-vegan':1});
  assert.deepEqual(changeExtras(staff,add),{ref,replay:false});
  assert.throws(()=>amendGuests(staff,before.save),{status:409});
  const increase=change(5);
  const prior=[current(),tickets(),receipts()];
  let calls=0;
  assert.throws(()=>amendGuests({...staff,checkFresh(){if(++calls===3)throw Error('revoked')}},increase.save),/revoked/);
  assert.deepEqual([current(),tickets(),receipts()],prior);
  assert.equal(amendGuests(staff,increase.save).replay,false);
  assert.equal(amendGuests(staff,increase.save).replay,true);
  assert.deepEqual(receipts(),original);
  assert.equal(verifyAmendment(id)?.depositDue,55000);
  assert.equal(verifyAmendment(id)?.refundReview,55000);
  assert.equal(refundEvidence(owner,ref).review,55000);
  assert.throws(()=>inspect(),/deposit/);
  const panel=linkPanel(staff.user,ref)!;
  assert.equal(panel.deposit,55000);
  const link=actOnLink(staff,{action:'create-deposit',ref,revision:panel.revision,request:randomUUID()});
  const buyer={...other,user:{...other.user,id:actor}};
  const payment={ref,action:'pay',id:link.id,request:randomUUID()};
  assert.equal(ownBalance(buyer.user,link.id)?.amount,55000);
  assert.equal(actOnLink(buyer,payment).replay,false);
  assert.equal(actOnLink(buyer,payment).replay,true);
  assert.equal(inspect().balance,350000);
  assert.deepEqual(verifyAmendment(id)?.retired,ids.slice(3));
  assert.equal(ownOrder(actor,ref).tickets.filter(t=>t.issued).length,5);
  assert.equal(reductionReviews(owner.user,ref)[0].notes.length,1);
  assert.deepEqual(receipts().map(r=>[r.amount,r.fee]),[[275000,1000],[55000,1000]]);
  assert.equal(financialReport(owner,{search:ref}).report.revenue.ticketSubtotal,6250);
  const history=JSON.parse(String(current().details)).valueAllocationHistory;
  assert.deepEqual(history.map((h:{guestCount:number})=>h.guestCount),[4,3]);
  store.prepare("UPDATE bookings SET details=json_set(details,'$.valueAllocationHistory[0].refundReviewAmount',0) WHERE id=?").run(id);
  assert.throws(()=>verifyAmendment(id),{status:409});
});

test('bound staff record and correct exactly one manual receipt without refund, accounting access or secret evidence',()=>{
  const source=setup(3),{ref,receipts,current,inspect}=source;
  const {staff,lease,target}=namedFixture(source,bookingOperationalStaffIds[1]);
  changeBookingLock(staff,{action:'release',...lease});
  const record=()=>collectionRecord(staff.user,ref);
  const payment={ref,amount:'99.99',version:record().version,received:'2025-01-01',bank:randomUUID(),request:randomUUID()};
  const initial=receipts();
  assert.throws(()=>recordEft(staff,{...payment,bank:''}),{status:400});
  const saved=recordEft(staff,payment);
  assert.equal(recordEft(staff,payment).replay,true);
  assert.equal(current().paid,174999);
  assert.equal(record().receipts.at(-1)?.bank,null);
  assert.equal(record().receipts.at(-1)?.note,null);
  assert.ok(!JSON.stringify(record()).includes(payment.bank));
  assert.equal(record().correctable?.id,saved.receipt);
  assert.throws(()=>paymentRecord(staff.user,ref),{status:403});
  const correction={ref,receipt:saved.receipt,request:randomUUID(),version:record().version,amount:'99.98'};
  assert.throws(()=>correctEft(staff,{...correction,receipt:initial[0].id}),{status:409});
  const evidence=store.prepare("SELECT * FROM eft_evidence WHERE receipt=?");
  const original=evidence.get(saved.receipt);
  let calls=0;
  assert.throws(()=>correctEft({...staff,checkFresh(){if(++calls===2)throw Error('expired')}},correction),/expired/);
  assert.equal(current().paid,174999);
  assert.equal(correctEft(staff,correction).replay,false);
  assert.equal(correctEft(staff,correction).replay,true);
  assert.equal(inspect().balance,200002);
  assert.deepEqual(receipts()[0],initial[0]);
  assert.deepEqual(evidence.get(saved.receipt),original);
  const prior=record().version;
  changeStaff(owner,{target,role:'box-office',venues:['johannesburg'],version:1,revision:1});
  assert.throws(()=>correctEft(staff,correction),{status:403});
  assert.throws(()=>recordEft(staff,{...payment,version:prior}),{status:403});
  assert.equal(current().paid,174998);
});

test('named add-ons retain the unit, remove a paid portion to review, restore price and survive subsequent changes',()=>{
  const source=setup(3,false,{'dietary-strictly-halaal':1});
  const {ref,id,current,receipts,inspect,actor}=source;
  source.eft(Number(current().balance));
  const {staff,extras,change}=namedFixture(source,bookingOperationalStaffIds[2],'johannesburg');
  const original=receipts(),before=current();
  const remove=extras({});
  let calls=0;
  assert.throws(()=>changeExtras({...staff,checkFresh(){if(++calls===2)throw Error('expired')}},remove),/expired/);
  assert.deepEqual(current(),before);
  assert.equal(changeExtras(staff,remove).replay,false);
  assert.equal(changeExtras(staff,remove).replay,true);
  assert.equal(current().addons,0);
  assert.equal(current().balance,0);
  assert.equal(refundEvidence(owner,ref).review,25000);
  assert.equal(ownOrder(actor,ref).amendment?.refundReview,25000);
  assert.equal(financialReport(owner,{search:ref}).report.revenue.ticketSubtotal,3750);
  const restore=extras({'dietary-strictly-halaal':1});
  assert.equal(changeExtras(staff,restore).replay,false);
  assert.equal(current().addons,25000);
  assert.equal(inspect().balance,25000);
  assert.equal(verifyAmendment(id)?.refundReview,25000);
  const add=change(4);
  assert.equal(add.result.additional,125000);
  amendGuests(staff,add.save);
  assert.equal(ownOrder(actor,ref).balance,150000);
  const removeAgain=change(3);
  assert.equal(removeAgain.result.refundReview,25000);
  amendGuests(staff,removeAgain.save);
  assert.equal(inspect().balance,25000);
  assert.deepEqual(receipts(),original);
  assert.equal(financialReport(owner,{search:ref}).report.revenue.ticketSubtotal,3750);
});

test('a named operator can explicitly allocate instead of the default late penalty, never by client override',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2099-02-15T19:31:00+02:00')});
  const source=setup();
  const {staff,change}=namedFixture(source,bookingOperationalStaffIds[3]);
  const ordinary=change(2);
  assert.equal(ordinary.result.forfeited,55000);
  assert.throws(()=>amendGuests(staff,{...ordinary.save,waivePenalty:true}),{status:400});
  const allocated=change(2,'bar-credit');
  assert.equal(allocated.result.forfeited,0);
  assert.equal(allocated.result.barCredit,55000);
  assert.throws(()=>amendGuests(staff,{...ordinary.save,disposition:'bar-credit'}),{status:409});
  amendGuests(staff,allocated.save);
  assert.equal(verifyAmendment(source.id)?.barCredit,55000);
  assert.equal(source.inspect().balance,140000);
});

test('bound staff can transfer to a restricted destination with the independent pair grant and no personal reason',()=>{
  const source=setup(3);
  const {ref,current,show}=source;
  const {staff,lease,change,target}=namedFixture(source,bookingOperationalStaffIds[4]);
  const special=++index;
  insert.run(special,'2099-03-15','{}');
  store.prepare("UPDATE shows SET status='special_event' WHERE id=?").run(special);
  const pair=store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance)
      VALUES(?,?,?,'online',2,'confirmed','deposit_paid','middle-ring',100,20,80)`);
  for(const d of [show,special])for(let n=0;n<TWO_SEATER_BOOKING_LIMIT;n++)pair.run(randomUUID(),d,current().customer_id);
  const next=change(2);
  assert.equal(next.result.twoSeaterOverride?.pairs,TWO_SEATER_BOOKING_LIMIT);
  amendGuests(staff,next.save);
  changeBookingLock(staff,{action:'release',...lease});
  const options=transferOptions(staff.user,ref);
  const dest=options.shows.find(d=>d.id===special);
  assert.ok(options.directSave&&dest?.restricted&&dest.twoSeaterOverride);
  const move={ref,destination:special,signature:dest.signature,revision:options.revision,request:randomUUID()};
  assert.equal(transferBooking(staff,move).show,special);
  assert.equal(transferBooking(staff,move).replay,true);
  const rows=store.prepare(`SELECT actor,data FROM events WHERE target=? AND action IN
    ('booking.two-seater-limit-override','booking.restricted-show-transfer-approved') ORDER BY id`).all(ref);
  assert.equal(rows.length,3);
  assert.ok(rows.every(s=>s.actor===target&&JSON.parse(String(s.data)).generated===true));
  changeStaff(owner,{target,version:1,revision:1,role:'venue-manager',venues:['cape-town']});
  store.prepare('UPDATE staff_profile_bindings SET grant_revision=2 WHERE actor=?').run(target);
  assert.ok(!transferOptions(staff.user,ref).shows.some(s=>s.id===show));
});
