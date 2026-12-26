import {normalizeComplimentaryBookingCategory} from '@/lib/internalComplimentaryBooking';
import {corporatePartySizeThreshold} from '@/lib/bookingClassification';
import {db} from './db';
import {expectInput} from './access';
import {zones,type Zone} from './common';

const denied='Review the complimentary booking and ticket history before continuing.';
export const compActor=(ref:string)=>'internal-comp:'+ref;

// An imported label, an admin source or a zero balance alone grants nothing.
// Bind each live ticket to the latest immutable, locally authorised event.
export function verifyComplimentary(id:number){
  const store=db();
  const b=store.prepare(`SELECT b.*,o.actor,o.summary FROM bookings b JOIN guest_orders o
    ON o.booking_id=b.id AND o.ref=b.ref WHERE b.id=? AND b.source='admin' AND b.imported=0
    AND b.archived=0 AND b.status IN ('confirmed','checked_in') AND b.payment='comp_vip'
    AND b.entitlements='[]' AND b.total=0 AND b.paid=0 AND b.balance=0 AND b.subtotal=0
    AND b.gratuity=0 AND b.discount=0 AND b.addons=0
    AND NOT EXISTS(SELECT 1 FROM receipts r WHERE r.booking_id=b.id)`).get(id);
  expectInput(b&&b.actor===compActor(String(b.ref))&&Object.hasOwn(zones,String(b.zone))&&
    Number.isSafeInteger(b.guests)&&Number(b.guests)>0&&Number(b.guests)<corporatePartySizeThreshold,denied,409);
  const events=store.prepare(`SELECT id,actor,action,data FROM events WHERE target=? AND
    action IN ('comp.created','comp.amended','comp.cancelled') ORDER BY id`).all(b.ref);
  const latest=events.at(-1);
  expectInput(latest&&latest.action!=='comp.cancelled'&&events[0].action==='comp.created',denied,409);
  const proof=JSON.parse(String(latest.data));
  const category=normalizeComplimentaryBookingCategory(proof.category);
  const details=JSON.parse(String(b.details));
  const summary=JSON.parse(String(b.summary));
  const tickets=store.prepare('SELECT id,status FROM tickets WHERE booking_id=? ORDER BY id').all(id);
  const valid=tickets.filter(t=>t.status!=='cancelled');
  const issued=new Set<number>();
  for(const event of events){
    const data=JSON.parse(String(event.data));
    expectInput(data.id===id&&Array.isArray(data.tickets)&&data.tickets.every(Number.isSafeInteger),denied,409);
    for(const ticket of data.tickets)issued.add(ticket);
  }
  expectInput(tickets.length===issued.size&&tickets.every(t=>issued.has(Number(t.id))),denied,409);
  expectInput(category&&proof.id===id&&proof.guests===b.guests&&proof.zone===b.zone&&proof.show===b.show_id&&
    proof.creator===events[0].actor&&details.createdByStaffId===proof.creator&&details.bookingOrigin==='admin_staff'&&
    details.agreedPriceSource==='complimentary'&&details.complimentaryCategory===category&&
    details.pricingProvenance?.source==='complimentary'&&details.pricingProvenance.agreedPricePerPerson===0&&
    details.pricingProvenance.authorizedByStaffId===proof.creator&&!details.corporateRequestId&&
    summary.kind==='booking'&&summary.showId===b.show_id&&summary.guests===b.guests&&summary.venue===proof.atVenue&&
    summary.section===zones[b.zone as Zone]&&['price','addons','total','payment','balance','fee'].every(k=>summary[k]===0)&&
    valid.length===b.guests&&valid.every(t=>t.status==='valid'||t.status==='checked_in')&&
    JSON.stringify(valid.map(t=>t.id))===JSON.stringify(proof.tickets),denied,409);
  return {category,creator:String(proof.creator),tickets:valid.map(t=>Number(t.id)),revision:Number(latest.id)};
}
