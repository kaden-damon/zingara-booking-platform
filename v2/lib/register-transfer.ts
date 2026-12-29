import {activeReceiptSql} from './receipt-evidence';
import {verifyFloorExcess} from './floor-pricing';
import {verifyAmendment} from './amend-proof';
import {createHash} from 'node:crypto';
import {isBookingEligibleForShowTransfer} from '@/lib/bookingShowTransfers';
import {getInternalShowBookingDecision,isInternalShowApprovalReasonValid,normalizeInternalShowApprovalReason} from '@/lib/internalShowBookingPolicy';
import {getRestrictedDietaryQuantities,getPerformanceStartTimestamp} from '@/lib/dietaryAddonOrdering';
import {getPublicDietaryAddonCatalogue} from '@/lib/bookingAddons';
import {normalizePhoneForComparison} from '@/lib/phone';
import {isGuestManageableStandardBooking} from '@/lib/bookingManagementPolicy';
import {effectivePricingSql} from './calendar-public';
import {performances,performanceById,requiresFullPayment} from './availability';
import {normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {canOverrideTwoSeaterLimit,normalizeTwoSeaterOverrideReason} from '@/lib/twoSeaterOverrideServer';
import {rolePermissions} from '@/lib/zingaraAccess';
import {expectInput,RequestError,type Access} from './access';
import {AuthError} from './auth-store';
import {assertBookingEditor} from './booking-locks';
import {assertStaffAvailable} from './maintenance';
import {assertStaff,assertShow,staffAuthority,operationalProfile} from './staff';
import {activeClaim} from './checkout-holds';
import {overrideDue} from './expired-order';
import {readPayments} from './calendar-financial';
import {atomic,audit,db} from './db';
import {replaceAdmissionTickets,verifyTicketBooking} from './admission';
import {type Actor,type Show,type Venue,type Performance,zones} from './common';
import {chairEvidence,installFloor,moveOwnPartyInTransaction} from './floor-store';
import type {BookingAddon} from '@/lib/zingaraDemo';

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const exists=(table:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);
type Destination=Show & {pricing:string;pairs:number};
function destinations(guests:number,venues:string[],source:number,id?:number){
  const active=activeClaim(Date.now());
  const pairs=guests===2?`(SELECT count(*) FROM bookings b WHERE b.show_id=shows.id AND b.guests=2
      AND b.archived=0 AND b.status IN ('new','confirmed','pending_payment','checked_in')${active.sql})`:'0';
  return db().prepare(`SELECT id,date,time,venue,status,buyout,${effectivePricingSql()} pricing,${pairs} pairs FROM shows
    WHERE venue IN (SELECT value FROM json_each(?)) AND id<>? ${id===undefined?'':'AND id=?'} ORDER BY date,time,id`)
    .all(...(guests===2?active.args:[]),JSON.stringify(venues),source,...(id===undefined?[]:[id])) as unknown as Destination[];
}
const restricted=(s:Destination)=>getInternalShowBookingDecision({status:s.status,hasActiveBuyout:!!s.buyout}).requiresManagementApproval;
const destinationIdentity=(s:Destination)=>({
  id:s.id,date:s.date,time:s.time,venue:s.venue,signature:digest(s),
  restricted:restricted(s),twoSeaterOverride:s.pairs>=TWO_SEATER_BOOKING_LIMIT,
});
const changed='This booking changed. Reopen the transfer to review it.';
const outside='One of these shows is outside your assigned location.';
function staffScope(actor:Actor,ref:string){
  assertStaff(actor,'bookings:manage');
  assertStaffAvailable(actor);
  const staff=staffAuthority(actor);
  const source=db().prepare('SELECT s.venue FROM bookings b JOIN shows s ON s.id=b.show_id WHERE b.ref=?').get(ref);
  expectInput(staff&&source&&staff.venues.some(v=>v===source.venue),outside,403);
  const profile=operationalProfile(actor,String(source.venue));
  return {venues:staff.venues,role:staff.role,profile,special:!!profile||rolePermissions[staff.role].includes('bookings:reconcile'),
    pairs:canOverrideTwoSeaterLimit(staff.role)};
}

export function managementSource(ref:string,allowUnissued=false){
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
  const retired=JSON.stringify(verifyAmendment(Number(b.id))?.retired??[]);
  const evidence=store.prepare(`WITH live AS (SELECT status FROM tickets WHERE booking_id=?
    AND NOT (status='cancelled' AND id IN (SELECT value FROM json_each(?)))) SELECT
    (SELECT count(*) FROM live WHERE status='valid') valid,
    (SELECT count(*) FROM live) tickets,
    (SELECT sum(amount) FROM receipts WHERE booking_id=? AND status IN ('deposit_paid','fully_paid')) applied,
    (SELECT count(*) FROM receipts WHERE booking_id=? AND status NOT IN ('deposit_paid','fully_paid')${activeReceiptSql()}) unresolved`)
    .get(b.id,retired,b.id,b.id)!;
  const restored=overrideDue(Number(b.id));
  if(restored){
    // Only a confirmed reinstatement has both the original expired decision
    // and a separate reservation. A public checkout in progress cannot move.
    expectInput(allowUnissued&&evidence.tickets===0&&Number(b.balance)>0&&!evidence.unresolved&&
      (evidence.applied??0)===b.paid&&b.payment===(b.paid?'deposit_paid':'pending_payment')&&
      !store.prepare("SELECT 1 FROM events WHERE target=? AND action IN ('booking.created','booking.tickets-restored','ticket.admitted')").get(ref),
      'Review the deposit on this booking before moving it.',409);
  }else{
    expectInput(b.guests===evidence.valid&&b.guests===evidence.tickets,'Check this booking’s tickets before moving it.',409);
    expectInput(evidence.applied===b.paid&&!evidence.unresolved&&Number(b.paid)>0&&Number(b.balance)>=0&&
      (Number(b.paid)+Number(b.balance)===b.total||Number(b.paid)>Number(b.total)&&verifyFloorExcess(Number(b.id)))&&
      b.payment===(b.balance?'deposit_paid':'fully_paid'),
      'Check the payments on this booking before moving it.',409);
  }
  if(restored!==undefined&&b.paid)readPayments([{id:String(b.id),amountPaid:Number(b.paid)/100}]);
  // Orders made before admission credentials were introduced have no issuance
  // records. Never fabricate a credential or repair a partial issuance on move.
  const issued=exists('admission_tickets')&&!!store.prepare(`SELECT 1 FROM admission_tickets a
    JOIN tickets t ON t.id=a.ticket WHERE t.booking_id=? LIMIT 1`).get(b.id);
  if(issued)verifyTicketBooking(ref,Number(b.show_id));
  const claims=store.prepare('SELECT id,show_id,code,status FROM tables WHERE booking_id=? ORDER BY id').all(b.id);
  const chairs=chairEvidence(Number(b.id),Number(b.show_id),claims.map(t=>Number(t.id)));
  expectInput(chairs&&claims.every(t=>t.show_id===b.show_id),'Review the complete table assignment in Floor Studio.',409);
  const details=JSON.parse(String(b.details));
  const addons:BookingAddon[]=details.addons??[];
  const meals=Object.entries(getRestrictedDietaryQuantities(addons)).filter(([,count])=>count>0).map(([id])=>id);
  const claim=claims.length>1?{...claims[0],code:claims.map(t=>t.code).join(', ')}:claims[0];
  return {b,claim,meals,issued,restored,unpaidFull:!!restored&&details.paymentPolicy==='full-payment-only'&&
    b.payment==='pending_payment'&&b.paid===0&&b.total===b.balance,
    revision:digest([b,evidence,claims,issued,...(chairs.length?[chairs]:[])])};
}
type Source=ReturnType<typeof managementSource>;

export function canTransferUnissued(actor:Actor,ref:string){
  try{
    staffScope(actor,ref);
    return !!managementSource(ref,true).restored;
  }catch(error){
    if(error instanceof AuthError||error instanceof RequestError||error instanceof SyntaxError)return false;
    throw error;
  }
}
function unavailable({b,meals,unpaidFull}:Source,dest:Destination,special=false){
  const decision=getInternalShowBookingDecision({status:dest.status,hasActiveBuyout:!!dest.buyout});
  if(!decision.allowed||decision.requiresManagementApproval&&!special||dest.buyout||dest.id===b.show_id||
    (getPerformanceStartTimestamp(dest.date,dest.time)??0)<=Date.now())
    return 'Choose another available show.';
  if(requiresFullPayment(dest.date,normalizeShowCustomPricing(JSON.parse(dest.pricing)))&&b.payment!=='fully_paid'&&!unpaidFull)
    return 'Settle the booking before moving it to a full-payment show.';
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
  const scope=mobile===undefined?staffScope(actor,ref):null;
  if(mobile!==undefined)verifyCustomer(actor,ref,mobile);
  const src=managementSource(ref,mobile===undefined);
  if(scope)expectInput(scope.venues.some(venue=>venue===src.b.venue),outside,403);
  const available=new Map<number,Performance>();
  if(mobile!==undefined){
    manageable(src);
    for(const show of performances(src.b.venue as Venue))available.set(show.id,show);
  }
  const shows=destinations(Number(src.b.guests),scope?.venues??[String(src.b.venue)],Number(src.b.show_id))
    .filter(s=>!unavailable(src,s,scope?.special)&&(s.pairs<TWO_SEATER_BOOKING_LIMIT||scope?.pairs)&&
      (scope||guestDestination(src,available.get(s.id)))).map(destinationIdentity);
  return {ref,revision:src.revision,source:Number(src.b.show_id),unissued:!!src.restored,shows,directSave:!!scope?.profile};
}
export type TransferOptions=ReturnType<typeof transferOptions>;

export function transferBooking(access:Access,body:Record<string,unknown>,mobile?:string){
  const staff=mobile===undefined;
  if(staff)assertStaff(access.user,'bookings:manage');
  const {ref,revision,request,destination,signature}=body;
  const keys=['ref','revision','request','destination','signature',...(staff?['restrictedShowApprovalReason','twoSeaterOverrideReason']:[])];
  expectInput(typeof ref==='string'&&typeof revision==='string'&&typeof signature==='string'&&
    typeof request==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(request)&&
    typeof destination==='number'&&Number.isSafeInteger(destination)&&Object.keys(body).every(k=>keys.includes(k)),'Choose another show.');
  const approval=normalizeInternalShowApprovalReason(body.restrictedShowApprovalReason);
  const override=normalizeTwoSeaterOverrideReason(body.twoSeaterOverrideReason);
  if(body.restrictedShowApprovalReason!==undefined)
    expectInput(typeof body.restrictedShowApprovalReason==='string'&&approval===body.restrictedShowApprovalReason.trim()&&
      isInternalShowApprovalReasonValid(approval)&&!/\p{Cc}/u.test(approval),'Enter the management approval reason before continuing.');
  if(body.twoSeaterOverrideReason!==undefined)
    expectInput(typeof body.twoSeaterOverrideReason==='string'&&override===body.twoSeaterOverrideReason.trim()&&
      override.length>=3&&!/\p{Cc}/u.test(override),'Enter an authorised two-guest override reason of 3 to 500 characters.');
  const store=db();
  const profile=staff?operationalProfile(access.user):undefined;
  const fingerprint=digest([access.user.id,ref,revision,destination,signature,!staff,...(approval||override?[approval,override]:[]),...(profile?[profile]:[])]);
  let origin:{venue:string;show:number}|undefined;
  let scope:ReturnType<typeof staffScope>|undefined;
  const checkOrigin=()=>{
    if(!staff||!origin)return;
    assertStaff(access.user,'bookings:manage',origin.venue);
    assertShow(access.user,'bookings:manage',origin.show);
  };
  const guard=()=>{
    if(!staff){access.check();return}
    access.checkFresh();
    scope=staffScope(access.user,ref);
    expectInput(scope.profile===profile,'Booking authority changed.',403);
    assertShow(access.user,'bookings:manage',destination);
    checkOrigin();
    expectInput(!approval||scope.special,'Authorised management approval is required for this show.',403);
    expectInput(!override||scope.pairs,'You are not authorised to override the two-guest booking limit.',403);
  };
  installFloor();
  return atomic(()=>{
    if(mobile!==undefined)verifyCustomer(access.user,ref,mobile);
    const src=managementSource(ref,staff);
    const {b,claim}=src;
    const previous=store.prepare(`SELECT id,actor,json_extract(data,'$.fingerprint') digest,
      json_extract(data,'$.before.venue') sourceVenue,json_extract(data,'$.before.show') sourceShow,
      json_extract(data,'$.after.venue') venue,json_extract(data,'$.after.show') show FROM events
      WHERE target=? AND action='booking.show-transfer' AND json_extract(data,'$.request')=?`).get(ref,request);
    if(previous){
      const last=store.prepare("SELECT max(id) id FROM events WHERE target=? AND action='booking.show-transfer'").get(ref);
      expectInput(previous.actor===access.user.id&&previous.digest===fingerprint&&last?.id===previous.id&&
        previous.show===destination&&destination===b.show_id&&previous.venue===b.venue,changed,409);
      // On retry the booking is already in the destination. Its present venue
      // alone cannot establish authority over the original move.
      origin={venue:String(previous.sourceVenue),show:Number(previous.sourceShow)};
      checkOrigin();
      return {ref,show:destination,table:claim?.code??null,replay:true};
    }
    origin={venue:String(b.venue),show:Number(b.show_id)};
    if(staff)assertBookingEditor(access.user,ref,Number(b.id));
    expectInput(src.revision===revision,changed,409);
    const [dest]=destinations(Number(b.guests),scope?.venues??[String(b.venue)],Number(b.show_id),destination);
    expectInput(dest,changed,409);
    const available=destinationIdentity(dest);
    const selected='Authorised Box Office performance selection.';
    const pairReason=override||(profile&&available.twoSeaterOverride?selected:'');
    const showReason=approval||(profile&&available.restricted?selected:'');
    if(available.twoSeaterOverride){
      expectInput(scope?.pairs&&pairReason,'This show has reached its two-guest limit. Review the override before continuing.',409);
    }else expectInput(!override,'This move does not need a two-guest override.',409);
    expectInput(available.signature===signature,'The destination changed. Reopen the transfer and choose again.',409);
    if(mobile!==undefined){
      manageable(src);
      expectInput(guestDestination(src,performanceById(destination)),'That show is no longer publicly available for this booking.',409);
    }
    const issue=unavailable(src,dest,scope?.special);
    expectInput(!issue,issue,409);
    if(available.restricted)expectInput(showReason,'Enter the management approval reason before continuing.');
    else expectInput(!approval,'This move does not require restricted show approval.',409);
    const unsafe=store.prepare(`SELECT count(*) FILTER(
        WHERE coalesce(json_array_length(entitlements),0)=0 AND (zone IS NULL OR zone NOT IN ('golden-circle','middle-ring','royal-booths','royal-balcony'))
      ) unresolved FROM bookings WHERE show_id=? AND archived=0 AND status IN ('confirmed','new','pending_payment','checked_in')`).get(destination)!;
    expectInput(!unsafe.unresolved,'Resolve the destination seating before moving this booking.',409);

    // The original attendance URL must not regain authority when a booking returns
    // to a previous performance. Existing delivered envelopes remain immutable.
    const response=store.prepare(`SELECT 1 FROM events WHERE target=? AND action IN ('attendance.confirmed','attendance.declined')
      AND json_extract(data,'$.show')=?`).get(ref,destination);
    const oldReminder=exists('message_deliveries')&&store.prepare(`SELECT 1 FROM message_deliveries
      WHERE ref=? AND topic='pre-show' AND show_id=?`).get(ref,destination);
    expectInput(!response&&!oldReminder,'Review the previous attendance request for this show.',409);

    const {table}=moveOwnPartyInTransaction(access.user,ref,destination,()=>{
      const moved=store.prepare('UPDATE bookings SET show_id=? WHERE id=? AND show_id=? AND archived=0')
        .run(destination,b.id,b.show_id);
      const revised=store.prepare(`UPDATE guest_orders SET summary=json_set(summary,'$.showId',?,'$.date',?,'$.time',?,'$.venue',?)
        WHERE ref=? AND booking_id=? AND json_extract(summary,'$.showId')=?`)
        .run(dest.id,dest.date,dest.time,dest.venue,ref,b.id,b.show_id);
      expectInput(moved.changes===1&&revised.changes===1,changed,409);
      if(!src.restored)replaceAdmissionTickets(Number(b.id),dest.id);
      if(src.issued)verifyTicketBooking(ref,destination);
    },staff,showReason||undefined);
    if(!src.restored)store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'booking-transfer',?)")
      .run(b.id,JSON.stringify({ref,show:destination}));
    audit(access.user.id,'booking.show-transfer',ref,{request,fingerprint,origin:mobile===undefined?'staff':'guest-self-service',zone:b.zone,
      ...(src.restored?{unissued:true,required:src.restored}:{}),
      before:{show:b.show_id,date:b.date,time:b.time,venue:b.venue,table:claim?.code??null},
      after:{show:dest.id,date:dest.date,time:dest.time,venue:dest.venue,table}});
    if(src.restored!==undefined)expectInput(overrideDue(Number(b.id))===src.restored,changed,409);
    if(showReason)audit(access.user.id,'booking.restricted-show-transfer-approved',ref,{
      request,show:destination,booking:b.id,role:scope?.role,reason:showReason,profile,generated:!approval,status:dest.status,
      approval:getInternalShowBookingDecision({status:dest.status}).label});
    if(pairReason)audit(access.user.id,'booking.two-seater-limit-override',ref,{
      request,show:destination,booking:b.id,role:scope?.role,reason:pairReason,profile,generated:!override,
      before:{pairs:dest.pairs,limit:TWO_SEATER_BOOKING_LIMIT},
      after:{pairs:dest.pairs+1,limit:TWO_SEATER_BOOKING_LIMIT,guests:b.guests}});
    return {ref,show:destination,table,replay:false};
  },guard);
}
