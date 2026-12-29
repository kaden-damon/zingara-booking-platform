import type {GuestReductionBasis} from '@/lib/guestReductionPolicy';
import {getBookingBarAddonTotal} from '@/lib/bookingAddons';
import {isCorporateBuyoutShowEligible} from '@/lib/corporateBuyouts';
import {getCorporateConversionGate} from '@/lib/corporateConversionGuard';
import {getCorporateDietaryAddons} from '@/lib/corporateDietaryRequirements';
import {normalizeBookingCustomer} from '@/lib/bookingCreateValidation';
import {getInternalShowBookingDecision} from '@/lib/internalShowBookingPolicy';
import {resolveZoneCapacityState} from '@/lib/capacityModel';
import {getConfiguredZoneMaxSeats,getEnabledSeatingZones} from '@/lib/zingaraDemo';
import type {CorporateRequest} from '@/lib/zingaraDemo';
import {db} from './db';
import {directTableFit} from './floor-store';
import {TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {expectInput,todaySA,type Access} from './access';
import {settings,requiresFullPayment} from './availability';
import {normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {canOverrideTwoSeaterLimit} from '@/lib/twoSeaterOverrideServer';
import {activeClaim} from './checkout-holds';
import {calendarRevisionSql,effectivePricingSql} from './calendar-public';
import {assertStaff,canStaff,staffVenues,staffAuthority,operationalProfile} from './staff';
import {quoteDesk} from './quotes';
import {staffPrices} from './staff-pricing';
import {packagesFor} from './buyout-packages';
import type {CorporatePreference} from './corporate-request';
import {cancelledDirect,changed,contract,digest,exists,expiredCorporate,verifyCorporateBooking,type Split} from './corporate-proof';
import {recoveryPreview,recoveryUnits} from './corporate-recovery';
import {eligibleAgreement} from './corporate-agreement';
import {getCorporatePaymentHoldStatus} from '@/lib/bookingDeadlines';
import {validateCorporateZoneEntitlements} from '@/lib/corporateZoneEntitlements';
import {zones,type Actor,type Venue,type Zone,type Show} from './common';

// A current, linked directory contact is required. A name or an email alone
// neither links two records nor delegates access to the guest account.
function contacts(venue:Venue,search:string){
  if(!exists('customer_links'))return [];
  const rows=db().prepare(`WITH directory AS (
    SELECT p.customer person,l.company firm,f.revision companyRevision,p.revision customerRevision,
      json_extract(f.data,'$.legalName') company,coalesce(json_extract(p.data,'$.name'),c.name) name,
      coalesce(json_extract(p.data,'$.email'),json_extract(b.details,'$.customer.email'),'') email,
      coalesce(json_extract(p.data,'$.mobile'),json_extract(b.details,'$.customer.phone'),'') phone
    FROM customer_links l JOIN customer_companies f ON f.id=l.company JOIN customers c ON c.id=l.customer
    JOIN customer_profiles p ON p.customer=l.customer LEFT JOIN bookings b ON b.id=(
      SELECT b.id FROM bookings b JOIN shows s ON s.id=b.show_id WHERE b.customer_id=c.id AND b.imported=0
        AND s.venue=f.venue ORDER BY b.id LIMIT 1)
    WHERE l.active=1 AND f.archived=0 AND p.archived=0 AND f.venue=? AND (p.venue=f.venue OR p.venue IS NULL)
      AND json_extract(p.data,'$.mergedInto') IS NULL)
    SELECT * FROM directory WHERE instr(lower(company||' '||name||' '||email),lower(?))
    ORDER BY company,name,person LIMIT 51`).all(venue,search);
  return rows.map(row=>({key:digest(row),company:String(row.company),person:Number(row.person),firm:Number(row.firm),
    ...normalizeBookingCustomer({name:String(row.name),email:String(row.email),phone:String(row.phone)})}));
}

export function corporateShow(user:Actor,id:number,exclude=0,operational=false,retained:Split[]=[]){
  const row=db().prepare(`SELECT id,venue,date,time,status,buyout,${calendarRevisionSql} revision,${effectivePricingSql()} pricing FROM shows WHERE id=?`)
    .get(id) as unknown as Show&{pricing:string};
  expectInput(row,changed,404);
  const {pricing,...show}=row;
  assertStaff(user,'bookings:manage',show.venue);
  const policy=getInternalShowBookingDecision({status:show.status,hasActiveBuyout:!!show.buyout});
  const future=Date.parse(show.date+'T'+show.time+'+02:00')>Date.now();
  const active=activeClaim(Date.now());
  const claims=db().prepare(`SELECT ref,guests,status,zone,entitlements FROM bookings b WHERE show_id=? AND id<>?
    AND archived=0 AND status IN ('new','confirmed','pending_payment','checked_in')${active.sql} ORDER BY id`)
    .all(id,exclude,...active.args).map(b=>({partySize:Number(b.guests),status:String(b.status),ref:String(b.ref),
      zoneId:String(b.zone) as Zone,zoneEntitlements:JSON.parse(String(b.entitlements))}));
  const unknown=claims.some(c=>{
    const parts=c.zoneEntitlements;
    if(operational&&(!Number.isSafeInteger(c.partySize)||c.partySize<=0||!Array.isArray(parts)))return true;
    if(!parts?.length)return !Object.hasOwn(zones,c.zoneId);
    if(!operational)return false;
    return parts.some((part:{pax:number})=>!Number.isSafeInteger(part?.pax))||!!validateCorporateZoneEntitlements(parts,c.partySize);
  });
  const sale=operational&&!exclude;
  const tables=operational?recoveryUnits(id,sale):[];
  const config=settings();
  function section(zone:Zone){
    const capacity=getConfiguredZoneMaxSeats(config,{id:zone});
    const {baseSellableRemaining,operationalRemaining}=resolveZoneCapacityState({bookings:claims,showId:String(show.id),zoneId:zone,tables,baseCapacity:capacity});
    return {zone,capacity,remaining:unknown?0:sale?operationalRemaining:baseSellableRemaining,
      operational:unknown?0:operationalRemaining,base:unknown?0:baseSellableRemaining};
  }
  const sections=getEnabledSeatingZones(config).filter(z=>Object.hasOwn(zones,z.id)).map(z=>section(z.id as Zone));
  // The existing Corporate editor can keep or remove an already-held disabled
  // zone. This must never advertise that zone or temporary stock for new sales.
  const carried=retained.filter(a=>Object.hasOwn(zones,a.zoneId)&&!sections.some(s=>s.zone===a.zoneId));
  const allocationSections=retained.length?[...sections,...carried.map(a=>section(a.zoneId))]
    .map(s=>({...s,remaining:s.operational})):[];
  const directSave=!!operationalProfile(user,show.venue),reconcile=canStaff(user,'bookings:reconcile',show.venue);
  const prices=reconcile||directSave,manage=canStaff(user,'settings:manage',show.venue);
  const fullOnly=requiresFullPayment(show.date,normalizeShowCustomPricing(JSON.parse(pricing)));
  const pairLimit=claims.filter(r=>r.partySize===2).length>=TWO_SEATER_BOOKING_LIMIT;
  return {...show,sections,allocationSections,prices,reconcile,directSave,manage,fullOnly,pairLimit,
    pairOverride:pairLimit&&canOverrideTwoSeaterLimit(staffAuthority(user)?.role??null),plan:canStaff(user,'tables:manage',show.venue),future,
    direct:future&&!show.buyout&&policy.allowed&&(!policy.requiresManagementApproval||prices),
    restricted:policy.requiresManagementApproval,
    buyoutAllowed:future&&!show.buyout&&manage&&isCorporateBuyoutShowEligible(show.status,user.role==='owner'),
    review:claims.map(c=>({ref:c.ref,guests:c.partySize})),version:digest([show,sections,claims,...(retained.length?[allocationSections]:[])])};
}

function conversion(access:Access,ref:string){
  const {current,quotes}=quoteDesk(access,ref);
  expectInput(current&&exists('enquiry_cases'),'Open a confirmed or quote-sent Corporate enquiry.',409);
  assertStaff(access.user,'waitlist:manage',current.venue);
  const row=db().prepare(`SELECT o.actor,o.summary,o.enquiry,c.revision,c.status,c.archived,c.booking FROM guest_orders o
    JOIN enquiry_cases c ON c.ref=o.ref WHERE o.ref=? AND o.booking_id IS NULL`).get(ref);
  expectInput(row,'Open a confirmed or quote-sent Corporate enquiry.',409);
  const gate=getCorporateConversionGate({guestCount:current.guests,status:row.status as CorporateRequest['status'],
    archivedAt:row.archived?'archived':undefined,linkedBookingReference:row.booking?'converted':undefined});
  expectInput(gate.outcome==='create',gate.outcome==='blocked'?gate.reason:'This enquiry already has a booking.',409);
  const quote=quotes[0]??null;
  expectInput(!quote||quote.status==='accepted'||quote.status==='issued',
    'Review the current quotation before converting this enquiry.',409);
  const enquiry=JSON.parse(String(row.enquiry));
  const preference:CorporatePreference|null=enquiry.corporate??null;
  const meals=preference?getCorporateDietaryAddons({dietaryRequirements:Object.keys(preference.dietary),
    dietaryQuantities:preference.dietary,otherDietaryRequirement:preference.other}):[];
  return {...current,show:Number(JSON.parse(String(row.summary)).showId),revision:Number(row.revision),
    state:String(row.status),preference,meals,quote,attending:String(enquiry.attendingGuestName||''),
    requests:String(enquiry.requests||''),signature:digest([row,quote])};
}

export function corporateCreate(access:Access,showId?:number,enquiry?:string,search=''){
  access.check();
  const user=access.user;
  assertStaff(user,'bookings:manage');
  const source=enquiry===undefined?null:conversion(access,enquiry);
  const scope=source?[source.venue]:staffVenues(user,'bookings:manage');
  const choices=db().prepare(`SELECT id,venue,date,time,status,buyout FROM shows WHERE venue IN
    (SELECT value FROM json_each(?)) AND date>=? AND status NOT IN ('archived','venue_closure') ORDER BY date,time,id`)
    .all(JSON.stringify(scope),todaySA()).map(row=>({...row})) as unknown as Show[];
  const selected=showId??source?.show??choices.find(c=>c.status==='active'&&!c.buyout&&Date.parse(c.date+'T'+c.time+'+02:00')>Date.now())?.id;
  expectInput(selected&&choices.some(c=>c.id===selected),'Choose an available show.',409);
  const show=corporateShow(user,selected,0,!source);
  const query=source?.email??search.trim().slice(0,160);
  const directory=contacts(show.venue,query);
  const matches=directory.filter(c=>!source||(c.name===source.name&&c.email.toLowerCase()===source.email.toLowerCase()&&
    c.company.toLowerCase()===source.company.toLowerCase()));
  const packages=show.manage?packagesFor(show.venue):[];
  const version=digest([show.version,source?.signature]);
  access.check();
  return {show,choices,source,rates:!source&&show.direct?staffPrices(user,show):[],today:todaySA(),search:query,contacts:matches.slice(0,50),more:matches.length>50,packages,version};
}

export function readCorporate(access:Access,ref:string,desk=false){
  access.check();
  const scope=staffVenues(access.user,'bookings:manage');
  const row=db().prepare(`SELECT b.id FROM bookings b JOIN shows s ON b.show_id=s.id WHERE b.ref=?
    AND s.venue IN (SELECT value FROM json_each(?)) AND b.source='corporate-direct' AND b.archived=0 AND b.imported=0`)
    .get(ref,JSON.stringify(scope));
  expectInput(row,'Corporate booking unavailable.',404);
  const id=Number(row.id);
  const saved=contract(id);
  const cancelled=desk&&cancelledDirect(saved);
  const expiredAt=desk&&!cancelled&&saved.b.status==='cancelled'&&!saved.state.released?expiredCorporate(saved):null;
  if(!saved.state.released&&!expiredAt&&!cancelled)verifyCorporateBooking(id);
  access.check();
  return {...saved,expiredAt,cancelled};
}

// A converted booking may change actual attendance. Keep the immutable
// quotation, original conversion and every agreed financial component intact.
function quotedAttendance(access:Access,saved:ReturnType<typeof readCorporate>){
  const {origin,b,state}=saved;
  if(!origin.quote)return true;
  if(!origin.enquiry||!exists('quote_versions')||!exists('quote_actions'))return false;
  const {current,quotes}=quoteDesk(access,origin.enquiry);
  const quote=quotes[0];
  const created=db().prepare("SELECT state,proof FROM corporate_actions WHERE booking=? AND revision=1 AND action='create'").get(b.id);
  if(!created||!current||!quote||quote.invoiceRequested||!['accepted','issued'].includes(quote.status))return false;
  const original=JSON.parse(String(created.state));
  return created.proof===digest([origin,1,original])&&current.venue===b.venue&&current.guests===original.guests&&
    current.date===b.date&&current.time===b.time&&quote.guestCount===original.guests&&quote.version===origin.quote.version&&
    quote.reference===origin.quote.reference&&quote.acceptedAt===origin.quote.acceptedAt&&
    quote.totalCents===origin.quote.totalCents&&quote.totalCents===original.total&&state.total===original.total&&
    state.gratuity===original.gratuity&&state.ticket===original.ticket&&state.discount===original.discount&&
    digest(state.extras)===digest(original.extras);
}

export function corporateRecord(access:Access,ref:string){
  const saved=readCorporate(access,ref,true);
  const {b,origin,state,details,expiredAt,cancelled}=saved;
  const canReseat=!state.distribution&&!state.buyout&&!b.buyout&&['pending_payment','confirmed','checked_in'].includes(b.status);
  const show=corporateShow(access.user,b.show_id,b.id,!!expiredAt||canReseat,canReseat?state.seating:[]);
  const tables=db().prepare('SELECT code,zone FROM tables WHERE booking_id=? ORDER BY code').all(b.id).map(t=>({code:String(t.code),zone:String(t.zone)}));
  const tickets=db().prepare('SELECT id,status FROM tickets WHERE booking_id=? ORDER BY id').all(b.id).map(t=>({id:Number(t.id),status:String(t.status)}));
  const recovery=expiredAt?recoveryPreview(b,state,show,expiredAt,tickets):null;
  const zone=state.seating[0]?.zoneId;
  const limit=show.allocationSections.find(s=>s.zone===zone)?.remaining??0;
  const pairLimit=b.guests===1&&show.review.filter(r=>r.guests===2).length>=TWO_SEATER_BOOKING_LIMIT;
  const current=tickets.filter(t=>!state.attendanceRetired?.includes(t.id));
  const eligibleAttendance=canReseat&&show.directSave&&show.direct&&!origin.corporatePaymentExpiredAt&&quotedAttendance(access,saved)&&
    ['pending_payment','confirmed'].includes(b.status)&&!state.issuedTickets&&!details.valueAllocation&&
    current.length===(b.balance?0:b.guests)&&current.every(t=>t.status==='valid')&&
    !db().prepare("SELECT 1 FROM events WHERE action='ticket.admitted' AND target=?").get(ref)&&
    !(exists('legacy_booking_payment_evidence')&&db().prepare('SELECT 1 FROM legacy_booking_payment_evidence WHERE booking_id=?').get(b.id))&&
    !(exists('xero_documents')&&db().prepare('SELECT 1 FROM xero_documents WHERE source_booking_id=? OR source_booking_reference=?').get(b.id,ref));
  const increase=canReseat&&state.seating.length===1&&show.prices&&show.direct&&
    ['pending_payment','confirmed'].includes(b.status)&&!origin.quote&&!origin.corporatePaymentExpiredAt&&
    !details.valueAllocation&&current.length===(b.balance?0:b.guests)&&current.every(t=>t.status==='valid')&&
    limit>Math.max(b.guests,pairLimit?2:0)&&show.sections.some(s=>s.zone===zone)?
    {limit,minimum:Math.max(b.guests+1,pairLimit?3:2),fit:tables.length?directTableFit(access.user,show.id,b.id):null}:null;
  const previous=state.reduction?.allocation;
  const bar=Math.round(getBookingBarAddonTotal(state.extras)*100);
  const valid=tickets.filter(t=>t.status!=='cancelled');
  const canReduce=canReseat&&show.prices&&show.direct&&b.guests>1&&state.seating.length===1&&state.seating[0].pax===b.guests&&
    !origin.quote&&!origin.corporatePaymentExpiredAt&&!state.issuedTickets&&b.paid<=b.total&&state.ticket>state.discount&&
    ['pending_payment','confirmed'].includes(b.status)&&valid.length===(b.balance?0:b.guests)&&valid.every(t=>t.status==='valid')&&
    current.length===valid.length+(state.reduction?.retired.length??0)&&
    (show.directSave||(!previous&&!b.addons&&!state.revisedComponents))&&
    !(exists('legacy_booking_payment_evidence')&&db().prepare('SELECT 1 FROM legacy_booking_payment_evidence WHERE booking_id=?').get(b.id))&&
    !(exists('xero_documents')&&db().prepare('SELECT 1 FROM xero_documents WHERE source_booking_id=? OR source_booking_reference=?').get(b.id,ref));
  const basis:GuestReductionBasis={bookingKind:'corporate',performanceDate:b.date,performanceTime:b.time,
    guestCount:b.guests,ticketAmount:(state.ticket-state.discount)/100,gratuityAmount:b.gratuity/100,
    barTabAmount:previous?.barTabAmount??bar/100,otherAmount:(b.addons-bar)/100,
    totalAmount:b.total/100,amountPaid:b.paid/100,blockedReason:null,operationalAuthority:show.directSave,
    ...(previous?{retainedAmounts:{forfeitedAmount:previous.forfeitedAmount,gratuityForfeitedAmount:previous.gratuityForfeitedAmount,
      refundReviewAmount:previous.refundReviewAmount,gratuityReviewAmount:previous.gratuityReviewAmount}}:{})};
  const reduction=canReduce?{basis,fit:tables.length?(increase?.fit??directTableFit(access.user,show.id,b.id)):null}:null;
  const version=digest([b,show.version,tables,tickets,recovery,increase,reduction]);
  const active=!cancelled&&!state.released&&!recovery&&b.status!=='checked_in';
  const paymentStatus=origin.followup?getCorporatePaymentHoldStatus({amountPaid:b.paid/100,
    deadline:new Date(origin.followup.deadline).toISOString()}):null;
  const notice=origin.followup&&exists('staff_operational_notices')&&db().prepare(`SELECT processed FROM staff_operational_notices
    WHERE topic='corporate-payment-reminder' AND venue=? AND event=?`).get(b.venue,ref);
  const reminderFiled=notice?Number(notice.processed):null;
  const canReconcile=show.prices&&eligibleAgreement(b,state);
  const agreement=show.reconcile&&state.buyout?.components?{
    sourceDocument:String(details.buyoutComponentAgreement.sourceDocument),
    sourceSha256:String(details.buyoutComponentAgreement.sourceSha256),
  }:null;
  const review=origin.review.filter(r=>show.review.some(s=>s.ref===r.ref));
  access.check();
  const cancellable=active&&!state.buyout&&!show.buyout&&!origin.corporatePaymentExpiredAt&&!details.valueAllocation&&
    !['archived','venue_closure'].includes(show.status)&&current.length===(b.balance&&!state.issuedTickets?0:b.guests)&&current.every(t=>t.status==='valid');
  return {ref,show,version,cancelled,cancellable,recovery,canReseat,eligibleAttendance,increase,reduction,canReconcile,agreement,paymentStatus,reminderFiled,followup:origin.followup??null,company:origin.companyName,customer:String(details.customer.name),attending:String(details.attendingGuestName||''),
    notes:String(details.operationalNotes||''),requests:String(details.requests||''),selections:origin.requests,
    quote:origin.quote,enquiry:origin.enquiry,revision:b.revision,state,paid:b.paid,balance:b.balance,status:b.status,payment:b.payment,
    id:b.id,tables,tickets,review,active,owner:access.user.role==='owner'};
}

// Matches the release's management list of active performances. A show flag
// by itself cannot establish a Buyout, company, package or ticket entitlement.
export function activeBuyouts(access:Access){
  access.check();
  assertStaff(access.user,'bookings:manage');
  const scope=staffVenues(access.user,'bookings:manage');
  if(!exists('corporate_contracts'))return [];
  const rows=db().prepare(`SELECT s.id,s.date,s.time,s.venue,b.ref,b.guests,c.origin,a.revision,a.state,a.proof,
      (SELECT count(*) FROM json_each(c.origin,'$.review') r JOIN bookings previous
         ON previous.ref=json_extract(r.value,'$.ref') AND previous.show_id=s.id
         WHERE previous.archived=0 AND previous.status IN ('new','pending_payment','confirmed','checked_in')) review
    FROM shows s JOIN bookings b ON b.show_id=s.id JOIN corporate_contracts c ON c.booking=b.id
    JOIN corporate_actions a ON a.booking=b.id AND a.revision=(SELECT max(n.revision) FROM corporate_actions n WHERE n.booking=b.id)
    WHERE s.venue IN (SELECT value FROM json_each(?)) AND s.status='active' AND s.buyout=1
      AND b.source='corporate-direct' AND b.imported=0 AND b.archived=0 AND b.status IN ('pending_payment','confirmed','checked_in')
      AND json_extract(b.details,'$.commercialModel')='fixed-buyout-package'
      AND json_extract(b.details,'$.corporateContract')=c.id
    ORDER BY s.date,s.time,s.id`).all(JSON.stringify(scope));
  const items=rows.map(row=>{
    const origin=JSON.parse(String(row.origin)),state=JSON.parse(String(row.state));
    expectInput(row.proof===digest([origin,row.revision,state])&&origin.ref===row.ref&&origin.show===row.id&&
      origin.venue===row.venue&&state.buyout&&!state.released&&state.guests===row.guests,changed,409);
    return {ref:String(row.ref),venue:row.venue as Venue,date:String(row.date),time:String(row.time),guests:Number(row.guests),
      review:Number(row.review),company:String(origin.companyName),name:String(state.buyout.components?.packageName||state.buyout.package.displayName)};
  });
  access.check();
  return items;
}
