import {createHash} from 'node:crypto';
import {atomic,audit,db} from './db';
import {expectInput,owner,todaySA,validDate,type Access} from './access';
import {activeReceiptSql} from './receipt-evidence';
import {verifyTicketBooking} from './admission';
import type {Actor} from './common';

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
export function paymentRecord(actor:Actor,ref:string){
  owner(actor);
  installReceipts();
  const b=db().prepare(`SELECT b.id,b.ref,b.show_id,b.guests,b.status,b.payment,b.total,b.paid,b.balance,b.archived,
    (SELECT max(id) FROM events WHERE target=b.ref AND action LIKE 'booking.%') revision
    FROM bookings b WHERE ref=? AND imported=0 AND source='online'`).get(ref);
  expectInput(b,'This payment record is unavailable.',404);
  const receipts=db().prepare(`SELECT r.id,r.amount,r.fee,r.status,e.received,e.bank,e.note,e.recorded,e.actor
    FROM receipts r LEFT JOIN eft_evidence e ON e.receipt=r.id WHERE r.booking_id=? ORDER BY r.id`).all(b.id);
  const corrections=db().prepare('SELECT receipt,before_amount,after_amount,recorded,actor FROM eft_corrections WHERE booking_id=? ORDER BY id').all(b.id);
  const count=Number(db().prepare('SELECT count(*) n FROM receipts WHERE booking_id=?'+activeReceiptSql()).get(b.id)?.n);
  const active=receipts.filter(r=>r.status==='deposit_paid'||r.status==='fully_paid');
  const sum=active.reduce((n,r)=>n+Number(r.amount),0);
  const eligible=(b.status==='confirmed'||b.status==='checked_in')&&!b.archived&&b.payment==='deposit_paid'&&
    Number(b.balance)>0&&Number(b.total)-Number(b.paid)===b.balance&&sum===b.paid&&
    active.length===count;
  const manual=active.filter(r=>r.bank&&r.fee===0);
  const correctable=(b.status==='confirmed'||b.status==='checked_in')&&!b.archived&&
    active.length===count&&sum===b.paid&&Number(b.total)-Number(b.paid)===b.balance&&manual.length===1?
    {id:Number(manual[0].id),amount:Number(manual[0].amount),bank:String(manual[0].bank),status:String(manual[0].status)}:null;
  const manageable=!b.archived&&b.status==='confirmed'&&db().prepare("SELECT count(*) n FROM tickets WHERE booking_id=? AND status='valid'").get(b.id)?.n===b.guests;
  return {booking:b,receipts,eligible,manageable,correctable,corrections,version:hash([b,receipts,corrections])};
}

export function recordEft(access:Access,input:Record<string,unknown>){
  owner(access.user);
  const {ref,version,request,received,amount}=input;
  const bank=typeof input.bank==='string'?input.bank.trim():'';
  const note=typeof input.note==='string'?input.note.trim():'';
  expectInput(typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)&&typeof version==='string'&&
    typeof request==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(request),'Check the booking and try again.');
  expectInput(typeof received==='string'&&validDate(received)&&received<=todaySA(),'Choose a valid receipt date up to today.');
  expectInput(bank.length>=3&&bank.length<=120&&!/\p{Cc}/u.test(bank),'Enter a valid bank reference.');
  expectInput((!note||note.length>=3)&&note.length<=500&&!/\p{Cc}/u.test(note),'Check the evidence note.');
  expectInput(typeof amount==='string'&&/^\d{1,10}(?:\.\d{1,2})?$/.test(amount),'Use an amount with up to two decimals.');
  const [whole,fraction='']=amount.split('.');
  const credit=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  expectInput(credit>0,'Enter the amount received.');
  const canonical=bank.toLowerCase(),fingerprint=hash([access.user.id,ref,version,credit,received,canonical,note]);
  return atomic(()=>{
    installReceipts();
    const store=db();
    const previous=store.prepare('SELECT fingerprint,receipt FROM eft_evidence WHERE request=?').get(request);
    if(previous){
      expectInput(previous.fingerprint===fingerprint,'This request was already used. Reload the payment record.',409);
      return {receipt:Number(previous.receipt),replay:true};
    }
    const {booking:b,version:current,eligible}=paymentRecord(access.user,ref);
    expectInput(version===current,'The booking changed. Reload before recording a payment.',409);
    expectInput(eligible,'This booking cannot accept another payment.',409);
    expectInput(!store.prepare('SELECT 1 FROM eft_evidence WHERE canonical=?').get(canonical),'This bank reference has already been recorded.',409);
    expectInput(credit<=Number(b.balance),'The amount exceeds the outstanding balance.',409);
    const balance=Number(b.balance)-credit,paid=Number(b.paid)+credit;
    const payment=balance===0?'fully_paid':'deposit_paid';
    const receipt=Number(store.prepare('INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,0,?)')
      .run(b.id,credit,payment).lastInsertRowid);
    store.prepare('INSERT INTO eft_evidence(receipt,request,fingerprint,actor,received,bank,canonical,note) VALUES(?,?,?,?,?,?,?,?)')
      .run(receipt,request,fingerprint,access.user.id,received,bank,canonical,note);
    store.prepare('UPDATE bookings SET paid=?,balance=?,payment=? WHERE id=?').run(paid,balance,payment,b.id);
    audit(access.user.id,'booking.settled',ref,{receipt,paid:credit,fee:0,received,
      before:{paid:b.paid,balance:b.balance,payment:b.payment},after:{paid,balance,payment}});
    store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'payment-received',?)")
      .run(b.id,JSON.stringify({ref,receipt,amount:credit}));
    return {receipt,replay:false};
  },access.checkFresh);
}

export function correctEft(access:Access,body:Record<string,unknown>){
  owner(access.user);
  const {ref,version,request,receipt,amount}=body;
  expectInput(typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)&&typeof version==='string'&&
    typeof request==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(request)&&
    typeof receipt==='number'&&Number.isSafeInteger(receipt)&&receipt>0&&
    typeof amount==='string'&&/^\d{1,10}(?:\.\d{1,2})?$/.test(amount)&&
    Object.keys(body).every(key=>['ref','version','request','receipt','amount','action'].includes(key)),
    'Check the entry and the corrected EFT amount.');
  const [whole,fraction='']=amount.split('.');
  const updated=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  const fingerprint=hash([access.user.id,ref,version,receipt,updated]);
  return atomic(()=>{
    installReceipts();
    const store=db();
    const previous=store.prepare('SELECT fingerprint FROM eft_corrections WHERE request=?').get(request);
    if(previous){
      expectInput(previous.fingerprint===fingerprint,'This request has already been used.',409);
      return {receipt,replay:true};
    }
    const {booking:b,version:latest,correctable:entry}=paymentRecord(access.user,ref);
    expectInput(latest===version&&entry&&entry.id===receipt,'The booking changed. Reload the payment record.',409);
    expectInput(updated<entry.amount,'Use a lower amount to correct an EFT. Record any additional payment separately.');
    const paid=Number(b.paid)-entry.amount+updated,balance=Number(b.total)-paid;
    const status=updated?'deposit_paid':'cancelled';
    expectInput(paid>0&&balance>0,'Review the payment evidence.',409);
    verifyTicketBooking(ref,Number(b.show_id));
    const changed=store.prepare('UPDATE receipts SET amount=?,status=? WHERE booking_id=? AND id=? AND amount=? AND fee=0')
      .run(updated,status,b.id,receipt,entry.amount);
    expectInput(changed.changes===1,'The payment entry changed.',409);
    store.prepare(`INSERT INTO eft_corrections(receipt,booking_id,actor,request,fingerprint,before_amount,after_amount,before_status,after_status)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(receipt,b.id,access.user.id,request,fingerprint,entry.amount,updated,entry.status,status);
    store.prepare("UPDATE bookings SET paid=?,balance=?,payment='deposit_paid' WHERE id=?").run(paid,balance,b.id);
    verifyTicketBooking(ref,Number(b.show_id));
    audit(access.user.id,'booking.manual-payment-corrected',ref,{receipt,refund:0,barCredit:0,
      before:{amount:entry.amount,paid:b.paid,balance:b.balance,payment:b.payment},
      after:{amount:updated,paid,balance,payment:'deposit_paid'}});
    return {receipt,replay:false};
  },access.checkFresh);
}
