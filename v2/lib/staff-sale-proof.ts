import {createHash} from 'node:crypto';
import {getGuestAllocationTotals,deriveZoneEntitlements} from '@/lib/bookingGuestAllocations';
import {calculatePayFastTransactionAmounts} from '@/lib/payfast/transactionFee';
import {db} from './db';
import {expectInput} from './access';
import {hasBookingEdits} from './register-edits';
import {verifyStaffPromo} from './promotions';
import {verifyStaffExtras} from './staff-sale-extras';
import {activeReceiptSql} from './receipt-evidence';
import {staffSaleLedger} from './calendar-financial';
import {zones,type Zone} from './common';
import type {Summary} from './guest-types';
import type {staffDistribution} from './guest-allocations';

const stale='Review this staff booking and its receipt evidence.';
export const saleDigest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const saleActor=(ref:string)=>'internal-staff:'+ref;
type Distribution=ReturnType<typeof staffDistribution>;

// Retain the creation proof and original checkout. Replay whole-zone moves
// from their exact rates. A rounded average is never a guest's agreed price.
function laterDistribution(sold:Distribution,show:number,original:string,history:Record<string,unknown>[],paid:number):Distribution{
  if(!history.length)return sold;
  expectInput(!sold.staffPrice&&!sold.pricing.discountAmount,stale,409);
  const {allocations,rates,pricing}=structuredClone(sold);
  let total=Math.round(pricing.total*100),excess=0;
  const floor=db().prepare('SELECT 1 FROM floor_changes WHERE key=? AND actor=? AND show_id=? AND revision=? AND digest=?');
  for(const row of history){
    const change=JSON.parse(String(row.data));
    const index=allocations.findIndex(a=>a.zoneId===change.from);
    const source=allocations[index],rate=rates[index];
    expectInput(source&&rate.zoneId===source.zoneId&&Object.hasOwn(zones,change.to)&&
      !allocations.some(a=>a.zoneId===change.to)&&change.original===original&&change.show===show&&
      floor.get(change.key,String(row.actor),show,change.revision,change.fingerprint)&&
      source.paidPax===change.paidGuests&&source.paidPax+source.complimentaryPax===change.guests&&
      Math.round(rate.pricePerPerson*100)===change.agreed&&Number.isSafeInteger(change.offered)&&change.offered>0&&
      change.before?.total===total&&change.before?.paid===change.after?.paid,stale,409);
    const delta=(change.offered-change.agreed)*source.paidPax;
    const apply=change.decision==='charge'||change.decision==='reduce';
    expectInput(change.financialChange===apply&&delta===change.difference&&
      change.decision===(delta>0?apply?'charge':'comp-upgrade':delta<0?apply?'reduce':'retain-price':'same-price'),stale,409);
    if(apply){
      total+=delta;
      rate.pricePerPerson=change.offered/100;
    }
    rate.zoneId=source.zoneId=change.to;
    excess=Math.max(0,change.after.paid-total);
    expectInput(change.after.total===total&&change.after.unallocated===excess&&
      change.after.balance===Math.max(0,total-change.after.paid),stale,409);
  }
  const tickets=allocations.reduce((sum,a,i)=>sum+a.paidPax*Math.round(rates[i].pricePerPerson*100),0);
  expectInput(total===tickets+Math.round(pricing.addonsTotal*100)&&Math.max(0,paid-total)===excess,stale,409);
  return {allocations,rates,seating:deriveZoneEntitlements(allocations),pricing:{...pricing,seatingSubtotal:tickets/100,
    effectivePaidPricePerPerson:tickets/100/getGuestAllocationTotals(allocations).paidPax,
    total:total/100,subtotal:total/100,discountedSubtotal:total/100}};
}

// Contact corrections are mutable. Bind the purchaser as sold to the receipt
// and require the saved details to agree with each immutable correction.
function originalCustomer(id:number,ref:string,customer:unknown){
  function contact(value:unknown){
    const c=value as Record<string,unknown>;
    expectInput(c&&typeof c.email==='string'&&typeof c.name==='string'&&typeof c.phone==='string',stale,409);
    return {email:c.email,name:c.name,phone:c.phone};
  }
  let saved=contact(customer);
  if(hasBookingEdits()){
    const edits=db().prepare(`SELECT x.previous,x.current,e.target,e.action FROM booking_edits x
      JOIN events e ON e.id=x.event_id WHERE x.booking_id=? ORDER BY x.event_id DESC`).all(id);
    for(const edit of edits){
      expectInput(edit.action==='booking.metadata-edit'&&edit.target===ref&&
        JSON.stringify(saved)===JSON.stringify(contact(JSON.parse(String(edit.current)))),stale,409);
      saved=contact(JSON.parse(String(edit.previous)));
    }
  }
  return saved;
}

// Admission, allocation and payment writes require a current sale. Financial
// history can also read a cancelled sale with the complete reversal evidence.
export function staffSaleTerms(id:number,historyOnly=false){
  const store=db();
  const b=store.prepare(`SELECT b.*,o.actor,o.request,o.fingerprint,o.summary,s.venue,s.date,s.time,s.buyout
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    WHERE b.id=? AND b.source='admin' AND b.imported=0 AND b.archived=0 AND b.status IN ('confirmed','checked_in','cancelled')
      AND b.payment IN ('deposit_paid','fully_paid')`).get(id);
  expectInput(b&&(historyOnly||!b.buyout)&&b.actor===saleActor(String(b.ref))&&b.gratuity===0&&Number.isSafeInteger(b.discount)&&Number(b.discount)>=0&&b.total===Number(b.subtotal)-Number(b.discount),stale,409);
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
  const history=store.prepare("SELECT id,actor,data,action FROM events WHERE action IN ('booking.created','booking.zone-change') AND target=? ORDER BY id").all(b.ref);
  expectInput(history[0]?.action==='booking.created'&&history.slice(1).every(row=>row.action==='booking.zone-change'),stale,409);
  const event=history[0],e=JSON.parse(String(event.data)),d=JSON.parse(String(b.details));
  const summary=JSON.parse(String(b.summary)) as Summary;
  const items=verifyStaffExtras(d.addons,b.addons,summary.addons,d.staffSale?.pricing?.addonsTotal);
  if(b.discount)verifyStaffPromo(id);
  expectInput((e.discount??0)===b.discount&&(summary.discount??0)===b.discount&&
    (b.discount?d.promoRedemption&&summary.promoCode===d.promoRedemption.code:
      d.promoRedemption===undefined&&summary.promoCode===undefined),stale,409);
  const current=d.customerMatch!==undefined;
  expectInput(current?['new','selected','email','mobile'].includes(d.customerMatch)&&d.customerMatch===e.customerMatch:
    !items.length&&!e.customerMatch&&!b.discount,stale,409);
  const ids=store.prepare("SELECT id,status FROM tickets WHERE booking_id=? ORDER BY id").all(id);
  const tickets=ids.map(t=>Number(t.id));
  const sold=d.staffSale as Distribution;
  expectInput(d.createdByStaffId===event.actor&&d.bookingOrigin==='admin_staff'&&sold&&
    e.proof===saleDigest([id,b.ref,b.customer_id,b.show_id,b.request,b.fingerprint,b.summary,d.staffSale,d.pricingProvenance,
      d.paymentPolicy,sold.allocations,JSON.stringify(sold.seating),tickets,e.receipt,...(current?[{customerMatch:d.customerMatch,items,
        promoRedemption:d.promoRedemption,customer:originalCustomer(id,String(b.ref),d.customer)}]:[])])&&e.atVenue===b.venue&&e.show===b.show_id&&
    e.guests===b.guests&&e.paid===summary.payment&&e.fee===summary.fee&&summary.guests===b.guests&&summary.showId===b.show_id&&
    b.date===summary.date&&b.time===summary.time&&summary.venue===b.venue&&summary.total===Math.round(sold.pricing.total*100)&&
    ids.length===b.guests&&ids.every(t=>cancelled?t.status==='cancelled':t.status==='valid'||t.status==='checked_in'),stale,409);
  const distribution=laterDistribution(sold,summary.showId,e.proof,history.slice(1),Number(b.paid));
  const {pricing,allocations,staffPrice}=distribution;
  expectInput(JSON.stringify(staffPrice?.table)===JSON.stringify(d.checkoutTable)&&(!staffPrice||
    d.pricingProvenance.source===staffPrice.source&&distribution.rates.length===1&&
    Math.round(distribution.rates[0].pricePerPerson*100)===staffPrice.price),stale,409);
  const seating=deriveZoneEntitlements(allocations) as {zoneId:Zone;pax:number}[];
  const totals=getGuestAllocationTotals(allocations);
  const fee=calculatePayFastTransactionAmounts(summary.payment/100);
  expectInput(totals.paidPax>0&&totals.allocatedPax===b.guests&&JSON.stringify(seating)===b.entitlements&&
    JSON.stringify(allocations)===JSON.stringify(d.guestAllocations)&&seating[0].zoneId===b.zone&&
    Math.round(pricing.subtotal*100)===b.subtotal&&Math.round(pricing.discountAmount*100)===b.discount&&
    Math.round(pricing.total*100)===b.total&&pricing.serviceFeeAmount===0&&pricing.bookingFeeAmount===0&&
    summary.total===summary.payment+summary.balance&&(summary.payment>0||summary.payment===0&&summary.total===0&&!!b.discount)&&summary.balance>=0&&
    (summary.payment?Math.round(fee.transactionFeeAmount*100):0)===summary.fee&&
    (summary.balance===0||!summary.fullOnly&&d.paymentPolicy==='standard'&&summary.payment===Math.round(pricing.depositAmount*100))&&
    (history.length>1?b.balance===Math.max(0,Number(b.total)-Number(b.paid)):b.total===Number(b.paid)+Number(b.balance))&&
    Number(b.balance)>=0&&Number(b.paid)>=summary.payment&&
    b.payment===(b.balance?'deposit_paid':'fully_paid'),stale,409);
  return {receipt:Number(e.receipt),paid:Number(b.paid),payment:summary.payment,fee:summary.fee,balance:summary.balance,
    guests:summary.guests,seating:seating.map(({zoneId,pax})=>({zoneId,pax})),distribution,buyout:null,version:e.proof as string,ticketCount:tickets.length,
    tickets,show:summary.showId,venue:summary.venue,ref:String(b.ref)};
}

export function verifyStaffSale(id:number,historyOnly=false){
  const {terms,receipts}=staffSaleLedger(id,historyOnly);
  const live=db().prepare('SELECT count(*) n FROM receipts WHERE booking_id=?'+activeReceiptSql()).get(id);
  expectInput(receipts.length>0&&live?.n===receipts.length&&
    receipts[0].paymentStatus===(terms.balance?'deposit_paid':'fully_paid')&&
    Number(receipts[0].id)===terms.receipt&&Math.round(receipts[0].amount*100)===terms.payment&&
    receipts[0].method===(terms.payment?'isolated':'platform')&&receipts.slice(1).every(r=>r.method==='eft'),stale,409);
  return terms;
}
