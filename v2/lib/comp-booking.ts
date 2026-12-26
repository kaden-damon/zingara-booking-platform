import {ageRestrictionPolicy,createAgePolicyAcknowledgement} from '@/lib/ageRestrictionPolicy';
import {normalizeBookingCustomer,validateBookingCreate,getFirstBookingCreateError} from '@/lib/bookingCreateValidation';
import {createShortBookingReference} from '@/lib/zingaraDemo';
import {applyAuthoritativeComplimentaryBooking,normalizeComplimentaryBookingCategory} from '@/lib/internalComplimentaryBooking';
import {getComplimentarySubmissionEligibility} from '@/lib/complimentarySubmission';
import {assertShow} from './staff';
import {expectInput,type Access} from './access';
import {atomic,audit,db} from './db';
import {zones,type Zone} from './common';
import {ledger} from './guest';
import {issueAdmissionTicket,requireTicketStorage,verifyTicketBooking} from './admission';
import {moveOwnPartyInTransaction} from './floor-store';
import {placeConfirmedPartyInTransaction} from './floor-automatic';
import {compActor,verifyComplimentary} from './comp-proof';
import {compShow,digest} from './comp-desk';
import type {Summary} from './guest-types';

const changed='The booking changed. Reopen it before continuing.';
const invalid='Review the complimentary booking details.';
const commands=['create','amend','cancel'];
const key=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
type Performance=ReturnType<typeof compShow>;

function capacity(show:Performance,zone:Zone,guests:number){
  const area=show.sections.find(s=>s.zone===zone);
  return !!(area&&show.eligible&&guests>=area.min&&guests<=area.max&&guests<=area.remaining&&
    !(guests===2&&show.twoLimit));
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

function create(access:Access,body:Record<string,unknown>,show:Performance,fingerprint:string){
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
    hasAvailableCapacity:capacity(show,section,guests),hasSelectedCategory:!!selected,hasSelectedShow:true,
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
  const details={bookingOrigin:'admin_staff',createdByStaffId:creator,customer,addons:[],
    agreedPriceSource:authorised.agreedPriceSource,complimentaryCategory:authorised.complimentaryCategory,
    pricingProvenance:authorised.pricingProvenance,agePolicyAcknowledgement:createAgePolicyAcknowledgement(createdAt),
    termsAcceptedAt:createdAt,ticketIssuedAt:authorised.ticketIssuedAt};
  const summary:Summary={kind:'booking',showId:show.id,date:show.date,time:show.time,venue:show.venue,
    guests,section:zones[section],fullOnly:false,price:0,addons:0,total:0,payment:0,fee:0,balance:0};
  const customerId=store.prepare('INSERT INTO customers(name) VALUES(?)').run(customer.name).lastInsertRowid;
  const id=Number(store.prepare(`INSERT INTO bookings
    (ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,subtotal,gratuity,discount,addons,details)
    VALUES(?,?,?,'admin',?,'confirmed','comp_vip',?,0,0,0,0,0,0,0,?)`)
    .run(ref,show.id,customerId,guests,section,JSON.stringify(details)).lastInsertRowid);
  store.prepare('INSERT INTO guest_orders(actor,request,fingerprint,ref,booking_id,summary) VALUES(?,?,?,?,?,?)')
    .run(compActor(ref),request,fingerprint,ref,id,JSON.stringify(summary));
  const {tickets}=liveTickets(id,[],guests,customer.name);
  audit(creator,'comp.created',ref,{id,show:show.id,creator,category,zone,guests,tickets,request,fingerprint});
  for(const ticket of tickets)issueAdmissionTicket(ticket,show.id);
  placeConfirmedPartyInTransaction(id);
  verifyTicketBooking(ref,show.id);
  return {ref,replay:false};
}

function revise(access:Access,body:Record<string,unknown>,show:Performance,fingerprint:string){
  const {ref,request,guests,revision,action}=body;
  const store=db();
  expectInput(typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref),invalid);
  const b=store.prepare(`SELECT b.id,b.guests,b.zone,c.name FROM bookings b JOIN customers c ON c.id=b.customer_id
    WHERE b.ref=? AND b.show_id=? AND b.status='confirmed' AND b.source='admin' AND b.imported=0 AND b.archived=0`).get(ref,show.id);
  expectInput(b,changed,409);
  const id=Number(b.id);
  const proof=verifyComplimentary(id);
  verifyTicketBooking(ref,show.id);
  expectInput(proof.revision===revision&&!store.prepare('SELECT 1 FROM admissions WHERE booking_id=?').get(id),changed,409);
  const assigned=!!store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(id);
  const context={id,show:show.id,zone:b.zone,creator:proof.creator,category:proof.category,
    previous:b.guests,request,fingerprint};
  if(action==='cancel'){
    const cancel=()=>{
      expectInput(store.prepare("UPDATE bookings SET status='cancelled' WHERE id=? AND status='confirmed'").run(id).changes===1,changed,409);
      const closed=store.prepare("UPDATE tickets SET status='cancelled' WHERE booking_id=? AND status='valid'").run(id);
      expectInput(closed.changes===b.guests,changed,409);
      audit(access.user.id,'comp.cancelled',ref,{...context,guests:b.guests,tickets:proof.tickets});
    };
    if(assigned)moveOwnPartyInTransaction(access.user,ref,null,cancel);
    else cancel();
  }else{
    expectInput(!assigned,'Release the table in Floor Studio before changing the guest count.',409);
    expectInput(typeof guests==='number'&&Number.isSafeInteger(guests)&&guests!==b.guests,invalid);
    expectInput(capacity(compShow(access.user,show.id,id),b.zone as Zone,guests),
      'Check the current seating limits for this section.',409);
    store.prepare('UPDATE bookings SET guests=? WHERE id=?').run(guests,id);
    store.prepare("UPDATE guest_orders SET summary=json_set(summary,'$.guests',?) WHERE booking_id=?").run(guests,id);
    const {tickets,fresh}=liveTickets(id,proof.tickets,guests,String(b.name));
    audit(access.user.id,'comp.amended',ref,{...context,guests,tickets});
    for(const ticket of fresh)issueAdmissionTicket(ticket,show.id);
    verifyTicketBooking(ref,show.id);
  }
  return {ref,replay:false};
}

export function saveComp(access:Access,body:Record<string,unknown>){
  const {action,show,request}=body;
  expectInput(typeof action==='string'&&commands.includes(action)&&typeof show==='number'&&Number.isSafeInteger(show)&&
    typeof request==='string'&&key.test(request),invalid);
  const fields=['action','request','show','version',...action==='create'?
    ['category','zone','guests','first','last','email','phone','consent','ageVersion']:
    action==='amend'?['ref','revision','guests']:['ref','revision']];
  expectInput(Object.keys(body).length===fields.length&&fields.every(k=>Object.hasOwn(body,k)),invalid);
  const fingerprint=digest([access.user.id,...fields.map(k=>body[k])]);
  return atomic(()=>{
    assertShow(access.user,'bookings:manage',show);
    const prior=db().prepare(`SELECT target,json_extract(data,'$.fingerprint') fingerprint FROM events
      WHERE action IN ('comp.created','comp.amended','comp.cancelled') AND json_extract(data,'$.request')=?`).get(request);
    if(prior){
      expectInput(prior.fingerprint===fingerprint,changed,409);
      return {ref:String(prior.target),replay:true};
    }
    const performance=compShow(access.user,show);
    expectInput(performance.version===body.version&&performance.eligible,'Review this performance before continuing.',409);
    return action==='create'?create(access,body,performance,fingerprint):revise(access,body,performance,fingerprint);
  },access.checkFresh);
}
