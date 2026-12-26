import {createHash} from 'node:crypto';
import {getPublicStandardDepositDue} from '@/lib/standardPaymentPolicy';
import {getBookingAddonTotal} from '@/lib/bookingAddons';
import {db} from './db';
import {expectInput} from './access';
import {activeReceiptSql} from './receipt-evidence';
import {zones,type Zone} from './common';

const stale='Review the original checkout and any replacement booking.';
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
// The original decision remains expired, including after an authorised
// reinstatement. Payment and issuance require independent evidence.
export function installOverrides(){
  db().exec(`CREATE TABLE IF NOT EXISTS checkout_reinstatements(
    booking_id INTEGER PRIMARY KEY REFERENCES checkout_decisions,event INTEGER NOT NULL UNIQUE REFERENCES events,
    expiry INTEGER NOT NULL UNIQUE REFERENCES events,actor TEXT NOT NULL,request TEXT NOT NULL UNIQUE,
    fingerprint TEXT NOT NULL,required INTEGER NOT NULL CHECK(required>0)
  );
  CREATE TRIGGER IF NOT EXISTS hold_restore_fixed BEFORE UPDATE ON checkout_reinstatements BEGIN SELECT RAISE(ABORT,'Immutable expiry override'); END;
  CREATE TRIGGER IF NOT EXISTS hold_restore_keep BEFORE DELETE ON checkout_reinstatements BEGIN SELECT RAISE(ABORT,'Retained expiry override'); END;`);
}
export function hasOverrides(){
  return !!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='checkout_reinstatements'").get();
}
function original(id:number){
  return db().prepare(`SELECT b.ref,b.id,b.customer_id,b.show_id,b.guests,b.total,b.zone,b.subtotal,b.addons,b.discount,
    o.actor,o.fingerprint,o.summary,h.started,h.expires,h.due,h.fee,d.outcome,d.gross,d.decided,
    o.request,b.details,b.gratuity,b.entitlements
    FROM bookings b JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    JOIN checkout_holds h ON h.booking_id=b.id JOIN checkout_decisions d ON d.booking_id=b.id
    WHERE b.id=? AND b.source='online' AND b.imported=0 AND d.outcome='expired' AND d.gross=0 AND d.decided>=h.expires`).get(id);
}
type Original=NonNullable<ReturnType<typeof original>>;
// A legitimate transfer replaces only the show fields of the order projection.
// Retain those fields separately and bind the original request and pricing
// terms without recording customer/attendee details in the audit event.
function snapshot(saved:Original,legacy=false){
  const {request,details,gratuity,entitlements,...row}=saved;
  const evidence={booking:row.id,reason:'Public payment hold expired',before:'pending_payment',after:'cancelled',
    supersededBy:null,proof:digest(row)};
  if(legacy)return evidence;
  const d=JSON.parse(String(details)),s=JSON.parse(String(row.summary));
  const performance={showId:s.showId,date:s.date,time:s.time,venue:s.venue};
  const terms=digest([request,gratuity,entitlements,d.bookingOrigin,d.publicPaymentPolicy,d.paymentPolicy,
    d.gratuityPolicy,d.pricingProvenance,d.addons,d.operationalFinancialAgreement,d.valueAllocation,
    d.promoRedemption,d.corporateRequestId,d.guestAmendment]);
  return {...evidence,performance,terms};
}
export function expiryEvidence(id:number){
  const saved=original(id);
  expectInput(saved,stale,409);
  return snapshot(saved);
}
function matches(snapshotRow:Original,data:unknown,atVenue:unknown){
  // Before performance snapshots, an expiry with a complete digest and the
  // same system/venue proof was valid. A bare historical booking id never is.
  return data===JSON.stringify({...snapshot(snapshotRow),atVenue})||
    data===JSON.stringify({...snapshot(snapshotRow,true),atVenue});
}
function validateAgreement(saved:Original){
  const details=JSON.parse(String(saved.details)),summary=JSON.parse(String(saved.summary));
  const due=getPublicStandardDepositDue({paymentPolicy:details.paymentPolicy,publicPaymentPolicy:details.publicPaymentPolicy,
    partySize:Number(saved.guests),amountPaid:0,totalPrice:Number(saved.total)/100});
  const pricing=details.pricingProvenance;
  expectInput(details.bookingOrigin==='customer_public'&&!details.promoRedemption&&!details.valueAllocation&&
    !details.guestAmendment&&!details.operationalFinancialAgreement&&!details.corporateRequestId&&
    saved.gratuity===0&&saved.discount===0&&saved.entitlements==='[]'&&details.gratuityPolicy==='pay-at-venue'&&
    summary.kind==='booking'&&summary.showId===saved.show_id&&summary.guests===saved.guests&&
    Object.hasOwn(zones,String(saved.zone))&&summary.section===zones[saved.zone as Zone]&&
    summary.fullOnly===(details.paymentPolicy==='full-payment-only')&&summary.addons===saved.addons&&
    Array.isArray(details.addons)&&Math.round(getBookingAddonTotal(details.addons)*100)===saved.addons&&
    pricing?.agreedPricePerPerson===summary.price/100&&pricing.bookingFeeAmount===0&&
    pricing.depositPerPerson===summary.payment/100/summary.guests&&
    summary.price*summary.guests+summary.addons===saved.total&&saved.subtotal===saved.total&&
    summary.total===saved.total&&summary.payment===saved.due&&summary.fee===saved.fee&&
    summary.balance===summary.total-summary.payment&&(details.paymentPolicy==='full-payment-only'?saved.total===saved.due:
      details.paymentPolicy==='standard'&&due!==undefined&&Math.round(due*100)===saved.due),stale,409);
}
export function validateExpiry(id:number){
  const saved=original(id),store=db();
  expectInput(saved,stale,409);
  validateAgreement(saved);
  const event=store.prepare("SELECT id,data FROM events WHERE target=? AND actor='local-checkout' AND action='checkout.expired'").all(saved.ref);
  expectInput(event.length===1&&matches(saved,event[0].data,
    store.prepare('SELECT venue FROM shows WHERE id=?').get(saved.show_id)?.venue),stale,409);
  const b=store.prepare(`SELECT 1 FROM bookings b WHERE b.id=? AND b.status='cancelled' AND b.archived=1
    AND b.payment='pending_payment' AND b.total=b.balance AND b.total>0 AND b.paid=0 AND b.entitlements='[]'
    AND NOT EXISTS(SELECT 1 FROM receipts WHERE booking_id=b.id)
    AND NOT EXISTS(SELECT 1 FROM tickets WHERE booking_id=b.id)
    AND NOT EXISTS(SELECT 1 FROM outbox WHERE booking_id=b.id)
    AND NOT EXISTS(SELECT 1 FROM tables WHERE booking_id=b.id)
    AND NOT EXISTS(SELECT 1 FROM guest_orders o JOIN bookings n ON n.id=o.booking_id
      WHERE o.actor=? AND n.id>b.id AND n.show_id=b.show_id AND n.archived=0 AND n.status NOT IN ('cancelled','refunded'))`).get(id,saved.actor);
  expectInput(b,stale,409);
  return {expiry:Number(event[0].id),required:Number(saved.due)};
}
export function overrideDue(id:number){
  if(!hasOverrides())return;
  const store=db();
  const row=store.prepare(`SELECT r.required,r.event,x.data proof,x.actor,x.target,r.actor expected,b.ref,b.paid,b.balance,b.total,
    e.target expiry,e.actor system,e.action expired,e.data evidence FROM checkout_reinstatements r
    LEFT JOIN bookings b ON b.id=r.booking_id LEFT JOIN events x ON x.id=r.event AND x.action='booking.reinstated'
    LEFT JOIN events e ON e.id=r.expiry AND e.id<r.event WHERE r.booking_id=?`).get(id);
  if(!row)return;
  const saved=original(id),proof=JSON.parse(String(row.proof));
  expectInput(saved&&row.expected===row.actor&&row.target===row.ref&&row.expiry===row.ref&&row.system==='local-checkout'&&
    row.expired==='checkout.expired'&&row.required===saved.due&&proof?.unpaid===true&&proof.before==='cancelled'&&
    proof.after==='confirmed'&&proof.guests===saved.guests&&proof.paid===0&&proof.balance===row.total&&proof.tickets===0&&
    proof.required===row.required&&proof.total===row.total&&Number(row.paid)>=0&&Number(row.balance)>=0&&
    Number(row.paid)+Number(row.balance)===row.total,stale,409);
  validateAgreement(saved);
  const sql="SELECT data FROM events WHERE target=? AND action='booking.show-transfer' AND id>? ORDER BY id ";
  const last=store.prepare(sql+'DESC LIMIT 1').get(row.ref,row.event);
  if(last){
    const latest=JSON.parse(String(last.data)).after,summary=JSON.parse(String(saved.summary));
    const first=JSON.parse(String(store.prepare(sql+'ASC LIMIT 1').get(row.ref,row.event)?.data)).before;
    const initial=JSON.parse(String(row.evidence)).performance??{showId:first.show,date:first.date,time:first.time,venue:first.venue};
    expectInput(first.show===proof.show&&initial.showId===proof.show&&latest.show===saved.show_id&&
      summary.showId===latest.show&&summary.date===latest.date&&summary.time===latest.time&&summary.venue===latest.venue,stale,409);
    saved.show_id=proof.show;
    saved.summary=JSON.stringify({...summary,...initial});
  }
  expectInput(saved.show_id===proof.show&&matches(saved,row.evidence,proof.atVenue),stale,409);
  const receipts=store.prepare(`SELECT coalesce(sum(amount),0) applied,
    count(*) FILTER(WHERE status NOT IN ('deposit_paid','fully_paid') OR amount<=0 OR fee<0) unresolved
    FROM receipts WHERE booking_id=?${activeReceiptSql()}`).get(id);
  expectInput(receipts?.applied===row.paid&&!receipts.unresolved,stale,409);
  return Math.max(0,Number(row.required)-Number(row.paid));
}
