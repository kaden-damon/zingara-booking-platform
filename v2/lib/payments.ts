import {captureDietaryConfirmation} from './communications-dietary';
import {createHash} from 'node:crypto';
import {atomic,audit,db} from './db';
import {expectInput,owner,todaySA,validDate,type Access} from './access';
import {activeReceiptSql} from './receipt-evidence';
import {assertStaff,operationalProfile} from './staff';
import {assertStaffAvailable} from './maintenance';
import {assertBookingEditor} from './booking-locks';
import {overrideDue} from './expired-order';
import {requireTicketStorage} from './admission';
import {issueGuestTickets} from './checkout';
import {contract,verifyCorporateSettlement} from './corporate-proof';
import {issueCorporateTickets} from './corporate-tickets';
import {verifyAmendment} from './amend-proof';
import {verifyTicketBooking} from './admission';
import type {Actor} from './common';

import {verifyStaffSale} from './staff-sale-proof';

export function installReceipts(){
  db().exec(`CREATE TABLE IF NOT EXISTS eft_evidence (
    receipt INTEGER PRIMARY KEY REFERENCES receipts, request TEXT NOT NULL UNIQUE,
    fingerprint TEXT NOT NULL, actor TEXT NOT NULL, received TEXT NOT NULL,
    bank TEXT NOT NULL, canonical TEXT NOT NULL UNIQUE, note TEXT NOT NULL,
    recorded TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS eft_corrections (
    id INTEGER PRIMARY KEY, receipt INTEGER NOT NULL REFERENCES eft_evidence,booking_id INTEGER NOT NULL REFERENCES bookings,
    actor TEXT NOT NULL,request TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL,
    before_amount INTEGER NOT NULL,after_amount INTEGER NOT NULL CHECK(after_amount>=0 AND after_amount<before_amount),
    before_status TEXT NOT NULL,after_status TEXT NOT NULL,recorded TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS corrections_for_booking ON eft_corrections(booking_id,receipt);
  CREATE TRIGGER IF NOT EXISTS eft_correction_fixed BEFORE UPDATE ON eft_corrections BEGIN SELECT RAISE(ABORT,'Immutable correction'); END;
  CREATE TRIGGER IF NOT EXISTS eft_correction_keep BEFORE DELETE ON eft_corrections BEGIN SELECT RAISE(ABORT,'Immutable correction'); END;
  CREATE TRIGGER IF NOT EXISTS eft_immutable BEFORE UPDATE ON eft_evidence BEGIN SELECT RAISE(ABORT,'Immutable receipt'); END;
  CREATE TRIGGER IF NOT EXISTS eft_retained BEFORE DELETE ON eft_evidence BEGIN SELECT RAISE(ABORT,'Immutable receipt'); END;`);
}

const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function assertCollection(actor:Actor,ref:string){
  assertStaff(actor,'bookings:manage');
  const profile=operationalProfile(actor);
  if(!profile)assertStaff(actor,'bookings:reconcile');
  if(actor.role==='owner')return;
  const row=db().prepare(`SELECT s.venue FROM bookings b JOIN shows s ON s.id=b.show_id
    WHERE b.ref=? AND b.imported=0 AND (b.source IN ('online','corporate-direct') OR (b.source='admin' AND b.payment IN ('deposit_paid','fully_paid')))`).get(ref);
  const venue=String(row?.venue??'');
  assertStaff(actor,'bookings:manage',venue);
  if(!profile)assertStaff(actor,'bookings:reconcile',venue);
  return profile;
}
export function paymentRecord(actor:Actor,ref:string){
  owner(actor);
  return receiptLedger(ref);
}
export function collectionRecord(actor:Actor,ref:string){
  const profile=assertCollection(actor,ref);
  const record=receiptLedger(ref);
  if(actor.role==='owner')return record;
  const entry=record.correctable;
  return {...record,correctable:profile&&entry?{...entry,bank:'EFT · Receipt '+entry.id}:null,manageable:false,corrections:[],
    receipts:record.receipts.map(({id,amount,fee,status,received})=>({id,amount,fee,status,received,bank:null,note:null,recorded:null,actor:null}))};
}
function receiptLedger(ref:string){
  installReceipts();
  const b=db().prepare(`SELECT b.id,b.ref,b.show_id,b.guests,b.source,b.status,b.payment,b.total,b.paid,b.balance,b.archived,b.gratuity,
    json_extract(b.details,'$.bookingOrigin') origin,json_extract(b.details,'$.corporateRequestId') enquiry,
    json_extract(b.details,'$.gratuityAcceptance') acceptance,json_type(b.details,'$.valueAllocation') IS NOT NULL allocated,
    (SELECT max(id) FROM events WHERE target=b.ref AND action LIKE 'booking.%') revision
    FROM bookings b WHERE ref=? AND imported=0 AND (source IN ('online','corporate-direct') OR (source='admin' AND payment IN ('deposit_paid','fully_paid')))`).get(ref);
  expectInput(b,'This payment record is unavailable.',404);
  const corporate=b.source==='corporate-direct';
  const lateEft=corporate&&verifyCorporateSettlement(Number(b.id))==='expired';
  if(b.source==='admin')verifyStaffSale(Number(b.id),true);
  const displaced=b.source==='admin'&&!!db().prepare('SELECT buyout FROM shows WHERE id=?').get(b.show_id)?.buyout;
  const unpaidOverride=!corporate&&b.status==='confirmed'?overrideDue(Number(b.id)):undefined;
  const amendment=!corporate&&b.status==='confirmed'?verifyAmendment(Number(b.id)):null;
  const receipts=db().prepare(`SELECT r.id,r.amount,r.fee,r.status,e.received,e.bank,e.note,e.recorded,e.actor
    FROM receipts r LEFT JOIN eft_evidence e ON e.receipt=r.id WHERE r.booking_id=? ORDER BY r.id`).all(b.id);
  const corrections=db().prepare('SELECT receipt,before_amount,after_amount,recorded,actor FROM eft_corrections WHERE booking_id=? ORDER BY id').all(b.id);
  const count=Number(db().prepare('SELECT count(*) n FROM receipts WHERE booking_id=?'+activeReceiptSql()).get(b.id)?.n);
  const active=receipts.filter(r=>r.status==='deposit_paid'||r.status==='fully_paid');
  const sum=active.reduce((n,r)=>n+Number(r.amount),0);
  const payable=corporate?(lateEft||b.status==='pending_payment'||b.status==='confirmed'&&b.payment==='deposit_paid')&&['pending_payment','deposit_paid'].includes(String(b.payment)):
    (b.status==='confirmed'||b.status==='checked_in')&&(b.payment==='deposit_paid'||b.payment==='pending_payment'&&!!unpaidOverride);
  const eligible=payable&&!displaced&&!b.archived&&
    Number(b.balance)>0&&Number(b.total)-Number(b.paid)===b.balance&&sum===b.paid&&
    active.length===count;
  const manual=active.filter(r=>r.bank&&r.fee===0);
  const correctable=!displaced&&!corporate&&!unpaidOverride&&(b.status==='confirmed'||b.status==='checked_in')&&!b.archived&&
    active.length===count&&sum===b.paid&&Number(b.total)-Number(b.paid)===b.balance&&manual.length===1?
    {id:Number(manual[0].id),amount:Number(manual[0].amount),bank:String(manual[0].bank),status:String(manual[0].status)}:null;
  const manageable=!displaced&&!b.allocated&&(b.source==='online'||b.source==='admin')&&!amendment?.depositDue&&!amendment?.retired.length&&!amendment?.refundReview&&!b.archived&&b.status==='confirmed'&&db().prepare("SELECT count(*) n FROM tickets WHERE booking_id=? AND status='valid'").get(b.id)?.n===b.guests;
  const agreement=!corporate&&!b.archived&&b.origin==='customer_public'&&b.enquiry===null&&
    (b.status==='confirmed'||b.status==='checked_in')&&['deposit_paid','fully_paid'].includes(String(b.payment))&&
    !unpaidOverride&&Number(b.total)>0&&Number(b.paid)+Number(b.balance)===b.total&&sum===b.paid&&active.length===count&&
    Number.isSafeInteger(b.gratuity)&&Number(b.gratuity)>=0&&Number(b.gratuity)<=Number(b.total);
  const prior=b.acceptance?JSON.parse(String(b.acceptance)):null;
  const bound=agreement&&prior?.totalAmount===Number(b.total)/100&&prior?.showGratuityAmount===Number(b.gratuity)/100;
  const gratuity=agreement?{amount:Number(b.gratuity),accepted:bound&&typeof prior.accepted==='boolean'?prior.accepted as boolean:null}:null;
  return {booking:b,receipts,lateEft,gratuity,unpaidOverride,displaced,eligible,manageable,correctable,corrections,version:hash([b,receipts,corrections])};
}

// An acknowledgement is evidence for the saved amounts only. It has no
// calculation or settlement authority, including when it is withdrawn.
export function recordGratuity(access:Access,input:Record<string,unknown>){
  const {ref,version,request,accepted}=input;
  const stale='The saved amounts changed. Reopen Payments before recording this agreement.';
  expectInput(typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)&&typeof version==='string'&&
    typeof request==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(request)&&
    typeof accepted==='boolean'&&input.action==='gratuity'&&Object.keys(input).length===5,stale);
  const actor=access.user;
  const guard=()=>{access.checkFresh();assertStaffAvailable(actor);assertCollection(actor,ref)};
  return atomic(()=>{
    const fingerprint=hash([actor.id,ref,version,accepted]);
    const store=db();
    const replay=store.prepare(`SELECT json_extract(data,'$.fingerprint') fingerprint FROM events
      WHERE target=? AND action='booking.gratuity-recorded' AND json_extract(data,'$.request')=?`).get(ref,request);
    if(replay){
      expectInput(replay.fingerprint===fingerprint,stale,409);
      return {replay:true};
    }
    const record=receiptLedger(ref),b=record.booking;
    expectInput(record.version===version&&record.gratuity&&record.gratuity.accepted!==accepted,stale,409);
    assertBookingEditor(actor,ref,Number(b.id));
    verifyTicketBooking(ref,Number(b.show_id),{allowPendingAmendment:true});
    const amount=record.gratuity.amount,total=Number(b.total);
    const after={accepted,showGratuityAmount:amount/100,totalAmount:total/100,recordedAt:new Date().toISOString(),actor:actor.id};
    const before=b.acceptance?JSON.parse(String(b.acceptance)):null;
    const changed=store.prepare(`UPDATE bookings SET details=json_set(details,'$.gratuityAcceptance',json(?))
      WHERE id=? AND total=? AND gratuity=? AND paid=? AND balance=?`).run(JSON.stringify(after),b.id,total,amount,b.paid,b.balance);
    expectInput(changed.changes===1,stale,409);
    audit(actor.id,'booking.gratuity-recorded',ref,{request,fingerprint,before,after,accepted,gratuity:amount,total,paid:b.paid,balance:b.balance});
    return {replay:false};
  },guard);
}

// Called inside the same write transaction as the first qualifying payment.
// An expired checkout stays expired even after an independent receipt.
export function issueReinstatedTickets(actor:string,ref:string,receipt:number){
  const store=db();
  const b=store.prepare(`SELECT b.id,b.show_id,b.guests,b.details FROM bookings b JOIN receipts r ON r.booking_id=b.id
    WHERE b.ref=? AND b.status='confirmed' AND b.archived=0 AND b.source='online' AND b.imported=0
      AND r.id=? AND r.amount>0 AND r.status=b.payment
      AND NOT EXISTS(SELECT 1 FROM tickets WHERE booking_id=b.id)`).get(ref,receipt);
  expectInput(b&&overrideDue(Number(b.id))===0,'Review the restored reservation.',409);
  const details=JSON.parse(String(b.details));
  requireTicketStorage();
  issueGuestTickets(Number(b.id),Number(b.guests),Number(b.show_id),details.attendingGuestName||details.customer.name);
  verifyTicketBooking(ref,Number(b.show_id));
  audit(actor,'booking.tickets-restored',ref,{show:b.show_id,guests:b.guests,receipt});
  captureDietaryConfirmation(Number(b.id));
}

function eftEvidence(access:Access,input:Record<string,unknown>){
  const profile=operationalProfile(access.user);
  if(!profile)assertStaff(access.user,'bookings:reconcile');
  const {ref,version,request,received,amount}=input;
  const bank=typeof input.bank==='string'?input.bank.trim():'';
  expectInput(input.note===undefined||typeof input.note==='string','Check the evidence note.');
  const note=input.note?.trim()||(profile?'Verified EFT recorded through authorised Box Office payment controls.':'');
  expectInput(typeof ref==='string'&&/^ZNG-(?:[A-Z0-9]{6}|[A-Z0-9]{8})$/.test(ref)&&typeof version==='string'&&
    typeof request==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(request),'Check the booking and try again.');
  expectInput(typeof received==='string'&&validDate(received)&&received<=todaySA(),'Choose a valid receipt date up to today.');
  expectInput(bank.length>=3&&bank.length<=120&&!/\p{Cc}/u.test(bank),'Enter a valid bank reference.');
  expectInput((!note||note.length>=3)&&note.length<=500&&!/\p{Cc}/u.test(note),'Check the evidence note.');
  expectInput(typeof amount==='string'&&/^\d{1,10}(?:\.\d{1,2})?$/.test(amount),'Use an amount with up to two decimals.');
  const [whole,fraction='']=amount.split('.');
  const credit=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  expectInput(credit>0,'Enter the amount received.');
  expectInput(note.length>=3&&(profile||input.confirmed===true),'Enter the evidence note and confirm the EFT.');
  const canonical=bank.toLowerCase(),fingerprint=hash([access.user.id,ref,version,credit,received,canonical,note,...(profile?[profile]:[])]);
  return {ref,version,request,received,bank,canonical,note,credit,fingerprint,profile};
}

function postEft(access:Access,entry:ReturnType<typeof eftEvidence>,
  b:ReturnType<typeof receiptLedger>['booking'],
  unpaidOverride?:number){
  const {ref,request,received,bank,canonical,note,credit,fingerprint}=entry;
  const store=db();
  expectInput(store.isTransaction,'Record the EFT within the booking transaction.',409);
  expectInput(!store.prepare('SELECT 1 FROM eft_evidence WHERE canonical=?').get(canonical),'This bank reference has already been recorded.',409);
  expectInput(credit<=Number(b.balance),'The amount exceeds the outstanding balance.',409);
  const corporate=b.source==='corporate-direct';
  if(!corporate&&verifyAmendment(Number(b.id)))verifyTicketBooking(ref,Number(b.show_id),{allowPendingAmendment:true});
  const balance=Number(b.balance)-credit,paid=Number(b.paid)+credit;
  const payment=balance===0?'fully_paid':'deposit_paid';
  const receipt=Number(store.prepare('INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,0,?)')
    .run(b.id,credit,payment).lastInsertRowid);
  store.prepare('INSERT INTO eft_evidence(receipt,request,fingerprint,actor,received,bank,canonical,note) VALUES(?,?,?,?,?,?,?,?)')
    .run(receipt,request,fingerprint,access.user.id,received,bank,canonical,note);
  const status=corporate&&b.status==='pending_payment'&&!balance?'confirmed':b.status;
  store.prepare('UPDATE bookings SET paid=?,balance=?,payment=?,status=? WHERE id=?').run(paid,balance,payment,status,b.id);
  audit(access.user.id,'booking.settled',ref,{receipt,paid:credit,fee:0,received,profile:entry.profile,
    before:{paid:b.paid,balance:b.balance,payment:b.payment,...(corporate?{status:b.status}:{})},
    after:{paid,balance,payment,...(corporate?{status}:{})}});
  if(corporate){
    if(!balance&&status==='confirmed'){
      issueCorporateTickets(Number(b.id));
      captureDietaryConfirmation(Number(b.id));
    }else verifyCorporateSettlement(Number(b.id));
  }else{
    if(b.source==='admin'){
      verifyStaffSale(Number(b.id));
      return {receipt,replay:false};
    }
    if(unpaidOverride&&credit>=unpaidOverride)issueReinstatedTickets(access.user.id,ref,receipt);
    else if(verifyAmendment(Number(b.id)))verifyTicketBooking(ref,Number(b.show_id),{allowPendingAmendment:true});
    store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'payment-received',?)")
      .run(b.id,JSON.stringify({ref,receipt,amount:credit}));
  }
  return {receipt,replay:false};
}

// All checks on the signed agreement, unique evidence and active authority
// happen before committing the new booking. Nothing here creates an invoice
// in an external accounting system.
export function settleNewInvoice(access:Access,id:number,request:string,evidence:unknown){
  const store=db();
  expectInput(store.isTransaction&&evidence&&typeof evidence==='object'&&!Array.isArray(evidence)&&
    Object.keys(evidence).every(key=>['received','bank','note','amount','confirmed'].includes(key)),
    'Record the full EFT with its bank evidence.');
  const {b,state,origin}=contract(id);
  assertStaffAvailable(access.user);
  assertCollection(access.user,b.ref);
  expectInput(state.basis==='invoice-paid'&&!state.buyout&&b.revision===1&&b.command==='create'&&
    origin.creator===access.user.id&&b.editor===access.user.id&&b.status==='pending_payment'&&
    b.payment==='pending_payment'&&!b.paid&&b.total===b.balance&&
    store.prepare('SELECT 1 FROM corporate_actions WHERE booking=? AND revision=1 AND request=?').get(id,request)&&
    !store.prepare('SELECT 1 FROM receipts WHERE booking_id=? UNION ALL SELECT 1 FROM tickets WHERE booking_id=?').get(id,id),
    'Review the Corporate invoice before recording payment.',409);
  const entry=eftEvidence(access,{...evidence,request,ref:b.ref,version:b.proof});
  expectInput(entry.credit===b.total,'The EFT must match the full invoice total.');
  installReceipts();
  expectInput(!store.prepare('SELECT 1 FROM eft_evidence WHERE request=?').get(request),'This payment request was already recorded.',409);
  postEft(access,entry,{...b,source:'corporate-direct'});
}

export function recordEft(access:Access,input:Record<string,unknown>){
  const entry=eftEvidence(access,input);
  const {ref,version,request,fingerprint}=entry;
  const guard=()=>{
    access.checkFresh();
    assertStaffAvailable(access.user);
    expectInput(assertCollection(access.user,ref)===entry.profile,'Booking authority changed.',403);
  };
  return atomic(()=>{
    installReceipts();
    const store=db();
    const previous=store.prepare('SELECT fingerprint,receipt FROM eft_evidence WHERE request=?').get(request);
    if(previous){
      expectInput(previous.fingerprint===fingerprint,'This request was already used. Reload the payment record.',409);
      return {receipt:Number(previous.receipt),replay:true};
    }
    const {booking:b,version:current,eligible,unpaidOverride}=receiptLedger(ref);
    expectInput(version===current,'The booking changed. Reload before recording a payment.',409);
    expectInput(eligible,'This booking cannot accept another payment.',409);
    return postEft(access,entry,b,unpaidOverride);
  },guard);
}

export function correctEft(access:Access,body:Record<string,unknown>){
  const profile=operationalProfile(access.user);
  if(!profile)owner(access.user);
  const {ref,version,request,receipt,amount}=body;
  expectInput(typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)&&typeof version==='string'&&
    typeof request==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(request)&&
    typeof receipt==='number'&&Number.isSafeInteger(receipt)&&receipt>0&&
    typeof amount==='string'&&/^\d{1,10}(?:\.\d{1,2})?$/.test(amount)&&
    Object.keys(body).every(key=>['ref','version','request','receipt','amount','action'].includes(key)),
    'Check the entry and the corrected EFT amount.');
  const [whole,fraction='']=amount.split('.');
  const updated=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  const guard=()=>{
    access.checkFresh();
    assertStaffAvailable(access.user);
    expectInput(assertCollection(access.user,ref)===profile,'Booking authority changed.',403);
  };
  const fingerprint=hash([access.user.id,ref,version,receipt,updated,...(profile?[profile]:[])]);
  return atomic(()=>{
    installReceipts();
    const store=db();
    const previous=store.prepare('SELECT fingerprint FROM eft_corrections WHERE request=?').get(request);
    if(previous){
      expectInput(previous.fingerprint===fingerprint,'This request has already been used.',409);
      return {receipt,replay:true};
    }
    const {booking:b,version:latest,correctable:entry}=receiptLedger(ref);
    expectInput(latest===version&&entry&&entry.id===receipt,'The booking changed. Reload the payment record.',409);
    expectInput(updated<entry.amount,'Use a lower amount to correct an EFT. Record any additional payment separately.');
    const paid=Number(b.paid)-entry.amount+updated,balance=Number(b.total)-paid;
    const status=updated?'deposit_paid':'cancelled';
    expectInput(paid>0&&balance>0,'Review the payment evidence.',409);
    assertBookingEditor(access.user,ref,Number(b.id));
    verifyTicketBooking(ref,Number(b.show_id));
    const changed=store.prepare('UPDATE receipts SET amount=?,status=? WHERE booking_id=? AND id=? AND amount=? AND fee=0')
      .run(updated,status,b.id,receipt,entry.amount);
    expectInput(changed.changes===1,'The payment entry changed.',409);
    store.prepare(`INSERT INTO eft_corrections(receipt,booking_id,actor,request,fingerprint,before_amount,after_amount,before_status,after_status)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(receipt,b.id,access.user.id,request,fingerprint,entry.amount,updated,entry.status,status);
    store.prepare("UPDATE bookings SET paid=?,balance=?,payment='deposit_paid' WHERE id=?").run(paid,balance,b.id);
    verifyTicketBooking(ref,Number(b.show_id));
    audit(access.user.id,'booking.manual-payment-corrected',ref,{receipt,profile,refund:0,barCredit:0,
      before:{amount:entry.amount,paid:b.paid,balance:b.balance,payment:b.payment},
      after:{amount:updated,paid,balance,payment:'deposit_paid'}});
    return {receipt,replay:false};
  },guard);
}
