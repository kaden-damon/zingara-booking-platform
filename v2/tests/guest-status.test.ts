import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {audit,db} from '../lib/db';
import type {Access} from '../lib/access';
import {installAuth} from '../lib/auth-store';
import {placeGuest,reviewGuest,reserveGuest,recoverGuest,ownOrder,ownOrders,renameTicket,ticketPass} from '../lib/guest';
import {ticketDocumentRequest,type GuestDraft} from '../lib/guest-types';
import {ticketDocument} from '../lib/guest-documents';
import {reinstate} from '../lib/reinstate';
import {expireHolds} from '../lib/checkout';
import {overrideDue,validateExpiry} from '../lib/expired-order';
import {readBookingContact,saveLockedBookingContact} from '../lib/register-edits';
import {readPayments} from '../lib/calendar-financial';
import {changeBookingLock} from '../lib/booking-locks';
import {paymentRecord,recordEft,correctEft} from '../lib/payments';
import {actOnLink,linkPanel} from '../lib/balance-links';
import {lookup} from '../lib/register';
import {canTransferUnissued,transferBooking,transferOptions} from '../lib/register-transfer';
import {findBooking} from '../lib/management';
import {amendGuests} from '../lib/amend';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const owner:Access={user:{name:'Fictional Owner',role:'owner',id:'owner'},check(){},checkFresh(){}};
store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('owner','Fictional Owner','owner','test','unused','paired')");
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
let next=0;
function show(full=false,venue='cape-town'){
  const id=++next;
  store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30','active',0,?,'{}','{}')")
    .run(id,venue,'2099-04-'+String(id).padStart(2,'0'),JSON.stringify({enabled:true,
      paymentPolicy:full?'full-payment-only':'standard',zonePrices:{'golden-circle':1250}}));
  return id;
}
function make(expired:boolean|'legacy'=false,full=false){
  const showId=show(full),actor='fictional-'+showId,key=randomUUID();
  const buyer:Access={...owner,user:{id:actor,role:'reviewer',name:'Sample Buyer'}};
  const draft:GuestDraft={kind:'booking',showId,venue:'cape-town',zone:'golden-circle',guests:2,first:'Test',last:'Guest',
    email:actor+'@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',
    meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const {version}=reviewGuest(draft);
  const ref=expired?reserveGuest(actor,draft,key,version,true):placeGuest(actor,draft,key,version,true).ref;
  const {id:raw,expires}=store.prepare('SELECT b.id,h.expires FROM bookings b JOIN checkout_holds h ON h.booking_id=b.id WHERE b.ref=?').get(ref)!;
  const id=Number(raw);
  if(expired){
    if(expired==='legacy'){
      // Exercise the previous digest shape independently of the new writer.
      store.prepare("INSERT INTO checkout_decisions VALUES(?,?,'expired',0,?)").run(id,randomUUID(),expires);
      store.prepare("UPDATE bookings SET status='cancelled',archived=1 WHERE id=?").run(id);
      const prior=store.prepare(`SELECT b.ref,b.id,b.customer_id,b.show_id,b.guests,b.total,b.zone,b.subtotal,b.addons,b.discount,
        o.actor,o.fingerprint,o.summary,h.started,h.expires,h.due,h.fee,d.outcome,d.gross,d.decided
        FROM bookings b JOIN guest_orders o ON o.booking_id=b.id JOIN checkout_holds h ON h.booking_id=b.id
        JOIN checkout_decisions d ON d.booking_id=b.id WHERE b.id=?`).get(id);
      audit('local-checkout','checkout.expired',ref,{booking:id,reason:'Public payment hold expired',
        before:'pending_payment',after:'cancelled',supersededBy:null,
        proof:createHash('sha256').update(JSON.stringify(prior)).digest('hex')});
    }else assert.equal(expireHolds(Number(expires)),1);
    assert.equal(ownOrders(actor).length,0);
    assert.throws(()=>ownOrder(actor,ref),{status:404});
  }
  const editor=randomUUID(),lockId=changeBookingLock(owner,{ref,action:'acquire',editor}).lock!.id;
  const preview={ref,editor,lockId,action:'preview'};
  const restore=()=>{
    const result=reinstate(owner,preview);
    assert.ok('revision' in result&&result.unpaid);
    return reinstate(owner,{...preview,action:'reinstate',request:randomUUID(),revision:result.revision});
  };
  const eft=(amount:string)=>recordEft(owner,{confirmed:true,note:'Checked test receipt',ref,amount,received:'2025-01-01',request:randomUUID(),bank:randomUUID(),
    version:paymentRecord(owner.user,ref).version});
  const link=(partial=false)=>actOnLink(owner,{ref,revision:linkPanel(owner.user,ref)!.revision,request:randomUUID(),
    ...partial?{action:'create-guest-deposit',guests:1}:{action:'create'}}).id;
  const pay=(id:string)=>actOnLink(buyer,{ref,id,action:'pay',request:randomUUID()});
  const check=(payment:number,balance:number,fee:number)=>{
    const list=ownOrders(actor);
    assert.deepEqual(list.map(o=>o.ref),[ref]);
    const order=ownOrder(actor,ref);
    for(const summary of [list[0].summary,order])
      assert.deepEqual([summary.payment,summary.balance,summary.fee,summary.total],[payment,balance,fee,payment+balance]);
    assert.equal(list[0].status,order.status);
    return order;
  };
  const historical=()=>store.prepare(`SELECT o.request,o.fingerprint,o.summary,h.due,h.fee,d.outcome,d.gross,d.decided
    FROM guest_orders o JOIN checkout_holds h ON h.booking_id=o.booking_id JOIN checkout_decisions d ON d.booking_id=o.booking_id
    WHERE o.booking_id=?`).get(id)!;
  return {actor,key,id,ref,showId,restore,preview,eft,link,pay,check,historical};
}

test('history and detail agree on corrected EFTs, partial payment fees and final settlement while checkout evidence stays fixed',()=>{
  const {ref,id,actor,eft,link,pay,check,historical,preview}=make();
  const original=historical();
  check(110000,140000,1000);
  const {receipt}=eft('25.01');
  check(112501,137499,1000);
  const correction={ref,receipt,version:paymentRecord(owner.user,ref).version,request:randomUUID(),amount:'0'};
  assert.throws(()=>correctEft(owner,correction),{status:409});
  changeBookingLock(owner,{...preview,action:'release'});
  correctEft(owner,correction);
  check(110000,140000,1000);
  const part=link(true);
  assert.equal(check(110000,140000,1000).linkAmount,55000);
  pay(part);
  assert.equal(check(165000,85000,2000).balanceLink,undefined);
  const remaining=link();
  assert.equal(check(165000,85000,2000).linkAmount,85000);
  pay(remaining);
  const order=check(250000,0,3000);
  assert.equal(order.balanceLink,undefined);
  assert.deepEqual(historical(),original);
  assert.deepEqual(readPayments([{id:String(id),amountPaid:2500}]).map(r=>[r.amount,r.transactionFeeAmount]),
    [[1100,10],[550,10],[850,10]]);
  assert.equal(ownOrders(actor+'-other').length,0);
  assert.throws(()=>ownOrder(actor+'-other',ref),{status:404});
  store.prepare('UPDATE bookings SET imported=1 WHERE id=?').run(id);
  assert.equal(ownOrders(actor).length,0);
  assert.throws(()=>ownOrder(actor,ref),{status:404});
});

test('an amendment archives the prior projection separately from current receipts and leaves both histories immutable',()=>{
  const {id,preview,eft,check,historical}=make();
  const original=historical();
  eft('40');
  const input={...preview,previous:2,guests:3};
  const result=amendGuests(owner,input);
  assert.ok('revision' in result);
  amendGuests(owner,{...input,action:'save',reason:'Fictional guest list change',revision:result.revision,request:randomUUID()});
  const history=()=>store.prepare('SELECT before_state,after_state FROM booking_amendments WHERE booking_id=?').get(id)!;
  const amendment=history(),before=JSON.parse(String(amendment.before_state));
  assert.deepEqual([before.paid,before.balance],[114000,136000]);
  assert.deepEqual([before.priorOrder.payment,before.priorOrder.balance,before.priorOrder.fee],[110000,140000,1000]);
  assert.equal(before.priorOrder.total,250000);
  assert.equal(check(114000,261000,1000).amendment?.depositDue,51000);
  const amended=historical();
  eft('510');
  assert.equal(check(165000,210000,1000).tickets.filter(t=>t.issued).length,3);
  assert.deepEqual(history(),amendment);
  assert.deepEqual(historical(),amended);
  assert.deepEqual({...amended,summary:original.summary},{...original});
});

test('unpaid restored checkout suppresses tickets before the original deposit, then follows verified transfers with the original proof',async()=>{
  const {ref,id,actor,key,restore,check,link,pay,preview,historical}=make(true);
  const expiry=()=>String(store.prepare("SELECT data FROM events WHERE target=? AND action='checkout.expired'").get(ref)?.data);
  const original=historical(),proof=expiry();
  assert.equal(JSON.parse(proof).performance.showId,JSON.parse(String(original.summary)).showId);
  assert.ok(!proof.includes(actor)&&!proof.includes(key)&&!proof.includes('example.invalid'));
  restore();
  const unpaid=check(0,250000,0);
  assert.equal(unpaid.paymentRequired,110000);
  assert.equal(unpaid.manageable,false);
  assert.equal(unpaid.experience,undefined);
  assert.deepEqual(unpaid.tickets,[]);
  await assert.rejects(ticketDocument(actor,ticketDocumentRequest(unpaid,null),()=>{}),{status:409});
  const first=link(true);
  assert.equal(ownOrder(actor,ref).balanceLink,first);
  pay(first);
  const partial=check(55000,195000,1000);
  assert.equal(partial.paymentRequired,55000);
  assert.equal(partial.tickets.length,0);
  assert.equal(partial.manageable,false);
  assert.deepEqual(recoverGuest(actor,key),{ref:null,checkout:{closed:true}});
  pay(link(true));
  const issued=check(110000,140000,2000);
  assert.equal(issued.paymentRequired,undefined);
  assert.equal(issued.tickets.filter(t=>t.issued).length,2);
  assert.equal(lookup(ref)!.booking.amendable,0);
  assert.throws(()=>amendGuests(owner,{...preview,previous:2,guests:3}),{status:409});
  const contact=readBookingContact(owner.user,ref);
  saveLockedBookingContact(owner.user,{...contact,request:randomUUID(),editor:preview.editor,lockId:preview.lockId,
    values:{...contact.values,email:'edited@example.invalid',notes:'Local change'}},owner.checkFresh);
  assert.equal(overrideDue(id),0);
  const ticket=issued.tickets[0];
  renameTicket(actor,ref,ticket.id,ticket.revision,'Fictional Guest',undefined,{email:'fictional@example.invalid'});
  const secret=ticketPass(actor,ref,ticket.id).code;
  assert.ok(secret);
  changeBookingLock(owner,{...preview,action:'release'});
  for(const venue of ['johannesburg','cape-town']){
    const destination=show(false,venue);
    const options=transferOptions(owner.user,ref),choice=options.shows.find(s=>s.id===destination);
    assert.ok(choice);
    transferBooking(owner,{ref,destination,revision:options.revision,signature:choice.signature,request:randomUUID()});
    const moved=check(110000,140000,2000);
    assert.equal(moved.showId,destination);
    assert.equal(ownOrders(actor)[0].summary.venue,venue);
    assert.ok(ticketPass(actor,ref,ticket.id).code===secret);
    assert.equal(overrideDue(id),0);
    assert.equal(expiry(),proof);
  }
  pay(link());
  check(250000,0,3000);
  assert.equal(readPayments([{id:String(id),amountPaid:2500}]).length,3);
  assert.equal(expiry(),proof);
  assert.deepEqual({...historical(),summary:original.summary},{...original});
});

test('full-payment overrides keep even the last cent due ineligible and refuse substituted financial terms',()=>{
  const {ref,id,restore,eft,check,preview}=make(true,true);
  const details=store.prepare('SELECT details FROM bookings WHERE id=?').get(id)!.details;
  const change=()=>store.prepare("UPDATE bookings SET details=json_set(details,'$.pricingProvenance.depositPerPerson',1) WHERE id=?").run(id);
  change();
  assert.throws(()=>reinstate(owner,preview),{status:409});
  store.prepare('UPDATE bookings SET details=? WHERE id=?').run(details,id);
  restore();
  eft('2499.99');
  const before=check(249999,1,0);
  assert.ok(before.fullOnly&&before.paymentRequired===1&&!before.tickets.length);
  change();
  assert.throws(()=>paymentRecord(owner.user,ref),{status:409});
  store.prepare('UPDATE bookings SET details=? WHERE id=?').run(details,id);
  eft('0.01');
  assert.equal(check(250000,0,0).tickets.filter(t=>t.issued).length,2);
  store.prepare("UPDATE guest_orders SET fingerprint='substituted' WHERE ref=?").run(ref);
  assert.throws(()=>overrideDue(id),{status:409});
});

test('inconsistent receipt totals and an unresolved buyout never advertise working guest passes',()=>{
  const {ref,actor,id,showId,check}=make();
  const order=check(110000,140000,1000);
  store.prepare('UPDATE shows SET buyout=1 WHERE id=?').run(showId);
  const closed=check(110000,140000,1000);
  assert.equal(closed.tickets.length,0);
  assert.equal(closed.experience,undefined);
  assert.equal(closed.manageable,false);
  assert.throws(()=>ticketPass(actor,ref,order.tickets[0].id));
  store.prepare('UPDATE shows SET buyout=0 WHERE id=?').run(showId);
  const forged=order.tickets[0];
  store.prepare("UPDATE tickets SET status='checked_in' WHERE id=?").run(forged.id);
  assert.deepEqual(check(110000,140000,1000).tickets,[]);
  assert.throws(()=>renameTicket(actor,ref,forged.id,forged.revision,'Fictional Guest'),{status:409});
  assert.throws(()=>ticketPass(actor,ref,order.tickets[1].id),{status:409});
  store.prepare("UPDATE tickets SET status='valid' WHERE id=?").run(forged.id);
  store.prepare('UPDATE receipts SET amount=amount-1 WHERE booking_id=?').run(id);
  assert.equal(ownOrders(actor)[0].status,'review');
  assert.throws(()=>ownOrder(actor,ref),{status:409});
});

test('legacy digest survives a transfer and remains distinct from earlier bare expiry records',()=>{
  const {ref,id,restore,eft,check,preview}=make('legacy');
  assert.equal(validateExpiry(id).required,110000);
  restore();
  eft('1100');
  changeBookingLock(owner,{...preview,action:'release'});
  const destination=show(false,'johannesburg');
  const options=transferOptions(owner.user,ref),choice=options.shows.find(s=>s.id===destination);
  assert.ok(choice);
  transferBooking(owner,{ref,destination,revision:options.revision,signature:choice.signature,request:randomUUID()});
  assert.equal(overrideDue(id),0);
  assert.equal(check(110000,140000,0).showId,destination);
  const actor='historical';
  const draft:GuestDraft={kind:'booking',showId:show(),venue:'cape-town',zone:'golden-circle',guests:2,first:'Prior',last:'Guest',
    email:'historical@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',
    meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const bare=reserveGuest(actor,draft,randomUUID(),reviewGuest(draft).version,true);
  const old=Number(store.prepare('SELECT id FROM bookings WHERE ref=?').get(bare)?.id);
  store.prepare("INSERT INTO checkout_decisions SELECT booking_id,?,'expired',0,expires FROM checkout_holds WHERE booking_id=?").run(randomUUID(),old);
  store.prepare("UPDATE bookings SET status='cancelled',payment='cancelled',archived=1 WHERE id=?").run(old);
  audit('local-checkout','checkout.expired',bare,{booking:old});
  assert.throws(()=>validateExpiry(old),{status:409});
  assert.deepEqual(ownOrders(actor),[]);
  assert.equal(store.prepare('SELECT payment FROM bookings WHERE id=?').get(old)?.payment,'cancelled');
});

test('bounded history applies the buyer and visibility filters before the 50-order limit',()=>{
  const actor='history',ids=Array.from({length:3},()=>show());
  for(const id of ids)store.prepare("UPDATE shows SET status='sold_out' WHERE id=?").run(id);
  const refs:string[]=[];
  for(let index=0;index<51;index++){
    const draft:GuestDraft={kind:'waitlist',showId:ids[index%3],venue:'cape-town',zone:'',guests:2,
      first:'Queue',last:'Example',email:'history-'+index+'@example.invalid',phone:'+27 82 123 45'+String(index).padStart(2,'0'),
      company:'',callback:false,attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
    refs.push(placeGuest(actor,draft,randomUUID(),reviewGuest(draft).version,true).ref);
  }
  const draft:GuestDraft={kind:'booking',showId:show(),venue:'cape-town',zone:'golden-circle',guests:2,first:'History',last:'Guest',
    email:'history@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',
    meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  reserveGuest(actor,draft,randomUUID(),reviewGuest(draft).version,true);
  placeGuest('different-buyer',draft,randomUUID(),reviewGuest(draft).version,true);
  const listed=ownOrders(actor);
  assert.deepEqual(listed.map(row=>row.ref),refs.reverse().slice(0,50));
  assert.ok(listed.every(row=>row.status==='received'&&row.summary.kind==='waitlist'&&row.summary.fee===0));
  assert.equal(expireHolds(Date.now()+60*60000),1);
});

test('only a proven reinstatement moves before issuance and private lookup waits for successful settlement evidence',()=>{
  const {actor,id,ref,restore,check,link,pay,preview,eft,historical}=make(true);
  const customer={...owner,user:{...owner.user,id:actor,role:'reviewer' as const}};
  const find=(venue='cape-town',access=customer)=>findBooking(access,{action:'find',bookingReference:ref,verificationType:'email',
    emailAddress:actor+'@example.invalid',location:venue});
  const original=historical();
  assert.equal(canTransferUnissued(owner.user,ref),false);
  restore();
  changeBookingLock(owner,{...preview,action:'release'});
  assert.equal(canTransferUnissued(owner.user,ref),true);
  assert.equal(canTransferUnissued(customer.user,ref),false);
  const full=show(true),first=show(false,'johannesburg'),second=show(false,'johannesburg');
  const go=(destination:number)=>{
    const options=transferOptions(owner.user,ref);
    const dest=options.shows.find(s=>s.id===destination);
    assert.ok(dest);
    return {ref,destination,revision:options.revision,signature:dest.signature,request:randomUUID()};
  };
  assert.throws(()=>find(),{status:404});
  assert.throws(()=>transferOptions(customer.user,ref,'0821234567'),{status:409});
  assert.ok(!transferOptions(owner.user,ref).shows.find(s=>s.id===full));
  const previous=link(true),move=go(first);
  assert.equal(transferBooking(owner,move).show,first);
  assert.equal(transferBooking(owner,move).replay,true);
  assert.throws(()=>pay(previous),{status:409});
  assert.equal(check(0,250000,0).balanceLink,undefined);
  assert.equal(overrideDue(id),110000);
  assert.equal(store.prepare('SELECT count(*) n FROM outbox WHERE booking_id=?').get(id)?.n,0);
  eft('1099.99');
  assert.throws(()=>find('johannesburg'),{status:404});
  assert.equal(transferBooking(owner,go(second)).show,second);
  assert.equal(check(109999,140001,0).tickets.length,0);
  eft('0.01');
  assert.equal(check(110000,140000,0).tickets.filter(t=>t.issued).length,2);
  assert.equal(canTransferUnissued(owner.user,ref),false);
  assert.throws(()=>find('cape-town'),{status:404});
  assert.throws(()=>find('johannesburg',{...customer,user:{...customer.user,id:'another'}}),{status:404});
  assert.deepEqual(find('johannesburg'),{ref});
  const third=show();
  transferBooking(owner,go(third));
  assert.deepEqual(find(),{ref});
  assert.deepEqual({...historical(),summary:original.summary},{...original});
  audit('fictional','booking.tickets-restored',ref,{show:third,guests:2,receipt:0});
  assert.throws(()=>find(),{status:404});
});

test('only an untouched unpaid full-payment agreement can move into a full-payment show without settlement',()=>{
  const {id,ref,restore,check,preview,eft}=make(true,true);
  restore();
  changeBookingLock(owner,{...preview,action:'release'});
  const destination=show(true);
  const options=transferOptions(owner.user,ref),choice=options.shows.find(s=>s.id===destination);
  assert.ok(choice&&options.unissued);
  transferBooking(owner,{ref,destination,revision:options.revision,signature:choice.signature,request:randomUUID()});
  assert.equal(overrideDue(id),250000);
  assert.equal(check(0,250000,0).tickets.length,0);
  eft('2499.99');
  const other=show(true);
  assert.ok(!transferOptions(owner.user,ref).shows.some(s=>s.id===other));
  eft('0.01');
  assert.equal(check(250000,0,0).tickets.filter(t=>t.issued).length,2);
});
