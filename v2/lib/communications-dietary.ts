import {createHash} from 'node:crypto';
import {getDietaryAddonSummary} from '@/lib/bookingAddons';
import {getRestrictedDietaryQuantities} from '@/lib/dietaryAddonOrdering';
import type {BookingAddon} from '@/lib/zingaraDemo';
import {expectInput} from './access';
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
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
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
    `Venue: ${order.venue}`,`Performance: ${order.date} at ${order.time.slice(0,5)}`,
    meals?`All dietary meals: ${meals}`:null,halaal?`Strictly Halaal: ${halaal}`:null,kosher?`Kosher: ${kosher}`:null,
    `Confirmed change: ${changes.join(', ')}`].filter(Boolean).join('\n');
  return {subject,message};
}

// A request or a customer's dietary notes alone must never become an order.
function current(booking:number){
  const row=db().prepare(`SELECT b.ref,b.show_id,b.customer_id,b.details,b.source,c.name,s.venue,s.date,s.time
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN customers c ON c.id=b.customer_id
    WHERE b.id=? AND b.imported=0 AND b.archived=0 AND b.status IN ('confirmed','checked_in')
      AND b.payment IN ('deposit_paid','fully_paid') AND b.source IN ('online','corporate-direct')
      AND s.status NOT IN ('archived','cancelled','venue_closure')
      AND json_array_length(b.details,'$.addons')>0`).get(booking);
  if(!row)return;
  const details=JSON.parse(String(row.details));
  const order:Order={ref:String(row.ref),venue:row.venue as Venue,date:String(row.date),time:String(row.time),
    addons:details.addons,name:String(details.customer?.name||row.name||''),company:String(details.companyName||''),
    dietary:typeof details.dietaryRequirements==='string'?details.dietaryRequirements:''};
  const body=dietaryContent(order);
  if(!body)return;
  const evidence=db().prepare(`SELECT e.id FROM events e JOIN receipts r ON r.id=json_extract(e.data,'$.receipt') AND r.booking_id=?
    WHERE e.target=? AND json_extract(e.data,'$.atVenue')=? AND r.status IN ('deposit_paid','fully_paid')
      AND ((?='online' AND e.action IN ('booking.created','booking.tickets-restored') AND json_extract(e.data,'$.show')=?)
        OR (?='corporate-direct' AND e.action='booking.settled' AND json_extract(e.data,'$.after.status')='confirmed'
          AND json_extract(e.data,'$.after.balance')=0 AND r.status='fully_paid'))
      ORDER BY e.id LIMIT 1`).get(booking,order.ref,order.venue,row.source,row.show_id,row.source);
  if(!evidence)return;
  return {venue:order.venue,event:booking+':booking-confirmed',booking,ref:order.ref,body,
    proof:hash([staffProfile,booking,row.show_id,row.customer_id,evidence.id,order,body])};
}
type Capture=NonNullable<ReturnType<typeof current>>;
function hold(order:Capture,now:number){
  const {proof,booking,ref,event,venue}=order;
  if(!available())installOperationalNotices();
  // Save only a proof. No second copy of sensitive dietary or customer fields,
  // no transport attempt and no historical campaign if routing changes.
  const result=db().prepare(`INSERT INTO staff_operational_notices VALUES(?,?,?,'[]',?,?, '',?)
    ON CONFLICT(topic,venue,event) DO NOTHING`).run(topic,venue,event,order.body.subject,JSON.stringify({booking,proof}),now);
  if(result.changes)audit('local-scheduler','notification.dietary-held',ref,{venue,booking,reason:'profile-unavailable'});
}
export function captureDietaryConfirmation(booking:number,now=Date.now()){
  const store=db();
  expectInput(store.isTransaction,'A confirmation transaction is required.',409);
  store.exec('SAVEPOINT confirmed_dietary');
  let order:Capture|undefined;
  try{
    order=current(booking);
    if(order)hold(order,now);
    store.exec('RELEASE confirmed_dietary');
  }catch{
    store.exec('ROLLBACK TO confirmed_dietary; RELEASE confirmed_dietary');
    audit('local-scheduler','notification.dietary-pending',String(booking),{proof:order?.proof,now});
  }
}
export function recoverDietaryClaims(){
  expectInput(db().isTransaction,'A dispatch transaction is required.',409);
  const pending=db().prepare(`SELECT e.id,e.target,e.data FROM events e WHERE e.action='notification.dietary-pending'
    AND NOT EXISTS(SELECT 1 FROM events d WHERE d.action='notification.dietary-reviewed' AND d.target=CAST(e.id AS TEXT))
    ORDER BY e.id LIMIT 50`).all();
  for(const row of pending){
    const saved=JSON.parse(String(row.data));
    const order=current(Number(row.target));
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
    const {booking,proof}=JSON.parse(String(row.detail));
    const currentOrder=selected===row.event?current(booking):undefined;
    const body=currentOrder&&currentOrder.venue===row.venue&&currentOrder.event===row.event&&currentOrder.proof===proof?
      currentOrder.body:null;
    return {venue:row.venue as Venue,event:String(row.event),subject:String(row.subject),processed:Number(row.processed),body};
  });
}
