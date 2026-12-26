import {createHash} from 'node:crypto';
import {atomic,audit,db} from './db';
import {expectInput,owner,todaySA,validDate,type Access} from './access';
import type {Actor} from './common';

export function installReceipts(){
  db().exec(`CREATE TABLE IF NOT EXISTS eft_evidence (
    receipt INTEGER PRIMARY KEY REFERENCES receipts, request TEXT NOT NULL UNIQUE,
    fingerprint TEXT NOT NULL, actor TEXT NOT NULL, received TEXT NOT NULL,
    bank TEXT NOT NULL, canonical TEXT NOT NULL UNIQUE, note TEXT NOT NULL,
    recorded TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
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
  const sum=receipts.reduce((n,r)=>n+Number(r.amount),0);
  const eligible=(b.status==='confirmed'||b.status==='checked_in')&&!b.archived&&b.payment==='deposit_paid'&&
    Number(b.balance)>0&&Number(b.total)-Number(b.paid)===b.balance&&sum===b.paid&&
    receipts.every(r=>r.status==='deposit_paid'||r.status==='fully_paid');
  return {booking:b,receipts,eligible,version:hash([b,receipts])};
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
