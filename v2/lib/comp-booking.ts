import {ageRestrictionPolicy,createAgePolicyAcknowledgement} from '@/lib/ageRestrictionPolicy';
import {normalizeBookingCustomer,validateBookingCreate,getFirstBookingCreateError} from '@/lib/bookingCreateValidation';
import {createShortBookingReference} from '@/lib/zingaraDemo';
import {applyAuthoritativeComplimentaryBooking,normalizeComplimentaryBookingCategory} from '@/lib/internalComplimentaryBooking';
import {getComplimentarySubmissionEligibility} from '@/lib/complimentarySubmission';
import {corporatePartySizeThreshold} from '@/lib/bookingClassification';
import {normalizeInternalShowApprovalReason} from '@/lib/internalShowBookingPolicy';
import {normalizeTwoSeaterOverrideReason} from '@/lib/twoSeaterOverrideServer';
import {assertShow,operationalProfile} from './staff';
import {assertBookingEditor} from './booking-locks';
import {assertStaffAvailable} from './maintenance';
import {expectInput,type Access} from './access';
import {atomic,audit,db} from './db';
import {zones,type Zone} from './common';
import {ledger} from './guest';
import {issueAdmissionTicket,requireTicketStorage,verifyTicketBooking} from './admission';
import {moveOwnPartyInTransaction} from './floor-store';
import {staffSaleClaims} from './floor-contract';
import {placeConfirmedPartyInTransaction} from './floor-automatic';
import {compActor,compAllocationHistory,compAllocations,compSeating,verifyComplimentary,type CompAllocation} from './comp-proof';
import {compShow,digest} from './comp-desk';
import type {Summary} from './guest-types';

const changed='The booking changed. Reopen it before continuing.';
const invalid='Review the complimentary booking details.';
const commands=['create','amend','cancel'];
const key=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
type Performance=ReturnType<typeof compShow>;

function capacity(show:Performance,zone:Zone,guests:number,allocations?:CompAllocation[],creating=false){
  if(!show.eligible||show.fullOnly||guests<1||guests>=corporatePartySizeThreshold||guests>show.remaining)return false;
  // The release applies group-size limits only to the ordinary single-section
  // path. In allocation mode every section still needs real remaining seats.
  if(allocations)return allocations.every(a=>show.sections.some(s=>
    s.zone===a.zoneId&&a.complimentaryPax<=s.remaining));
  const area=show.sections.find(s=>s.zone===zone);
  return !!(area&&guests<=area.remaining&&(guests>=area.min&&guests<=area.max||creating&&show.directSave));
}

function liveTickets(id:number,existing:number[],guests:number,name:string){
  const store=db();
  const retained=existing.slice(0,guests);
  const fresh:number[]=[];
  for(const ticket of existing.slice(guests)){
    const retired=store.prepare("UPDATE tickets SET status='cancelled' WHERE id=? AND booking_id=? AND status='valid'").run(ticket,id);
    expectInput(retired.changes===1,changed,409);
  }
  while(retained.length+fresh.length<guests){
    const ticket=Number(store.prepare("INSERT INTO tickets(booking_id,status) VALUES(?,'valid')").run(id).lastInsertRowid);
    store.prepare('INSERT INTO guest_ticket_names(id,name) VALUES(?,?)').run(ticket,retained.length+fresh.length?'':name);
    fresh.push(ticket);
  }
  return {tickets:retained.concat(fresh),fresh};
}

function create(access:Access,body:Record<string,unknown>,show:Performance,fingerprint:string,allocations?:CompAllocation[]){
  const {category,zone,guests,first,last,email,phone,request}=body;
  expectInput(typeof first==='string'&&typeof last==='string'&&typeof email==='string'&&typeof phone==='string'&&
    [first,last,email,phone].every(v=>v.length<=254&&!/\p{Cc}/u.test(v))&&typeof guests==='number'&&
    Number.isSafeInteger(guests)&&typeof zone==='string'&&Object.hasOwn(zones,zone)&&typeof request==='string',invalid);
  const selected=normalizeComplimentaryBookingCategory(category);
  const section=zone as Zone;
  const customer=normalizeBookingCustomer({name:first.trim()+' '+last.trim(),email,phone});
  const error=getFirstBookingCreateError(validateBookingCreate({customer,isCreate:true,isTrustedStaff:true,partySize:guests}));
  expectInput(!error,error||invalid);
  const eligible=getComplimentarySubmissionEligibility({
    customerDetailsComplete:!!first.trim()&&!!last.trim(),
    hasAcceptedTerms:body.consent===true&&body.ageVersion===ageRestrictionPolicy.version,
    hasAvailableCapacity:capacity(show,section,guests,allocations,true),hasSelectedCategory:!!selected,hasSelectedShow:true,
    hasSelectedZone:true,isBookingSubmitting:false,isShowLockReady:db().isTransaction,
    isTrustedStaff:true,requiresCategory:true,
  });
  expectInput(eligible.allowed&&selected,eligible.reason||invalid,409);
  const store=ledger();
  requireTicketStorage();
  const ref=createShortBookingReference();
  const creator=access.user.id;
  const createdAt=new Date().toISOString();
  const authorised=applyAuthoritativeComplimentaryBooking({staffProfileId:creator,createdAt,booking:{
    reference:ref,zoneId:section,zoneTitle:zones[section],partySize:guests,bookingDate:show.date,
    createdAt,customer,complimentaryCategory:selected,source:'admin',bookingOrigin:'admin_staff',
    status:'new',communicationHistory:[],tableId:'requires-floor-assignment',tableNumber:'Requires floor assignment',
    totalPrice:0,pricePerPerson:0,
  }});
  // Save actual terms only. The release helper's sent-history example is not
  // delivery evidence in this isolated environment.
  const details={bookingOrigin:'admin_staff',createdByStaffId:creator,customer,addons:[],guestAllocations:allocations,
    agreedPriceSource:authorised.agreedPriceSource,complimentaryCategory:authorised.complimentaryCategory,
    pricingProvenance:authorised.pricingProvenance,agePolicyAcknowledgement:createAgePolicyAcknowledgement(createdAt),
    termsAcceptedAt:createdAt,ticketIssuedAt:authorised.ticketIssuedAt};
  const summary:Summary={kind:'booking',showId:show.id,date:show.date,time:show.time,venue:show.venue,
    guests,section:zones[section],fullOnly:false,price:0,addons:0,total:0,payment:0,fee:0,balance:0};
  const customerId=store.prepare('INSERT INTO customers(name) VALUES(?)').run(customer.name).lastInsertRowid;
  const id=Number(store.prepare(`INSERT INTO bookings
    (ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,subtotal,gratuity,discount,addons,details,entitlements)
    VALUES(?,?,?,'admin',?,'confirmed','comp_vip',?,0,0,0,0,0,0,0,?,?)`)
    .run(ref,show.id,customerId,guests,section,JSON.stringify(details),JSON.stringify(compSeating(allocations??[]))).lastInsertRowid);
  store.prepare('INSERT INTO guest_orders(actor,request,fingerprint,ref,booking_id,summary) VALUES(?,?,?,?,?,?)')
    .run(compActor(ref),request,fingerprint,ref,id,JSON.stringify(summary));
  const {tickets}=liveTickets(id,[],guests,customer.name);
  audit(creator,'comp.created',ref,{id,show:show.id,creator,category,zone,guests,tickets,request,fingerprint,allocations});
  for(const ticket of tickets)issueAdmissionTicket(ticket,show.id);
  if(!allocations)placeConfirmedPartyInTransaction(id);
  verifyTicketBooking(ref,show.id);
  return {ref,replay:false};
}

function revise(access:Access,body:Record<string,unknown>,show:Performance,fingerprint:string,allocations?:CompAllocation[]){
  const {ref,request,guests,revision,action}=body;
  const store=db();
  expectInput(typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref),invalid);
  const b=store.prepare(`SELECT b.id,b.guests,b.zone,c.name FROM bookings b JOIN customers c ON c.id=b.customer_id
    WHERE b.ref=? AND b.show_id=? AND b.status='confirmed' AND b.source='admin' AND b.imported=0 AND b.archived=0`).get(ref,show.id);
  expectInput(b,changed,409);
  const id=Number(b.id);
  const proof=verifyComplimentary(id);
  if(proof.allocations)assertBookingEditor(access.user,ref,id);
  verifyTicketBooking(ref,show.id);
  expectInput(proof.revision===revision&&!store.prepare('SELECT 1 FROM admissions WHERE booking_id=?').get(id),changed,409);
  const assigned=!!store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(id);
  const context={id,show:show.id,zone:b.zone,creator:proof.creator,category:proof.category,
    previous:b.guests,previousAllocations:proof.allocations,request,fingerprint};
  if(action==='cancel'){
    const cancel=()=>{
      expectInput(store.prepare("UPDATE bookings SET status='cancelled' WHERE id=? AND status='confirmed'").run(id).changes===1,changed,409);
      const closed=store.prepare("UPDATE tickets SET status='cancelled' WHERE booking_id=? AND status='valid'").run(id);
      expectInput(closed.changes===b.guests,changed,409);
      audit(access.user.id,'comp.cancelled',ref,{...context,guests:b.guests,tickets:proof.tickets,allocations:proof.allocations});
    };
    if(proof.allocations)moveOwnPartyInTransaction(access.user,ref,null,cancel,true);
    else if(assigned)moveOwnPartyInTransaction(access.user,ref,null,cancel);
    else cancel();
    if(proof.allocations)compAllocationHistory(id);
  }else{
    expectInput(!assigned&&(!proof.allocations||!staffSaleClaims(show.id,id).owned.length),
      'Release the table in Floor Studio before changing the guest count.',409);
    expectInput(typeof guests==='number'&&Number.isSafeInteger(guests)&&!!allocations===!!proof.allocations&&
      (allocations?digest(allocations)!==digest(proof.allocations):guests!==b.guests),invalid);
    const zone=allocations?.[0].zoneId??(b.zone as Zone);
    const category=allocations?.[0].complimentaryCategory??proof.category;
    expectInput(capacity(compShow(access.user,show.id,id),zone,guests,allocations),
      'Check the current seating limits for this section.',409);
    if(allocations)store.prepare(`UPDATE bookings SET guests=?,zone=?,entitlements=?,
      details=json_set(details,'$.complimentaryCategory',?,'$.guestAllocations',json(?)) WHERE id=?`)
      .run(guests,zone,JSON.stringify(compSeating(allocations)),category,JSON.stringify(allocations),id);
    else store.prepare('UPDATE bookings SET guests=? WHERE id=?').run(guests,id);
    store.prepare("UPDATE guest_orders SET summary=json_set(summary,'$.guests',?,'$.section',?) WHERE booking_id=?")
      .run(guests,zones[zone],id);
    const {tickets,fresh}=liveTickets(id,proof.tickets,guests,String(b.name));
    audit(access.user.id,'comp.amended',ref,{...context,zone,category,allocations,guests,tickets});
    for(const ticket of fresh)issueAdmissionTicket(ticket,show.id);
    verifyTicketBooking(ref,show.id);
  }
  if(proof.allocations)assertBookingEditor(access.user,ref,id);
  return {ref,replay:false};
}

export function saveComp(access:Access,body:Record<string,unknown>){
  const {action,show,request}=body;
  expectInput(typeof action==='string'&&commands.includes(action)&&typeof show==='number'&&Number.isSafeInteger(show)&&
    typeof request==='string'&&key.test(request),invalid);
  const fields=['action','request','show','version',...action==='create'?
    ['category','zone','guests','first','last','email','phone','consent','ageVersion']:
    action==='amend'?['ref','revision','guests']:['ref','revision']];
  let allocations:CompAllocation[]|undefined;
  if(action!=='cancel'&&Object.hasOwn(body,'allocations')){
    allocations=compAllocations(body.allocations,body.guests as number);
    fields.push('allocations');
    if(action==='create'||Object.hasOwn(body,'zone')||Object.hasOwn(body,'category')){
      expectInput(body.zone===allocations[0].zoneId&&body.category===allocations[0].complimentaryCategory,invalid);
      if(action==='amend')fields.push('zone','category');
    }
  }
  for(const field of ['restrictedShowApprovalReason','twoSeaterOverrideReason']){
    if(!Object.hasOwn(body,field))continue;
    const value=body[field];
    const reason=field==='restrictedShowApprovalReason'?normalizeInternalShowApprovalReason(value):normalizeTwoSeaterOverrideReason(value);
    expectInput(typeof value==='string'&&reason===value.trim()&&reason.length>=3&&!/\p{Cc}/u.test(reason),invalid);
    fields.push(field);
  }
  expectInput(Object.keys(body).length===fields.length&&fields.every(k=>Object.hasOwn(body,k)),invalid);
  const fingerprint=digest([access.user.id,...fields.map(k=>k==='allocations'?allocations:body[k])]);
  const guard=()=>{
    access.checkFresh();
    assertShow(access.user,'bookings:manage',show);
    assertStaffAvailable(access.user);
  };
  return atomic(()=>{
    const prior=db().prepare(`SELECT target,json_extract(data,'$.fingerprint') fingerprint,json_extract(data,'$.id') booking,
      json_type(data,'$.allocations') split FROM events
      WHERE action IN ('comp.created','comp.amended','comp.cancelled') AND json_extract(data,'$.request')=?`).get(request);
    if(prior){
      expectInput(prior.fingerprint===fingerprint,changed,409);
      if(prior.split)expectInput(compAllocationHistory(Number(prior.booking))?.length,changed,409);
      return {ref:String(prior.target),replay:true};
    }
    const performance=compShow(access.user,show);
    expectInput(performance.version===body.version&&performance.eligible,'Review this show before continuing.',409);
    expectInput(action==='cancel'||!performance.fullOnly,
      'This show requires full payment. Complimentary bookings are not available.',409);
    const profile=operationalProfile(access.user,performance.venue);
    const approval=normalizeInternalShowApprovalReason(body.restrictedShowApprovalReason);
    expectInput(!!approval===(performance.restricted&&!profile),'Review the management approval reason for this show.',409);
    // As in the release trigger, retaining an existing pair on the same show
    // does not consume a new override. Re-read membership under the writer lock.
    const existingPair=action==='amend'&&typeof body.ref==='string'&&db().prepare(`SELECT 1 FROM bookings
      WHERE ref=? AND show_id=? AND guests=2 AND status='confirmed' AND archived=0`).get(body.ref,show);
    const limited=body.guests===2&&performance.twoLimit&&!existingPair;
    const override=normalizeTwoSeaterOverrideReason(body.twoSeaterOverrideReason);
    if(override||limited&&profile)expectInput(performance.pairOverride,'You cannot override the two-guest limit.',403);
    expectInput(!!override===(limited&&!profile),'Review the two-guest limit and override reason.',409);
    const result=action==='create'?create(access,body,performance,fingerprint,allocations):revise(access,body,performance,fingerprint,allocations);
    const context={show,profile,request};
    if(performance.restricted)audit(access.user.id,action==='create'?'booking.restricted-show-creation-approved':'booking.restricted-show-change-approved',
      result.ref,{...context,reason:approval||'Authorised Box Office booking adjustment.'});
    if(limited)audit(access.user.id,'booking.two-seater-limit-override',result.ref,
      {...context,reason:override||'Authorised Box Office guest selection.'});
    const area=performance.sections.find(a=>a.zone===body.zone);
    if(action==='create'&&profile&&!allocations&&area&&(Number(body.guests)<area.min||Number(body.guests)>area.max))
      audit(access.user.id,'booking.commercial-exception',result.ref,{...context,zone:area.zone,min:area.min,max:area.max,
        guests:body.guests,reason:'Authorised Box Office booking size selection.'});
    return result;
  },guard);
}
