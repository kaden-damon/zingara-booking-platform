import {verifyCorporateSettlement,exists} from './corporate-proof';
import {directCancellationClaims,staffSaleClaims} from './floor-contract';
import {verifyStaffSale} from './staff-sale-proof';
import {assertStaff,operationalProfile} from './staff';
import {assertStaffAvailable} from './maintenance';
import {assertBookingEditor} from './booking-locks';
import {installCycles,lastCancellation} from './cancellation-history';
import {reductionReviews,refundEvidence} from './refund-review';
import {createHash} from 'node:crypto';
import {resolveBookingCancellationPolicy,type BookingCancellationPolicy} from '@/lib/bookingManagementPolicy';
import {normalizePhoneForComparison} from '@/lib/phone';
import {expectInput,owner,RequestError,type Access} from './access';
import {verifyTicketBooking} from './admission';
import {overrideDue} from './expired-order';
import {readPayments} from './calendar-financial';
import {atomic,audit,db} from './db';
import {moveOwnPartyInTransaction,releaseDirectOnCancellation} from './floor-store';
import {managementSource,manageable,verifyCustomer,transferBooking,transferOptions} from './register-transfer';
import type {Actor} from './common';

const digest=(input:unknown)=>createHash('sha256').update(JSON.stringify(input)).digest('hex');
const changed='This booking changed after the preview. Refresh and review it again.';
const key=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function storage(){
  db().exec(`CREATE TABLE IF NOT EXISTS cancellations(
      booking_id INTEGER PRIMARY KEY REFERENCES bookings,actor TEXT NOT NULL,origin TEXT NOT NULL,reason TEXT NOT NULL,
      request TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL,policy TEXT NOT NULL CHECK(json_valid(policy)),
      created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS cancellation_reviews(
      id INTEGER PRIMARY KEY,booking_id INTEGER NOT NULL REFERENCES cancellations,actor TEXT NOT NULL,
      note TEXT NOT NULL,request TEXT NOT NULL UNIQUE,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS review_by_booking ON cancellation_reviews(booking_id,id);
    CREATE TRIGGER IF NOT EXISTS cancel_keep BEFORE DELETE ON cancellations BEGIN SELECT RAISE(ABORT,'Cancellation retained'); END;
    CREATE TRIGGER IF NOT EXISTS cancel_fixed BEFORE UPDATE ON cancellations BEGIN SELECT RAISE(ABORT,'Cancellation immutable'); END;
    CREATE TRIGGER IF NOT EXISTS review_keep BEFORE DELETE ON cancellation_reviews BEGIN SELECT RAISE(ABORT,'Review retained'); END;
    CREATE TRIGGER IF NOT EXISTS review_fixed BEFORE UPDATE ON cancellation_reviews BEGIN SELECT RAISE(ABORT,'Review immutable'); END;`);
}
function counters(){
  const now=Date.now(),store=db();
  store.exec('CREATE TABLE IF NOT EXISTS management_limits(scope TEXT PRIMARY KEY,attempts INTEGER NOT NULL,until INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS management_expiry ON management_limits(until)');
  store.prepare('DELETE FROM management_limits WHERE until<=?').run(now);
  const count=store.prepare(`INSERT INTO management_limits VALUES(?,1,?) ON CONFLICT(scope)
    DO UPDATE SET attempts=attempts+1 RETURNING attempts`);
  return (scope:string[],max:number)=>Number(count.get(digest(scope),now+300000)?.attempts)<=max;
}
function limit(access:Access,ref:string){
  const allowed=atomic(()=>counters()([access.user.id,ref],10),access.check);
  expectInput(allowed,'Too many attempts. Try again in five minutes.',429);
}

const missing="We couldn't locate a booking matching those details.";
export function findBooking(access:Access,body:Record<string,unknown>){
  const raw=typeof body.bookingReference==='string'?body.bookingReference.trim():'';
  const ref=raw.toUpperCase(),actor=access.user.id;
  const {location,verificationType}=body;
  // Keep successful and failed attempts in the same windows. The authenticated
  // account replaces the release IP key. Verification method and venue never
  // reset a counter, and no contact details enter the throttle or audit.
  const result=atomic(()=>{
    const allow=counters();
    if(!allow(['find-account',actor],30)||!allow(['find-reference',actor,ref],8))return 'limited';
    if(body.action!=='find'||!/^ZNG-[A-Z0-9]{6}$/i.test(raw)||
      (location!=null&&location!=='cape-town'&&location!=='johannesburg')||
      (verificationType!=='email'&&verificationType!=='mobile'))return 'missing';
    const field=verificationType==='email'?'emailAddress':'mobileNumber';
    const value=body[field];
    if(typeof value!=='string'||value.length>320||!value.trim()||
      Object.keys(body).some(k=>!['action','bookingReference','verificationType','location',field].includes(k)))return 'missing';
    const store=db();
    if(!store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='guest_orders'").get())return 'missing';
    const row=store.prepare(`SELECT b.id,b.show_id,b.details,b.paid,b.guests,
        EXISTS(SELECT 1 FROM events e WHERE e.target=b.ref AND e.action='booking.created' AND e.actor=o.actor) issued
      FROM guest_orders o
      JOIN bookings b ON b.id=o.booking_id AND b.ref=o.ref JOIN shows s ON s.id=b.show_id
      WHERE o.actor=? AND o.ref=? AND o.enquiry IS NULL AND b.imported=0 AND b.archived=0 AND b.source='online'
        AND b.status IN ('confirmed','checked_in') AND b.payment IN ('deposit_paid','fully_paid')
        AND (? IS NULL OR s.venue=?) AND json_valid(b.details) AND json_valid(o.summary)`)
      .get(actor,ref,location??null,location??null);
    if(!row)return 'missing';
    // Native staff edits update this booking's customer, independently of the
    // original request, ticket holder aliases and any other booking.
    const contact=JSON.parse(String(row.details))?.customer;
    const saved=verificationType==='email'?contact?.email:contact?.phone;
    if(typeof saved!=='string')return 'missing';
    const normalize=verificationType==='email'?(v:string)=>v.trim().toLowerCase():normalizePhoneForComparison;
    const entered=normalize(value);
    if(!entered||entered!==normalize(saved))return 'missing';
    try{
      const due=overrideDue(Number(row.id));
      if(due!==undefined){
        if(row.issued||due!==0)return 'missing';
        // An expired checkout never becomes a paid creation event. Only the
        // later receipt and its one issuance at the then-current show count.
        const issues=store.prepare(`SELECT json_extract(e.data,'$.receipt') receipt,
          json_extract(e.data,'$.guests') guests,json_extract(e.data,'$.show') performance,
          coalesce((SELECT json_extract(m.data,'$.before.show') FROM events m WHERE m.target=e.target
            AND m.action='booking.show-transfer' AND m.id>e.id ORDER BY m.id LIMIT 1),?) expected
          FROM checkout_reinstatements x JOIN events e ON e.id>x.event AND e.target=? AND e.action='booking.tickets-restored'
          WHERE x.booking_id=? LIMIT 2`).all(row.show_id,ref,row.id);
        if(issues.length!==1||issues[0].guests!==row.guests||issues[0].performance!==issues[0].expected)return 'missing';
        const receipts=readPayments([{id:String(row.id),amountPaid:Number(row.paid)/100}]);
        if(!receipts.some(item=>Number(item.id)===issues[0].receipt))return 'missing';
      }else if(!row.issued)return 'missing';
      verifyTicketBooking(ref,Number(row.show_id));
    }
    catch(error){
      if(error instanceof RequestError||error instanceof SyntaxError)return 'missing';
      throw error;
    }
    return 'matched';
  },access.check);
  // Commit a failed attempt before returning its generic response.
  expectInput(result!=='limited','Too many requests. Please wait a moment and try again.',429);
  expectInput(result==='matched',missing,404);
  return {ref};
}
function cancellationSource(ref:string,guest:boolean){
  // Staff-created paid parties have a different order principal and an
  // explicit zone agreement. They cannot inherit public transfer privileges.
  const store=db();
  const direct=!guest&&store.prepare(`SELECT b.*,s.date,s.time,s.venue,s.status performance,s.buyout,
      (SELECT max(id) FROM events WHERE target=b.ref) event
    FROM bookings b JOIN shows s ON s.id=b.show_id WHERE b.ref=? AND b.source='corporate-direct'
      AND b.imported=0 AND b.archived=0`).get(ref);
  if(direct){
    const id=Number(direct.id),show=Number(direct.show_id);
    const {b,state,owned}=directCancellationClaims(show,id);
    const tickets=store.prepare('SELECT id,status FROM tickets WHERE booking_id=? ORDER BY id').all(id)
      .filter(t=>!state.attendanceRetired?.includes(Number(t.id)));
    expectInput(!state.buyout&&!b.buyout&&!state.released&&!JSON.parse(b.origin).corporatePaymentExpiredAt&&
      ['confirmed','pending_payment'].includes(b.status)&&!['archived','venue_closure'].includes(String(direct.performance))&&
      tickets.length===(b.balance&&!state.issuedTickets?0:b.guests)&&tickets.every(t=>t.status==='valid')&&
      !(exists('admissions')&&store.prepare('SELECT 1 FROM admissions WHERE booking_id=?').get(id))&&
      !(exists('legacy_booking_payment_evidence')&&store.prepare('SELECT 1 FROM legacy_booking_payment_evidence WHERE booking_id=?').get(id)),
      'Review the Corporate agreement, receipts and ticket history before cancellation.',409);
    if(!b.balance)verifyTicketBooking(ref,show);
    return {b:direct,revision:digest([direct,b.proof,owned,tickets]),staffSale:false,corporate:b.proof,issued:tickets.length};
  }
  const staff=!guest&&store.prepare(`SELECT b.*,s.date,s.time,s.venue,s.status performance,
      (SELECT max(id) FROM events WHERE target=b.ref) event
    FROM bookings b JOIN shows s ON s.id=b.show_id WHERE b.ref=? AND b.source='admin'
      AND b.payment IN ('deposit_paid','fully_paid') AND b.imported=0 AND b.archived=0`).get(ref);
  if(staff){
    const id=Number(staff.id),show=Number(staff.show_id);
    expectInput(staff.status==='confirmed'&&!['archived','venue_closure'].includes(String(staff.performance))&&
      !store.prepare("SELECT 1 FROM tickets WHERE booking_id=? AND status<>'valid'").get(id),changed,409);
    const {proof,owned}=staffSaleClaims(show,id);
    verifyTicketBooking(ref,show);
    return {b:staff,revision:digest([staff,proof.version,owned]),staffSale:true,corporate:null};
  }
  const source=managementSource(ref);
  if(guest)manageable(source);
  return {b:source.b,revision:source.revision,staffSale:false,corporate:null};
}

function preview(ref:string,guest:boolean){
  const source=cancellationSource(ref,guest);
  const {b}=source;
  const details=JSON.parse(String(b.details));
  expectInput(!details.valueAllocation&&(source.corporate||
    details.bookingOrigin===(source.staffSale?'admin_staff':'customer_public')&&!details.corporateRequestId),
    "Please contact Guest Services to review your booking's agreed cancellation terms.",409);
  const receipts=db().prepare('SELECT id,status,amount,fee FROM receipts WHERE booking_id=? ORDER BY id').all(b.id);
  const unit=details.pricingProvenance?.depositPerPerson;
  const percent=details.depositPercentage;
  const depositAmount=Number.isFinite(unit)&&unit>=0?Math.round(unit*Number(b.guests)*100)/100:
    Number.isFinite(percent)&&percent>=0&&percent<=100?Math.round(Number(b.total)*percent/100)/100:null;
  // Isolated receipts have no authenticated provider ID. No provider refund can be inferred.
  const policy=resolveBookingCancellationPolicy({
    bookingKind:source.corporate?'corporate':'standard',depositAmount:source.corporate?null:depositAmount,
    bookingFeeAmount:details.pricingProvenance?.bookingFeeAmount??0,
    now:new Date(),performanceDate:String(b.date),performanceTime:String(b.time),totalAmount:Number(b.total)/100,refunds:[],
    payments:receipts.map(r=>({id:String(r.id),method:null,paymentStatus:String(r.status),
      amount:Number(r.amount)/100,transactionFeeAmount:Number(r.fee)/100}))
  });
  expectInput(!policy.automaticRefundEligible&&Math.round(policy.paidAmount*100)===b.paid,changed,409);
  // A price correction cannot allocate a genuine excess to either outcome.
  // Keep gross receipt evidence and apply cancellation only to the agreement.
  const excess=Math.max(0,Number(b.paid)-Number(b.total));
  if(excess){
    const available=Number(b.total);
    const forfeited=Math.min(available,Math.round(policy.forfeitedAmount*100));
    Object.assign(policy,{unallocatedAmount:excess/100,forfeitedAmount:forfeited/100,
      refundableAmount:(available-forfeited)/100,manualRefundRequired:true,refundState:'manual-refund-required'});
  }
  return {revision:digest([source.revision,receipts,guest,policy]),policy};
}

function manageAtVenue(actor:Actor,ref:string){
  assertStaff(actor,'bookings:manage');
  assertStaffAvailable(actor);
  const booking=db().prepare(`SELECT s.venue FROM bookings b JOIN shows s ON b.show_id=s.id
    WHERE b.ref=? AND b.imported=0 AND (b.source IN ('online','corporate-direct') OR (b.source='admin' AND b.payment IN ('deposit_paid','fully_paid')))`).get(ref);
  if(actor.role!=='owner')assertStaff(actor,'bookings:manage',String(booking?.venue??''));
}
function cancel(access:Access,ref:string,body:Record<string,unknown>,guest:boolean,mobile:string){
  const {revision,request}=body;
  const supplied=typeof body.reason==='string'?body.reason.trim():'';
  expectInput(typeof revision==='string'&&typeof request==='string'&&key.test(request),changed,409);
  const origin=guest?'guest-self-service':'staff';
  return atomic(()=>{
    storage();
    if(guest)verifyCustomer(access.user,ref,mobile);
    else manageAtVenue(access.user,ref);
    // The scope check above and current profile binding are both required.
    const reason=supplied||(!guest&&operationalProfile(access.user)?'Authorised Box Office booking cancellation.':'');
    expectInput(reason.length>=3&&reason.length<=255&&!reason.includes(String.fromCharCode(0)),'Please provide a cancellation reason.');
    const fingerprint=digest([origin,access.user.id,ref,reason,revision]);
    installCycles();
    const prior=db().prepare('SELECT fingerprint FROM cancellations WHERE request=? UNION ALL SELECT fingerprint FROM subsequent_cancellations WHERE request=?').get(request,request);
    if(prior){
      expectInput(prior.fingerprint===fingerprint,changed,409);
      return {ref,replay:true};
    }
    const state=preview(ref,guest);
    expectInput(state.revision===revision,changed,409);
    const {policy}=state;
    const {b,staffSale,corporate,issued}=cancellationSource(ref,guest);
    if(!guest)assertBookingEditor(access.user,ref,Number(b.id));
    const withdraw=()=>{
      const before=corporate?b.status:'confirmed';
      const cancelled=db().prepare("UPDATE bookings SET status='cancelled' WHERE id=? AND status=?").run(b.id,before);
      const tickets=db().prepare("UPDATE tickets SET status='cancelled' WHERE booking_id=? AND status='valid'").run(b.id);
      expectInput(cancelled.changes===1&&tickets.changes===(corporate?issued:b.guests),changed,409);
      if(corporate&&exists('balance_links'))
        db().prepare("UPDATE balance_links SET status='revoked' WHERE booking=? AND status='active'").run(b.id);
      const priorCycle=db().prepare('SELECT id FROM reinstatements WHERE booking_id=? ORDER BY id DESC LIMIT 1').get(b.id);
      const values=[b.id,access.user.id,origin,reason,request,fingerprint,JSON.stringify(policy)];
      if(priorCycle)db().prepare(`INSERT INTO subsequent_cancellations(booking_id,actor,origin,reason,request,fingerprint,policy,reinstatement)
        VALUES(?,?,?,?,?,?,?,?)`).run(...values,priorCycle.id);
      else db().prepare(`INSERT INTO cancellations(booking_id,actor,origin,reason,request,fingerprint,policy)
        VALUES(?,?,?,?,?,?,?)`).run(...values);
      // A Direct booking has no verified guest mailbox. Keep the notice held
      // on the cancellation event without giving the contact account access.
      if(!corporate&&(!staffSale||JSON.parse(String(b.details)).customer?.email))
        db().prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'cancellation-refund',?)")
        .run(b.id,JSON.stringify({ref,show:b.show_id}));
      audit(access.user.id,'booking.cancel',ref,{origin,show:b.show_id,tickets:tickets.changes,
        before:b.status,after:'cancelled',refundState:policy.refundState,
        ...(corporate?{contractProof:corporate,policyProof:digest(policy),notice:'held-no-verified-recipient'}:{}),
        ...(Number(b.paid)>Number(b.total)?{unallocated:Number(b.paid)-Number(b.total)}:{}),
        refundable:Math.round(policy.refundableAmount*100),forfeited:Math.round(policy.forfeitedAmount*100)});
    };
    if(corporate){
      releaseDirectOnCancellation(access.user,Number(b.show_id),Number(b.id),withdraw);
      expectInput(verifyCorporateSettlement(Number(b.id))==='cancelled',changed,409);
    }else moveOwnPartyInTransaction(access.user,ref,null,withdraw,!guest);
    if(staffSale)verifyStaffSale(Number(b.id),true);
    return {ref,replay:false};
  },guest?access.check:()=>{access.checkFresh();manageAtVenue(access.user,ref)});
}

export function manageBooking(access:Access,body:Record<string,unknown>,staff=false){
  const {action,ref}=body;
  if(staff&&action!=='cancel'&&action!=='cancellation-preview')owner(access.user);
  expectInput(typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref),'Booking unavailable.',404);
  const mobile=typeof body.mobile==='string'?body.mobile.trim():'';
  if(!staff){
    limit(access,ref);
    verifyCustomer(access.user,ref,mobile);
  }else{
    access.checkFresh();
    if(action==='cancel'||action==='cancellation-preview')manageAtVenue(access.user,ref);
  }
  if(action==='cancellation-preview')return {...preview(ref,!staff),...(staff&&operationalProfile(access.user)?{directSave:true}:{})};
  if(action==='cancel')return cancel(access,ref,body,!staff,mobile);
  if(!staff&&action==='move-options'){
    const {shows,revision}=transferOptions(access.user,ref,mobile);
    return {shows,revision};
  }
  if(!staff&&action==='move-confirm'){
    const {revision,signature,destination,request}=body;
    const {show,replay}=transferBooking(access,{ref,revision,signature,destination,request},mobile);
    return {show,replay};
  }
  if(staff&&action==='refund-evidence')return atomic(()=>refundEvidence(access,ref),access.checkFresh);
  if(staff&&(action==='review'||action==='review-reduction')){
    const {request,version}=body;
    const note=typeof body.note==='string'?body.note.trim():'';
    expectInput(note.length>=3&&note.length<=500&&typeof request==='string'&&key.test(request),'Enter a review note.');
    return atomic(()=>{
      storage();
      const reduction=action==='review-reduction';
      const found=reduction?reductionReviews(access.user,ref)[0]:cancellations(access.user,ref)[0];
      expectInput(found&&('policy' in found?found.policy.manualRefundRequired:found.amount>0),'No pending review.',409);
      if(reduction)db().exec(`CREATE TABLE IF NOT EXISTS reduction_reviews(
        id INTEGER PRIMARY KEY,booking_id INTEGER NOT NULL REFERENCES bookings,amendment INTEGER NOT NULL REFERENCES booking_amendments,
        actor TEXT NOT NULL,note TEXT NOT NULL,request TEXT NOT NULL UNIQUE,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        CREATE INDEX IF NOT EXISTS reduction_notes ON reduction_reviews(amendment);
        CREATE TRIGGER IF NOT EXISTS reduction_keep BEFORE DELETE ON reduction_reviews BEGIN SELECT RAISE(ABORT,'Review retained'); END;
        CREATE TRIGGER IF NOT EXISTS reduction_fixed BEFORE UPDATE ON reduction_reviews BEGIN SELECT RAISE(ABORT,'Review immutable'); END;`);
      if(!reduction&&db().prepare("SELECT 1 FROM bookings WHERE id=? AND source='corporate-direct'").get(found.id))
        expectInput(verifyCorporateSettlement(found.id)==='cancelled',changed,409);
      const table=reduction?'reduction_reviews':'cancellation_reviews';
      const existing=db().prepare('SELECT * FROM '+table+' WHERE request=?').get(request);
      if(existing){
        expectInput(existing.actor===access.user.id&&existing.note===note&&existing.booking_id===found.id&&
          (!('amendment' in found)||existing.amendment===found.amendment),changed,409);
        return {replay:true};
      }
      expectInput(found.version===version,'Review changed. Refresh and try again.',409);
      const evidence=refundEvidence(access,ref);
      if('amendment' in found)db().prepare('INSERT INTO reduction_reviews(booking_id,amendment,actor,note,request) VALUES(?,?,?,?,?)')
        .run(found.id,found.amendment,access.user.id,note,request);
      else db().prepare('INSERT INTO cancellation_reviews(booking_id,actor,note,request) VALUES(?,?,?,?)').run(found.id,access.user.id,note,request);
      audit(access.user.id,'booking.refund-reviewed',ref,{version:version+1,reduction,...evidence});
      return {replay:false};
    },access.checkFresh);
  }
  expectInput(false,'Unsupported booking action.');
}
export function cancellations(user:Actor,ref?:string){
  owner(user);
  storage();
  return db().prepare(`SELECT b.id,b.ref,c.created,c.reason,c.origin,c.policy,
    (SELECT count(*) FROM cancellation_reviews n WHERE n.booking_id=b.id) notes,
    (SELECT count(*) FROM events e WHERE e.target=b.ref AND e.action='booking.reinstated') cycles
    FROM ${lastCancellation()} c JOIN bookings b ON b.id=c.booking_id WHERE b.status='cancelled' AND `+
    (ref?'b.ref=?':"json_extract(c.policy,'$.manualRefundRequired')=1")+' ORDER BY c.created DESC,b.id DESC')
    .all(...(ref?[ref]:[])).map(c=>({id:Number(c.id),ref:String(c.ref),created:String(c.created),reason:String(c.reason),
      origin:String(c.origin),policy:JSON.parse(String(c.policy)) as BookingCancellationPolicy,version:Number(c.notes)+Number(c.cycles),count:Number(c.notes),
      notes:ref?db().prepare('SELECT actor,note,created FROM cancellation_reviews WHERE booking_id=? ORDER BY id DESC').all(c.id):[]}));
}
