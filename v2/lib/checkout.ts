import {captureDietaryConfirmation} from './communications-dietary';
import {expiryEvidence,installOverrides} from './expired-order';
import {installed,untouched} from './checkout-holds';
import {assertPublicAvailable} from './maintenance';
import {expirePromo,confirmPromo,authorisePromo} from './promotions';
import {randomUUID} from 'node:crypto';
import {publicPaymentHoldMinutes} from '@/lib/workflows/publicPaymentHolds';
import {calculatePayFastTransactionAmounts} from '@/lib/payfast/transactionFee';
import {normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {effectivePricingSql} from './calendar-public';
import {requiresFullPayment} from './availability';
import {expectInput} from './access';
import {atomic,audit,db} from './db';
import {placeConfirmedPartyInTransaction} from './floor-automatic';
import type {Summary} from './guest-types';
import {issueAdmissionTicket,verifyTicketBooking} from './admission';

const unavailable='This checkout has changed. Check My bookings before retrying.';
export function installCheckout(){
  db().exec(`CREATE TABLE IF NOT EXISTS checkout_holds(
    booking_id INTEGER PRIMARY KEY REFERENCES bookings, started INTEGER NOT NULL,
    expires INTEGER NOT NULL, due INTEGER NOT NULL CHECK(due>0), fee INTEGER NOT NULL CHECK(fee>=0),
    CHECK(expires>started)
  );
  CREATE INDEX IF NOT EXISTS hold_deadline ON checkout_holds(expires);
  CREATE TABLE IF NOT EXISTS checkout_decisions(
    booking_id INTEGER PRIMARY KEY REFERENCES checkout_holds, transaction_id TEXT UNIQUE NOT NULL,
    outcome TEXT NOT NULL CHECK(outcome IN ('approved','expired','cancelled','failed')),
    gross INTEGER NOT NULL, decided INTEGER NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS hold_keep BEFORE DELETE ON checkout_holds BEGIN SELECT RAISE(ABORT,'Hold retained'); END;
  CREATE TRIGGER IF NOT EXISTS hold_fixed BEFORE UPDATE ON checkout_holds BEGIN SELECT RAISE(ABORT,'Hold immutable'); END;
  CREATE TRIGGER IF NOT EXISTS decision_keep BEFORE DELETE ON checkout_decisions BEGIN SELECT RAISE(ABORT,'Decision retained'); END;
  CREATE TRIGGER IF NOT EXISTS decision_fixed BEFORE UPDATE ON checkout_decisions BEGIN SELECT RAISE(ABORT,'Decision immutable'); END;`);
  installOverrides();
}
export function holdOrder(id:number,summary:Pick<Summary,'payment'|'fee'>,now=Date.now()){
  expectInput(db().isTransaction,unavailable,409);
  installCheckout();
  db().prepare('INSERT INTO checkout_holds VALUES(?,?,?,?,?)')
    .run(id,now,now+publicPaymentHoldMinutes*60_000,summary.payment,summary.fee);
}

// Immediate in-process settlement is available only on the isolated staff path.
// Its transaction identity is for local reconciliation only.
export function settleStaffCheckout(id:number,amounts:Pick<Summary,'payment'|'fee'>,now:number){
  expectInput(process.env.Z2_LOCAL==='1'||process.env.Z2_QA==='1'||process.env.Z2_MEMORY==='1','Local checkout only.',403);
  const {payment,fee}=amounts;
  expectInput(db().isTransaction&&Number.isSafeInteger(payment)&&payment>0&&Number.isSafeInteger(payment+fee)&&
    Math.round(calculatePayFastTransactionAmounts(payment/100).transactionFeeAmount*100)===fee,unavailable,409);
  holdOrder(id,amounts,now);
  const transaction=randomUUID();
  db().prepare("INSERT INTO checkout_decisions VALUES(?,?,'approved',?,?)").run(id,transaction,payment+fee,now);
  return transaction;
}

function release(id:number,ref:string,reason:'expired'|'failed'|'cancelled',now:number){
  const store=db();
  store.prepare('INSERT INTO checkout_decisions VALUES(?,?,?,0,?)').run(id,randomUUID(),reason,now);
  const changed=store.prepare(`UPDATE bookings AS b SET status='cancelled',payment=?,archived=1
    WHERE b.id=? AND ${untouched}`).run(reason==='expired'?'pending_payment':'cancelled',id);
  expectInput(changed.changes===1,unavailable,409);
  expirePromo(id);
  audit('local-checkout','checkout.'+reason,ref,reason==='expired'?expiryEvidence(id):{booking:id});
}
export function expireHolds(now=Date.now()){
  if(!installed())return 0;
  return atomic(()=>{
    const rows=db().prepare(`SELECT b.id,b.ref FROM checkout_holds h JOIN bookings b ON b.id=h.booking_id
      JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
      LEFT JOIN checkout_decisions d ON d.booking_id=b.id
      WHERE h.expires<=? AND d.booking_id IS NULL AND ${untouched} ORDER BY h.expires,b.id LIMIT 500`).all(now);
    for(const row of rows)release(Number(row.id),String(row.ref),'expired',now);
    return rows.length;
  });
}

export function checkoutProgress(actor:string,key:string){
  if(!installed())return;
  const row=db().prepare(`SELECT h.due+h.fee gross,h.expires,d.outcome,b.status,b.archived
    FROM guest_orders o JOIN checkout_holds h ON h.booking_id=o.booking_id
    JOIN bookings b ON b.id=h.booking_id AND b.ref=o.ref LEFT JOIN checkout_decisions d ON d.booking_id=b.id
    WHERE o.actor=? AND o.request=?`).get(actor,key);
  if(!row)return;
  if(['expired','failed','cancelled'].includes(String(row.outcome)))return {closed:true as const};
  if(row.status==='pending_payment' && !row.archived)
    return {closed:false as const,approved:row.outcome==='approved',gross:Number(row.gross),expires:Number(row.expires)};
}

function pending(actor:string,key:string){
  const row=db().prepare(`SELECT b.id,b.ref,b.total,b.guests,b.show_id,b.details,s.date,s.time,s.venue,${effectivePricingSql('s')} AS pricing,s.status,s.buyout,
    o.summary,h.expires,h.started,h.due,h.fee,d.outcome,d.gross,d.decided
    FROM guest_orders o JOIN bookings b ON b.id=o.booking_id AND b.ref=o.ref JOIN shows s ON s.id=b.show_id
    JOIN checkout_holds h ON h.booking_id=b.id LEFT JOIN checkout_decisions d ON d.booking_id=b.id
    WHERE o.actor=? AND o.request=? AND ${untouched}`).get(actor,key);
  if(!row)return;
  const summary=JSON.parse(String(row.summary)) as Summary;
  const pricing=normalizeShowCustomPricing(JSON.parse(String(row.pricing)));
  const amounts=calculatePayFastTransactionAmounts(summary.payment/100);
  expectInput(summary.kind==='booking'&&row.total===summary.total&&row.guests===summary.guests&&
    row.show_id===summary.showId&&row.date===summary.date&&row.time===summary.time&&row.venue===summary.venue&&
    !row.buyout&&!['archived','venue_closure'].includes(String(row.status))&&
    row.due===summary.payment&&row.fee===summary.fee&&
    Math.round(amounts.transactionFeeAmount*100)===row.fee&&summary.balance>=0&&summary.total===summary.balance+summary.payment&&
    (!(summary.fullOnly||requiresFullPayment(summary.date,pricing))||summary.balance===0),unavailable,409);
  return {row,summary};
}

// Isolated, server-only decision. No merchant transport, provider callback,
// card data or browser-supplied payment status in this build.
export function decideLocalCheckout(actor:string,key:string,outcome:'approved'|'failed'|'cancelled',check?:()=>void){
  expectInput(process.env.Z2_LOCAL==='1'||process.env.Z2_QA==='1'||process.env.Z2_MEMORY==='1','Local checkout only.',403);
  return atomic(()=>{
    const item=pending(actor,key);
    if(!item)return;
    const {row,summary}=item;
    if(row.outcome){
      expectInput(row.outcome===outcome,unavailable,409);
      return;
    }
    const now=Date.now();
    if(Number(row.expires)<=now || outcome!=='approved'){
      release(Number(row.id),String(row.ref),outcome==='approved'?'expired':outcome,now);
      return;
    }
    assertPublicAvailable('payment');
    authorisePromo(Number(row.id));
    db().prepare("INSERT INTO checkout_decisions VALUES(?,?,'approved',?,?)")
      .run(row.id,randomUUID(),summary.payment+summary.fee,now);
  },check);
}

// Retry from the original timely decision. A failure rolls back the receipt,
// passes, status, activity and messages together, keeping the approval.
export function fulfilCheckout(actor:string,key:string){
  const store=db();
  expectInput(store.isTransaction,unavailable,409);
  const item=pending(actor,key);
  if(!item)return;
  const {row,summary}=item;
  expectInput(row.outcome==='approved'&&row.gross===summary.payment+summary.fee&&
    Number(row.decided)>=Number(row.started)&&Number(row.decided)<Number(row.expires),unavailable,409);
  const payment=summary.balance?'deposit_paid':'fully_paid';
  const result=store.prepare(`UPDATE bookings AS b SET status='confirmed',payment=?,paid=?,balance=?
    WHERE b.id=? AND ${untouched}`).run(payment,summary.payment,summary.balance,row.id);
  expectInput(result.changes===1,unavailable,409);
  issueOrder(actor,{id:Number(row.id),ref:String(row.ref),details:String(row.details)},summary);
}

// A completely discounted order has no external transaction, hold or provider decision.
// The single reservation transaction also confirms the redemption and issues every pass.
export function completeZeroOrder(actor:string,id:number,ref:string,summary:Summary){
  const store=db();
  expectInput(store.isTransaction&&summary.total===0&&summary.payment===0&&summary.fee===0&&summary.balance===0&&
    summary.discount&&summary.discount===summary.guests*summary.price+summary.addons,unavailable,409);
  assertPublicAvailable('booking');
  const order=store.prepare(`SELECT b.details FROM bookings b JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    WHERE b.id=? AND b.ref=? AND o.actor=? AND b.show_id=? AND b.total=0 AND b.subtotal=b.discount AND b.discount=?
    AND b.guests=? AND b.balance=0 AND b.paid=0 AND b.source='online' AND b.archived=0 AND b.imported=0
    AND b.payment='pending_payment' AND b.status='pending_payment'
    AND NOT EXISTS(SELECT 1 FROM checkout_holds WHERE booking_id=b.id)
    AND NOT EXISTS(SELECT 1 FROM receipts WHERE booking_id=b.id)
    AND NOT EXISTS(SELECT 1 FROM tickets WHERE booking_id=b.id)`).get(id,ref,actor,summary.showId,summary.discount,summary.guests);
  expectInput(order,unavailable,409);
  authorisePromo(id);
  store.prepare("UPDATE bookings SET status='confirmed',payment='fully_paid' WHERE id=?").run(id);
  issueOrder(actor,{id,ref,details:String(order.details)},summary);
}
function issueOrder(actor:string,row:{id:number;ref:string;details:string},summary:Summary){
  const store=db(),payment=summary.balance?'deposit_paid':'fully_paid';
  confirmPromo(row.id);
  const details=JSON.parse(String(row.details));
  const receipt=store.prepare('INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,?,?)')
    .run(row.id,summary.payment,summary.fee,payment);
  issueGuestTickets(row.id,summary.guests,summary.showId,details.attendingGuestName||details.customer.name);
  const ref=String(row.ref);
  audit(actor,'booking.created',ref,{show:summary.showId,guests:summary.guests,paid:summary.payment,fee:summary.fee,
    receipt:receipt.lastInsertRowid,completedAt:Date.now(),...summary.discount&&{discount:summary.discount}});
  verifyTicketBooking(ref,summary.showId);
  captureDietaryConfirmation(row.id);
  store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'booking-confirmation',?)")
    .run(row.id,JSON.stringify({...summary,ref}));
  // One separate payment envelope for the verified initial public payment.
  // A fully discounted order has a zero ledger entry but no transaction.
  if(summary.payment>0)store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'payment-received',?)")
    .run(row.id,JSON.stringify({ref,receipt:receipt.lastInsertRowid,amount:summary.payment}));
  placeConfirmedPartyInTransaction(Number(row.id));
}
export function issueGuestTickets(booking:number,guests:number,show:number,holder:string){
  const store=db();
  expectInput(store.isTransaction&&!store.prepare('SELECT 1 FROM tickets WHERE booking_id=?').get(booking),unavailable,409);
  const issue=store.prepare("INSERT INTO tickets(booking_id,status) VALUES(?,'valid')");
  const name=store.prepare('INSERT INTO guest_ticket_names(id,name) VALUES(?,?)');
  for(let i=0;i<guests;i++){
    const id=issue.run(booking).lastInsertRowid;
    name.run(id,i?'':holder);
    issueAdmissionTicket(Number(id),show);
  }
}
