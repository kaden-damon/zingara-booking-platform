import {createHash} from 'node:crypto';
import {bookingVerificationBadges,projectBookingVerification,verificationPresentation,type VerificationBooking,type VerificationTicket} from '@/lib/bookingVerification';
import {normalizeTicketReference} from '@/lib/zingaraDemo';
import {verifyTicketBooking} from './admission';
import {RequestError} from './access';
import {issuedTicketCode,type Venue} from './common';
import {db} from './db';

// Exact isolated fixture matrix from 20261225080000 and the explicit synthetic
// receipt evidence amendment in 20261225100000. No Production lookup.
const cases=['paid','deposit','comp','cancelled','used','review','corporate','buyout','dineplan','unpaid','refunded','expired'];
export const verificationFixtures=cases.flatMap(scenario=>
  (['cape-town','johannesburg'] as const).map(venue=>({
    scenario,venue,reference:'PREVIEW-'+scenario.toUpperCase()+'-'+(venue==='cape-town'?'CPT':'JHB'),
    ticket:'PREVIEW-TICKET-'+scenario.toUpperCase(),email:'guest@example.invalid',
  })));
const example=(ref:string)=>verificationFixtures.find(f=>f.reference===ref);
const has=(table:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(table);

export function verificationContact(actor:string|null,ref:string) {
  const demo=example(ref);
  if (demo) return {identity:demo.reference,email:demo.email};
  if (actor===null || !/^ZNG-[A-Z0-9]{6}$/.test(ref) || !has('guest_orders')) return null;
  const row=db().prepare(`SELECT b.id,json_extract(b.details,'$.customer.email') email
    FROM guest_orders o JOIN bookings b ON b.id=o.booking_id AND b.ref=o.ref
    WHERE o.actor=? AND o.ref=? AND b.imported=0 AND b.source='online' AND b.archived=0
      AND b.status IN ('confirmed','checked_in','cancelled','refunded')`).get(actor,ref);
  return row && typeof row.email==='string' ? {identity:String(row.id),email:row.email.trim().toLowerCase()}:null;
}

type Ticket=VerificationTicket & {matched:boolean};
type ReadModel={
  date:string;time:string;venue:Venue;booking:VerificationBooking;tickets:Ticket[];
  paymentReview:boolean;paymentEvidenceVerified:boolean;depositEligible:boolean;
};
function fictional(demo:typeof verificationFixtures[number],ticket:string):ReadModel {
  const {scenario,venue}=demo;
  const booking_status=['cancelled','refunded'].includes(scenario)?scenario:scenario==='unpaid'?'pending_payment':'confirmed';
  const payment_status=({deposit:'deposit_paid',comp:'comp_vip',unpaid:'unpaid',refunded:'refunded'} as Record<string,string>)[scenario]??'fully_paid';
  const total_amount=scenario==='comp'?0:3000;
  const amount_paid=scenario==='unpaid'?0:scenario==='deposit'?1100:total_amount;
  const used=scenario==='used';
  let matched=false;
  try { matched=normalizeTicketReference(ticket)===demo.ticket; } catch { /* malformed ticket */ }
  return {
    date:scenario==='expired'?'2026-01-10':'2027-01-10',time:'18:00',venue,
    booking:{booking_status,payment_status,total_amount,amount_paid,balance_outstanding:total_amount-amount_paid,archived_at:null},
    tickets:[{matched,used,ticket_status:used?'checked_in':scenario==='cancelled'?'cancelled':'valid'}],
    paymentReview:scenario==='review',paymentEvidenceVerified:amount_paid>0 && scenario!=='review' && scenario!=='refunded',
    depositEligible:scenario==='deposit',
  };
}

function native(actor:string,ref:string,ticket:string):ReadModel|null {
  const store=db();
  if (!has('guest_orders')) return null;
  const row=store.prepare(`SELECT b.id,b.status,b.payment,b.total,b.paid,b.balance,b.show_id,s.date,s.time,s.venue
    FROM guest_orders o JOIN bookings b ON b.id=o.booking_id AND o.ref=b.ref JOIN shows s ON s.id=b.show_id
    WHERE o.actor=? AND o.ref=? AND b.imported=0 AND b.source='online' AND b.archived=0
      AND b.status IN ('confirmed','checked_in','cancelled','refunded')`).get(actor,ref);
  if (!row) return null;
  const booking:VerificationBooking={booking_status:String(row.status),payment_status:String(row.payment),
    total_amount:Number(row.total)/100,amount_paid:Number(row.paid)/100,balance_outstanding:Number(row.balance)/100,archived_at:null};

  // Only compare persisted ticket digests. Never load the printable pass,
  // scan a ticket, create an admission or repair missing historical evidence.
  const issued=has('admission_tickets') && has('admissions');
  const digest=issuedTicketCode.test(ticket)?createHash('sha256').update(ticket).digest('hex'):'';
  const tickets:Ticket[]=issued ? store.prepare(`SELECT t.status,a.digest=? matched,u.ticket IS NOT NULL used
    FROM tickets t JOIN admission_tickets a ON a.ticket=t.id AND a.show_id=?
    LEFT JOIN admissions u ON u.ticket=t.id AND u.booking_id=t.booking_id AND u.show_id=a.show_id
    WHERE t.booking_id=? ORDER BY t.id`).all(digest,row.show_id,row.id)
    .map(t=>({ticket_status:String(t.status),matched:!!t.matched,used:!!t.used})):[];
  let eligible=false;
  if (issued) {
    try {verifyTicketBooking(ref,Number(row.show_id));eligible=true;}
    catch (error) {if (!(error instanceof RequestError)) throw error;}
  }
  // Reconcile the first isolated checkout and every later EFT against the
  // recorded cents, independent of the current booking's paid-status label.
  const receipts=store.prepare('SELECT id,amount,fee,status FROM receipts WHERE booking_id=? ORDER BY id LIMIT 501').all(row.id);
  const checkout=has('checkout_decisions') && has('checkout_holds') && store.prepare(`SELECT h.due,h.fee FROM checkout_holds h
    JOIN checkout_decisions d ON d.booking_id=h.booking_id AND d.outcome='approved' AND d.gross=h.due+h.fee
    WHERE h.booking_id=? AND d.decided>=h.started AND d.decided<h.expires`).get(row.id);
  const manual=has('eft_evidence') ? store.prepare("SELECT 1 FROM eft_evidence WHERE receipt=? AND bank<>'' AND received<>''"):null;
  const verified=!!checkout && Number(row.paid)>0 && receipts.length>0 && receipts.length<=500 &&
    receipts.every((r,i)=>['deposit_paid','fully_paid'].includes(String(r.status)) && Number.isSafeInteger(r.amount) &&
      Number(r.amount)>0 && (i===0?r.amount===checkout.due && r.fee===checkout.fee:r.fee===0 && !!manual?.get(r.id))) &&
    receipts.reduce((sum,r)=>sum+Number(r.amount),0)===row.paid && Number(row.paid)+Number(row.balance)===row.total &&
    row.payment!=='refunded' && row.payment!=='comp_vip';
  return {booking,tickets,venue:row.venue as Venue,date:String(row.date),time:String(row.time).slice(0,5),
    paymentReview:!verified || !eligible,paymentEvidenceVerified:verified,depositEligible:eligible && verified};
}

export function verificationResult(actor:string|null,ref:string,ticket:string,now:Date) {
  const demo=example(ref);
  const data=demo?fictional(demo,ticket):actor===null?null:native(actor,ref,ticket);
  if (!data) return null;
  const {booking,date,time,venue,tickets,paymentReview,paymentEvidenceVerified,depositEligible}=data;
  const result=projectBookingVerification({booking,tickets,performanceDate:date,now,paymentReview,
    suppliedTicket:ticket?tickets.find(t=>t.matched)??null:undefined});
  // V06 permits a reconciled Standard deposit. The door still checks each pass.
  if (depositEligible && result.state==='outstanding' && result.ticket==='valid' && booking.payment_status==='deposit_paid')
    result.admission='eligible';
  const badges=bookingVerificationBadges(result,paymentEvidenceVerified,booking.booking_status==='cancelled',!!ticket);
  return {...result,badges,presentation:verificationPresentation(result,badges),
    ticketChecked:!!ticket,complimentary:booking.payment_status==='comp_vip' && !booking.total_amount && !booking.balance_outstanding,
    reference:ref,date,time,venue};
}
