import {createHash} from 'node:crypto';
import {calculatePayFastTransactionAmounts} from '@/lib/payfast/transactionFee';
import {getBookingBarAddonTotal} from '@/lib/bookingAddons';
import {canonicalOperationalFinancialComponents,validateOperationalFinancialComponents} from '@/lib/bookingOperationalAuthority';
import type {BookingAddon} from '@/lib/zingaraDemo';
import type {CorporateBookingOperations} from '@/lib/corporateBookingOperations';
import {readCorporateBuyoutAgreement,type CorporateBuyoutAgreement} from '@/lib/corporateBuyoutAgreement';
import type {CorporateBuyoutPackage} from '@/lib/corporateBuyouts';
import type {CorporatePreference} from './corporate-request';
import type {Venue,Zone} from './common';
import {db} from './db';
import {verifyCorporatePromo} from './promotions';
import {zeroCorporateAllocation} from './guest-allocations';
import {expectInput} from './access';

export const changed='The Corporate record changed. Reopen it before continuing.';
export const digest=(input:unknown)=>createHash('sha256').update(JSON.stringify(input)).digest('hex');
export const exists=(name:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
export type Split={zoneId:Zone;pax:number};
export type Terms={
  attendanceRetired?:number[];
  reduction?:import('./direct-reduction').DirectReduction;
  revisedComponents?:string;
  issuedTickets?:{count:number;proof:string};
  promotion?:{promoCodeId:string;code:string;revision:number;subtotalAmount:number;discountAmount:number};
  distribution?:ReturnType<typeof import('./guest-allocations').staffDistribution>;
  guests:number;seating:Split[];ticket:number;gratuity:number;discount:number;extras:BookingAddon[];total:number;
  checkout?:{option:'full'|'deposit';payment:number;fee:number;fullOnly:boolean};
  basis:'invoice-outstanding'|'invoice-paid'|'unpaid'|'online';entitlement:number;operations:CorporateBookingOperations;
  buyout:null|{package:CorporateBuyoutPackage;agreed:number;expected:number;final:number|null;base:number;vat:number;
    components?:Pick<CorporateBuyoutAgreement,'packageName'|'requirements'>&{proof:string};
    additional:number;holdUntil:string|null;quoteValidUntil:string|null;paymentDueAt:string|null};
  released:boolean;
};
export type BookingOrigin={
  // Retained only on an independently evidenced historical agreement. An
  // elapsed reminder deadline can never set this value.
  corporatePaymentExpiredAt?:string;
  creatorVersion?:number|null;followup?:{deadline:number;reminder:number;revision:number}|null;
  ref:string;show:number;date:string;time:string;venue:Venue;creator:string;contract:string;
  customerId:number;companyId:number;companyName:string;enquiry:string|null;actor:string|null;
  review:{ref:string;guests:number}[];requests:CorporatePreference|null;quote:{reference:string;version:number;totalCents:number;acceptedAt:string|null}|null;
};
export type NativeBooking={
  id:number;ref:string;guests:number;show_id:number;customer_id:number;venue:Venue;date:string;time:string;status:string;
  total:number;paid:number;balance:number;subtotal:number;gratuity:number;discount:number;addons:number;payment:string;
  details:string;zone:Zone|null;entitlements:string;buyout:number;revision:number;origin:string;state:string;proof:string;
};
export function installCorporate(){
  db().exec(`CREATE TABLE IF NOT EXISTS corporate_packages(
    id TEXT PRIMARY KEY,venue TEXT NOT NULL,code TEXT NOT NULL,version INTEGER NOT NULL,
    terms TEXT NOT NULL CHECK(json_valid(terms)),UNIQUE(venue,code,version)
  );
  CREATE TABLE IF NOT EXISTS corporate_contracts(
    booking INTEGER PRIMARY KEY REFERENCES bookings,id TEXT NOT NULL UNIQUE,enquiry TEXT UNIQUE,
    origin TEXT NOT NULL CHECK(json_valid(origin))
  );
  CREATE TABLE IF NOT EXISTS corporate_actions(
    request TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,venue TEXT NOT NULL,
    booking INTEGER REFERENCES corporate_contracts(booking),revision INTEGER NOT NULL,state TEXT NOT NULL CHECK(json_valid(state)),
    proof TEXT NOT NULL,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(booking,revision)
  );`);
  for(const table of ['corporate_packages','corporate_contracts','corporate_actions']){
    db().exec(`CREATE TRIGGER IF NOT EXISTS ${table}_fixed BEFORE UPDATE ON ${table}
        BEGIN SELECT RAISE(ABORT,'Corporate records are immutable'); END;
      CREATE TRIGGER IF NOT EXISTS ${table}_retained BEFORE DELETE ON ${table}
        BEGIN SELECT RAISE(ABORT,'Corporate records are retained'); END;`);
  }
}

export function directComponents(state:Pick<Terms,'ticket'|'gratuity'|'extras'|'discount'|'total'>){
  const bar=Math.round(getBookingBarAddonTotal(state.extras)*100);
  const extras=state.extras.reduce((sum,item)=>sum+Math.round(item.price*100),0);
  const values={ticketAmount:state.ticket/100,gratuityAmount:state.gratuity/100,
    barTabAmount:bar/100,otherAmount:(extras-bar)/100,discountAmount:state.discount/100,
    forfeitedAmount:0,gratuityForfeitedAmount:0,refundReviewAmount:0,gratuityReviewAmount:0};
  expectInput(validateOperationalFinancialComponents(values,state.total/100),changed,409);
  return canonicalOperationalFinancialComponents(values);
}

// Keep the identities and seating count proved before an agreed increase.
// Never issue replacements to repair a missing or changed ticket.
export function directTicketProof(b:NativeBooking,count:number,retired:number[]=[]){
  expectInput(Number.isSafeInteger(count)&&count>0&&count<=b.guests&&exists('admission_tickets')&&
    exists('guest_ticket_names')&&exists('admissions'),changed,409);
  const rows=db().prepare(`SELECT t.id,t.status,a.show_id,a.digest,n.name,c.ticket admitted FROM tickets t
    LEFT JOIN admission_tickets a ON a.ticket=t.id LEFT JOIN guest_ticket_names n ON n.id=t.id
    LEFT JOIN admissions c ON c.ticket=t.id WHERE t.booking_id=? ORDER BY t.id`).all(b.id)
    .filter(t=>!retired.includes(Number(t.id)));
  expectInput(rows.length>=count&&rows.length<=b.guests&&(!b.balance||rows.length===b.guests)&&
    rows.every(t=>t.show_id===b.show_id&&!!t.digest&&typeof t.name==='string'&&
      (t.admitted?!b.balance&&b.status!=='cancelled'&&t.status==='checked_in':t.status===(b.status==='cancelled'?'cancelled':'valid'))),
    changed,409);
  return digest(rows.slice(0,count).map(t=>[t.id,t.show_id,t.digest]));
}

// Only native contracts created by the isolated staff workflow qualify. An
// imported row, a source string or a status alone can never issue a pass.
export function contract(id:number){
  expectInput(exists('corporate_contracts')&&exists('corporate_actions'),changed,409);
  const b=db().prepare(`SELECT b.*,s.buyout,s.venue,s.date,s.time,c.origin,c.id agreement,c.enquiry,
    a.revision,a.state,a.proof,a.actor editor,a.action command FROM bookings b JOIN shows s ON b.show_id=s.id
    JOIN corporate_contracts c ON c.booking=b.id JOIN corporate_actions a ON a.booking=b.id
    WHERE b.id=? AND b.source='corporate-direct' AND b.imported=0 AND b.archived=0
    ORDER BY a.revision DESC LIMIT 1`).get(id) as unknown as NativeBooking&{
      agreement:string;enquiry:string|null;editor:string;command:string;
    };
  expectInput(b,changed,409);
  const origin:BookingOrigin=JSON.parse(b.origin),state:Terms=JSON.parse(b.state),details=JSON.parse(b.details);
  const proof=digest([origin,b.revision,state]);
  const event=db().prepare(`SELECT 1 FROM events WHERE actor=? AND action=? AND target=? AND json_extract(data,'$.proof')=?`)
    .get(b.editor,'booking.corporate-'+b.command,b.ref,proof);
  expectInput(event&&proof===b.proof&&b.agreement===origin.contract&&origin.ref===b.ref&&origin.show===b.show_id&&
    origin.customerId===b.customer_id&&origin.venue===b.venue&&origin.enquiry===b.enquiry&&origin.creator===details.createdByStaffId&&
    details.corporateContract===origin.contract&&details.bookingOrigin===(state.distribution?'admin_staff':'corporate')&&details.companyId===origin.companyId&&
    details.companyName===origin.companyName&&(details.corporateRequestId??null)===origin.enquiry&&
    details.corporatePaymentBasis===state.basis&&details.paymentPolicy===(state.checkout&&!state.checkout.fullOnly?'standard':'full-payment-only')&&
    (!state.checkout||details.paymentOption===state.checkout.option&&details.pricingProvenance?.paymentModel===state.checkout.option&&
      details.pricingProvenance.paymentMethod===(b.total?'isolated':'platform')&&details.pricingProvenance.source===(state.distribution?.staffPrice?.source??'standard-zone'))&&details.customer?.name&&
    !!state.buyout===(details.commercialModel==='fixed-buyout-package')&&b.guests===state.guests&&
    b.zone===(state.seating[0]?.zoneId??null)&&JSON.stringify(state.seating)===b.entitlements&&
    state.ticket+b.addons+(state.reduction?state.reduction.barCredit+state.reduction.refundReview+state.reduction.forfeited:0)===b.subtotal&&b.discount===state.discount&&b.gratuity===state.gratuity&&
    JSON.stringify(details.addons)===JSON.stringify(state.extras)&&
    b.addons===state.extras.reduce((sum,a)=>sum+Math.round(a.price*100),0)&&
    [b.guests,b.total,b.paid,b.balance,b.subtotal,b.discount,b.gratuity,b.addons].every(n=>Number.isSafeInteger(n)&&n>=0)&&
    b.total===state.total&&(b.total>0||!!state.promotion&&state.checkout?.payment===0&&state.discount===b.subtotal)&&b.subtotal-b.discount+b.gratuity===b.total&&
    b.balance===Math.max(0,b.total-b.paid)&&(b.paid<=b.total||!!state.revisedComponents),changed,409);
  expectInput((state.basis==='online')===!!state.checkout&&(!state.checkout||
    !!state.distribution&&!state.buyout&&!state.released&&!origin.quote&&!origin.enquiry&&!origin.corporatePaymentExpiredAt),changed,409);
  // The append-only agreement binds the exact withdrawn ticket IDs. A mutable
  // status alone never authorises dropping a guest from admission or billing.
  if(state.attendanceRetired){
    const retired=state.attendanceRetired;
    const withdrawn=db().prepare("SELECT id FROM tickets WHERE booking_id=? AND status='cancelled' ORDER BY id").all(id);
    expectInput(!state.distribution&&!state.buyout&&!state.reduction&&retired.length>0&&
      digest(withdrawn.filter(t=>b.status!=='cancelled'||retired.includes(Number(t.id))).map(t=>t.id))===digest(retired)&&
      !db().prepare('SELECT 1 FROM admissions WHERE ticket IN (SELECT value FROM json_each(?))').get(JSON.stringify(retired)),changed,409);
  }
  if(state.reduction){
    const {allocation:a,live,retired,request,barCredit,forfeited,refundReview}=state.reduction;
    const money=(v:number)=>Math.round(v*100);
    expectInput(!state.buyout&&!state.distribution&&!state.revisedComponents&&!state.issuedTickets&&!origin.quote&&
      details.guestAmendment===request&&digest(a)===digest(details.valueAllocation??null)&&a.policyApplied&&
      a.guestCount===b.guests&&a.bookingKind==='corporate'&&money(a.totalRetainedValue)===b.total&&
      money(a.ticketAmount)===state.ticket-state.discount&&money(a.ticketGratuityAmount)===state.gratuity&&
      money(a.refundReviewAmount)===refundReview&&money(a.forfeitedAmount)+money(a.gratuityForfeitedAmount)===forfeited&&
      money(a.otherAmount)+money(a.barTabAmount)===b.addons+barCredit,changed,409);
    const tickets=db().prepare('SELECT id,status FROM tickets WHERE booking_id=? ORDER BY id').all(b.id);
    expectInput(digest(tickets.filter(t=>t.status==='cancelled').map(t=>t.id))===digest(retired)&&
      (!live.length||live.length===b.guests&&digest(tickets.filter(t=>t.status!=='cancelled').map(t=>t.id))===digest(live))&&
      (!retired.length||!db().prepare('SELECT 1 FROM admissions WHERE ticket IN (SELECT value FROM json_each(?))')
        .get(JSON.stringify(retired))),changed,409);
  }else expectInput(!details.valueAllocation&&!details.guestAmendment,changed,409);
  if(state.issuedTickets){
    const {count,proof}=state.issuedTickets;
    expectInput(state.revisedComponents&&!state.buyout&&!state.distribution&&!origin.quote&&
      proof===directTicketProof(b,count,state.attendanceRetired),changed,409);
  }
  if(state.revisedComponents){
    expectInput(!state.buyout&&!state.distribution&&!origin.quote&&!details.valueAllocation&&b.paid>0&&
      state.revisedComponents===digest(directComponents(state))&&
      state.revisedComponents===digest(details.operationalFinancialAgreement??null),changed,409);
  }else expectInput(!details.operationalFinancialAgreement,changed,409);
  if(state.buyout?.components){
    const saved=readCorporateBuyoutAgreement('__zingara_booking_meta__:'+b.details,b.total/100);
    const plan=state.buyout;
    const components=state.buyout.components;
    expectInput(saved&&digest(saved)===components.proof&&saved.packageName===components.packageName&&
      digest(saved.requirements)===digest(components.requirements)&&details.totalPrice===b.total/100&&
      details.subtotalPrice===b.subtotal/100&&details.discountAmount===b.discount/100&&details.serviceFeeAmount===b.gratuity/100&&
      plan.additional===0&&Math.round(saved.originalBase*100)-b.discount===plan.base&&Math.round(saved.vat*100)===plan.vat&&
      plan.base+plan.vat===state.ticket-b.discount&&Math.round(saved.gratuity*100)===b.gratuity&&
      Math.round(saved.discount*100)===b.discount&&saved.addons.length===state.extras.length&&
      saved.addons.every((line,i)=>line.id===state.extras[i].id&&line.name===state.extras[i].name&&
        line.amount===state.extras[i].price&&line.description===state.extras[i].description),changed,409);
  }else expectInput(!details.buyoutComponentAgreement,changed,409);
  if(state.distribution){
    const {allocations,seating,pricing,staffPrice}=state.distribution;
    expectInput(JSON.stringify(staffPrice?.table)===JSON.stringify(details.checkoutTable)&&(!staffPrice||
      details.pricingProvenance?.source===staffPrice.source&&state.distribution.rates.length===1&&
      Math.round(state.distribution.rates[0].pricePerPerson*100)===staffPrice.price&&
      Math.round(details.pricingProvenance.agreedPricePerPerson*100)===staffPrice.price),changed,409);
    expectInput(!state.buyout&&origin.enquiry===null&&Array.isArray(details.guestAllocations)&&digest(details.guestAllocations)===digest(allocations)&&
      details.pricingProvenance?.authorizedByStaffId===origin.creator&&details.pricingProvenance.bookingFeeAmount===0&&
      digest(seating.map(({zoneId,pax})=>({zoneId,pax})))===digest(state.seating)&&
      Math.round(pricing.seatingSubtotal*100)===state.ticket&&Math.round(pricing.total*100)===b.total&&
      Math.round(pricing.serviceFeeAmount*100)===state.gratuity&&Math.round(pricing.discountAmount*100)===state.discount&&
      Math.round(pricing.subtotal*100)===b.subtotal&&!!state.discount===!!state.promotion&&
      JSON.stringify(details.promoRedemption)===JSON.stringify(state.promotion),changed,409);
    if(state.promotion)verifyCorporatePromo(id,!!state.checkout);
  }else expectInput(!details.guestAllocations&&!state.promotion&&!details.promoRedemption,changed,409);
  if(origin.enquiry){
    const linked=db().prepare(`SELECT 1 FROM enquiry_cases c JOIN guest_orders o ON o.ref=c.ref
      WHERE c.ref=? AND c.booking=? AND c.status='converted' AND o.actor=? AND o.booking_id IS NULL
        AND json_extract(o.summary,'$.kind')='corporate'`).get(origin.enquiry,id,origin.actor);
    expectInput(linked,changed,409);
  }
  return {b,origin,state,details};
}

// Prove the original calendar checkout separately from any later bank receipts.
// The acknowledgement, terms and local decision must belong to the same creation.
function initialCheckout(b:NativeBooking,state:Terms){
  const checkout=state.checkout;
  if(!checkout)return;
  const {payment,fee,option,fullOnly}=checkout;
  expectInput(exists('checkout_holds')&&exists('checkout_decisions')&&Number.isSafeInteger(payment)&&
    (payment>0||payment===0&&b.total===0)&&payment<=b.total&&fee===Math.round(calculatePayFastTransactionAmounts(payment/100).transactionFeeAmount*100)&&
    (option==='full'?payment===b.total:option==='deposit'&&fullOnly===false&&!b.date.endsWith('-12-31')&&
      payment===Math.round(state.distribution!.pricing.depositAmount*100)),changed,409);
  if(!payment)expectInput(!fullOnly&&!b.date.endsWith('-12-31')&&!!state.promotion&&state.distribution&&
    zeroCorporateAllocation(state.distribution,b.guests,state.ticket,b.addons,state.extras.length)&&
    !db().prepare('SELECT 1 FROM checkout_holds WHERE booking_id=? UNION ALL SELECT 1 FROM checkout_decisions WHERE booking_id=?')
      .get(b.id,b.id),changed,409);
  const rows=payment?db().prepare(`SELECT a.request,a.proof,r.id,e.data,d.transaction_id,d.decided
    FROM corporate_actions a JOIN checkout_holds h ON h.booking_id=a.booking
    JOIN checkout_decisions d ON d.booking_id=h.booking_id
    JOIN receipts r ON r.booking_id=h.booking_id AND r.amount=h.due AND r.fee=h.fee
    JOIN events e ON e.target=? AND e.actor=a.actor AND e.action='booking.created' AND json_extract(e.data,'$.receipt')=r.id
    WHERE a.booking=? AND a.revision=1 AND a.action='create' AND a.actor=?
      AND json_extract(a.state,'$.checkout')=json(?) AND h.due=? AND h.fee=? AND d.outcome='approved'
      AND d.decided=h.started AND d.decided<h.expires AND d.gross=h.due+h.fee AND r.status=?
      AND r.id=(SELECT min(id) FROM receipts WHERE booking_id=a.booking)`)
    .all(b.ref,b.id,JSON.parse(b.origin).creator,JSON.stringify(checkout),payment,fee,payment===b.total?'fully_paid':'deposit_paid'):
    db().prepare(`SELECT a.request,a.proof,r.id,e.data,NULL transaction_id,json_extract(e.data,'$.completedAt') decided
      FROM corporate_actions a JOIN receipts r ON r.booking_id=a.booking AND r.status='fully_paid' AND r.amount=0 AND r.fee=0
      JOIN events e ON e.target=? AND e.actor=a.actor AND e.action='booking.created' AND json_extract(e.data,'$.receipt')=r.id
      WHERE a.booking=? AND a.revision=1 AND a.action='create' AND a.actor=? AND json_extract(a.state,'$.checkout')=json(?)`)
      .all(b.ref,b.id,JSON.parse(b.origin).creator,JSON.stringify(checkout));
  const row=rows[0],event=row&&JSON.parse(String(row.data));
  expectInput(rows.length===1&&event?.checkoutProof===digest([row.proof,row.request,row.transaction_id,row.id,row.decided])&&
    event.method===(payment?'isolated':'platform')&&Number.isSafeInteger(row.decided)&&event.completedAt===row.decided&&event.show===b.show_id&&event.atVenue===b.venue&&
    event.guests===b.guests&&event.paid===payment&&event.fee===fee&&(event.discount??0)===b.discount&&
    !(exists('eft_evidence')&&db().prepare('SELECT 1 FROM eft_evidence WHERE receipt=?').get(row.id)),changed,409);
  return {receipt:Number(row.id),payment};
}

function settlement(b:NativeBooking,expired=false,revised=false,cancelled=false,state?:Terms){
  const paid=b.balance===0;
  expectInput(b.payment===(paid?'fully_paid':b.paid?'deposit_paid':'pending_payment')&&
    (expired||cancelled?b.status==='cancelled':paid?['confirmed','checked_in'].includes(b.status):b.status===(state?.checkout||state?.issuedTickets?'confirmed':'pending_payment')),changed,409);
  const first=state&&initialCheckout(b,state);
  let running=first?.payment??0;
  const evidence=exists('eft_evidence');
  if(!evidence){
    expectInput(b.paid===running&&!db().prepare('SELECT 1 FROM receipts WHERE booking_id=? AND id<>?')
      .get(b.id,first?.receipt??-1),changed,409);
    return;
  }
  const rows=db().prepare(`SELECT r.id,r.amount,r.fee,r.status,e.actor,e.bank,e.received,e.note,x.data,x.id event_id
    FROM receipts r LEFT JOIN eft_evidence e ON e.receipt=r.id LEFT JOIN events x ON x.target=? AND x.actor=e.actor
      AND x.action='booking.settled' AND json_extract(x.data,'$.receipt')=r.id
    WHERE r.booking_id=? AND r.id<>? ORDER BY r.id`).all(b.ref,b.id,first?.receipt??-1);
  for(const row of rows){
    const event=row.data&&JSON.parse(String(row.data));
    const charge=Number(row.amount);
    // A receipt retains the status and outstanding balance when it was filed.
    // A later agreed reduction can settle a debt without another payment.
    let obligation=b.total;
    if(revised){
      const atReceipt=db().prepare(`SELECT json_extract(data,'$.after.total') original FROM events
        WHERE target=? AND action LIKE 'booking.corporate-%' AND id<? ORDER BY id DESC LIMIT 1`).get(b.ref,row.event_id);
      obligation=Number(atReceipt?.original);
      expectInput(Number.isSafeInteger(obligation)&&obligation>=running+charge&&
        event?.before?.balance===obligation-running&&event?.after?.balance===obligation-running-charge,changed,409);
    }
    expectInput(row.actor&&row.bank&&row.received&&Number.isSafeInteger(charge)&&charge>0&&row.fee===0&&event?.paid===charge&&
      event.fee===0&&event.received===row.received&&event.before?.paid===running&&
      event.after?.paid===running+charge&&event.after?.payment===row.status&&
      row.status===(running+charge===obligation?'fully_paid':'deposit_paid'),changed,409);
    if(expired){
      expectInput(String(row.note??'').trim().length>=3&&event.atVenue===b.venue&&
        event.before.status==='cancelled'&&event.before.balance===b.total-running&&
        event.before.payment===(running?'deposit_paid':'pending_payment')&&
        event.after.status==='cancelled'&&event.after.balance===b.total-running-charge,changed,409);
    }
    running+=charge;
  }
  expectInput(running===b.paid,changed,409);
}

// The previous release disabled Corporate expiry. Its separate late EFT path
// requires BOTH the retained expired-at field and the original successful
// system expiry event. Neither is writable via create, edit or payment APIs.
function expiryEvidence(saved:ReturnType<typeof contract>){
  const {b,origin,state,details}=saved;
  const expiredAt=origin.corporatePaymentExpiredAt;
  expectInput(typeof expiredAt==='string'&&Number.isFinite(Date.parse(expiredAt))&&Date.parse(expiredAt)<=Date.now()&&
    (!origin.followup||origin.followup.deadline<=Date.parse(expiredAt))&&!state.buyout&&!state.released&&
    details.bookingOrigin==='corporate'&&db().prepare(`SELECT 1 FROM corporate_actions a JOIN events e
      ON e.target=? AND e.action='corporate.payment_deadline.expired' AND json_extract(e.data,'$.booking')=a.booking
      AND json_extract(e.data,'$.proof')=a.proof AND json_extract(e.data,'$.expiredAt')=?
      AND json_extract(e.data,'$.outcome')='success'
      WHERE a.booking=? AND a.action='history' AND a.revision=1`).get(b.ref,expiredAt,b.id),changed,409);
  return expiredAt;
}

export function expiredCorporate(saved:ReturnType<typeof contract>){
  const {b}=saved;
  const expiredAt=expiryEvidence(saved);
  expectInput(b.revision===1&&b.status==='cancelled'&&!db().prepare(`SELECT 1 FROM events WHERE target=?
    AND action IN ('booking.cancel','corporate.booking.reinstated','booking.reinstated')`).get(b.ref)&&
    !(exists('cancellations')&&db().prepare('SELECT 1 FROM cancellations WHERE booking_id=?').get(b.id))&&
    !(exists('admissions')&&db().prepare('SELECT 1 FROM admissions WHERE booking_id=?').get(b.id)),changed,409);
  settlement(b,true);
  return expiredAt;
}

function verifyInvoiceReceipt({state,b,origin}:ReturnType<typeof contract>){
  if(state.basis==='invoice-paid'){
    const receipt=db().prepare(`SELECT 1 FROM corporate_actions a JOIN eft_evidence e ON e.request=a.request AND e.actor=a.actor
      JOIN receipts r ON r.id=e.receipt AND r.booking_id=a.booking
      WHERE a.booking=? AND a.revision=1 AND a.action='create' AND a.actor=? AND r.amount=json_extract(a.state,'$.total')
        AND json_extract(a.state,'$.basis')='invoice-paid' AND r.status='fully_paid' AND length(trim(e.note))>=3
        AND (r.amount=? OR ?=1 AND r.amount<=?)`).get(b.id,origin.creator,b.total,Number(!!state.issuedTickets),b.paid);
    expectInput(!state.buyout&&(b.paid===b.total||state.issuedTickets)&&receipt,changed,409);
  }
}

// An explicit, irreversible staff cancellation retains the original agreement,
// receipt statuses and ticket count. It is never a late-EFT recovery candidate.
export function cancelledDirect(saved:ReturnType<typeof contract>){
  const {b,origin,state}=saved;
  if(b.status!=='cancelled'||!exists('cancellations'))return false;
  const store=db();
  const row=store.prepare("SELECT * FROM cancellations WHERE booking_id=?").get(b.id);
  if(!row)return false;
  const events=store.prepare("SELECT actor,data FROM events WHERE target=? AND action='booking.cancel'").all(b.ref);
  const event=events.length===1&&JSON.parse(String(events[0].data));
  const policy=JSON.parse(String(row.policy));
  const tickets=store.prepare("SELECT count(*) total,count(*) FILTER (WHERE status='cancelled') withdrawn FROM tickets WHERE booking_id=?").get(b.id)!;
  expectInput(!origin.corporatePaymentExpiredAt&&!state.buyout&&!state.released&&row.origin==='staff'&&
    event&&event.origin===row.origin&&events[0].actor===row.actor&&event.atVenue===b.venue&&event.show===b.show_id&&
    event.contractProof===b.proof&&event.policyProof===digest(policy)&&event.before===(b.balance&&!state.checkout&&!state.issuedTickets?'pending_payment':'confirmed')&&
    event.after==='cancelled'&&tickets.withdrawn===tickets.total&&event.tickets===(b.balance&&!state.issuedTickets?0:b.guests)&&
    tickets.total===event.tickets+(state.attendanceRetired?.length??0)&&
    policy.bookingKind==='corporate'&&policy.cutoffDays===7&&policy.automaticRefundEligible===false&&
    Math.round(policy.paidAmount*100)===b.paid&&event.refundable===Math.round(policy.refundableAmount*100)&&
    event.forfeited===Math.round(policy.forfeitedAmount*100)&&event.refundable+event.forfeited===Math.min(b.total,b.paid)&&
    (event.unallocated??0)===Math.max(0,b.paid-b.total)&&Math.round((policy.unallocatedAmount??0)*100)===(event.unallocated??0)&&
    !store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(b.id)&&
    !(exists('floor_contract_claims')&&store.prepare('SELECT 1 FROM floor_contract_claims WHERE booking_id=?').get(b.id))&&
    !(exists('admissions')&&store.prepare('SELECT 1 FROM admissions WHERE booking_id=?').get(b.id)),changed,409);
  settlement(b,false,!!state.revisedComponents,true,state);
  verifyInvoiceReceipt(saved);
  return true;
}

// Financial reports include proven receipts even before reinstatement.
// Admission, seating and function documents require the active agreement.
export function verifyCorporateSettlement(id:number){
  const saved=contract(id);
  if(cancelledDirect(saved))return 'cancelled';
  if(saved.b.status==='cancelled'){
    expiredCorporate(saved);
    return 'expired';
  }
  verifyActive(saved);
  return 'active';
}
export function verifyCorporateBooking(id:number){
  return verifyActive(contract(id));
}
function verifyActive(saved:ReturnType<typeof contract>){
  const id=saved.b.id;
  const {b,state,origin,details}=saved;
  expectInput(!exists('cancellations')||!db().prepare('SELECT 1 FROM cancellations WHERE booking_id=?').get(id),changed,409);
  if(origin.corporatePaymentExpiredAt!==undefined){
    expiryEvidence(saved);
    expectInput(b.payment==='fully_paid'&&db().prepare(`SELECT 1 FROM corporate_actions a JOIN events e
      ON e.target=? AND e.action='corporate.booking.reinstated' AND e.actor=a.actor
      AND json_extract(e.data,'$.booking')=a.booking AND json_extract(e.data,'$.request')=a.request
      WHERE a.booking=? AND a.action='reinstate' AND a.revision=2`).get(b.ref,id),changed,409);
  }
  // Prior bookings on a newly exclusive performance retain the original
  // financial history. Admission checks the current Buyout flag separately.
  const underReview=!state.buyout&&b.buyout&&db().prepare(`SELECT 1 FROM corporate_contracts c JOIN bookings x ON x.id=c.booking
    JOIN json_each(c.origin,'$.review') r WHERE x.show_id=? AND x.status IN ('pending_payment','confirmed','checked_in')
      AND json_extract(x.details,'$.commercialModel')='fixed-buyout-package' AND json_extract(r.value,'$.ref')=?`).get(b.show_id,b.ref);
  expectInput(!state.released&&(!!b.buyout===!!state.buyout||underReview)&&state.entitlement>=0&&state.entitlement<=b.guests,changed,409);
  settlement(b,false,!!state.revisedComponents||!!state.reduction,false,state);
  verifyInvoiceReceipt(saved);
  return {attendanceRetired:state.attendanceRetired??[],reduced:!!state.reduction,buyout:!!state.buyout,zeroPromo:b.total===0&&state.checkout?.payment===0&&!!state.promotion,ticketCount:state.buyout?state.entitlement:b.guests,
    customer:String(details.attendingGuestName||details.customer.name),actor:origin.actor};
}
