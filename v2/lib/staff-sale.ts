import {getGuestAllocationTotals} from '@/lib/bookingGuestAllocations';
import {getSeatingBookingLimit} from '@/lib/seatingBookingLimits';
import {isStandardBookingZoneGuestCountAllowed} from '@/lib/bookingSeatingAvailability';
import {ageRestrictionPolicy,createAgePolicyAcknowledgement} from '@/lib/ageRestrictionPolicy';
import {normalizeBookingCustomer,validateBookingCreate,getFirstBookingCreateError} from '@/lib/bookingCreateValidation';
import {getConfiguredVenueGuestCapacity,corporatePartySizeThreshold} from '@/lib/bookingClassification';
import {createShortBookingReference} from '@/lib/zingaraDemo';
import {calculatePayFastTransactionAmounts} from '@/lib/payfast/transactionFee';
import {normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {isInternalShowApprovalReasonValid,normalizeInternalShowApprovalReason} from '@/lib/internalShowBookingPolicy';
import {canOverrideTwoSeaterLimit,normalizeTwoSeaterOverrideReason} from '@/lib/twoSeaterOverrideServer';
import {captureDietaryConfirmation} from './communications-dietary';
import {validatedPromo,confirmStaffPromo} from './promotions';
import {staffExtraInput,staffSaleExtras} from './staff-sale-extras';
import {resolveSaleCustomer,freezeSaleCustomer} from './staff-sale-customer';
import {duplicateReferences} from './staff-duplicates';
import {TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {db,atomic,audit} from './db';
import {expectInput,type Access} from './access';
import {verifyTicketBooking,issueAdmissionTicket,requireTicketStorage,admissionCode} from './admission';
import {settleStaffCheckout,installCheckout} from './checkout';
import {ledger} from './guest';
import type {Summary} from './guest-types';
import {calendarSlot} from './calendar-launch';
import {effectivePricingSql} from './calendar-public';
import {settings,requiresFullPayment} from './availability';
import {zones,type Zone} from './common';
import {corporateShow} from './corporate-desk';
import {resolveStaffPrice} from './staff-pricing';
import {assignCheckoutTable} from './floor-checkout';
import {staffDistribution} from './guest-allocations';
import {assertPublicAvailable,assertStaffAvailable} from './maintenance';
import {assertShow,assertStaff,staffAuthority} from './staff';
import {saleActor,saleDigest,verifyStaffSale} from './staff-sale-proof';

const stale='The booking or show changed. Review it again.';
const check='Check the guest details, seating and payment choice.';
export function changeStaffSale(access:Access,value:unknown){
  expectInput(value&&typeof value==='object'&&!Array.isArray(value),check);
  const {user}=access;
  const {action,show,slot,guests,allocations,first,last,email,phone,option,consent,ageVersion,request,revision,restrictedShowApprovalReason,twoSeaterOverrideReason,allowPotentialDuplicate,customerId,customerStamp,extras,promoCode,rateKey}=value as Record<string,unknown>;
  const pay=action==='pay';
  const keys=['action','show','slot','guests','allocations','first','last','email','phone','option','consent','ageVersion','restrictedShowApprovalReason','twoSeaterOverrideReason','customerId','customerStamp','extras','promoCode','rateKey',...(pay?['request','revision','allowPotentialDuplicate']:[])];
  expectInput((action==='review'||pay)&&Object.keys(value).every(k=>keys.includes(k))&&typeof show==='number'&&
    Number.isSafeInteger(show)&&show>0&&(slot===undefined||typeof slot==='string')&&typeof guests==='number'&&Number.isSafeInteger(guests)&&guests>=1&&guests<corporatePartySizeThreshold&&
    typeof first==='string'&&typeof last==='string'&&typeof email==='string'&&typeof phone==='string'&&
    [first,last,email,phone].every(v=>v.length<=254&&!/\p{Cc}/u.test(v))&&first.trim()&&last.trim()&&
    (option==='full'||option==='deposit')&&consent===true&&ageVersion===ageRestrictionPolicy.version,check);
  expectInput(promoCode===undefined||typeof promoCode==='string'&&promoCode.length<=80&&!/\p{Cc}/u.test(promoCode),check);
  const code=promoCode?.trim();
  const extraInput=staffExtraInput(extras);
  const approval=normalizeInternalShowApprovalReason(restrictedShowApprovalReason);
  const override=normalizeTwoSeaterOverrideReason(twoSeaterOverrideReason);
  expectInput((allowPotentialDuplicate===undefined||allowPotentialDuplicate===true)&&
    (restrictedShowApprovalReason===undefined||typeof restrictedShowApprovalReason==='string'&&
      approval===restrictedShowApprovalReason.trim()&&isInternalShowApprovalReasonValid(approval))&&
    (twoSeaterOverrideReason===undefined||typeof twoSeaterOverrideReason==='string'&&
      override===twoSeaterOverrideReason.trim()&&override.length>=3)&&!/[\p{Cc}]/u.test(approval+override),check);
  const customer=normalizeBookingCustomer({name:first.trim()+' '+last.trim(),email,phone});
  const issue=getFirstBookingCreateError(validateBookingCreate({customer,bookingSource:'admin',isTrustedStaff:true,isCreate:true,partySize:guests}));
  expectInput(!issue,issue||check);
  const guard=()=>{
    if(pay)access.checkFresh();else access.check();
    assertStaffAvailable(user);
    assertShow(user,'bookings:manage',show);
  };
  return atomic(()=>{
    const store=db();
    const account=store.prepare('SELECT version FROM auth_accounts WHERE id=? AND enabled=1 AND factor IS NOT NULL').get(user.id);
    expectInput(account&&Number.isSafeInteger(account.version),'Sign in again to create this booking.',403);
    const creatorVersion=Number(account.version);
    const input=[user.id,creatorVersion,show,guests,customer,allocations,option,ageVersion,approval,override,...(slot?[{slot}]:[]),
      ...(customerId!==undefined||customerStamp!==undefined?[{customerId,customerStamp}]:[]),
      ...(Object.keys(extraInput).length?[{extras:extraInput}]:[]),...(code?[{code}]:[]),...(rateKey!==undefined?[{rateKey}]:[])];
    const fingerprint=saleDigest([input,revision,!!allowPotentialDuplicate]);
    if(pay){
      expectInput(process.env.Z2_LOCAL==='1'||process.env.Z2_QA==='1'||process.env.Z2_MEMORY==='1','Local checkout only.',403);
      expectInput(typeof request==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(request)&&
        typeof revision==='string'&&/^[a-f0-9]{64}$/.test(revision),stale,409);
      ledger();
      const existing=store.prepare(`SELECT booking_id,fingerprint,ref FROM guest_orders
        WHERE request=? AND actor='internal-staff:'||ref`).get(request);
      if(existing){
        expectInput(existing.fingerprint===fingerprint,stale,409);
        const sale=verifyStaffSale(Number(existing.booking_id));
        expectInput(sale.show===show,stale,409);
        return {ref:sale.ref,replay:true};
      }
    }
    const linked=resolveSaleCustomer(user,show,customer,customerId,customerStamp);
    const performance=corporateShow(user,show,0,true);
    expectInput(slot===undefined||calendarSlot(performance)===slot,stale,409);
    const rate=resolveStaffPrice(user,performance,rateKey,allocations,guests,code);
    expectInput(performance.direct,'Select an eligible future show.',409);
    const approvedReason=performance.restricted&&performance.directSave?'Authorised Box Office booking adjustment.':approval;
    expectInput(performance.restricted===!!approvedReason,'Check the management approval reason for this show.',409);
    const config=settings();
    expectInput(performance.review.reduce((n,r)=>n+r.guests,0)+guests<=getConfiguredVenueGuestCapacity(config),'Not enough seats remain.',409);
    const limited=guests===2&&performance.review.filter(r=>r.guests===2).length>=TWO_SEATER_BOOKING_LIMIT;
    if(limited)expectInput(canOverrideTwoSeaterLimit(staffAuthority(user)?.role??null),
      'You are not authorised to override the two-guest booking limit.',403);
    const limitReason=limited&&performance.directSave?'Authorised Box Office guest selection.':override;
    expectInput(limited===!!limitReason,'Review the two-guest limit and override reason.',409);
    const {items,amount:addons}=staffSaleExtras(performance,extraInput);
    let distribution=staffDistribution(performance,allocations,guests,addons,'standard',0,rate);
    const zone=distribution.allocations[0].zoneId as Zone;
    if(rate)expectInput(isStandardBookingZoneGuestCountAllowed(zone,guests,
      getSeatingBookingLimit(config,performance.venue,zone)),'Check the guest count for this seating option.',409);
    let promoRedemption;
    if(code){
      const promo=validatedPromo(code,show,zone,distribution.pricing.subtotal);
      expectInput(promo.status==='valid'&&promo.discountAmount>0,'Promo code is not valid for this booking.',409);
      distribution=staffDistribution(performance,allocations,guests,addons,'standard',promo.discountAmount,rate);
      promoRedemption={promoCodeId:promo.promoCodeId,code:promo.code,revision:promo.revision,
        subtotalAmount:distribution.pricing.subtotal,discountAmount:distribution.pricing.discountAmount};
    }
    const {pricing}=distribution;
    const counts=getGuestAllocationTotals(distribution.allocations);
    const source=store.prepare(`SELECT ${effectivePricingSql()} pricing FROM shows WHERE id=?`).get(show);
    const fullOnly=requiresFullPayment(performance.date,normalizeShowCustomPricing(JSON.parse(String(source?.pricing))));
    const payment=Math.round((option==='full'||fullOnly?pricing.total:pricing.depositAmount)*100);
    const total=Math.round(pricing.total*100);
    const subtotal=Math.round(pricing.subtotal*100),discount=Math.round(pricing.discountAmount*100);
    const fee=payment?Math.round(calculatePayFastTransactionAmounts(payment/100).transactionFeeAmount*100):0;
    expectInput([total,payment,fee,subtotal,discount].every(Number.isSafeInteger)&&total===subtotal-discount&&
      (payment>0||total===0&&!!promoRedemption&&payment===0)&&payment<=total&&pricing.serviceFeeAmount===0,check,409);
    const balance=total-payment;
    const duplicates=duplicateReferences(user,show,guests,zone,total,customer);
    const version=saleDigest([input,performance.version,distribution,total,payment,fee,fullOnly,duplicates,linked,items,promoRedemption]);
    if(!pay&&duplicates.length)audit(user.id,'booking.potential-duplicate-prevented',duplicates[0],{show,guests,zone,duplicates});
    if(!pay)return {revision:version,duplicates,guests,addons,subtotal,discount,promoCode:promoRedemption?.code,paidGuests:counts.paidPax,compGuests:counts.complimentaryPax,total,payment,balance,fee,fullOnly};
    expectInput(version===revision&&typeof request==='string',stale,409);
    expectInput(!!duplicates.length===!!allowPotentialDuplicate,'Review the existing booking before continuing.',409);
    if(payment)assertPublicAvailable('payment');
    requireTicketStorage();
    // Staff Pay Now is an immediate local settlement. It never opens or
    // expires a public checkout, nor schedules an outbound provider call.
    const ref=createShortBookingReference(),now=Date.now(),at=new Date(now).toISOString();
    const paymentState=balance?'deposit_paid':'fully_paid';
    const provenance={agreedPricePerPerson:pricing.effectivePaidPricePerPerson,authorizedByStaffId:user.id,bookingFeeAmount:0,
      depositPerPerson:pricing.depositAmount/guests,feePolicyVersion:'payment-method-v2',paymentModel:balance?'deposit':'full',
      source:rate?.source??'standard-zone'};
    const policy=fullOnly?'full-payment-only':'standard';
    const customerMatch=linked?.match??'new';
    const details={bookingOrigin:'admin_staff',createdByStaffId:user.id,customer,customerMatch,promoRedemption,addons:items,pricingProvenance:provenance,
      ...(rate?.table?{checkoutTable:rate.table}:{}),staffSale:distribution,guestAllocations:distribution.allocations,paymentPolicy:policy,
      agePolicyAcknowledgement:createAgePolicyAcknowledgement(at),termsAcceptedAt:at};
    const summary:Summary={kind:'booking',showId:show,venue:performance.venue,date:performance.date,time:performance.time,
      guests,section:zones[zone],fullOnly,...(promoRedemption?{discount,promoCode:promoRedemption.code}:{}),price:Math.round(pricing.effectivePaidPricePerPerson*100),addons,total,payment,fee,balance};
    const idCustomer=linked?.id??Number(store.prepare('INSERT INTO customers(name) VALUES(?)').run(customer.name).lastInsertRowid);
    const parts=JSON.stringify(distribution.seating),order=JSON.stringify(summary);
    const id=Number(store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,entitlements,
      total,paid,balance,subtotal,gratuity,discount,addons,details) VALUES(?,?,?,'admin',?,'confirmed',?,?,?,?,?,?,?,0,?,?,?)`)
      .run(ref,show,idCustomer,guests,paymentState,zone,parts,total,payment,balance,subtotal,discount,addons,JSON.stringify(details)).lastInsertRowid);
    freezeSaleCustomer(user,show,idCustomer);
    store.prepare('INSERT INTO guest_orders(actor,request,fingerprint,ref,booking_id,summary) VALUES(?,?,?,?,?,?)')
      .run(saleActor(ref),request,fingerprint,ref,id,order);
    if(payment)settleStaffCheckout(id,summary,now);
    else installCheckout();
    const receipt=Number(store.prepare('INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,?,?)')
      .run(id,payment,fee,paymentState).lastInsertRowid);
    if(promoRedemption)confirmStaffPromo(id);
    const tickets:number[]=[];
    for(let i=0;i<guests;i++){
      const ticket=Number(store.prepare("INSERT INTO tickets(booking_id,status) VALUES(?,'valid')").run(id).lastInsertRowid);
      store.prepare('INSERT INTO guest_ticket_names(id,name) VALUES(?,?)').run(ticket,i?'':customer.name);
      tickets.push(ticket);
    }
    const proof=saleDigest([id,ref,idCustomer,show,request,fingerprint,order,distribution,provenance,policy,distribution.allocations,parts,tickets,receipt,{customerMatch,items,promoRedemption,customer}]);
    audit(user.id,'booking.created',ref,{show,guests,paid:payment,fee,...(discount?{discount}:{}),receipt,proof,creatorVersion,customerMatch,completedAt:now});
    if(duplicates.length)audit(user.id,'booking.duplicate-warning-overridden',ref,{show,guests,zone,duplicates});
    if(approvedReason)audit(user.id,'booking.restricted-show-creation-approved',ref,{show,reason:approvedReason});
    if(limitReason)audit(user.id,'booking.two-seater-limit-override',ref,{show,reason:limitReason});
    for(const ticket of tickets)issueAdmissionTicket(ticket,show);
    verifyTicketBooking(ref,show);
    if(rate?.table)assignCheckoutTable(user,show,id,rate.table);
    captureDietaryConfirmation(id);
    return {ref,replay:false};
  },guard);
}

export function staffTickets(access:Access,ref:string){
  access.check();
  assertStaff(access.user,'bookings:manage');
  const b=db().prepare(`SELECT id,show_id FROM bookings WHERE ref=? AND source='admin' AND payment IN ('fully_paid','deposit_paid')
    AND imported=0 AND archived=0 AND status IN ('confirmed','checked_in')`).get(ref);
  expectInput(b,'Staff booking unavailable.',404);
  assertShow(access.user,'bookings:manage',Number(b.show_id));
  const sale=verifyStaffSale(Number(b.id));
  verifyTicketBooking(ref,sale.show);
  return {show:sale.show,tickets:db().prepare('SELECT id,status FROM tickets WHERE booking_id=? ORDER BY id').all(b.id)
    .map(t=>({id:Number(t.id),valid:t.status==='valid'}))};
}
export function staffTicketCode(access:Access,ref:string,ticket:number){
  const {show,tickets}=staffTickets(access,ref);
  expectInput(tickets.some(t=>t.id===ticket&&t.valid),'Ticket unavailable.',409);
  const code=admissionCode(ticket,show);
  expectInput(code,'Ticket unavailable.',409);
  return code;
}
