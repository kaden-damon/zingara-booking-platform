import {createHash} from 'node:crypto';
import {getGuestAllocationTotals,deriveZoneEntitlements} from '@/lib/bookingGuestAllocations';
import {calculatePayFastTransactionAmounts} from '@/lib/payfast/transactionFee';
import {db} from './db';
import {expectInput} from './access';
import {activeReceiptSql} from './receipt-evidence';
import {readPayments} from './calendar-financial';
import type {Zone} from './common';
import type {Summary} from './guest-types';
import type {staffDistribution} from './guest-allocations';

const stale='Review this staff booking and its receipt evidence.';
export const saleDigest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const saleActor=(ref:string)=>'internal-staff:'+ref;

// Admission, allocation and payment writes require a current sale. Financial
// history can also read a cancelled sale with the complete reversal evidence.
export function verifyStaffSale(id:number,historyOnly=false){
  const store=db();
  const b=store.prepare(`SELECT b.*,o.actor,o.request,o.fingerprint,o.summary,s.venue,s.date,s.time,s.buyout
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    WHERE b.id=? AND b.source='admin' AND b.imported=0 AND b.archived=0 AND b.status IN ('confirmed','checked_in','cancelled')
      AND b.payment IN ('deposit_paid','fully_paid')`).get(id);
  expectInput(b&&(historyOnly||!b.buyout)&&b.actor===saleActor(String(b.ref))&&b.gratuity===0&&b.addons===0&&b.discount===0&&b.total===b.subtotal,stale,409);
  const cancelled=b.status==='cancelled';
  if(cancelled){
    expectInput(historyOnly&&store.prepare("SELECT 1 FROM sqlite_schema WHERE name='cancellations' AND type='table'").get(),stale,409);
    const evidence=store.prepare(`SELECT c.policy,e.data FROM cancellations c
      JOIN events e ON e.target=? AND e.actor=c.actor AND e.action='booking.cancel'
      WHERE c.booking_id=? AND c.origin='staff'`).all(b.ref,id);
    expectInput(evidence.length===1&&!store.prepare("SELECT 1 FROM tables WHERE booking_id=?").get(id)&&
      !store.prepare("SELECT 1 FROM events WHERE target=? AND action='ticket.admitted'").get(b.ref),stale,409);
    const policy=JSON.parse(String(evidence[0].policy)),event=JSON.parse(String(evidence[0].data));
    expectInput(event.origin==='staff'&&event.show===b.show_id&&event.tickets===b.guests&&event.after==='cancelled'&&
      Math.round(policy.paidAmount*100)===b.paid&&Math.round(policy.refundableAmount*100)===event.refundable&&
      Math.round(policy.forfeitedAmount*100)===event.forfeited&&!policy.automaticRefundEligible,stale,409);
  }
  const history=store.prepare("SELECT id,actor,data FROM events WHERE action='booking.created' AND target=?").all(b.ref);
  expectInput(history.length===1,stale,409);
  const event=history[0],e=JSON.parse(String(event.data)),d=JSON.parse(String(b.details));
  const summary=JSON.parse(String(b.summary)) as Summary;
  const ids=store.prepare("SELECT id,status FROM tickets WHERE booking_id=? ORDER BY id").all(id);
  const tickets=ids.map(t=>Number(t.id));
  expectInput(d.createdByStaffId===event.actor&&d.bookingOrigin==='admin_staff'&&d.staffSale&&
    e.proof===saleDigest([id,b.ref,b.customer_id,b.show_id,b.request,b.fingerprint,b.summary,d.staffSale,d.pricingProvenance,
      d.paymentPolicy,d.guestAllocations,b.entitlements,tickets,e.receipt])&&e.atVenue===b.venue&&e.show===b.show_id&&
    e.guests===b.guests&&e.paid===summary.payment&&e.fee===summary.fee&&summary.guests===b.guests&&summary.showId===b.show_id&&
    b.date===summary.date&&b.time===summary.time&&summary.venue===b.venue&&summary.total===b.total&&
    ids.length===b.guests&&ids.every(t=>cancelled?t.status==='cancelled':t.status==='valid'||t.status==='checked_in'),stale,409);
  const distribution=d.staffSale as ReturnType<typeof staffDistribution>;
  const {pricing,allocations}=distribution;
  const seating=deriveZoneEntitlements(allocations) as {zoneId:Zone;pax:number}[];
  const totals=getGuestAllocationTotals(allocations);
  const fee=calculatePayFastTransactionAmounts(summary.payment/100);
  expectInput(totals.paidPax>0&&totals.allocatedPax===b.guests&&JSON.stringify(seating)===b.entitlements&&
    JSON.stringify(allocations)===JSON.stringify(d.guestAllocations)&&seating[0].zoneId===b.zone&&
    Math.round(pricing.total*100)===b.total&&pricing.serviceFeeAmount===0&&pricing.bookingFeeAmount===0&&
    summary.total===summary.payment+summary.balance&&summary.payment>0&&summary.balance>=0&&
    Math.round(fee.transactionFeeAmount*100)===summary.fee&&
    (summary.balance===0||!summary.fullOnly&&d.paymentPolicy==='standard'&&summary.payment===Math.round(pricing.depositAmount*100))&&
    b.total===Number(b.paid)+Number(b.balance)&&Number(b.balance)>=0&&Number(b.paid)>=summary.payment&&
    b.payment===(b.balance?'deposit_paid':'fully_paid'),stale,409);
  const receipts=readPayments([{id:String(id),amountPaid:Number(b.paid)/100}]);
  const live=store.prepare('SELECT count(*) n FROM receipts WHERE booking_id=?'+activeReceiptSql()).get(id);
  expectInput(receipts.length>0&&live?.n===receipts.length&&
    receipts[0].paymentStatus===(summary.balance?'deposit_paid':'fully_paid')&&
    Number(receipts[0].id)===e.receipt&&Math.round(receipts[0].amount*100)===summary.payment&&
    receipts[0].method==='isolated'&&receipts.slice(1).every(r=>r.method==='eft'),stale,409);
  return {guests:summary.guests,seating:seating.map(({zoneId,pax})=>({zoneId,pax})),distribution,buyout:null,version:e.proof as string,ticketCount:tickets.length,
    tickets,show:summary.showId,venue:summary.venue,ref:String(b.ref)};
}
