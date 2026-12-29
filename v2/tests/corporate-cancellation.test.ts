import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {personFields,companyFields} from '../lib/customer-fields';
import {changeCustomer} from '../lib/customers';
import {importHistory,reconciliationDesk,sampleHistory} from '../lib/reconciliation';
import {readPayments} from '../lib/calendar-financial';
import {heldDietary} from '../lib/communications-dietary';
import {changeCorporate,reviewAllocation} from '../lib/corporate-office';
import {corporateCreate,corporateRecord} from '../lib/corporate-desk';
import {corporateCode} from '../lib/corporate-brief';
import {changeBookingLock} from '../lib/booking-locks';
import {paymentRecord,recordEft} from '../lib/payments';
import {processAdmission} from '../lib/admission';
import {cancellations,manageBooking} from '../lib/management';
import {refundEvidence} from '../lib/refund-review';
import {historicalAgreement} from './corporate-history.mjs';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const who=(id:string)=>({user:{id,name:'Local '+id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=who('owner'),desk=who('desk'),other=who('other'),floor=who('floor');
for(const {user} of [owner,desk,other,floor])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')")
    .run(user.id,user.name,user.role);
for(const {user} of [desk,other,floor])changeStaff(owner,{target:user.id,version:1,revision:0,
  role:user===floor.user?'floor-manager':'box-office',venues:[user===other.user?'johannesburg':'cape-town']});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(defaultVenueSettings));
const blank=(fields:Record<string,string>)=>Object.fromEntries(Object.keys(fields).map(k=>[k,'']));
const base={action:'create',id:null,revision:0,venue:'cape-town'};
const mobile='+27821234567';
const firm=changeCustomer(owner,{...base,tab:'companies',request:randomUUID(),values:{...blank(companyFields),legalName:'Fictional Office'}});
const person=changeCustomer(owner,{...base,tab:'customers',request:randomUUID(),
  values:{...blank(personFields),name:'Lia Snow',email:'lia@example.invalid',mobile}});
changeCustomer(owner,{tab:'customers',id:person.id,action:'link',request:randomUUID(),revision:1,companyRevision:1,company:firm.id});

const total=112400,partial=40951;
const conflict={status:409},forbidden={status:403};
function create(show:number,buyout=false,settled=false){
  store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,'{}','{}','{}')")
    .run(show,'2099-06-'+String(show).padStart(2,'0'));
  const d=corporateCreate(owner,show);
  const common={show,version:d.version,request:randomUUID(),contact:d.contacts[0].key,search:'',attending:'',requests:''};
  const {ref}=changeCorporate(owner,buyout?{...common,action:'buyout',expected:22,final:21,package:d.packages[0].id,agreed:71000001}:
    {...common,action:'create',ageVersion:ageRestrictionPolicy.version,consent:true,guests:5,basis:settled?'invoice-paid':'invoice-outstanding',
      ...settled?{eft:{amount:(total/100).toFixed(2),received:'2026-01-01',bank:'Fiction '+randomUUID(),
        note:'Fictional invoice settlement',confirmed:true}}:{},
      ticket:100000,gratuity:12500,discount:100,total,extras:[],seating:[{zoneId:'golden-circle',pax:2},{zoneId:'middle-ring',pax:3}]});
  assert.ok(ref);
  return ref;
}
function eft(ref:string,amount:number){
  return {ref,confirmed:true,note:'Fictional EFT evidence',version:paymentRecord(owner.user,ref).version,
    bank:'Fiction '+randomUUID(),request:randomUUID(),received:'2026-01-01',amount:(amount/100).toFixed(2)};
}
function preview(ref:string,access=owner){
  const result=manageBooking(access,{ref,action:'cancellation-preview'},true);
  assert.ok('policy' in result);
  const command={action:'cancel',ref,reason:'Fictional event cancelled',revision:result.revision,request:randomUUID()};
  return {command,policy:result.policy};
}
function cancelOnce({command,policy}:ReturnType<typeof preview>,access=owner){
  const {ref}=command;
  assert.deepEqual(manageBooking(access,command,true),{ref,replay:false});
  assert.deepEqual(manageBooking(access,command,true),{ref,replay:true});
  assert.throws(()=>manageBooking(access,{...command,reason:'Other event'},true),conflict);
  assert.throws(()=>manageBooking(access,{...command,request:randomUUID()},true),conflict);
  const rows=cancellations(owner.user,ref);
  assert.equal(rows.length,1);
  assert.deepEqual([rows[0].origin,rows[0].reason,rows[0].policy],['staff',command.reason,policy]);
  const events=store.prepare("SELECT actor,data FROM events WHERE action='booking.cancel' AND target=?").all(ref);
  assert.equal(events.length,1);
  assert.equal(events[0].actor,access.user.id);
  const event=JSON.parse(String(events[0].data));
  assert.equal(event.notice,'held-no-verified-recipient');
  assert.deepEqual([event.after,event.refundable,event.forfeited,event.atVenue],
    ['cancelled',Math.round(policy.refundableAmount*100),Math.round(policy.forfeitedAmount*100),'cape-town']);
  const saved=corporateRecord(owner,ref);
  assert.equal(saved.cancellable,false);
  assert.equal(store.prepare("SELECT 1 FROM outbox WHERE booking_id=? AND topic='cancellation-refund'").get(saved.id),undefined);
  assert.deepEqual([saved.status,saved.cancelled,saved.active,saved.canReseat,saved.increase,saved.recovery],
    ['cancelled',true,false,false,null,null]);
  const ledger=paymentRecord(owner.user,ref);
  assert.equal(ledger.lateEft,false);
  assert.equal(ledger.eligible,false);
  assert.equal(ledger.correctable,null);
  assert.throws(()=>recordEft(owner,eft(ref,saved.balance||1)),conflict);
  assert.deepEqual(paymentRecord(owner.user,ref),ledger);
  return saved;
}

test('unpaid Direct cancellation preserves the outstanding agreement without creating receipts, refunds or a recovery route',()=>{
  const ref=create(1),before=corporateRecord(owner,ref);
  const original=eft(ref,total),decision=preview(ref,desk);
  const p=decision.policy;
  assert.deepEqual([p.bookingKind,p.cutoffDays,p.refundState,p.automaticRefundEligible,p.manualRefundRequired,
    p.paidAmount,p.refundableAmount,p.forfeitedAmount],['corporate',7,'no-refund',false,false,0,0,0]);
  const saved=cancelOnce(decision,desk);
  assert.deepEqual([saved.payment,saved.state,saved.paid,saved.balance,saved.tickets],['pending_payment',before.state,0,total,[]]);
  assert.throws(()=>recordEft(owner,original),conflict);
  assert.equal(paymentRecord(owner.user,ref).receipts.length,0);
  assert.throws(()=>refundEvidence(owner,ref),conflict);
  assert.equal(cancellations(owner.user).some(r=>r.ref===ref),false);
});

test('a partial EFT invalidates the preview and only the original paid cents reach manual Accounts review',()=>{
  const ref=create(2),previous=preview(ref);
  const entry=eft(ref,partial),receipt=recordEft(owner,entry);
  const ledger=paymentRecord(owner.user,ref);
  assert.throws(()=>manageBooking(owner,previous.command,true),conflict);
  const decision=preview(ref),p=decision.policy;
  assert.deepEqual([p.bookingKind,p.paidAmount,p.refundableAmount,p.forfeitedAmount,p.automaticRefundEligible,p.manualRefundRequired],
    ['corporate',partial/100,partial/100,0,false,true]);
  const saved=cancelOnce(decision);
  assert.deepEqual([saved.paid,saved.balance,saved.payment,saved.tickets],[partial,total-partial,'deposit_paid',[]]);
  assert.deepEqual(recordEft(owner,entry),{receipt:receipt.receipt,replay:true});
  assert.deepEqual(paymentRecord(owner.user,ref).receipts,ledger.receipts);
  const evidence=refundEvidence(owner,ref);
  assert.deepEqual([evidence.paid,evidence.manual,evidence.review,evidence.forfeited,evidence.receipts,evidence.fees,
    evidence.eligible,evidence.singleGross,evidence.onlineGross],[partial,partial,partial,0,1,0,false,null,0]);
  const review={ref,action:'review',version:0,note:'Manual evidence checked',request:randomUUID()};
  assert.throws(()=>manageBooking(desk,review,true),forbidden);
  assert.throws(()=>refundEvidence(desk,ref),forbidden);
  assert.deepEqual(manageBooking(owner,review,true),{replay:false});
  assert.deepEqual(manageBooking(owner,review,true),{replay:true});
  assert.equal(cancellations(owner.user,ref)[0].count,1);
  assert.deepEqual(refundEvidence(owner,ref),evidence);
  store.prepare('UPDATE receipts SET amount=amount+1 WHERE id=?').run(receipt.receipt);
  assert.throws(()=>refundEvidence(owner,ref),conflict);
  store.prepare('UPDATE receipts SET amount=amount-1 WHERE id=?').run(receipt.receipt);
});

for(const offset of [0,1])test('fully settled Direct cancellation at seven days + '+offset+' ms uses the SAST cutoff and voids every pass',t=>{
  const show=12+offset,ref=create(show);
  recordEft(owner,eft(ref,partial));
  recordEft(owner,eft(ref,total-partial));
  const before=corporateRecord(owner,ref),receipts=paymentRecord(owner.user,ref).receipts;
  assert.equal(before.tickets.length,5);
  const ticket=before.tickets[0].id,entry=corporateCode(owner,ref,ticket);
  const inspection=processAdmission(desk,{entry,action:'inspect',show});
  const cutoff=Date.parse('2099-06-0'+(show-7)+'T17:30:00.000Z');
  t.mock.timers.enable({apis:['Date'],now:cutoff});
  const boundary=preview(ref);
  assert.equal(boundary.policy.cutoffAt,new Date(cutoff).toISOString());
  if(offset){
    t.mock.timers.setTime(cutoff+offset);
    assert.throws(()=>manageBooking(owner,boundary.command,true),conflict);
    assert.deepEqual(corporateRecord(owner,ref).tickets,before.tickets);
  }
  const decision=preview(ref),p=decision.policy;
  assert.deepEqual([p.bookingKind,p.cutoffDays,p.fullRefundWindow,p.automaticRefundEligible,p.manualRefundRequired,p.refundState],
    ['corporate',7,!offset,false,!offset,offset?'no-refund':'manual-refund-required']);
  assert.deepEqual([p.paidAmount,p.refundableAmount,p.forfeitedAmount],[total/100,offset?0:total/100,offset?total/100:0]);
  const saved=cancelOnce(decision);
  assert.deepEqual([saved.state,saved.payment,saved.balance,saved.paid],[before.state,'fully_paid',0,total]);
  assert.deepEqual(saved.tickets,before.tickets.map(t=>({...t,status:'cancelled'})));
  assert.throws(()=>corporateCode(owner,ref,ticket));
  assert.throws(()=>processAdmission(desk,{entry,show,action:'inspect'}));
  assert.throws(()=>processAdmission(desk,{entry,show,action:'admit',selection:ticket,request:randomUUID(),version:inspection.record.version}));
  assert.deepEqual(paymentRecord(owner.user,ref).receipts,receipts);
  assert.equal(cancellations(owner.user).some(r=>r.ref===ref),!offset);
  if(!offset){
    const evidence=refundEvidence(owner,ref);
    assert.deepEqual([evidence.paid,evidence.manual,evidence.review,evidence.receipts,evidence.eligible,evidence.onlineGross],
      [total,total,total,2,false,0]);
  }else assert.throws(()=>manageBooking(owner,{ref,action:'review',request:randomUUID(),version:0,note:'No credit due'},true),conflict);
});

test('cancellation requires a current venue grant, staff access, a reason and a free editor, with rollback on revocation',()=>{
  const ref=create(3);
  recordEft(owner,eft(ref,total));
  const before=corporateRecord(owner,ref),ledger=paymentRecord(owner.user,ref);
  assert.equal(before.cancellable,true);
  const {command}=preview(ref,desk);
  for(const denied of [floor,other]){
    assert.throws(()=>preview(ref,denied),forbidden);
    assert.throws(()=>manageBooking(denied,command,true),forbidden);
  }
  assert.throws(()=>manageBooking(owner,{ref,mobile,action:'cancellation-preview'}),{status:404});
  assert.throws(()=>manageBooking(owner,{...command,mobile}),{status:404});
  assert.throws(()=>manageBooking(desk,{...command,reason:'   '},true),{status:400});
  const editor=randomUUID();
  const lockId=changeBookingLock(owner,{ref,editor,action:'acquire'}).lock!.id;
  assert.throws(()=>manageBooking(desk,preview(ref,desk).command,true),conflict);
  changeBookingLock(owner,{ref,editor,lockId,action:'release'});
  const decision=preview(ref,desk);
  const revoked={...desk,checkFresh(){
    if(store.prepare("SELECT 1 FROM bookings WHERE ref=? AND status='cancelled'").get(ref))throw Error('Revoked before commit');
  }};
  assert.throws(()=>manageBooking(revoked,decision.command,true),/Revoked before commit/);
  const after=corporateRecord(owner,ref);
  assert.deepEqual([after.status,after.tickets,after.state],[before.status,before.tickets,before.state]);
  assert.deepEqual(paymentRecord(owner.user,ref).receipts,ledger.receipts);
  assert.equal(cancellations(owner.user,ref).length,0);
  cancelOnce(decision,desk);
  assert.throws(()=>manageBooking(other,decision.command,true),forbidden);
});

test('one genuine admission blocks a pending cancellation and a new preview while preserving every unused pass',()=>{
  const show=4,ref=create(show);
  recordEft(owner,eft(ref,total));
  const {command}=preview(ref);
  const before=corporateRecord(owner,ref),selection=before.tickets[0].id,entry=corporateCode(owner,ref,selection);
  const {record}=processAdmission(desk,{action:'inspect',entry,show});
  const result=processAdmission(desk,{action:'admit',entry,show,selection,version:record.version,request:randomUUID()});
  assert.equal(result.admitted,1);
  const admitted=corporateRecord(owner,ref);
  assert.equal(admitted.cancellable,false);
  assert.equal(admitted.tickets.filter(t=>t.status==='valid').length,4);
  assert.throws(()=>manageBooking(owner,command,true),conflict);
  assert.throws(()=>preview(ref,desk),conflict);
  assert.deepEqual(corporateRecord(owner,ref).tickets,admitted.tickets);
  assert.equal(cancellations(owner.user,ref).length,0);
});

test('the Direct flow cannot cancel an exclusive Buyout or use a preview from another agreement',()=>{
  const direct=create(5),ref=create(6,true);
  const before=corporateRecord(owner,ref);
  assert.ok(before.state.buyout);
  assert.equal(before.cancellable,false);
  assert.throws(()=>preview(ref),{status:404});
  const {command}=preview(direct);
  assert.throws(()=>manageBooking(owner,{...command,ref},true),{status:404});
  assert.deepEqual(corporateRecord(owner,ref),before);
  assert.equal(cancellations(owner.user,ref).length,0);
  assert.equal(corporateRecord(owner,direct).status,'pending_payment');
});

test('staff cancellation cannot reuse historical recovery and a previously reinstated expiry cannot be cancelled through Direct',()=>{
  const current=create(7),{ref:expired}=historicalAgreement(store,current);
  const restore=(ref:string)=>{
    const editor=randomUUID();
    const lockId=changeBookingLock(owner,{ref,editor,action:'acquire'}).lock!.id;
    try{
      return changeCorporate(owner,{ref,editor,lockId,request:randomUUID(),action:'reinstate',version:corporateRecord(owner,ref).version});
    }finally{
      changeBookingLock(owner,{ref,editor,lockId,action:'release'});
    }
  };
  recordEft(owner,eft(current,total));
  cancelOnce(preview(current));
  assert.throws(()=>restore(current),conflict);
  assert.equal(corporateRecord(owner,current).cancelled,true);
  assert.equal(paymentRecord(owner.user,expired).lateEft,true);
  assert.throws(()=>preview(expired),conflict);
  recordEft(owner,eft(expired,total));
  assert.equal(corporateRecord(owner,expired).recovery?.code,'READY');
  assert.throws(()=>preview(expired),conflict);
  assert.deepEqual(restore(expired),{ref:expired,replay:false});
  const restored=corporateRecord(owner,expired);
  assert.deepEqual([restored.status,restored.cancelled,restored.cancellable,restored.tickets.length],['confirmed',false,false,5]);
  assert.throws(()=>preview(expired),conflict);
  assert.equal(cancellations(owner.user,expired).length,0);
});

test('cancelled paid invoice retains the exact creation EFT across evidence reads and Accounts review',()=>{
  const ref=create(8,false,true);
  const {id}=cancelOnce(preview(ref));
  const review={ref,action:'review',request:randomUUID(),version:0,note:'Fictional cancellation paid by EFT'};
  const receipt=paymentRecord(owner.user,ref).receipts[0];
  // A deliberately incomplete in-memory restore. Never change a persistent
  // table, the retained evidence or its immutability triggers.
  assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
  store.exec('SAVEPOINT incomplete_copy');
  try{
    store.exec('CREATE TEMP TABLE eft_evidence AS SELECT * FROM main.eft_evidence');
    store.prepare('UPDATE temp.eft_evidence SET request=? WHERE receipt=?').run(randomUUID(),receipt.id);
    assert.throws(()=>paymentRecord(owner.user,ref),conflict);
    assert.throws(()=>corporateRecord(owner,ref),conflict);
    assert.throws(()=>refundEvidence(owner,ref),conflict);
  }finally{store.exec('ROLLBACK TO incomplete_copy; RELEASE incomplete_copy')}
  store.exec('CREATE TEMP TABLE eft_evidence AS SELECT * FROM main.eft_evidence');
  try{
    store.prepare('UPDATE temp.eft_evidence SET note=? WHERE receipt=?').run('',receipt.id);
    assert.throws(()=>manageBooking(owner,review,true),conflict);
    assert.equal(store.prepare('SELECT count(*) n FROM cancellation_reviews WHERE booking_id=?').get(id)!.n,0);
  }finally{store.exec('DROP TABLE temp.eft_evidence')}
  assert.deepEqual(paymentRecord(owner.user,ref).receipts[0],receipt);
  assert.equal(refundEvidence(owner,ref).review,total);
  manageBooking(owner,review,true);
  assert.equal(cancellations(owner.user,ref)[0].notes[0].note,review.note);
});

function pricedOrder(show:number,option:'full'|'deposit',date='2099-10-10',pricing={}){
  store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,?,'{}','{}')").run(show,date,JSON.stringify(pricing));
  const d=corporateCreate(desk,show);
  const selection={show,version:d.version,guests:5,option,extras:[{id:'dietary-kosher',name:'Kosher',quantity:1,unitPrice:500}],
    allocations:[{zoneId:'golden-circle',paidPax:2,complimentaryPax:0},
      {zoneId:'middle-ring',paidPax:2,complimentaryPax:1,complimentaryCategory:'media'}]};
  const review=reviewAllocation(desk,{...selection,action:'review-allocation'});
  assert.ok(review.checkout);
  const {ticket,discount,gratuity,total}=review;
  return {payment:review.checkout.payment,command:{...selection,ticket,discount,gratuity,total,action:'create',
    request:randomUUID(),allocationProof:review.proof,contact:d.contacts[0].key,search:'',attending:'',requests:'',
    ageVersion:ageRestrictionPolicy.version,consent:true,basis:'online',seating:[{zoneId:'golden-circle',pax:2},{zoneId:'middle-ring',pax:3}]}};
}

test('Direct calendar deposit reserves five places, keeps fee separate, reconciles once and waits for the final EFT',async()=>{
  const {command,payment}=pricedOrder(81,'deposit');
  assert.equal(payment,4*55000);
  for(const patch of [{option:'full'},{basis:'unpaid'},{option:undefined},{amount:1},{paid:payment},{fee:0},{eft:{}},
    {total:command.total-1},{allocationProof:'other'},{twoSeaterOverrideReason:'not needed'}])
    assert.throws(()=>changeCorporate(desk,{...command,...patch}));
  assert.throws(()=>changeCorporate(other,command));
  assert.throws(()=>changeCorporate({...desk,checkFresh(){throw Error('stale session')}},command),/stale session/);
  const {ref}=changeCorporate(desk,command);
  assert.ok(ref);
  assert.equal(changeCorporate(desk,command).replay,true);
  assert.throws(()=>changeCorporate(other,command));
  assert.throws(()=>changeCorporate(desk,{...command,request:randomUUID()}),conflict);
  const b=corporateRecord(desk,ref);
  assert.deepEqual([b.paid,b.balance,b.payment,b.status,b.tickets.length],[payment,command.total-payment,'deposit_paid','confirmed',0]);
  assert.equal(heldDietary(owner.user).filter(r=>r.event===b.id+':booking-confirmed').length,1);
  const details=JSON.parse(String(store.prepare('SELECT details FROM bookings WHERE id=?').get(b.id)!.details));
  assert.deepEqual([details.paymentOption,details.paymentPolicy,details.pricingProvenance.paymentModel],['deposit','standard','deposit']);
  assert.throws(()=>processAdmission(desk,{action:'inspect',entry:ref,show:81}));
  const rows=()=>readPayments([{id:String(b.id),amountPaid:corporateRecord(owner,ref).paid/100}]);
  assert.deepEqual(rows().map(r=>[r.method,r.paymentType,r.amount,r.transactionFeeAmount,r.providerGrossAmount]),
    [['isolated','deposit',payment/100,10,payment/100+10]]);
  assert.equal(paymentRecord(owner.user,ref).correctable,null);
  const venue='cape-town',csv=sampleHistory(owner,venue);
  const {id}=await importHistory(owner,{venue,csv,fictional:true});
  const match=reconciliationDesk(owner,{venue,id:String(id)}).rows.find(r=>r.ref===ref)!;
  assert.deepEqual([match.result,match.applied,match.fee,match.gross],['matched',payment,1000,payment+1000]);
  assert.throws(()=>recordEft(owner,eft(ref,b.balance+1)),conflict);
  recordEft(owner,eft(ref,b.balance));
  const settled=corporateRecord(desk,ref);
  assert.deepEqual([settled.tickets.length,settled.balance,settled.paid],[5,0,command.total]);
  assert.deepEqual(rows().map(r=>[r.method,r.paymentType]),[['isolated','deposit'],['eft','balance']]);
  assert.equal(heldDietary(owner.user).filter(r=>r.event===b.id+':booking-confirmed').length,1);
  const entry=corporateCode(desk,ref,settled.tickets[0].id);
  assert.equal(processAdmission(desk,{action:'inspect',show:81,entry}).record.balance,0);
  cancelOnce(preview(ref));
  const evidence=refundEvidence(owner,ref);
  assert.deepEqual([evidence.paid,evidence.review,evidence.fees,evidence.manual,evidence.receipts],
    [command.total,command.total,1000,b.balance,2]);
  assert.equal(changeCorporate(desk,command).replay,true);
  assert.throws(()=>processAdmission(desk,{action:'inspect',show:81,entry}));
  assert.ok(!sampleHistory(owner,venue).includes(ref));
});
test('Direct full checkout rolls back on ticket failure and protects the original receipt during cancellation and review',()=>{
  const {command}=pricedOrder(82,'full','2099-10-11');
  store.exec("CREATE TEMP TRIGGER ticket_failure BEFORE INSERT ON tickets BEGIN SELECT RAISE(ABORT,'issuance unavailable'); END");
  try{assert.throws(()=>changeCorporate(desk,command),/issuance unavailable/)}
  finally{store.exec('DROP TRIGGER ticket_failure')}
  assert.equal(store.prepare('SELECT 1 FROM bookings WHERE show_id=82').get(),undefined);
  assert.equal(store.prepare('SELECT 1 FROM corporate_actions WHERE request=?').get(command.request),undefined);
  const {ref}=changeCorporate(desk,command);
  assert.ok(ref);
  const b=corporateRecord(desk,ref);
  assert.deepEqual([b.tickets.length,b.paid,b.balance,b.status],[5,command.total,0,'confirmed']);
  assert.equal(heldDietary(owner.user).filter(r=>r.event===b.id+':booking-confirmed').length,1);
  assert.equal(store.prepare('SELECT 1 FROM guest_orders WHERE booking_id=?').get(b.id),undefined);
  assert.equal(paymentRecord(owner.user,ref).eligible,false);
  const original=store.prepare('SELECT id,fee FROM receipts WHERE booking_id=?').get(b.id)!;
  store.prepare('UPDATE receipts SET fee=0 WHERE id=?').run(original.id);
  assert.throws(()=>corporateRecord(owner,ref),conflict);
  assert.throws(()=>changeCorporate(desk,command),conflict);
  store.prepare('UPDATE receipts SET fee=? WHERE id=?').run(original.fee,original.id);
  cancelOnce(preview(ref));
  const evidence=refundEvidence(owner,ref);
  assert.equal(evidence.fees,1000);
  assert.equal(evidence.manual,0);
  store.prepare('UPDATE receipts SET fee=0 WHERE id=?').run(original.id);
  try{assert.throws(()=>refundEvidence(owner,ref),conflict)}
  finally{store.prepare('UPDATE receipts SET fee=? WHERE id=?').run(original.fee,original.id)}
});
test('Corporate checkout never accepts a deposit on NYE or a performance restricted to full payment',()=>{
  assert.throws(()=>pricedOrder(83,'deposit','2099-12-31'),/Full payment is required/);
  assert.throws(()=>pricedOrder(84,'deposit','2099-10-12',{enabled:true,paymentPolicy:'full-payment-only'}),/Full payment is required/);
  const {command}=pricedOrder(85,'full','2098-12-31');
  assert.throws(()=>changeCorporate(desk,{...command,option:'deposit'}));
  const {ref}=changeCorporate(desk,command);
  assert.ok(ref);
  assert.equal(corporateRecord(owner,ref).tickets.length,5);
});

test('a new charge with existing passes preserves full collection and withdraws every identity on cancellation',()=>{
  const ref=create(26,false,true);
  const b=corporateRecord(owner,ref),entry=corporateCode(owner,ref,b.tickets[0].id);
  const editor=randomUUID();
  const lockId=changeBookingLock(owner,{action:'acquire',ref,editor}).lock!.id;
  changeCorporate(owner,{ref,editor,lockId,request:randomUUID(),action:'amend',version:b.version,
    ticket:101000,total:total+1000,gratuity:12500,discount:100,guests:5,seating:b.state.seating,extras:[]});
  changeBookingLock(owner,{action:'release',ref,editor,lockId});
  assert.throws(()=>processAdmission(owner,{action:'inspect',show:26,entry}));
  const decision=preview(ref);
  assert.equal(decision.policy.paidAmount,total/100);
  const saved=cancelOnce(decision);
  assert.deepEqual(saved.tickets,b.tickets.map(t=>({...t,status:'cancelled'})));
  assert.equal(refundEvidence(owner,ref).review,total);
  assert.throws(()=>processAdmission(owner,{action:'inspect',show:26,entry}));
});

test('confirmed calendar deposit cancels with no issued passes and the applied value only in manual review',()=>{
  const {command,payment}=pricedOrder(90,'deposit','2099-11-06');
  const ref=changeCorporate(desk,command).ref!;
  const decision=preview(ref,desk);
  assert.equal(decision.policy.transactionFeeAmount,10);
  assert.equal(decision.policy.refundableAmount,payment/100);
  const saved=cancelOnce(decision,desk);
  assert.deepEqual([saved.tickets.length,saved.paid,saved.balance],[0,payment,command.total-payment]);
  assert.equal(refundEvidence(owner,ref).review,payment);
  assert.throws(()=>processAdmission(desk,{action:'inspect',entry:ref,show:90}));
});

test('cancellation excludes the unallocated excess from both review and forfeiture',t=>{
  for(const early of [true,false]){
    const show=early?27:28,ref=create(show,false,true),b=corporateRecord(owner,ref);
    const editor=randomUUID(),lockId=changeBookingLock(owner,{action:'acquire',ref,editor}).lock!.id;
    changeCorporate(owner,{ref,editor,lockId,request:randomUUID(),action:'amend',version:b.version,
      ticket:99000,total:total-1000,gratuity:12500,discount:100,guests:5,seating:b.state.seating,extras:[]});
    changeBookingLock(owner,{action:'release',ref,editor,lockId});
    if(!early)t.mock.timers.enable({apis:['Date'],now:Date.parse('2099-06-27T19:00:00+02:00')});
    try{
      const decision=preview(ref);
      assert.deepEqual([decision.policy.paidAmount,decision.policy.refundableAmount,decision.policy.forfeitedAmount],
        [total/100,early?(total-1000)/100:0,early?0:(total-1000)/100]);
      assert.equal(cancelOnce(decision).paid,total);
      const evidence=refundEvidence(owner,ref);
      assert.deepEqual([evidence.review,evidence.forfeited,evidence.unallocated,evidence.eligible],
        [early?total-1000:0,early?0:total-1000,1000,false]);
    }finally{if(!early)t.mock.timers.reset()}
  }
});
