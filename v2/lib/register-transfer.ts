import {activeReceiptSql} from './receipt-evidence';
import {createHash} from 'node:crypto';
import {isBookingEligibleForShowTransfer} from '@/lib/bookingShowTransfers';
import {getInternalShowBookingDecision} from '@/lib/internalShowBookingPolicy';
import {getRestrictedDietaryQuantities,getPerformanceStartTimestamp} from '@/lib/dietaryAddonOrdering';
import {getPublicDietaryAddonCatalogue} from '@/lib/bookingAddons';
import {normalizePhoneForComparison} from '@/lib/phone';
import {isGuestManageableStandardBooking} from '@/lib/bookingManagementPolicy';
import {effectivePricingSql} from './calendar-public';
import {performances,performanceById,requiresFullPayment} from './availability';
import {normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {expectInput,owner,type Access} from './access';
import {atomic,audit,db} from './db';
import {replaceAdmissionTickets,verifyTicketBooking} from './admission';
import {type Actor,type Show,type Venue,type Performance,zones} from './common';
import {installFloor,moveOwnPartyInTransaction} from './floor-store';
import type {BookingAddon} from '@/lib/zingaraDemo';

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const exists=(table:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);
type Destination=Show & {pricing:string};
const destinationSql='SELECT id,date,time,venue,status,buyout,'+effectivePricingSql()+' AS pricing FROM shows';
const destinationIdentity=(s:Destination)=>({id:s.id,date:s.date,time:s.time,venue:s.venue,signature:digest(s)});
const changed='This booking changed. Reopen the transfer to review it.';

export function managementSource(ref:string){
  expectInput(/^ZNG-[A-Z0-9]{6}$/.test(ref)&&exists('guest_orders'),'Booking unavailable.',404);
  const store=db();
  const b=store.prepare(`SELECT b.id,b.ref,b.show_id,b.status,b.zone,b.guests,b.payment,b.paid,b.total,b.balance,
    b.details,b.entitlements,s.date,s.time,s.venue,s.status source_status,s.buyout,o.summary,
    (SELECT max(e.id) FROM events e WHERE e.target=b.ref) event
    FROM bookings b JOIN guest_orders o ON o.ref=b.ref AND o.booking_id=b.id JOIN shows s ON s.id=b.show_id
    WHERE b.ref=? AND b.imported=0 AND b.source='online' AND b.archived=0`).get(ref);
  expectInput(b,'This booking is unavailable for transfer.',404);
  expectInput(b.status==='confirmed'&&isBookingEligibleForShowTransfer(b.status)&&!b.buyout&&
    !['venue_closure','archived'].includes(String(b.source_status))&&
    b.entitlements==='[]'&&Object.hasOwn(zones,String(b.zone)),
    'This booking needs individual review before a transfer.',409);
  const evidence=store.prepare(`SELECT
    (SELECT count(*) FROM tickets WHERE booking_id=? AND status='valid') valid,
    (SELECT count(*) FROM tickets WHERE booking_id=?) tickets,
    (SELECT sum(amount) FROM receipts WHERE booking_id=? AND status IN ('deposit_paid','fully_paid')) applied,
    (SELECT count(*) FROM receipts WHERE booking_id=? AND status NOT IN ('deposit_paid','fully_paid')${activeReceiptSql()}) unresolved`)
    .get(b.id,b.id,b.id,b.id)!;
  expectInput(b.guests===evidence.valid&&b.guests===evidence.tickets,'Check this booking’s tickets before moving it.',409);
  expectInput(evidence.applied===b.paid&&!evidence.unresolved&&Number(b.paid)>0&&Number(b.balance)>=0&&
    Number(b.paid)+Number(b.balance)===b.total&&b.payment===(b.balance?'deposit_paid':'fully_paid'),
    'Check the payments on this booking before moving it.',409);
  // Orders made before admission credentials were introduced have no issuance
  // records. Never fabricate a credential or repair a partial issuance on move.
  const issued=exists('admission_tickets')&&!!store.prepare(`SELECT 1 FROM admission_tickets a
    JOIN tickets t ON t.id=a.ticket WHERE t.booking_id=? LIMIT 1`).get(b.id);
  if(issued)verifyTicketBooking(ref,Number(b.show_id));
  const claims=store.prepare('SELECT id,show_id,code,status FROM tables WHERE booking_id=? ORDER BY id').all(b.id);
  expectInput(claims.length<=1&&(!claims.length||claims[0].show_id===b.show_id),'Review the complete table assignment in Floor Studio.',409);
  const details=JSON.parse(String(b.details));
  const addons:BookingAddon[]=details.addons??[];
  const meals=Object.entries(getRestrictedDietaryQuantities(addons)).filter(([,count])=>count>0).map(([id])=>id);
  return {b,claim:claims[0],meals,issued,revision:digest([b,evidence,claims,issued])};
}
type Source=ReturnType<typeof managementSource>;

function unavailable({b,meals}:Source,dest:Destination){
  const decision=getInternalShowBookingDecision({status:dest.status,hasActiveBuyout:!!dest.buyout});
  if(!decision.allowed||decision.requiresManagementApproval||dest.buyout||dest.id===b.show_id||
    (getPerformanceStartTimestamp(dest.date,dest.time)??0)<=Date.now())
    return 'Choose another available performance.';
  if(requiresFullPayment(dest.date,normalizeShowCustomPricing(JSON.parse(dest.pricing)))&&b.payment!=='fully_paid')
    return 'Settle the booking before moving it to a full-payment performance.';
  if(meals.length){
    // No meal is added or increased during a transfer. Existing quantities
    // survive the 72-hour cutoff at a venue that offers those meals.
    const menu=getPublicDietaryAddonCatalogue(dest.venue);
    if(meals.some(id=>!menu.some(m=>m.id===id)))
      return 'The destination cannot accept the existing meal order.';
  }
  return '';
}

// Read eligible performances only when the drawer's transfer controls open.
// Revalidate the chosen date, seating and all financial evidence under one write lock.
const denied="We couldn't verify this booking for self-service management.";
export function verifyCustomer(actor:Actor,ref:string,mobile:string){
  const phone=normalizePhoneForComparison(mobile);
  const record=exists('guest_orders')&&db().prepare(`SELECT b.details FROM bookings b JOIN guest_orders o
    ON o.booking_id=b.id AND o.ref=b.ref WHERE o.actor=? AND b.ref=? AND b.imported=0 AND b.archived=0 AND b.source='online'`).get(actor.id,ref);
  expectInput(phone&&record&&normalizePhoneForComparison(JSON.parse(String(record.details)).customer?.phone)===phone,denied,404);
}
export function manageable({b}:Source){
  const details=JSON.parse(String(b.details));
  expectInput(!details.valueAllocation&&isGuestManageableStandardBooking({bookingOrigin:details.bookingOrigin,
    corporateRequestId:details.corporateRequestId,bookingSource:'online',bookingStatus:String(b.status),paymentStatus:String(b.payment),
    performanceDate:String(b.date),performanceTime:String(b.time),now:new Date()}),denied,404);
}
function guestDestination({b}:Source,show?:Performance){
  return !!show&&show.venue===b.venue&&show.status==='active'&&show.bookable&&!(show.twoLimit&&b.guests===2)
    &&show.offers.some(o=>o.zone===b.zone&&o.open&&o.remaining>=Number(b.guests));
}
export function transferOptions(actor:Actor,ref:string,mobile?:string){
  if(mobile===undefined)owner(actor);
  else verifyCustomer(actor,ref,mobile);
  const src=managementSource(ref);
  const available=new Map<number,Performance>();
  if(mobile!==undefined){
    manageable(src);
    for(const show of performances(src.b.venue as Venue))available.set(show.id,show);
  }
  const shows=(db().prepare(destinationSql+' WHERE id<>? ORDER BY date,time,id').all(src.b.show_id) as unknown as Destination[])
    .filter(s=>!unavailable(src,s)&&(mobile===undefined||guestDestination(src,available.get(s.id)))).map(destinationIdentity);
  return {ref,revision:src.revision,source:Number(src.b.show_id),shows};
}
export type TransferOptions=ReturnType<typeof transferOptions>;

export function transferBooking(access:Access,body:Record<string,unknown>,mobile?:string){
  if(mobile===undefined)owner(access.user);
  const {ref,revision,request,destination,signature}=body;
  expectInput(typeof ref==='string'&&typeof revision==='string'&&typeof signature==='string'&&
    typeof request==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(request)&&
    typeof destination==='number'&&Number.isSafeInteger(destination)&&Object.keys(body).length===5,'Choose another performance.');
  const store=db();
  const fingerprint=digest([access.user.id,ref,revision,destination,signature,mobile!==undefined]);
  installFloor();
  return atomic(()=>{
    if(mobile!==undefined)verifyCustomer(access.user,ref,mobile);
    const src=managementSource(ref);
    const {b,claim}=src;
    const previous=store.prepare(`SELECT id,json_extract(data,'$.fingerprint') digest FROM events
      WHERE target=? AND action='booking.show-transfer' AND json_extract(data,'$.request')=?`).get(ref,request);
    if(previous){
      const last=store.prepare("SELECT max(id) id FROM events WHERE target=? AND action='booking.show-transfer'").get(ref);
      expectInput(previous.digest===fingerprint&&last?.id===previous.id&&destination===b.show_id,changed,409);
      return {ref,show:destination,table:claim?.code??null,replay:true};
    }
    expectInput(src.revision===revision,changed,409);
    const dest=store.prepare(destinationSql+' WHERE id=?').get(destination) as unknown as Destination|undefined;
    expectInput(dest&&destinationIdentity(dest).signature===signature,'The destination changed. Reopen the transfer and choose again.',409);
    if(mobile!==undefined){
      manageable(src);
      expectInput(guestDestination(src,performanceById(destination)),'That performance is no longer publicly available for this booking.',409);
    }
    const issue=unavailable(src,dest);
    expectInput(!issue,issue,409);
    const unsafe=store.prepare(`SELECT count(*) FILTER(WHERE guests=2) pairs,count(*) FILTER(
        WHERE coalesce(json_array_length(entitlements),0)=0 AND (zone IS NULL OR zone NOT IN ('golden-circle','middle-ring','royal-booths','royal-balcony'))
      ) unresolved FROM bookings WHERE show_id=? AND archived=0 AND status IN ('confirmed','new','pending_payment','checked_in')`).get(destination)!;
    expectInput(!unsafe.unresolved,'Resolve the destination seating before moving this booking.',409);
    expectInput(b.guests!==2||Number(unsafe.pairs)<TWO_SEATER_BOOKING_LIMIT,'The destination has reached its two-guest limit.',409);

    // The original attendance URL must not regain authority when a booking returns
    // to a previous performance. Existing delivered envelopes remain immutable.
    const response=store.prepare(`SELECT 1 FROM events WHERE target=? AND action IN ('attendance.confirmed','attendance.declined')
      AND json_extract(data,'$.show')=?`).get(ref,destination);
    const oldReminder=exists('message_deliveries')&&store.prepare(`SELECT 1 FROM message_deliveries
      WHERE ref=? AND topic='pre-show' AND show_id=?`).get(ref,destination);
    expectInput(!response&&!oldReminder,'Review the previous attendance request for this performance.',409);

    const {table}=moveOwnPartyInTransaction(access.user,ref,destination,()=>{
      const moved=store.prepare('UPDATE bookings SET show_id=? WHERE id=? AND show_id=? AND archived=0')
        .run(destination,b.id,b.show_id);
      const revised=store.prepare(`UPDATE guest_orders SET summary=json_set(summary,'$.showId',?,'$.date',?,'$.time',?,'$.venue',?)
        WHERE ref=? AND booking_id=? AND json_extract(summary,'$.showId')=?`)
        .run(dest.id,dest.date,dest.time,dest.venue,ref,b.id,b.show_id);
      expectInput(moved.changes===1&&revised.changes===1,changed,409);
      replaceAdmissionTickets(Number(b.id),dest.id);
      if(src.issued)verifyTicketBooking(ref,destination);
    });
    store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'booking-transfer',?)")
      .run(b.id,JSON.stringify({ref,show:destination}));
    audit(access.user.id,'booking.show-transfer',ref,{request,fingerprint,origin:mobile===undefined?'staff':'guest-self-service',zone:b.zone,
      before:{show:b.show_id,date:b.date,time:b.time,venue:b.venue,table:claim?.code??null},
      after:{show:dest.id,date:dest.date,time:dest.time,venue:dest.venue,table}});
    return {ref,show:destination,table,replay:false};
  },mobile===undefined?access.checkFresh:access.check);
}
