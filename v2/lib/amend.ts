import {getBookingAddonTotal} from '@/lib/bookingAddons';
import {corporatePartySizeThreshold,getConfiguredVenueGuestCapacity,isAuthoritativeCorporateBooking} from '@/lib/bookingClassification';
import {calculateAddedGuestFinancials,resolveAddedGuestPricingBasis} from '@/lib/addedGuestFinancials';
import {getReconciledPaymentStatus,validateGuestCountReconciliation} from '@/lib/bookingReconciliation';
import {previewGuestReduction,type GuestReductionDisposition} from '@/lib/guestReductionPolicy';
import {getInternalShowBookingDecision} from '@/lib/internalShowBookingPolicy';
import {publicStandardPaymentPolicy,standardDepositPerGuest} from '@/lib/standardPaymentPolicy';
import {normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {getEnabledSeatingZones,getConfiguredZoneMaxSeats} from '@/lib/zingaraDemo';
import {resolveZoneCapacityState,type CapacityBooking} from '@/lib/capacityModel';
import {isQualifyingTwoSeaterBooking,TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {assertCollection} from './payments';
import {canOverrideTwoSeaterLimit,normalizeTwoSeaterOverrideReason} from '@/lib/twoSeaterOverrideServer';
import {assertStaff,staffAuthority,operationalProfile} from './staff';
import {expectInput,type Access} from './access';
import {issueAdmissionTicket,requireTicketStorage,verifyTicketBooking} from './admission';
import {amendmentDigest as digest,amendmentTerms,depositStillDue,hasAmendments,verifyAmendment,type AmendmentSnapshot} from './amend-proof';
import {requiresFullPayment,settings} from './availability';
import {assertBookingEditor,requiredHolder} from './booking-locks';
import {readPayments} from './calendar-financial';
import {effectivePricingSql} from './calendar-public';
import {activeClaim} from './checkout-holds';
import {overrideDue} from './expired-order';
import {zones,type Actor,type Zone} from './common';
import {atomic,audit,db} from './db';
import {installFloor,resizePartyInTransaction} from './floor-store';
import {assertStaffAvailable} from './maintenance';

const changed='This booking changed. Review the guest count and amounts again.';
const unavailable='Review the booking, payment and ticket evidence before changing guests.';
const invalid='Check the new guest count and allocation.';
const cents=(n:number)=>Math.round(n*100);
const pending={allowPendingAmendment:true};
const dispositions:GuestReductionDisposition[]=['review-refund','bar-credit','outstanding-balance'];

export function installAmendments(){
  db().exec(`CREATE TABLE IF NOT EXISTS booking_amendments(
    id INTEGER PRIMARY KEY,booking_id INTEGER NOT NULL REFERENCES bookings,
    request TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL,actor TEXT NOT NULL,
    event INTEGER NOT NULL UNIQUE REFERENCES events,
    before_state TEXT NOT NULL CHECK(json_valid(before_state)),after_state TEXT NOT NULL CHECK(json_valid(after_state)),
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS amendment_by_booking ON booking_amendments(booking_id,id);
  CREATE TRIGGER IF NOT EXISTS amendment_fixed BEFORE UPDATE ON booking_amendments
    BEGIN SELECT RAISE(ABORT,'Guest change evidence is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS amendment_keep BEFORE DELETE ON booking_amendments
    BEGIN SELECT RAISE(ABORT,'Guest change evidence is retained'); END;`);
}

function parse(value:unknown,profile?:string){
  expectInput(value&&typeof value==='object'&&!Array.isArray(value),invalid);
  const {action,ref,previous,guests,disposition,revision,request,editor,lockId}=value as Record<string,unknown>;
  const save=action==='save';
  const allowed=['action','ref','previous','guests','editor','lockId',...(save?['revision','request','reason','twoSeaterOverrideReason']:[])];
  expectInput((action==='preview'||save)&&typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)&&
    typeof guests==='number'&&Number.isSafeInteger(guests)&&guests>=1&&guests<corporatePartySizeThreshold&&
    typeof previous==='number'&&Number.isSafeInteger(previous)&&previous>=1&&previous<corporatePartySizeThreshold&&guests!==previous,invalid);
  if(guests<previous){
    allowed.push('disposition');
    expectInput(dispositions.some(d=>d===disposition),invalid);
  }
  expectInput(Object.keys(value).every(k=>allowed.includes(k)),invalid);
  if(save)expectInput(typeof revision==='string'&&/^[0-9a-f]{64}$/.test(revision)&&
    typeof request==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(request),changed,409);
  // The named release exceptions do not follow a role or a display name.
  // A two-guest override is a separate approval, never the amendment reason.
  const input=value as Record<string,unknown>;
  const reason=typeof input.reason==='string'?input.reason.trim():'';
  const override=normalizeTwoSeaterOverrideReason(input.twoSeaterOverrideReason);
  if(save){
    expectInput(input.reason===undefined||typeof input.reason==='string',invalid);
    const error=validateGuestCountReconciliation({guestCount:guests,reason:reason||(profile?'Authorised Box Office guest selection.':'')});
    expectInput(!error&&reason.length<=500&&!/\p{Cc}/u.test(reason),error||'Check the reason for change.');
    if(input.twoSeaterOverrideReason!==undefined)
      expectInput(guests===2&&typeof input.twoSeaterOverrideReason==='string'&&override.length>=3&&
        override===input.twoSeaterOverrideReason.trim()&&!/\p{Cc}/u.test(override),'Enter a two-guest override reason of 3 to 500 characters.');
  }
  return {save,ref,previous,guests,reason,override,profile,disposition:disposition as GuestReductionDisposition|undefined,
    revision:revision as string,request:request as string,holder:requiredHolder(editor,lockId)};
}
type Command=ReturnType<typeof parse>;

export function amendmentSource(id:number,previous:number,profile?:string){
  const store=db();
  const b=store.prepare(`SELECT b.*,o.actor,o.fingerprint,o.summary,s.venue,s.date,s.time,s.buyout,s.status performance,
    ${effectivePricingSql('s')} pricing,(SELECT max(id) FROM events WHERE target=b.ref AND action NOT LIKE 'booking-lock.%') latest
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    WHERE b.id=? AND b.source='online' AND b.imported=0 AND b.archived=0 AND b.status='confirmed'
    AND b.entitlements='[]' AND b.total>0 AND b.paid>0 AND b.payment IN ('deposit_paid','fully_paid')`).get(id);
  expectInput(b&&b.guests===previous,changed,409);
  // A restored expiry has an immutable unpaid checkout, never an authorised
  // original receipt. Later settlement doesn't change that agreement.
  expectInput(overrideDue(id)===undefined,unavailable,409);
  const details=JSON.parse(String(b.details)),summary=JSON.parse(String(b.summary));
  const decision=getInternalShowBookingDecision({status:String(b.performance),hasActiveBuyout:!!b.buyout});
  expectInput(decision.allowed&&!decision.requiresManagementApproval&&!b.buyout&&
    Date.parse(b.date+'T'+b.time+'+02:00')>Date.now()&&!requiresFullPayment(String(b.date),normalizeShowCustomPricing(JSON.parse(String(b.pricing))))&&
    details?.bookingOrigin==='customer_public'&&!isAuthoritativeCorporateBooking(details)&&
    details.paymentPolicy==='standard'&&details.publicPaymentPolicy===publicStandardPaymentPolicy&&
    details.gratuityPolicy==='pay-at-venue'&&summary?.kind==='booking'&&summary.fullOnly===false&&
    summary.date===b.date&&summary.time===b.time&&summary.venue===b.venue&&summary.showId===b.show_id&&
    Object.hasOwn(zones,String(b.zone))&&summary.section===zones[b.zone as Zone],unavailable,409);
  // No local role implies the release's named operational exception. Preserve
  // negotiated terms, previous allocations and redemption evidence for review.
  const prior=verifyAmendment(id);
  const retained=details.valueAllocation;
  expectInput((!retained||profile&&prior&&retained.policyApplied===true&&retained.version===1)&&
    (!details.operationalFinancialAgreement||profile&&prior)&&!details.promoRedemption&&
    !details.corporateRequestId&&!summary.promoCode&&!b.discount&&!summary.discount&&!b.gratuity,
    'This booking needs a review of its existing financial agreement.',409);
  const unit=Number(summary.price);
  const {barCredit,refundReview,forfeited,retired}=prior??{barCredit:0,refundReview:0,forfeited:0,retired:[]};
  const agreement=details.operationalFinancialAgreement;
  if(agreement&&!retained)expectInput(cents(agreement.ticketAmount)===unit*previous&&agreement.gratuityAmount===0&&
    agreement.discountAmount===0&&agreement.barTabAmount===0&&cents(agreement.otherAmount)===b.addons&&
    agreement.refundReviewAmount===0&&agreement.forfeitedAmount===0,unavailable,409);
  if(retained)expectInput(cents(retained.ticketAmount)===unit*previous&&retained.ticketGratuityAmount===0&&
    cents(retained.barTabAmount)===barCredit&&cents(retained.otherAmount)===b.addons&&
    cents(retained.refundReviewAmount)===refundReview&&cents(retained.forfeitedAmount)===forfeited&&
    retained.gratuityReviewAmount===0&&retained.gratuityForfeitedAmount===0&&
    cents(retained.totalRetainedValue)===b.total,unavailable,409);
  expectInput(Number.isSafeInteger(summary.price)&&unit>0&&details.pricingProvenance?.agreedPricePerPerson===unit/100&&
    details.pricingProvenance?.bookingFeeAmount===0&&details.pricingProvenance.depositPerPerson===standardDepositPerGuest&&
    Array.isArray(details.addons)&&cents(getBookingAddonTotal(details.addons))===b.addons&&summary.addons===b.addons&&
    summary.guests===previous&&summary.total===b.total&&b.subtotal===b.total&&unit*previous+summary.addons+barCredit+refundReview+forfeited===b.total&&
    [b.addons,b.gratuity,b.discount,b.total,b.paid,b.balance].every(n=>Number.isSafeInteger(n)&&Number(n)>=0),unavailable,409);
  verifyTicketBooking(String(b.ref),Number(b.show_id),pending);
  const receipts=readPayments([{id:String(id),amountPaid:Number(b.paid)/100}]);
  const events=store.prepare("SELECT actor,data FROM events WHERE target=? AND action='booking.created'").all(b.ref);
  const created=events.length===1?JSON.parse(String(events[0].data)):null;
  expectInput(created&&events[0].actor===b.actor&&created.receipt===Number(receipts[0].id)&&
    created.fee===summary.fee&&(prior||created.guests===previous&&created.paid===summary.payment&&
      summary.payment+summary.balance===b.total),unavailable,409);
  const tickets=store.prepare(`SELECT t.id,t.status,n.revision FROM tickets t JOIN guest_ticket_names n ON n.id=t.id
    WHERE t.booking_id=? AND t.status<>'cancelled' ORDER BY t.id`).all(id);
  expectInput(tickets.length===previous&&tickets.every(t=>t.status==='valid'),unavailable,409);
  const before:AmendmentSnapshot={guests:previous,total:Number(b.total),paid:Number(b.paid),balance:Number(b.balance),
    payment:String(b.payment),subtotal:Number(b.subtotal),discount:0,gratuity:0,addons:Number(b.addons),unit,zone:String(b.zone),
    ticketAmount:unit*previous,barCredit,forfeited,refundReview,live:tickets.map(t=>Number(t.id)),retired,
    terms:amendmentTerms(String(b.details),String(b.summary),String(b.actor),String(b.fingerprint))};
  return {b,details,summary,before,receipts,tickets};
}

type CapacityInput=Pick<AmendmentSnapshot,'guests'|'zone'>;
type LimitReview={pairs:number;limit:number;role:string};
export function checkStandardCapacity(show:number,before:CapacityInput,next:number){
  // Reinstatement callers have no authority to override the two-guest cap.
  return capacity(show,before,next).state;
}
function capacity(show:number,before:CapacityInput,next:number,actor?:Actor):{
  state?:ReturnType<typeof resolveZoneCapacityState>;override:LimitReview|null
}{
  if(next<before.guests&&next!==2)return {override:null};
  const active=activeClaim(Date.now());
  const rows=db().prepare(`SELECT guests,status,zone,entitlements FROM bookings b WHERE show_id=? AND archived=0
    AND status IN ('new','confirmed','pending_payment','checked_in')${active.sql}`).all(show,...active.args);
  const bookings:CapacityBooking[]=[];
  let pairs=0;
  for(const row of rows){
    const parts=JSON.parse(String(row.entitlements)),guests=Number(row.guests),status=String(row.status);
    expectInput(Array.isArray(parts)&&(parts.length||Object.hasOwn(zones,String(row.zone))),
      'Review the show’s seating in Floor Studio.',409);
    bookings.push({partySize:guests,status,zoneId:row.zone as Zone,zoneEntitlements:parts});
    if(isQualifyingTwoSeaterBooking({guestCount:guests,status}))pairs++;
  }
  let override:LimitReview|null=null;
  if(next===2&&pairs>=TWO_SEATER_BOOKING_LIMIT){
    expectInput(actor,'This show has reached its two-guest limit.',409);
    const staff=staffAuthority(actor);
    const venue=String(db().prepare('SELECT venue FROM shows WHERE id=?').get(show)?.venue);
    expectInput(staff&&staff.venues.some(v=>v===venue)&&canOverrideTwoSeaterLimit(staff.role),
      'You are not authorised to override the two-guest booking limit.',403);
    override={pairs,limit:TWO_SEATER_BOOKING_LIMIT,role:staff.role};
  }
  if(next<before.guests)return {override};
  const config=settings(),zone=getEnabledSeatingZones(config).find(z=>z.id===before.zone);
  expectInput(zone&&next<=getConfiguredVenueGuestCapacity(config),'Review seating capacity in Floor Studio.',409);
  const available=resolveZoneCapacityState({showId:String(show),zoneId:zone.id,bookings,tables:[],
    baseCapacity:getConfiguredZoneMaxSeats(config,zone)});
  expectInput(available.baseSellableRemaining>=next-before.guests,'There are not enough seats in this section.',409);
  return {state:available,override};
}

function price(src:ReturnType<typeof amendmentSource>,cmd:Command){
  const {b,details,before}=src;
  const {guests,previous,disposition}=cmd;
  let additional=0,released=0,applied=0;
  let allocation:ReturnType<typeof previewGuestReduction>=null;
  const after={...before,guests};
  if(guests>previous){
    // This policy was explicitly saved by the native public deposit journey.
    // Its agreed unit is the full ticket obligation, never the deposit or fee.
    const basis=resolveAddedGuestPricingBasis({bookingOrigin:details.bookingOrigin,
      metadata:{...details,paymentOption:'deposit',partySize:previous},serviceFeeAmount:before.gratuity/100,
      subtotalAmount:before.subtotal/100,totalAmount:before.total/100,amountPaid:before.paid/100,
      balanceOutstanding:before.balance/100,paymentStatus:before.payment});
    const extra=calculateAddedGuestFinancials({basis,currentGuestCount:previous,newGuestCount:guests,currentOutstanding:before.balance/100});
    expectInput(basis.paymentBasis==='full'&&basis.unitAmount===before.unit/100&&extra.additionalAmount&&
      cents(extra.additionalAmount)===before.unit*(guests-previous)&&extra.newOutstanding!==null,unavailable,409);
    additional=cents(extra.additionalAmount);
    after.ticketAmount+=additional;
    after.total+=additional;
    after.balance=cents(extra.newOutstanding);
  }else{
    expectInput((!before.addons||cmd.profile)&&details.addons.every((a:{quantity:number})=>a.quantity<=guests),
      'Review the existing add-ons before reducing the guest count.',409);
    const depositOnly=!before.addons&&before.balance>0&&before.paid===cents(standardDepositPerGuest)*previous;
    allocation=previewGuestReduction({bookingKind:'standard',performanceDate:String(b.date),performanceTime:String(b.time),
      guestCount:previous,ticketAmount:before.ticketAmount/100,gratuityAmount:0,barTabAmount:before.barCredit/100,otherAmount:before.addons/100,
      retainedAmounts:{forfeitedAmount:before.forfeited/100,refundReviewAmount:before.refundReview/100,
        gratuityReviewAmount:0,gratuityForfeitedAmount:0},
      // BookingReconciliationModal only waives a late penalty when the named
      // operator explicitly allocates eligible value to the bar or debt.
      ...(cmd.profile&&disposition!=='review-refund'?{operationalAuthority:true,
        operationalException:{waivePenalty:true,transferGratuity:disposition==='bar-credit'}}:{}),
      totalAmount:before.total/100,amountPaid:before.paid/100,depositOnly,blockedReason:null},guests,disposition);
    expectInput(allocation&&(disposition!=='bar-credit'||allocation.barCreditAmount>0),
      'Choose a valid allocation for the released payment.',409);
    after.total=cents(allocation.totalRetainedValue);
    after.balance=cents(allocation.newOutstanding);
    after.ticketAmount=cents(allocation.ticketAmount);
    after.forfeited=cents(allocation.forfeitedAmount);
    after.barCredit=cents(allocation.barTabAmount);
    after.refundReview=cents(allocation.refundReviewAmount);
    released=cents(allocation.releasedUnpaidAmount);
    applied=cents(allocation.outstandingBalanceAllocationAmount);
  }
  after.subtotal=after.total;
  after.payment=getReconciledPaymentStatus(after.total/100,after.paid/100);
  expectInput(after.total===after.ticketAmount+after.addons+after.barCredit+after.forfeited+after.refundReview&&
    after.ticketAmount===after.unit*guests&&after.total===after.paid+after.balance&&
    [after.total,after.balance,after.barCredit,after.forfeited,after.refundReview,applied,additional,released]
      .every(n=>Number.isSafeInteger(n)&&n>=0),unavailable,409);
  const preview={ref:cmd.ref,previous,guests,unit:before.unit,original:before.total,total:after.total,paid:after.paid,
    balance:after.balance,depositDue:depositStillDue(after),additional,released,applied,barCredit:after.barCredit,
    refundReview:after.refundReview,forfeited:after.forfeited,cutoffAt:allocation?.cutoffAt,fullRefundWindow:allocation?.fullRefundWindow};
  return {after,allocation,preview};
}

export type AmendmentPreview=ReturnType<typeof price>['preview']&{revision:string;twoSeaterOverride:LimitReview|null};

function apply(actor:string,cmd:Command,src:ReturnType<typeof amendmentSource>,proposal:ReturnType<typeof price>,fingerprint:string,limit:LimitReview|null){
  const {b,details,summary,before}=src;
  const {after,allocation}=proposal;
  const {request,ref,guests}=cmd;
  const store=db(),id=Number(b.id),show=Number(b.show_id);
  const next={...summary,guests,total:after.total,payment:after.paid,balance:after.balance};
  const carried=details.valueAllocation;
  const revised={...details,guestAmendment:request};
  if(carried)revised.valueAllocationHistory=[...(details.valueAllocationHistory??[]),carried];
  if(allocation||carried)revised.valueAllocation={...(allocation??carried),policyApplied:true,guestCount:guests,
    ticketAmount:after.ticketAmount/100,totalRetainedValue:after.total/100,newOutstanding:after.balance/100,
    paymentMethod:'unknown',recordedAt:new Date().toISOString(),recordedByStaffId:cmd.profile??actor};
  if(details.operationalFinancialAgreement&&!revised.valueAllocation)
    revised.operationalFinancialAgreement={...details.operationalFinancialAgreement,ticketAmount:after.ticketAmount/100};
  const saved=JSON.stringify(revised),order=JSON.stringify(next);
  after.terms=amendmentTerms(saved,order,String(b.actor),String(b.fingerprint));
  const updated=store.prepare(`UPDATE bookings SET guests=?,total=?,balance=?,payment=?,subtotal=?,details=?
    WHERE id=? AND ref=? AND guests=? AND status='confirmed' AND archived=0 AND paid=?`)
    .run(guests,after.total,after.balance,after.payment,after.subtotal,saved,id,ref,before.guests,before.paid);
  const projection=store.prepare('UPDATE guest_orders SET summary=? WHERE booking_id=? AND ref=? AND summary=?')
    .run(order,id,ref,b.summary);
  expectInput(updated.changes===1&&projection.changes===1,changed,409);
  after.live=before.live.slice(0,guests);
  const retiredNow=before.live.slice(guests);
  after.retired=before.retired.concat(retiredNow).sort((a,b)=>a-b);
  for(const ticket of retiredNow){
    const result=store.prepare("UPDATE tickets SET status='cancelled' WHERE id=? AND booking_id=? AND status='valid'").run(ticket,id);
    expectInput(result.changes===1,changed,409);
  }
  if(guests>before.guests){
    requireTicketStorage();
    const issue=store.prepare("INSERT INTO tickets(booking_id,status) VALUES(?,'valid')");
    const name=store.prepare("INSERT INTO guest_ticket_names(id,name) VALUES(?,'')");
    while(after.live.length<guests){
      const ticket=Number(issue.run(id).lastInsertRowid);
      name.run(ticket);
      issueAdmissionTicket(ticket,show);
      after.live.push(ticket);
    }
  }
  // A later receipt can make the live account differ from the prior order
  // projection. Retain both in the immutable amendment history before replacing it.
  const approval=limit?{...limit,reason:cmd.override||'Authorised Box Office guest selection.',generated:!cmd.override}:undefined;
  const initial=JSON.stringify({...before,reason:cmd.reason,profile:cmd.profile,twoSeaterOverride:approval,priorOrder:{show:summary.showId,guests:summary.guests,total:summary.total,
    payment:summary.payment,fee:summary.fee,balance:summary.balance}}),result=JSON.stringify(after);
  const proof=digest([id,actor,request,fingerprint,initial,result]);
  // Approval and use share this write lock. There is no reusable grant.
  if(approval)audit(actor,'booking.two-seater-limit-override',ref,{request,show,booking:id,role:approval.role,reason:approval.reason,generated:approval.generated,profile:cmd.profile,
    before:{pairs:approval.pairs,limit:approval.limit},after:{pairs:approval.pairs+1,limit:approval.limit,guests}});
  audit(actor,'booking.guests-amended',ref,{request,proof,show,zone:b.zone,reason:cmd.reason,profile:cmd.profile,twoSeaterOverride:approval,
    before:{guests:before.guests,total:before.total,paid:before.paid,balance:before.balance,payment:before.payment},
    after:{guests,total:after.total,paid:after.paid,balance:after.balance,payment:after.payment},
    disposition:cmd.disposition,operationalException:allocation?.operationalException,retired:retiredNow,issued:after.live.slice(before.guests),
    additional:proposal.preview.additional,released:proposal.preview.released,applied:proposal.preview.applied,
    barCredit:after.barCredit,forfeited:after.forfeited,refundReview:after.refundReview});
  store.prepare(`INSERT INTO booking_amendments(booking_id,request,fingerprint,actor,event,before_state,after_state)
    VALUES(?,?,?,?,last_insert_rowid(),?,?)`).run(id,request,fingerprint,actor,initial,result);
  verifyTicketBooking(ref,show,pending);
}

export function amendGuests(access:Access,input:unknown){
  const profile=operationalProfile(access.user);
  if(!profile)assertStaff(access.user,'bookings:reconcile');
  const cmd=parse(input,profile),store=db();
  const {user}=access,{ref,guests,holder,request}=cmd;
  const check=cmd.save?access.checkFresh:access.check;
  let id:number|undefined;
  const guard=()=>{
    check();
    assertStaffAvailable(user);
    if(profile){
      const venue=store.prepare('SELECT s.venue FROM bookings b JOIN shows s ON s.id=b.show_id WHERE b.ref=?').get(ref)?.venue;
      expectInput(operationalProfile(user,String(venue))===profile,'Booking authority changed.',403);
    }else assertCollection(user,ref);
    if(id!==undefined)assertBookingEditor(user,ref,id,holder);
  };
  check();
  installFloor();
  return atomic(()=>{
    const match=store.prepare("SELECT id FROM bookings WHERE ref=? AND imported=0 AND archived=0 AND source='online'").get(ref);
    expectInput(match&&store.prepare("SELECT 1 FROM sqlite_schema WHERE name='guest_orders'").get(),unavailable,404);
    id=Number(match.id);
    assertBookingEditor(user,ref,id,holder);
    const fingerprint=digest([user.id,ref,cmd.previous,guests,cmd.disposition,cmd.revision,holder.editor,cmd.reason,cmd.override,...(profile?[profile]:[])]);
    if(cmd.save&&hasAmendments()){
      const prior=store.prepare('SELECT booking_id,fingerprint FROM booking_amendments WHERE request=?').get(request);
      if(prior){
        expectInput(prior.booking_id===id&&prior.fingerprint===fingerprint,changed,409);
        return {ref,guests,replay:true};
      }
    }
    const src=amendmentSource(id,cmd.previous,profile);
    const {override}=capacity(Number(src.b.show_id),src.before,guests,user);
    const proposal=price(src,cmd);
    const claims=store.prepare('SELECT id,show_id,code,capacity,status,zone FROM tables WHERE booking_id=? ORDER BY id').all(id);
    const revision=digest([user.id,holder.editor,src.b,src.receipts,src.tickets,claims,proposal,override,...(profile?[profile]:[])]);
    if(!cmd.save){
      resizePartyInTransaction(user,ref,guests);
      return {...proposal.preview,revision,twoSeaterOverride:override};
    }
    expectInput(revision===cmd.revision,changed,409);
    if(override)expectInput(profile||cmd.override,'Enter the authorised two-guest override reason.');
    else expectInput(!cmd.override,'This change does not need a two-guest override.');
    installAmendments();
    resizePartyInTransaction(user,ref,guests,()=>apply(user.id,cmd,src,proposal,fingerprint,override));
    return {ref,guests,replay:false};
  },guard);
}
