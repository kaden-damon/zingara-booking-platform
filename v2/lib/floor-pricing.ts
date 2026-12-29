import {publicStandardPaymentPolicy,standardDepositPerGuest} from '@/lib/standardPaymentPolicy';
import {getBookingAddonTotal} from '@/lib/bookingAddons';
import {expectInput} from './access';
import {readPayments} from './calendar-financial';
import {digest} from './corporate-proof';
import {db} from './db';

// The confirmation records the booked rate. Later changes must trace to an
// immutable Floor decision. Never derive the old rate from current settings.
export function priceEvidence(id:number,ref:string,show:number,guests:number,unit:number,addons:number,payment:number,fee:number,excessPaid?:number){
  const store=db();
  const original=store.prepare(`SELECT q.payload,json_extract(e.data,'$.show') booked FROM outbox q JOIN guest_orders o ON o.booking_id=q.booking_id
    JOIN events e ON e.actor=o.actor AND e.target=o.ref AND e.action='booking.created'
    WHERE q.topic='booking-confirmation' AND q.booking_id=? AND o.ref=?`).all(id,ref);
  if(original.length!==1)return;
  const saved=JSON.parse(String(original[0].payload));
  if(saved?.ref!==ref||saved.showId!==original[0].booked||!Number.isSafeInteger(saved.showId)||saved.guests!==guests||saved.addons!==addons||
    saved.payment!==payment||saved.fee!==fee||saved.fullOnly!==false||saved.discount||saved.promoCode||
    !Number.isSafeInteger(saved.price)||saved.price<=0||saved.total!==saved.price*guests+addons||
    saved.total!==saved.payment+saved.balance)return;
  let current=saved.price,performance=saved.showId,last;
  const changes=store.prepare(`SELECT action,data FROM events WHERE target=? AND (action='booking.show-transfer' OR
    (action='booking.zone-change' AND json_extract(data,'$.financialChange')=1)) ORDER BY id`).all(ref);
  for(const row of changes){
    const event=JSON.parse(String(row.data));
    if(row.action==='booking.show-transfer'){
      if(event.before?.show!==performance||!Number.isSafeInteger(event.after?.show)||event.after.show===performance)return;
      performance=event.after.show;
      continue;
    }
    if(event.show!==performance||event.guests!==guests||event.before?.unit!==current||event.original!==digest(saved)||
      event.after?.unit!==event.offered||event.after?.total!==event.offered*guests+addons)return;
    current=event.after.unit;
    last=event.after;
  }
  if(excessPaid!==undefined&&(!last||last.paid!==excessPaid||last.balance!==0||
    last.unallocated!==excessPaid-last.total||last.unallocated<=0))return;
  // A new offer must be on the latest proved show. Excess checks also run
  // inside the transfer, before its audit, and bind the original receipt.
  return unit===current&&show===(excessPaid===undefined?performance:saved.showId)?digest(saved):undefined;
}

// Only a verified reduction with unchanged receipts can explain a zero
// balance below paid value. Preserve the original performance after transfers.
export function verifyFloorExcess(id:number):true{
  const stale='Review the revised price and original payments.';
  const row=db().prepare(`SELECT b.*,o.summary,e.data FROM bookings b
    JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    JOIN events e ON e.target=b.ref AND e.actor=o.actor AND e.action='booking.created'
    WHERE b.id=? AND b.source='online' AND b.imported=0 AND b.archived=0 AND b.entitlements='[]'
      AND b.total>0 AND b.paid>b.total AND b.balance=0 AND b.payment='fully_paid'
      AND b.subtotal=b.total AND b.gratuity=0 AND b.discount=0`).get(id);
  expectInput(row,stale,409);
  const summary=JSON.parse(String(row.summary)),details=JSON.parse(String(row.details)),created=JSON.parse(String(row.data));
  const paid=Number(row.paid),guests=Number(row.guests);
  expectInput(details.bookingOrigin==='customer_public'&&details.paymentPolicy==='standard'&&
    details.publicPaymentPolicy===publicStandardPaymentPolicy&&details.gratuityPolicy==='pay-at-venue'&&
    !details.valueAllocation&&!details.guestAmendment&&!details.operationalFinancialAgreement&&!details.promoRedemption&&
    !details.guestAllocations&&!details.corporateRequestId&&Array.isArray(details.addons)&&
    Math.round(getBookingAddonTotal(details.addons)*100)===row.addons&&row.addons===summary.addons&&
    details.pricingProvenance?.agreedPricePerPerson===summary.price/100&&details.pricingProvenance.bookingFeeAmount===0&&
    details.pricingProvenance.depositPerPerson===standardDepositPerGuest&&
    summary.kind==='booking'&&summary.fullOnly===false&&summary.showId===row.show_id&&summary.guests===guests&&
    summary.total===row.total&&summary.total===summary.price*guests+summary.addons&&
    summary.balance===Math.max(0,summary.total-summary.payment)&&created.guests===guests&&
    created.paid===summary.payment&&created.fee===summary.fee&&
    priceEvidence(id,String(row.ref),created.show,guests,summary.price,summary.addons,summary.payment,summary.fee,paid),stale,409);
  const receipts=readPayments([{id:String(id),amountPaid:paid/100}]);
  expectInput(Number(receipts[0]?.id)===created.receipt,stale,409);
  return true;
}
