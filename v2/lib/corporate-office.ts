import {showWording} from './show-wording';
import {getReconciledPaymentStatus,validateFinancialReconciliation} from '@/lib/bookingReconciliation';
import {captureDietaryConfirmation} from './communications-dietary';
import {confirmCorporatePromo,validatedPromo} from './promotions';
import {resolveStaffPrice} from './staff-pricing';
import {assignCheckoutTable} from './floor-checkout';
import {staffDistribution,zeroCorporateAllocation} from './guest-allocations';
import {prospectiveFollowup} from './communications-followup';
import {randomUUID} from 'node:crypto';
import {createShortBookingReference,type BookingAddon} from '@/lib/zingaraDemo';
import {normalizeInternalBookingAddons,getBookingDietaryAddonId} from '@/lib/bookingAddons';
import {validateDietaryAddonChange} from '@/lib/dietaryAddonOrdering';
import {validateCorporateZoneEntitlements} from '@/lib/corporateZoneEntitlements';
import {validateCorporateInvoiceFinancials} from '@/lib/corporateInvoicePayments';
import {validateBookingCreate,getFirstBookingCreateError} from '@/lib/bookingCreateValidation';
import {isInternalShowApprovalReasonValid} from '@/lib/internalShowBookingPolicy';
import {ageRestrictionPolicy,createAgePolicyAcknowledgement} from '@/lib/ageRestrictionPolicy';
import {createEmptyCorporateBookingOperations,normalizeCorporateBookingOperations} from '@/lib/corporateBookingOperations';
import {assertBookingEditor,requiredHolder} from './booking-locks';
import {assertStaff,operationalProfile} from './staff';
import {duplicateReferences} from './staff-duplicates';
import {expectInput,RequestError,type Access} from './access';
import {db,atomic,audit} from './db';
import {ledger} from './guest';
import {zones,type Venue} from './common';
import {corporateTerms} from './corporate-request';
import {corporateCreate,corporateRecord,corporateShow} from './corporate-desk';
import {changed,contract,digest,directComponents,directTicketProof,exists,installCorporate,verifyCorporateBooking,verifyCorporateSettlement,type BookingOrigin,type Split,type Terms} from './corporate-proof';
import {calculatePayFastTransactionAmounts} from '@/lib/payfast/transactionFee';
import {getConfiguredVenueGuestCapacity} from '@/lib/bookingClassification';
import {settings} from './availability';
import {assertPublicAvailable,assertStaffAvailable} from './maintenance';
import {installCheckout,settleStaffCheckout} from './checkout';
import {settleNewInvoice} from './payments';
import {issueCorporateTickets} from './corporate-tickets';
import {restoreExpired} from './corporate-recovery';
import {installAmendments} from './amend';
import {directPreview,inCents} from './direct-reduction';
import {resizeDirectTables} from './floor-store';
import {contractClaims} from './floor-contract';
import {reconcileAgreement} from './corporate-agreement';
import {admissionCode,verifyTicketBooking} from './admission';
import {amount,buyoutTerms,cents,revisePackage} from './buyout-packages';

type Input=Record<string,unknown>;
type Show=ReturnType<typeof corporateShow>;
type Command={actor:string;request:string;fingerprint:string;action:string};
const invalid='Check the Corporate booking details.';
const positive=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
function fields(input:Input,keys:string[]){
  expectInput(Object.keys(input).every(k=>['action','request',...keys].includes(k)),invalid);
}
function text(value:unknown,max:number){
  expectInput(typeof value==='string'&&value.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value),invalid);
  return value.trim();
}
function allocation(show:Pick<Show,'sections'>,value:unknown,guests:number,partial=false){
  expectInput(Array.isArray(value)&&value.length<=show.sections.length,'Check the seating allocation.');
  const seating:Split[]=value.map(a=>{
    expectInput(a&&typeof a==='object'&&Object.keys(a).every(k=>k==='zoneId'||k==='pax')&&positive(a.pax),invalid);
    const section=show.sections.find(z=>z.zone===a.zoneId);
    expectInput(section&&section.remaining>=a.pax,'The seating allocation exceeds available capacity.',409);
    return {zoneId:section.zone,pax:a.pax};
  });
  const count=seating.reduce((n,a)=>n+a.pax,0);
  expectInput(count<=guests,'The seating allocation exceeds the guest count.');
  if(!partial||count){
    const issue=validateCorporateZoneEntitlements(seating.map(a=>({...a,pax:String(a.pax)})),partial?count:guests);
    expectInput(!issue,issue||invalid);
  }
  return seating;
}

function extras(show:Show,input:unknown,guests:number,existingAddons:BookingAddon[]=[],source?:BookingAddon[]){
  expectInput(Array.isArray(input)&&input.every(a=>a&&typeof a==='object'&&typeof a.id==='string'&&
    a.id.length<=100&&typeof a.name==='string'&&a.name.length<=120&&positive(a.quantity)&&
    typeof a.unitPrice==='number'&&Number.isFinite(a.unitPrice)&&
    (a.description===undefined||typeof a.description==='string'&&a.description.length<=500)),invalid);
  try{
    const lines=normalizeInternalBookingAddons(input,{allowCorporateBarTab:true,allowCorporateBarTabPricing:true,
      allowCustomPricing:show.prices,location:show.venue,existingAddons});
    if(lines.some(a=>getBookingDietaryAddonId(a)&&Number(a.quantity)>guests))throw new Error('Meal orders cannot exceed the guest count.');
    const meals=lines.filter(a=>getBookingDietaryAddonId(a));
    if(source&&(meals.length!==source.length||source.some(a=>!meals.find(m=>a.id===m.id&&m.quantity===a.quantity&&
      m.unitPrice===a.unitPrice&&(m.description||'')===(a.description||''))))){
      throw new Error('Preserve the saved enquiry meal quantities, notes and prices.');
    }
    validateDietaryAddonChange({date:show.date,time:show.time,requestedAddons:lines,existingAddons});
    return lines;
  }catch(error){expectInput(false,error instanceof Error?showWording(error.message):invalid)}
}
const lineTotal=(items:BookingAddon[])=>amount(items.reduce((sum,item)=>sum+cents(item.price),0));

function allocationTerms(user:Access['user'],show:Show,input:Input){
  const rate=resolveStaffPrice(user,show,input.rateKey,input.allocations,Number(input.guests),input.promoCode);
  expectInput(show.direct&&positive(input.guests),invalid);
  const lines=extras(show,input.extras,input.guests);
  const addon=lineTotal(lines);
  let distribution=staffDistribution(show,input.allocations,input.guests,addon,'corporate',0,rate);
  let promotion;
  if(input.promoCode!==undefined){
    const code=input.promoCode;
    expectInput(typeof code==='string'&&code.trim()&&code.length<=80&&!/\p{Cc}/u.test(code),invalid);
    const promo=validatedPromo(code,show.id,distribution.allocations[0].zoneId,distribution.pricing.subtotal);
    expectInput(promo.status==='valid'&&promo.discountAmount>0,'Promo code is not valid for this booking.',409);
    distribution=staffDistribution(show,input.allocations,input.guests,addon,'corporate',promo.discountAmount,rate);
    promotion={promoCodeId:promo.promoCodeId,code:promo.code,revision:promo.revision,
      subtotalAmount:distribution.pricing.subtotal,discountAmount:distribution.pricing.discountAmount};
  }
  const {pricing}=distribution;
  const seating=allocation(show,distribution.seating,input.guests);
  const ticket=amount(cents(pricing.seatingSubtotal)),gratuity=amount(cents(pricing.serviceFeeAmount)),total=amount(cents(pricing.total));
  const discount=cents(pricing.discountAmount);
  // A fully discounted staff checkout has no invoice or gateway transaction.
  const free=total===0&&!!promotion&&input.option!==undefined&&!show.fullOnly&&
    zeroCorporateAllocation(distribution,input.guests,ticket,addon,lines.length);
  expectInput((total>0||free)&&total===ticket+gratuity+addon-discount&&!pricing.bookingFeeAmount,changed,409);
  let checkout:Terms['checkout'];
  if(input.option!==undefined){
    const option=input.option;
    expectInput(option==='full'||option==='deposit'&&!show.fullOnly,'Full payment is required for this show.');
    expectInput(show.review.reduce((n,b)=>n+b.guests,0)+input.guests<=getConfiguredVenueGuestCapacity(settings()),
      'Not enough seats remain.',409);
    const payment=option==='full'?total:cents(pricing.depositAmount);
    const fee=cents(calculatePayFastTransactionAmounts(payment/100).transactionFeeAmount);
    expectInput((positive(payment)||free&&payment===0)&&payment<=total&&Number.isSafeInteger(payment+fee),changed,409);
    checkout={option,payment,fee,fullOnly:show.fullOnly};
  }
  return {distribution,seating,ticket,gratuity,total,discount,extras:lines,guests:input.guests,promotion,checkout};
}

export function reviewAllocation(access:Access,input:Input){
  fields(input,['show','version','guests','allocations','extras','promoCode','option','rateKey']);
  expectInput(positive(input.show),invalid);
  return atomic(()=>{
    const show=corporateShow(access.user,input.show as number,0,true);
    assertStaff(access.user,'bookings:manage',show.venue);
    expectInput(input.version===digest([show.version,undefined]),changed,409);
    const terms=allocationTerms(access.user,show,input);
    return {ticket:terms.ticket,gratuity:terms.gratuity,total:terms.total,discount:terms.discount,promoCode:terms.promotion?.code,checkout:terms.checkout,proof:digest(terms)};
  },access.check);
}

function reviewed(user:Access['user'],show:Show,input:Input,prior?:Terms,meals?:BookingAddon[]){
  expectInput(positive(input.guests),'Enter the guest count.');
  const guests=input.guests;
  if(input.allocations!==undefined){
    expectInput(!prior&&!input.enquiry&&!meals,'Create split allocations at the original staff reservation.');
    const terms=allocationTerms(user,show,input);
    expectInput(input.allocationProof===digest(terms)&&input.ticket===terms.ticket&&input.total===terms.total&&
      input.discount===terms.discount&&input.gratuity===terms.gratuity&&Array.isArray(input.seating)&&digest(input.seating)===digest(terms.seating),changed,409);
    return terms;
  }
  expectInput(input.allocationProof===undefined&&input.promoCode===undefined&&input.rateKey===undefined,invalid);
  const seating=allocation(show,input.seating,guests);
  const lines=extras(show,input.extras,guests,prior?.extras,meals);
  const ticket=amount(input.ticket),gratuity=amount(input.gratuity),discount=amount(input.discount);
  expectInput(ticket>discount&&(!discount||show.prices),'Check the reviewed ticket value and discount.');
  const total=amount(ticket+gratuity-discount+lineTotal(lines));
  expectInput(total===input.total,'The total must reconcile to the reviewed components.',409);
  return {guests,seating,ticket,gratuity,discount,total,extras:lines};
}

function save(command:Command,id:number,origin:BookingOrigin,revision:number,state:Terms,prior?:Terms,reason?:string,invoice?:{access:Access;evidence:unknown}){
  const proof=digest([origin,revision,state]);
  const {request,fingerprint,actor,action}=command;
  db().prepare(`INSERT INTO corporate_actions(request,fingerprint,actor,action,venue,booking,revision,state,proof)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(request,fingerprint,actor,action,origin.venue,id,revision,JSON.stringify(state),proof);
  const applied=action==='amend'||action==='reduce'||action==='attendance'?Number(db().prepare('SELECT paid FROM bookings WHERE id=?').get(id)?.paid):null;
  const snapshot=(s:Terms)=>({...applied===null?{}:{paid:applied,balance:Math.max(0,s.total-applied),unallocated:Math.max(0,applied-s.total)},guests:s.guests,tickets:s.entitlement,ticket:s.ticket,discount:s.discount,gratuity:s.gratuity,
    total:s.total,addons:lineTotal(s.extras),seating:s.seating,released:s.released,operations:s.operations.revision});
  audit(actor,'booking.corporate-'+action,origin.ref,{revision,proof,show:origin.show,enquiry:origin.enquiry,
    before:prior?snapshot(prior):null,after:snapshot(state),reason,
    ...(action==='reduce'?{allocation:state.reduction?.allocation}:{})});
  if(action==='create'&&state.promotion&&state.total>0)confirmCorporatePromo(id);
  if(invoice)settleNewInvoice(invoice.access,id,request,invoice.evidence);
  if(action==='create'&&state.checkout){
    assertPublicAvailable('payment');
    const store=db(),now=Date.now();
    const {payment,fee}=state.checkout;
    const transaction=payment?settleStaffCheckout(id,state.checkout,now):null;
    if(!payment){
      expectInput(!state.total&&!fee&&state.promotion,changed,409);
      installCheckout();
    }
    const balance=state.total-payment,status=balance?'deposit_paid':'fully_paid';
    const result=store.prepare(`UPDATE bookings SET paid=?,balance=?,payment=?,status=? WHERE id=?
      AND status='pending_payment' AND payment='pending_payment' AND total=? AND paid=0 AND balance=total`)
      .run(payment,balance,status,'confirmed',id,state.total);
    expectInput(result.changes===1,changed,409);
    const receipt=Number(store.prepare('INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,?,?)')
      .run(id,payment,fee,status).lastInsertRowid);
    if(!payment)confirmCorporatePromo(id);
    audit(actor,'booking.created',origin.ref,{atVenue:origin.venue,show:origin.show,guests:state.guests,
      paid:payment,fee,discount:state.discount||undefined,receipt,completedAt:now,method:payment?'isolated':'platform',
      checkoutProof:digest([proof,request,transaction,receipt,now])});
    if(!balance)issueCorporateTickets(id);
    captureDietaryConfirmation(id);
  }
  if(state.released)contract(id);
  else verifyCorporateBooking(id);
}

export class CorporateDuplicate extends RequestError{
  constructor(readonly references:string[],readonly review:string){
    super('Review the existing booking before continuing.',409);
  }
}

function create(access:Access,input:Input,command:Command){
  const full=command.action==='buyout';
  fields(input,['show','version','search','contact','attending','requests',...full?
    ['package','expected','final','agreed']:['guests','seating','allocations','allocationProof','promoCode','discount','ticket','gratuity','total','extras','basis','option','rateKey','twoSeaterOverrideReason','duplicateReview','eft','enquiry','ageVersion','consent','approval']]);
  expectInput(positive(input.show)&&typeof input.search==='string'&&input.search.length<=160&&
    (input.enquiry==null||typeof input.enquiry==='string'),invalid);
  const {show,source,contacts,version}=corporateCreate(access,input.show,input.enquiry??undefined,input.search);
  expectInput(version===input.version,changed,409);
  const contact=contacts.find(c=>c.key===input.contact);
  expectInput(contact,'Choose the current linked Company and Contact.',409);
  const customer={name:contact.name,email:contact.email,phone:contact.phone};
  const now=Date.now(),when=new Date(now).toISOString();
  const attendingGuestName=text(input.attending,120),requests=text(input.requests,2000);
  const operations=createEmptyCorporateBookingOperations();
  let state:Terms;
  let reason='',override='';
  if(full){
    assertStaff(access.user,'settings:manage',show.venue);
    expectInput(show.buyoutAllowed,changed,409);
    const priced=buyoutTerms(show.venue,input,now);
    expectInput(priced.guests<=show.sections.reduce((total,s)=>total+s.capacity,0),'The guest count exceeds operational capacity.',409);
    state={...priced,basis:'invoice-outstanding',seating:[],operations,extras:[],entitlement:0,released:false,discount:0};
  }else{
    expectInput(show.direct,changed,409);
    if(show.restricted){
      reason=show.directSave?'Authorised Box Office booking adjustment.':text(input.approval,500);
      expectInput(isInternalShowApprovalReasonValid(reason),'Enter the management approval reason.');
    }
    expectInput(input.consent===true&&input.ageVersion===ageRestrictionPolicy.version,'Accept the current age restriction and booking terms.');
    const paidInvoice=input.basis==='invoice-paid';
    if(paidInvoice)assertStaff(access.user,'bookings:reconcile',show.venue);
    else expectInput(input.eft===undefined,'Record an EFT only against an invoiced payment.');
    expectInput(input.basis==='unpaid'||input.basis==='invoice-outstanding'||input.basis==='invoice-paid'||input.basis==='online',invalid);
    if(input.basis==='online'){
      assertStaffAvailable(access.user);
      expectInput(input.allocations!==undefined&&input.option!==undefined&&!source,invalid);
    }else expectInput(input.option===undefined,invalid);
    if(show.pairLimit&&input.guests===2){
      expectInput(show.pairOverride,'You are not authorised to override the two-guest booking limit.',403);
      override=show.directSave?'Authorised Box Office guest selection.':text(input.twoSeaterOverrideReason,500);
      expectInput(override.length>=3&&!/\p{Cc}/u.test(override),'Enter the two-guest limit override reason.');
    }else expectInput(input.twoSeaterOverrideReason===undefined,invalid);
    state={...reviewed(access.user,show,input,undefined,source?.meals),basis:input.basis,buyout:null,operations,entitlement:0,released:false};
    if(source?.quote){
      expectInput(source.show===show.id&&source.date===show.date&&source.time===show.time&&source.guests===state.guests&&
        source.section===zones[state.seating[0].zoneId]&&source.quote.totalCents===state.total,
        'Use the saved quotation terms, show and guest count.',409);
    }
    if(state.basis==='invoice-outstanding'||state.basis==='invoice-paid'){
      const outstanding=paidInvoice?0:state.total/100;
      const error=validateCorporateInvoiceFinancials({source:'corporate-direct',corporatePaymentBasis:state.basis,
        amountPaid:paidInvoice?state.total/100:0,corporateInvoiceOutstandingAmount:outstanding,balanceDue:outstanding,
        totalPrice:state.total/100,paymentStatus:paidInvoice?'fully-paid':'pending-payment',status:paidInvoice?'confirmed':'pending-payment'});
      expectInput(!error,error||invalid);
    }
  }
  const error=getFirstBookingCreateError(validateBookingCreate({customer,bookingSource:'corporate-direct',isCreate:true,
    isTrustedStaff:true,partySize:state.guests,attendingGuestName:attendingGuestName||undefined}));
  expectInput(!error,error||invalid);
  const duplicates=full||source?[]:duplicateReferences(access.user,show.id,state.guests,state.seating[0].zoneId,state.total,customer);
  if(duplicates.length){
    const {duplicateReview,...submitted}=input;
    const review=digest([command.actor,submitted,duplicates]);
    if(duplicateReview===undefined){
      audit(command.actor,'booking.potential-duplicate-prevented',duplicates[0],{show:show.id,guests:state.guests,
        zone:state.seating[0].zoneId,duplicates,review,outcome:'blocked'});
      return new CorporateDuplicate(duplicates,review);
    }
    expectInput(duplicateReview===review&&db().prepare(`SELECT 1 FROM events WHERE actor=? AND target=?
      AND action='booking.potential-duplicate-prevented' AND json_extract(data,'$.review')=?`)
      .get(command.actor,duplicates[0],review),changed,409);
  }else expectInput(input.duplicateReview===undefined,changed,409);
  const store=ledger();
  const ref=full?'ZNG-'+randomUUID().slice(0,8).toUpperCase():createShortBookingReference();
  expectInput(!store.prepare('SELECT 1 FROM guest_orders WHERE ref=? UNION SELECT 1 FROM bookings WHERE ref=?').get(ref,ref),changed,409);
  const incoming=source?store.prepare('SELECT actor,enquiry FROM guest_orders WHERE ref=?').get(source.ref):undefined;
  const origin:BookingOrigin={ref,show:show.id,venue:show.venue,date:show.date,time:show.time,contract:randomUUID(),creator:command.actor,
    ...prospectiveFollowup(command.actor,show,now),...(state.distribution?{followup:null}:{}),
    customerId:contact.person,companyId:contact.firm,companyName:contact.company,enquiry:source?.ref??null,
    actor:incoming?String(incoming.actor):null,requests:source?.preference??null,review:full?show.review:[],
    quote:source?.quote?{version:source.quote.version,reference:source.quote.reference,acceptedAt:source.quote.acceptedAt,
      totalCents:source.quote.totalCents}:null};
  const details={bookingOrigin:state.distribution?'admin_staff':'corporate',createdByStaffId:origin.creator,corporateContract:origin.contract,
    customer,companyId:contact.firm,companyName:contact.company,attendingGuestName,requests,addons:state.extras,
    corporateRequestId:origin.enquiry??undefined,corporatePaymentBasis:state.basis,
    paymentPolicy:state.checkout&&!state.checkout.fullOnly?'standard':'full-payment-only',
    ...(state.checkout?{paymentOption:state.checkout.option}:{}),
    ...(state.distribution?{
      ...(state.distribution.staffPrice?.table?{checkoutTable:state.distribution.staffPrice.table}:{}),
      guestAllocations:state.distribution.allocations,promoRedemption:state.promotion,
      depositPercentage:state.distribution.pricing.depositPercentage,
      pricingProvenance:{bookingFeeAmount:0,authorizedByStaffId:command.actor,feePolicyVersion:'payment-method-v2',
        ...(state.checkout?{paymentModel:state.checkout.option,source:state.distribution.staffPrice?.source??'standard-zone',paymentMethod:state.total?'isolated':'platform'}:{}),
        ...(!state.checkout&&state.distribution.staffPrice?{source:state.distribution.staffPrice.source}:{}),
        agreedPricePerPerson:state.distribution.pricing.effectivePaidPricePerPerson,
        depositPerPerson:state.distribution.pricing.depositAmount/state.guests}
    }:{pricingProvenance:{bookingFeeAmount:0}}),
    ...(state.buyout?{commercialModel:'fixed-buyout-package',buyoutPackageCode:state.buyout.package.code,
      buyoutPackageVersion:state.buyout.package.version,ticketIssuanceDeferred:true}:
      {termsAcceptedAt:when,agePolicyAcknowledgement:createAgePolicyAcknowledgement(when),corporateTerms})};
  const addon=lineTotal(state.extras);
  const id=Number(store.prepare(`INSERT INTO bookings
    (ref,show_id,customer_id,source,guests,status,payment,zone,entitlements,total,paid,balance,subtotal,gratuity,discount,addons,details)
    VALUES(?,?,?,'corporate-direct',?,'pending_payment','pending_payment',?,?,?,0,?,?,?,?,?,?)`)
    .run(ref,show.id,contact.person,state.guests,state.seating[0]?.zoneId??null,JSON.stringify(state.seating),state.total,state.total,
      state.ticket+addon,state.gratuity,state.discount,addon,JSON.stringify(details)).lastInsertRowid);
  store.prepare('INSERT INTO corporate_contracts VALUES(?,?,?,?)').run(id,origin.contract,origin.enquiry,JSON.stringify(origin));
  if(full){
    const result=store.prepare('UPDATE shows SET buyout=1 WHERE id=? AND buyout=0').run(show.id);
    expectInput(result.changes===1,changed,409);
    audit(command.actor,'show.buyout-activated',String(show.id),{ref,before:0,after:1,review:origin.review});
  }
  if(source){
    const result=store.prepare(`UPDATE enquiry_cases SET status='converted',booking=?,revision=revision+1,assigned=NULL,assignee=NULL,due=NULL
      WHERE ref=? AND revision=? AND archived=0 AND booking IS NULL AND status IN ('confirmed','quote-sent')`).run(id,source.ref,source.revision);
    expectInput(result.changes===1,changed,409);
    store.prepare(`INSERT INTO enquiry_actions(ref,revision,request,fingerprint,action,actor,staff,note,before_status,after_status,at)
      VALUES(?,?,?,?,'convert',?,?,'',?,'converted',?)`)
      .run(source.ref,source.revision+1,command.request,command.fingerprint,command.actor,access.user.name,source.state,now);
    audit(command.actor,'enquiry.convert',source.ref,{before:source.state,after:'converted',booking:id,ref,show:show.id,revision:source.revision+1});
  }
  save(command,id,origin,1,state,undefined,reason||undefined,
    state.basis==='invoice-paid'?{access,evidence:input.eft}:undefined);
  const table=state.distribution?.staffPrice?.table;
  if(table)assignCheckoutTable(access.user,show.id,id,table);
  if(duplicates.length)audit(command.actor,'booking.duplicate-warning-overridden',ref,{show:show.id,guests:state.guests,
    zone:state.seating[0].zoneId,duplicates,review:input.duplicateReview,outcome:'success'});
  if(override)audit(command.actor,'booking.two-seater-limit-override',ref,{show:show.id,reason:override});
  if(!state.buyout&&state.basis!=='unpaid'&&state.basis!=='online'){
    const result=store.prepare('SELECT paid,balance,payment,total FROM bookings WHERE id=?').get(id)!;
    audit(command.actor,'corporate.invoice-booking.created',ref,{atVenue:show.venue,booking:id,request:command.request,
      after:{amount_paid:result.paid,balance_outstanding:result.balance,booking_reference:ref,obligation:result.total,
        payment_basis:state.basis,payment_method:'eft',payment_status:result.payment},outcome:'success',
      reason:state.basis==='invoice-paid'?'Corporate booking created as invoiced and paid in full by EFT.':
        'Corporate booking created with invoice / EFT payment outstanding.'});
  }
  if(state.buyout&&state.buyout.agreed!==cents(state.buyout.package.totalAmount))
    audit(command.actor,'booking.buyout-agreed-price',ref,{before:cents(state.buyout.package.totalAmount),after:state.buyout.agreed});
  return {ref};
}


function operations(raw:unknown,prior:Terms['operations'],staff:string){
  expectInput(raw&&typeof raw==='object'&&!Array.isArray(raw),invalid);
  const revised=normalizeCorporateBookingOperations(raw);
  const source=raw as Record<string,unknown>;
  expectInput(revised.barServicePlan===source.barServicePlan&&revised.operationalBarLimit===source.operationalBarLimit&&
    (revised.operationalBarLimit===null||Number.isSafeInteger(cents(revised.operationalBarLimit)))&&
    revised.revision===prior.revision,invalid);
  for(const [key,value] of Object.entries(revised)){
    if(['checklist','updatedByName','updatedAt','revision','operationalBarLimit','barServicePlan'].includes(key))continue;
    expectInput(typeof source[key]==='string'&&source[key].trim()===value,'Check the function notes.');
  }
  const checklist=source.checklist as Terms['operations']['checklist'];
  for(const [key,entry] of Object.entries(revised.checklist)){
    const row=checklist?.[key as keyof typeof checklist];
    expectInput(row?.status===entry.status&&typeof row.note==='string'&&row.note.trim()===entry.note,'Check each checklist entry.');
  }
  return {...revised,revision:prior.revision+1,updatedAt:new Date().toISOString(),updatedByName:staff};
}

const editFields={
  reduce:['count','disposition','preview','reason'],
  increase:['count','reason'],operations:['operations'],amend:['guests','ticket','gratuity','discount','total','seating','extras'],
  attendance:['count','seating'],allocation:['seating'],'zone-entitlements-updated':['seating'],entitlement:['count'],release:['reason'],reinstate:[],components:['total','components'],
};
function change(access:Access,input:Input,command:Command){
  const {action,actor}=command;
  expectInput(Object.hasOwn(editFields,action)&&typeof input.ref==='string',invalid);
  const ref=input.ref;
  fields(input,['ref','version','editor','lockId',...editFields[action as keyof typeof editFields]]);
  const record=corporateRecord(access,ref);
  const {show,id,tables,tickets}=record;
  const holder=requiredHolder(input.editor,input.lockId);
  assertBookingEditor(access.user,ref,id,holder);
  expectInput(record.version===input.version,changed,409);
  const {b,origin,state:prior,details}=contract(id);
  if(action==='reinstate'){
    expectInput(record.recovery,changed,409);
    restoreExpired(b,record.recovery,actor,command.request);
    save(command,id,origin,b.revision+1,prior,prior);
    const issued=issueCorporateTickets(id);
    verifyTicketBooking(ref,b.show_id);
    if(record.recovery.priorTickets)expectInput(issued.every(ticket=>admissionCode(ticket,b.show_id)),changed,409);
    assertBookingEditor(access.user,ref,id,holder);
    return {ref};
  }
  const attendance=action==='attendance';
  if(attendance)expectInput(operationalProfile(access.user,show.venue),'Attendance changes require operational authority.',403);
  const split=action==='zone-entitlements-updated'||attendance;
  expectInput(split?record.canReseat:record.active,changed,409);
  const state=structuredClone(prior);
  let reason;
  if(action==='operations'){
    state.operations=operations(input.operations,prior.operations,access.user.name);
  }else if(action==='components'){
    reconcileAgreement(access.user,b,state,input);
  }else if(action==='reduce'){
    if(!show.directSave)assertStaff(access.user,'bookings:reconcile',show.venue);
    const review=record.reduction,{count,disposition}=input;
    expectInput(review&&positive(count)&&typeof disposition==='string',changed,409);
    expectInput(count!==2||!show.pairLimit,'This show has reached its two-guest limit.',409);
    const result=directPreview(review.basis,count,disposition);
    expectInput(result&&digest(input.preview??null)===digest(result),'Review the current cancellation allocation.',409);
    reason=show.directSave?'Authorised Box Office booking adjustment.':text(input.reason,500);
    expectInput(reason.length>0,'Enter a reason for changing the guest count.');
    if(show.restricted)expectInput(isInternalShowApprovalReasonValid(reason),'Enter the management approval reason.');
    if(!b.balance)verifyTicketBooking(ref,show.id);
    expectInput(!db().prepare("SELECT 1 FROM events WHERE action='ticket.admitted' AND target=?").get(ref),changed,409);
    resizeDirectTables(access.user,show.id,id,count,review.fit);
    const valid=tickets.filter(t=>t.status==='valid').map(t=>t.id);
    const retired=[...(prior.reduction?.retired??prior.attendanceRetired??[]),...valid.slice(count)].sort((a,b)=>a-b);
    delete state.attendanceRetired;
    for(const ticket of valid.slice(count))expectInput(db().prepare(
      "UPDATE tickets SET status='cancelled' WHERE booking_id=? AND id=? AND status='valid' AND NOT EXISTS(SELECT 1 FROM admissions WHERE ticket=?)"
    ).run(id,ticket,ticket).changes===1,changed,409);
    state.guests=count;
    state.seating=[{zoneId:state.seating[0].zoneId,pax:count}];
    state.total=inCents(result.totalRetainedValue);
    state.ticket=inCents(result.ticketAmount)+state.discount;
    state.gratuity=inCents(result.ticketGratuityAmount);
    state.reduction={request:command.request,live:valid.slice(0,count),retired,
      barCredit:(prior.reduction?.barCredit??0)+inCents(result.barCreditAmount),refundReview:inCents(result.refundReviewAmount),
      forfeited:inCents(result.forfeitedAmount)+inCents(result.gratuityForfeitedAmount),
      allocation:{...result,policyApplied:true,recordedByStaffId:actor,recordedAt:new Date().toISOString()}};
    // Keep each prior agreement in corporate_actions. Only the current allocation may drive the new brief.
    delete state.revisedComponents;
    delete details.operationalFinancialAgreement;
    const subtotal=state.total+state.discount-state.gratuity;
    const balance=state.total-b.paid;
    const payment=getReconciledPaymentStatus(state.total/100,b.paid/100);
    Object.assign(details,{valueAllocation:state.reduction.allocation,guestAmendment:command.request,
      totalPrice:state.total/100,subtotalPrice:subtotal/100,serviceFeeAmount:state.gratuity/100});
    expectInput(db().prepare(`UPDATE bookings SET guests=?,entitlements=?,total=?,subtotal=?,gratuity=?,balance=?,details=?,payment=?,status=?
      WHERE id=? AND guests=? AND paid=? AND total=? AND status=? AND archived=0 AND imported=0`)
      .run(count,JSON.stringify(state.seating),state.total,subtotal,state.gratuity,balance,JSON.stringify(details),payment,
        balance?'pending_payment':'confirmed',id,b.guests,b.paid,b.total,b.status).changes===1,changed,409);
    if(exists('balance_links'))db().prepare("UPDATE balance_links SET status='revoked' WHERE booking=? AND status='active'").run(id);
  }else if(action==='increase'){
    if(!show.directSave)assertStaff(access.user,'bookings:reconcile',show.venue);
    const count=input.count,review=record.increase;
    expectInput(review&&positive(count)&&count>=review.minimum&&count<=review.limit,changed,409);
    reason=show.directSave?'Authorised Box Office booking adjustment.':text(input.reason,500);
    expectInput(reason.length>0,'Enter a reason for changing the guest count.');
    if(show.restricted)expectInput(isInternalShowApprovalReasonValid(reason),'Enter the management approval reason.');
    if(!b.balance)verifyTicketBooking(ref,show.id);
    expectInput(!db().prepare("SELECT 1 FROM events WHERE action='ticket.admitted' AND target=?").get(ref),changed,409);
    resizeDirectTables(access.user,show.id,id,count,review.fit);
    state.guests=count;
    state.seating=[{zoneId:state.seating[0].zoneId,pax:count}];
    expectInput(db().prepare(`UPDATE bookings SET guests=?,entitlements=? WHERE id=? AND guests=? AND total=?
      AND paid=? AND balance=? AND status IN ('confirmed','pending_payment') AND imported=0 AND archived=0`)
      .run(count,JSON.stringify(state.seating),id,b.guests,b.total,b.paid,b.balance).changes===1,changed,409);
  }else if(action==='amend'){
    if(!show.directSave)assertStaff(access.user,'bookings:reconcile',show.venue);
    expectInput(!state.reduction,'Review the saved guest allocation before changing the agreement.',409);
    expectInput(!state.buyout&&show.direct,'Fixed packages retain the original commercial terms.',409);
    expectInput(!state.distribution,'Preserve the saved Paid and COMP allocations.',409);
    const updated=reviewed(access.user,show,input,state);
    expectInput(b.guests===2||updated.guests!==2||!show.pairLimit,'This show has reached its two-guest limit.',409);
    if(origin.quote){
      expectInput(updated.total===state.total&&updated.guests===state.guests&&updated.ticket===state.ticket&&
        updated.gratuity===state.gratuity&&updated.discount===state.discount&&digest(updated.extras)===digest(state.extras)&&
        updated.seating[0].zoneId===state.seating[0].zoneId,'Retain the quoted guests and financial agreement.',409);
    }
    if(tables.length)expectInput(digest(updated.seating)===digest(state.seating),'Review the assigned tables in Floor Studio first.',409);
    const current=tickets.filter(t=>!state.attendanceRetired?.includes(t.id));
    if(b.paid||current.length){
      expectInput(b.paid>0&&updated.guests===state.guests&&digest(updated.extras)===digest(state.extras)&&
        (b.balance&&!state.issuedTickets?!current.length:current.length===b.guests&&current.every(t=>t.status==='valid')),
        'Review issued tickets and payment evidence before changing the agreement.',409);
      if(!b.balance)verifyTicketBooking(ref,show.id);
      if(updated.ticket!==state.ticket||updated.gratuity!==state.gratuity||updated.discount!==state.discount){
        expectInput(!origin.corporatePaymentExpiredAt&&!details.valueAllocation&&!origin.quote&&
          digest(updated.seating)===digest(state.seating)&&
          !(exists('legacy_booking_payment_evidence')&&db().prepare('SELECT 1 FROM legacy_booking_payment_evidence WHERE booking_id=?').get(id))&&
          !(exists('xero_documents')&&db().prepare('SELECT 1 FROM xero_documents WHERE source_booking_id=? OR source_booking_reference=?').get(id,ref)),
          'Preserve the saved agreement, ticket and invoice evidence.',409);
        reason='Authorised Box Office booking adjustment.';
        const problem=validateFinancialReconciliation({amountPaid:b.paid/100,totalAmount:updated.total/100,reason,
          allowPreservedOverpayment:true});
        expectInput(!problem,problem||invalid,409);
        if(current.length&&updated.total!==b.paid){
          expectInput(!db().prepare("SELECT 1 FROM admissions WHERE booking_id=?").get(id),changed,409);
          state.issuedTickets={count:b.guests,proof:directTicketProof(b,b.guests,state.attendanceRetired)};
        }
        details.operationalFinancialAgreement=directComponents(updated);
        state.revisedComponents=digest(details.operationalFinancialAgreement);
        if(exists('balance_links'))db().prepare("UPDATE balance_links SET status='revoked' WHERE booking=? AND status='active'").run(id);
      }
    }
    Object.assign(state,updated);
    const addon=lineTotal(state.extras);
    const payment=getReconciledPaymentStatus(state.total/100,b.paid/100);
    expectInput(db().prepare(`UPDATE bookings SET guests=?,zone=?,entitlements=?,total=?,balance=?,subtotal=?,gratuity=?,discount=?,addons=?,details=?,
      payment=?,status=? WHERE id=? AND paid=? AND total=? AND status=?`)
      .run(state.guests,state.seating[0].zoneId,JSON.stringify(state.seating),state.total,Math.max(0,state.total-b.paid),state.ticket+addon,
        state.gratuity,state.discount,addon,JSON.stringify({...details,addons:state.extras}),payment,
        payment==='fully_paid'||state.issuedTickets?'confirmed':'pending_payment',id,b.paid,b.total,b.status).changes===1,changed,409);
  }else{
    expectInput(split||state.buyout&&show.buyout,changed,409);
    if(split||action==='allocation'){
      // Only an explicit attendance change can resize a Direct allocation.
      // It never reprices the contract or moves assigned tables.
      if(!split)assertStaff(access.user,'tables:manage',show.venue);
      if(attendance){
        expectInput(record.eligibleAttendance&&positive(input.count)&&input.count!==state.guests,changed,409);
        expectInput(input.count!==2||!show.pairLimit,'This show has reached its two-guest limit.',409);
        state.guests=input.count;
        expectInput(!state.extras.some(a=>getBookingDietaryAddonId(a)&&(!positive(a.quantity)||a.quantity>state.guests)),
          'Review the meal quantities before reducing attendance.',409);
      }
      const seating=allocation(split?{sections:show.allocationSections}:show,input.seating,state.guests,!split);
      if(split){
        contractClaims(show.id,id,false);
        if(b.balance)expectInput(tickets.length===(state.issuedTickets?b.guests:0)+(state.attendanceRetired?.length??0),changed,409);
        else verifyTicketBooking(ref,show.id);
      }
      expectInput(tables.every(t=>seating.find(s=>s.zoneId===t.zone)?.pax===state.seating.find(s=>s.zoneId===t.zone)?.pax),
        'Keep assigned zone counts or review the tables first.',409);
      if(split&&digest(seating)===digest(state.seating))return {ref};
      if(attendance){
        const excess=tickets.filter(t=>t.status==='valid').slice(state.guests);
        for(const {id:ticket} of excess)expectInput(db().prepare(
          "UPDATE tickets SET status='cancelled' WHERE booking_id=? AND id=? AND status='valid' AND NOT EXISTS(SELECT 1 FROM admissions WHERE ticket=?)"
        ).run(id,ticket,ticket).changes===1,changed,409);
        if(excess.length)state.attendanceRetired=[...(prior.attendanceRetired??[]),...excess.map(t=>t.id)].sort((a,b)=>a-b);
        if(exists('balance_links'))db().prepare("UPDATE balance_links SET status='revoked' WHERE booking=? AND status='active'").run(id);
      }
      state.seating=seating;
      expectInput(db().prepare('UPDATE bookings SET guests=?,zone=?,entitlements=? WHERE id=? AND guests=? AND archived=0 AND imported=0')
        .run(state.guests,seating[0]?.zoneId??null,JSON.stringify(seating),id,b.guests).changes===1,changed,409);
    }else{
      assertStaff(access.user,'settings:manage',show.venue);
      if(action==='entitlement'){
        expectInput(positive(input.count)&&input.count>state.entitlement&&input.count<=state.guests,
          'Increase the ticket entitlement up to the current guest count.');
        expectInput(!tickets.some(t=>t.status!=='valid')&&tickets.length===(b.balance?0:prior.entitlement),changed,409);
        state.entitlement=input.count;
      }else{
        reason=text(input.reason,500);
        expectInput(reason,'Enter the reason for releasing this Buyout.');
        expectInput(!tables.length&&!tickets.length&&!b.paid&&!db().prepare('SELECT 1 FROM receipts WHERE booking_id=?').get(id),
          'Review payments, tickets and seating before release.',409);
        state.released=true;
        db().prepare("UPDATE bookings SET status='cancelled',payment='cancelled' WHERE id=?").run(id);
        expectInput(db().prepare('UPDATE shows SET buyout=0 WHERE id=? AND buyout=1').run(show.id).changes===1,changed,409);
        audit(actor,'show.buyout-released',String(show.id),{ref,before:1,after:0});
      }
    }
  }
  expectInput(digest(state)!==digest(prior),'There are no changes to save.');
  save(command,id,origin,b.revision+1,state,prior,reason);
  if(action==='reduce'){
    installAmendments();
    const latest=contract(id);
    const event=db().prepare("SELECT id FROM events WHERE action='booking.corporate-reduce' AND target=? AND json_extract(data,'$.proof')=?")
      .get(ref,latest.b.proof);
    expectInput(event&&state.reduction,changed,409);
    db().prepare(`INSERT INTO booking_amendments(booking_id,request,fingerprint,actor,event,before_state,after_state)
      VALUES(?,?,?,?,?,?,?)`).run(id,command.request,command.fingerprint,actor,event.id,JSON.stringify(prior),JSON.stringify(state.reduction));
    if(!latest.b.balance){
      if(b.balance){issueCorporateTickets(id);captureDietaryConfirmation(id)}
      verifyTicketBooking(ref,show.id);
    }
    contractClaims(show.id,id,false);
  }
  if(action==='amend'&&state.total<=b.paid){
    if(b.balance){
      issueCorporateTickets(id);
      captureDietaryConfirmation(id);
    }
    verifyTicketBooking(ref,show.id);
  }
  if((action==='entitlement'||action==='increase'||attendance)&&!b.balance)issueCorporateTickets(id);
  if(attendance){
    const after=contractClaims(show.id,id,false);
    expectInput(after.owned.length===tables.length&&after.b.guests===state.guests&&after.b.total===b.total&&
      after.b.paid===b.paid&&after.b.balance===b.balance&&operationalProfile(access.user,show.venue),changed,409);
    if(!b.balance)verifyTicketBooking(ref,show.id);
  }
  if(action==='increase'){
    const after=contractClaims(show.id,id,false);
    const released=record.increase?.fit&&state.guests>record.increase.fit.maximum;
    expectInput(after.owned.length===(released?0:tables.length)&&after.b.paid===b.paid&&after.b.balance===b.balance,changed,409);
    if(!b.balance)verifyTicketBooking(ref,show.id);
  }
  assertBookingEditor(access.user,ref,id,holder);
  return {ref};
}

export function changeCorporate(access:Access,input:Input){
  const {user}=access;
  assertStaff(user,'bookings:manage');
  expectInput(input&&typeof input==='object'&&typeof input.request==='string'&&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(input.request)&&typeof input.action==='string',invalid);
  const {action,request}=input;
  const command={actor:user.id,request,fingerprint:digest([user.id,input]),action};
  const outcome=atomic(()=>{
    assertStaff(user,'bookings:manage');
    installCorporate();
    const replay=db().prepare(`SELECT a.actor,a.venue,a.fingerprint,b.ref FROM corporate_actions a
      LEFT JOIN bookings b ON b.id=a.booking WHERE a.request=?`).get(request);
    if(replay){
      expectInput(replay.actor===user.id&&replay.fingerprint===command.fingerprint,changed,409);
      const venue=String(replay.venue);
      assertStaff(user,'bookings:manage',venue);
      if(['package','buyout','release','entitlement'].includes(action))assertStaff(user,'settings:manage',venue);
      if(input.basis==='invoice-paid'||(['amend','components','increase','reduce'].includes(action)&&!operationalProfile(user,venue)))
        assertStaff(user,'bookings:reconcile',venue);
      if(input.basis==='online'){
        assertStaffAvailable(user);
        const id=db().prepare('SELECT id FROM bookings WHERE ref=?').get(replay.ref);
        expectInput(id,changed,409);
        verifyCorporateSettlement(Number(id.id));
      }
      if(action==='attendance')expectInput(operationalProfile(user,venue),'Attendance changes require operational authority.',403);
      if(action==='allocation')assertStaff(user,'tables:manage',venue);
      return {ref:replay.ref?String(replay.ref):null,replay:true};
    }
    if(action==='package'){
      fields(input,['venue','package','displayName','description','total']);
      expectInput(input.venue==='cape-town'||input.venue==='johannesburg',invalid);
      const venue:Venue=input.venue;
      assertStaff(user,'bookings:manage',venue);
      assertStaff(user,'settings:manage',venue);
      const {prior,current}=revisePackage(venue,input);
      db().prepare(`INSERT INTO corporate_actions(request,fingerprint,actor,action,venue,revision,state,proof)
        VALUES(?,?,?,?,?,?,?,?)`).run(request,command.fingerprint,user.id,action,venue,current.version,JSON.stringify(current),digest(current));
      audit(user.id,'corporate.buyout-package.updated',current.code,{atVenue:venue,before:prior,after:current});
      return {ref:null,replay:false};
    }
    const result=action==='create'||action==='buyout'?create(access,input,command):change(access,input,command);
    if(result instanceof CorporateDuplicate)return result;
    return {...result,replay:false};
  },access.checkFresh);
  // Retain the blocked attempt, without any booking, receipt or seat claim.
  if(outcome instanceof CorporateDuplicate)throw outcome;
  return outcome;
}
