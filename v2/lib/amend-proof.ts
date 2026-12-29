import {contract,verifyCorporateBooking} from './corporate-proof';
import {createHash} from 'node:crypto';
import {getPublicStandardDepositDue,publicStandardPaymentPolicy} from '@/lib/standardPaymentPolicy';
import {expectInput} from './access';
import {db} from './db';
import {zones,type Zone} from './common';

export const amendmentDigest=(record:unknown)=>createHash('sha256').update(JSON.stringify(record)).digest('hex');
export type AmendmentSnapshot={
  guests:number;total:number;paid:number;balance:number;payment:string;subtotal:number;gratuity:number;
  discount:number;addons:number;unit:number;zone:string;ticketAmount:number;barCredit:number;
  refundReview:number;forfeited:number;live:number[];retired:number[];terms:string;
};
const denied='Review this booking’s guest changes and ticket history before continuing.';

export function depositStillDue(part:{total:number;paid:number;guests:number;barCredit:number;forfeited:number;refundReview:number}){
  // Released value held for review, drinks or forfeiture cannot fund admission.
  const held=part.barCredit+part.forfeited+part.refundReview;
  expectInput(part.paid>=held&&part.total>held,denied,409);
  const due=getPublicStandardDepositDue({publicPaymentPolicy:publicStandardPaymentPolicy,paymentPolicy:'standard',
    partySize:part.guests,totalPrice:(part.total-held)/100,amountPaid:(part.paid-held)/100});
  expectInput(due!==undefined,denied,409);
  return Math.round(due*100);
}

export function amendmentTerms(details:string,summary:string,actor:string,fingerprint:string){
  const d=JSON.parse(details),s=JSON.parse(summary);
  // Contact, performance and later receipts can change independently. Pricing,
  // retained components and the original order identity cannot.
  return amendmentDigest([actor,fingerprint,d.bookingOrigin,d.pricingProvenance,d.paymentPolicy,d.publicPaymentPolicy,
    d.gratuityPolicy,d.addons,d.valueAllocation,d.promoRedemption,d.operationalFinancialAgreement,
    s.kind,s.fullOnly,s.price,s.addons,s.fee,s.discount,s.payment,s.section,s.balance,
    ...(d.valueAllocationHistory!==undefined?[d.valueAllocationHistory]:[])]);
}

export function hasAmendments(){
  return !!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='booking_amendments' AND type='table'").get();
}

// Read the last immutable state, never trust a cancelled row or mutable marker
// as authority to ignore tickets. Prior identities remain in the append-only ledger.
export function verifyAmendment(id:number){
  const store=db();
  if(!hasAmendments())return null;
  const row=store.prepare(`SELECT a.*,e.actor recorded_by,e.target,e.action,e.data
    FROM booking_amendments a LEFT JOIN events e ON e.id=a.event
    WHERE a.booking_id=? ORDER BY a.id DESC LIMIT 1`).get(id);
  if(!row)return null;
  if(row.action==='booking.corporate-reduce'){
    const {b,state}=contract(id);
    const value=state.reduction;
    expectInput(value&&verifyCorporateBooking(id).reduced&&value.request===row.request&&JSON.stringify(value)===row.after_state&&
      row.recorded_by===row.actor&&b.ref===row.target&&store.prepare(`SELECT 1 FROM corporate_actions c
        JOIN corporate_actions p ON p.booking=c.booking AND p.revision=c.revision-1
        WHERE c.booking=? AND c.action='reduce' AND c.actor=? AND c.request=? AND c.proof=?
        AND c.fingerprint=? AND p.state=? AND json_extract(c.state,'$.reduction')=?`)
      .get(id,row.actor,row.request,JSON.parse(String(row.data)).proof,row.fingerprint,row.before_state,row.after_state),denied,409);
    const ticketAmount=state.ticket-state.discount;
    const live=store.prepare("SELECT id FROM tickets WHERE booking_id=? AND status<>'cancelled' ORDER BY id").all(id).map(t=>Number(t.id));
    expectInput(live.length===(b.balance?0:b.guests),denied,409);
    return {guests:b.guests,total:b.total,paid:b.paid,balance:b.balance,payment:b.payment,subtotal:b.subtotal,
      gratuity:b.gratuity,discount:b.discount,addons:b.addons,unit:Math.round(ticketAmount/b.guests),zone:b.zone!,
      ticketAmount,barCredit:value.barCredit,barTab:Math.round(value.allocation.barTabAmount*100),refundReview:value.refundReview,
      forfeited:value.forfeited,live,retired:value.retired,terms:b.proof,revision:Number(row.id),depositDue:0,
      ticketPaidAmount:Math.max(0,ticketAmount-b.balance)};
  }
  const b=store.prepare(`SELECT b.*,o.summary,o.actor,o.fingerprint FROM bookings b
    JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref WHERE b.id=? AND b.archived=0 AND b.imported=0
    AND b.source='online' AND b.status IN ('confirmed','checked_in') AND b.entitlements='[]'`).get(id);
  expectInput(b&&row.actor===row.recorded_by&&b.ref===row.target&&(row.action==='booking.guests-amended'||row.action==='booking.addons-updated'),denied,409);
  const data=JSON.parse(String(row.data)),saved:AmendmentSnapshot=JSON.parse(String(row.after_state));
  const details=JSON.parse(String(b.details)),summary=JSON.parse(String(b.summary));
  expectInput(data?.proof===amendmentDigest([id,row.actor,row.request,row.fingerprint,row.before_state,row.after_state])&&
    details.guestAmendment===row.request&&details.bookingOrigin==='customer_public'&&
    details.paymentPolicy==='standard'&&details.publicPaymentPolicy===publicStandardPaymentPolicy&&
    saved.terms===amendmentTerms(String(b.details),String(b.summary),String(b.actor),String(b.fingerprint))&&
    ['zone','total','guests','subtotal','gratuity','discount','addons'].every(k=>b[k]===saved[k as keyof AmendmentSnapshot])&&
    b.total===Number(b.paid)+Number(b.balance)&&Number(b.paid)>0&&Number(b.balance)>=0&&
    b.payment===(b.balance?'deposit_paid':'fully_paid')&&summary.guests===b.guests&&summary.total===b.total&&
    summary.price===saved.unit&&summary.showId===b.show_id&&summary.section===zones[saved.zone as Zone]&&
    saved.total===saved.ticketAmount+saved.addons+saved.gratuity+saved.barCredit+saved.refundReview+saved.forfeited,denied,409);
  const tickets=store.prepare(`SELECT t.id,t.status,c.ticket admitted FROM tickets t LEFT JOIN admissions c ON c.ticket=t.id
    WHERE t.booking_id=? ORDER BY t.id`).all(id);
  const live=tickets.filter(t=>t.status!=='cancelled'),retired=tickets.filter(t=>t.status==='cancelled');
  expectInput(live.length===saved.guests&&live.every(t=>t.status===(t.admitted?'checked_in':'valid'))&&
    retired.every(t=>!t.admitted)&&JSON.stringify(live.map(t=>t.id))===JSON.stringify(saved.live)&&
    JSON.stringify(retired.map(t=>t.id))===JSON.stringify(saved.retired),denied,409);
  const paid=Number(b.paid);
  return {...saved,paid,balance:Number(b.balance),payment:String(b.payment),revision:Number(row.id),
    depositDue:depositStillDue({...saved,paid}),
    ticketPaidAmount:Math.min(saved.ticketAmount,paid-saved.barCredit-saved.refundReview-saved.forfeited)};
}
