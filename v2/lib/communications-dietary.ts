import {amendmentDigest as hash,hasAmendments} from './amend-proof';
import {getDietaryAddonSummary} from '@/lib/bookingAddons';
import {getRestrictedDietaryQuantities} from '@/lib/dietaryAddonOrdering';
import type {BookingAddon} from '@/lib/zingaraDemo';
import {expectInput,RequestError} from './access';
import {verifyCorporateBooking} from './corporate-proof';
import {verifyStaffSale} from './staff-sale-proof';
import type {Actor,Venue} from './common';
import {installOperationalNotices} from './communications-notice-storage';
import {audit,db} from './db';
import {requireGrantOwner} from './scam-access';

// Release dietaryOrderNotification resolves this one staff_profiles.id and
// requires both active status and a verified address. No local login, owner,
// name, email string or role constitutes that identity. No recipient fallback.
const staffProfile='3ac09b59-fc3f-4c6d-9bb3-8dd47a077188';
const topic='dietary-order';
type Order={ref:string;name:string;company:string;venue:Venue;date:string;time:string;addons:BookingAddon[];dietary:string};
const available=()=>db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='staff_operational_notices'").get();
export function dietaryContent(order:Order,previous:BookingAddon[]=[]){
  const current=getRestrictedDietaryQuantities(order.addons),before=getRestrictedDietaryQuantities(previous);
  const halaal=current['dietary-strictly-halaal'],kosher=current['dietary-kosher'];
  const addedHalaal=Math.max(0,halaal-before['dietary-strictly-halaal']),addedKosher=Math.max(0,kosher-before['dietary-kosher']);
  if(!addedHalaal&&!addedKosher)return null;
  const changes=[addedHalaal?`Strictly Halaal +${addedHalaal}`:null,addedKosher?`Kosher +${addedKosher}`:null].filter(Boolean);
  const meals=order.dietary.trim()||getDietaryAddonSummary(order.addons);
  const subject=`Zingara | Dietary Order — ${order.ref}`;
  // The source's fallback name is for copy preview only.
  const message=['Hi Fatima,','','A confirmed booking includes a dietary meal order.',`Booking: ${order.ref}`,
    `Customer: ${order.name||'Customer not recorded'}`,order.company?`Company: ${order.company}`:null,
    `Venue: ${order.venue}`,`Show: ${order.date} at ${order.time.slice(0,5)}`,
    meals?`All dietary meals: ${meals}`:null,halaal?`Strictly Halaal: ${halaal}`:null,kosher?`Kosher: ${kosher}`:null,
    `Confirmed change: ${changes.join(', ')}`].filter(Boolean).join('\n');
  return {subject,message};
}

// booking.addons-updated is the isolated equivalent of the release's
// updated_at confirmation key. Re-read both sides of the immutable amendment,
// including on staff preview and recovery. Never rely on an editor-supplied delta.
function latestChange(booking:number){
  if(!hasAmendments())return;
  return db().prepare(`SELECT a.event,a.actor,a.request,a.fingerprint,a.before_state,a.after_state,
      e.target,e.actor recorded_by,e.data
    FROM booking_amendments a JOIN events e ON e.id=a.event
    WHERE a.booking_id=? AND e.action='booking.addons-updated' ORDER BY a.id DESC LIMIT 1`).get(booking);
}

// A request or a customer's dietary notes alone must never become an order.
function current(booking:number,change?:number,previous?:BookingAddon[]){
  const row=db().prepare(`SELECT b.ref,b.show_id,b.customer_id,b.details,b.source,c.name,s.venue,s.date,s.time
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN customers c ON c.id=b.customer_id
    WHERE b.id=? AND b.imported=0 AND b.archived=0 AND b.status IN ('confirmed','checked_in')
      AND b.payment IN ('deposit_paid','fully_paid') AND b.source IN ('online','corporate-direct','admin')
      AND s.status NOT IN ('archived','cancelled','venue_closure')
      AND json_array_length(b.details,'$.addons')>0`).get(booking);
  if(!row)return;
  const details=JSON.parse(String(row.details));
  if(row.source!=='admin'&&Object.hasOwn(details,'staffSale'))return;
  if(row.source==='admin'){
    if(change!==undefined||!details.staffSale||details.bookingOrigin!=='admin_staff')return;
    try{
      const sale=verifyStaffSale(booking);
      if(sale.show!==row.show_id||sale.venue!==row.venue||sale.ref!==row.ref)return;
    }catch(error){
      if(error instanceof RequestError)return;
      throw error;
    }
  }
  if(row.source==='corporate-direct'&&details.corporatePaymentBasis==='online'){
    try{verifyCorporateBooking(booking)}catch(error){
      if(error instanceof RequestError)return;
      throw error;
    }
  }
  const order:Order={ref:String(row.ref),venue:row.venue as Venue,date:String(row.date),time:String(row.time),
    addons:details.addons,name:String(details.customer?.name||row.name||''),
    company:row.source==='admin'?'':String(details.companyName||''),
    dietary:row.source!=='admin'&&typeof details.dietaryRequirements==='string'?details.dietaryRequirements:''};
  const latest=row.source==='online'?latestChange(booking):undefined;
  if(change===undefined&&latest)return;
  let before:BookingAddon[]=[];
  if(change!==undefined){
    if(!latest||latest.event!==change||latest.actor!==latest.recorded_by||latest.target!==order.ref)return;
    const data=JSON.parse(String(latest.data));
    if(data.atVenue!==order.venue||data.show!==row.show_id||data.request!==latest.request||
      data.proof!==hash([booking,latest.actor,latest.request,latest.fingerprint,latest.before_state,latest.after_state]))return;
    before=JSON.parse(String(latest.before_state)).items;
    const after=JSON.parse(String(latest.after_state)).items;
    if(!Array.isArray(before)||!Array.isArray(after)||hash(after)!==hash(order.addons)||
      (previous!==undefined&&hash(before)!==hash(previous)))return;
  }
  const body=dietaryContent(order,before);
  if(!body)return;
  let evidence=db().prepare(`SELECT e.id,json_extract(e.data,'$.atVenue') venue,json_extract(e.data,'$.show') show
    FROM events e JOIN receipts r ON r.id=json_extract(e.data,'$.receipt') AND r.booking_id=?
    WHERE e.target=? AND r.status IN ('deposit_paid','fully_paid')
      AND ((?='online' AND e.action IN ('booking.created','booking.tickets-restored'))
        OR (?='admin' AND e.action='booking.created')
        OR (?='online' AND e.action='booking.created' AND json_extract(e.data,'$.method') IN ('isolated','platform'))
        OR (?='corporate-direct' AND e.action='booking.settled' AND json_extract(e.data,'$.after.status')='confirmed'
          AND json_extract(e.data,'$.after.balance')=0 AND r.status='fully_paid'))
      ORDER BY e.id LIMIT 1`).get(booking,order.ref,row.source,row.source,row.source==='corporate-direct'?details.corporatePaymentBasis??null:null,row.source);
  // An amended obligation can be covered by earlier, still partial receipts.
  // Require the exact signed revision that cleared the outstanding amount.
  if(!evidence&&row.source==='corporate-direct'&&(details.operationalFinancialAgreement||details.valueAllocation)){
    try{verifyCorporateBooking(booking)}catch(error){
      if(error instanceof RequestError)return;
      throw error;
    }
    evidence=db().prepare(`SELECT e.id,json_extract(e.data,'$.atVenue') venue,json_extract(e.data,'$.show') show
      FROM events e JOIN corporate_actions a ON a.booking=? AND a.actor=e.actor
        AND a.action IN ('amend','reduce') AND a.proof=json_extract(e.data,'$.proof')
      JOIN bookings b ON b.id=a.booking AND b.balance=0 AND b.paid>=b.total AND b.payment='fully_paid'
      WHERE e.target=? AND e.action='booking.corporate-'||a.action AND b.show_id=json_extract(e.data,'$.show')
        AND json_extract(e.data,'$.before.balance')>0 AND json_extract(e.data,'$.after.balance')=0
        AND json_extract(e.data,'$.after.paid')=b.paid AND json_extract(a.state,'$.total')<=b.paid
        AND (json_extract(a.state,'$.revisedComponents') IS NOT NULL OR json_extract(a.state,'$.reduction.request')=a.request) ORDER BY e.id LIMIT 1`).get(booking,order.ref);
  }
  if(!evidence)return;
  let {show,venue}=evidence;
  if(change!==undefined){
    // A transfer does not order a meal. Follow the retained moves from the
    // original receipt so a later increase belongs only to its new performance.
    if(Number(evidence.id)>=change)return;
    const moves=db().prepare(`SELECT id,data FROM events WHERE target=? AND action='booking.show-transfer'
      AND id>? ORDER BY id`).all(order.ref,evidence.id);
    for(const move of moves){
      const data=JSON.parse(String(move.data));
      if(Number(move.id)>=change||data.before?.show!==show||data.before?.venue!==venue||
        !Number.isSafeInteger(data.after?.show)||!data.after?.venue||data.after.venue!==data.atVenue)return;
      show=data.after.show;
      venue=data.after.venue;
    }
  }
  if(venue!==order.venue||(row.source!=='corporate-direct'&&show!==row.show_id))return;
  const event=change===undefined?booking+':booking-confirmed':booking+':addons-'+change;
  return {venue:order.venue,event,change,booking,ref:order.ref,body,
    proof:hash([staffProfile,booking,row.show_id,row.customer_id,evidence.id,order,body,...(latest?[latest.event,latest.request]:[])])};
}
type Capture=NonNullable<ReturnType<typeof current>>;
function hold(order:Capture,now:number){
  const {proof,booking,ref,event,venue,change}=order;
  if(!available())installOperationalNotices();
  // Save only a proof. No second copy of sensitive dietary or customer fields,
  // no transport attempt and no historical campaign if routing changes.
  const result=db().prepare(`INSERT INTO staff_operational_notices VALUES(?,?,?,'[]',?,?, '',?)
    ON CONFLICT(topic,venue,event) DO NOTHING`).run(topic,venue,event,order.body.subject,JSON.stringify({booking,proof,change}),now);
  if(result.changes)audit('local-scheduler','notification.dietary-held',ref,{venue,booking,change,reason:'profile-unavailable'});
}
export function captureDietaryConfirmation(booking:number,now=Date.now()){
  capture(booking,now);
}
export function captureDietaryChange(booking:number,event:number,previous:BookingAddon[]){
  expectInput(Number.isSafeInteger(event)&&event>0&&Array.isArray(previous),'Review the saved dietary order.',409);
  capture(booking,Date.now(),event,previous);
}
function capture(booking:number,now:number,change?:number,previous?:BookingAddon[]){
  const store=db();
  expectInput(store.isTransaction,'A confirmation transaction is required.',409);
  store.exec('SAVEPOINT confirmed_dietary');
  let order:Capture|undefined;
  try{
    order=current(booking,change,previous);
    if(order)hold(order,now);
    store.exec('RELEASE confirmed_dietary');
  }catch{
    store.exec('ROLLBACK TO confirmed_dietary; RELEASE confirmed_dietary');
    audit('local-scheduler','notification.dietary-pending',String(booking),{proof:order?.proof,now,change});
  }
}
export function recoverDietaryClaims(){
  expectInput(db().isTransaction,'A dispatch transaction is required.',409);
  const pending=db().prepare(`SELECT e.id,e.target,e.data FROM events e WHERE e.action='notification.dietary-pending'
    AND NOT EXISTS(SELECT 1 FROM events d WHERE d.action='notification.dietary-reviewed' AND d.target=CAST(e.id AS TEXT))
    ORDER BY e.id LIMIT 50`).all();
  for(const row of pending){
    const saved=JSON.parse(String(row.data));
    const order=current(Number(row.target),saved.change);
    const matched=!!order&&order.proof===saved.proof;
    if(matched)hold(order,saved.now);
    audit('local-scheduler','notification.dietary-reviewed',String(row.id),{matched});
  }
  // A held item is never reported as a delivery.
  return 0;
}
export function heldDietary(user:Actor,selected?:string){
  requireGrantOwner(user);
  const rows=available()?db().prepare(`SELECT venue,event,subject,processed,detail FROM staff_operational_notices
    WHERE topic=? AND audience='[]' ORDER BY processed DESC,event DESC LIMIT 50`).all(topic):[];
  return rows.map(row=>{
    const {booking,proof,change}=JSON.parse(String(row.detail));
    const currentOrder=selected===row.event?current(booking,change):undefined;
    const body=currentOrder&&currentOrder.venue===row.venue&&currentOrder.event===row.event&&currentOrder.proof===proof?
      currentOrder.body:null;
    return {venue:row.venue as Venue,event:String(row.event),subject:String(row.subject),processed:Number(row.processed),body};
  });
}
