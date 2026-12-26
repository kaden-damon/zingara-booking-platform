import {createHash} from 'node:crypto';
import {expectInput,type Access} from './access';
import type {Actor,Venue} from './common';
import {atomic,audit,db} from './db';
import {staffAuthority,staffVenues} from './staff';
import {noticeScope} from './communications-staff';
import {verifyStaffSale} from './staff-sale-proof';
import {verifyCorporateSettlement} from './corporate-proof';

const labels={
  'attendance-declined':'Attendance Declines','new-booking':'New Bookings','new-corporate-request':'Corporate Enquiries',
  'waitlist-promotion':'Waitlist','booking-cancelled':'Booking Cancellations','guest-checked-in':'Guest Check-ins',
  'payment-received':'Payment Received','floor-assignment-paused':'Table Assignment Review',
};
type Topic=keyof typeof labels;
type Item={id:string;topic:Topic;venue:Venue;at:number;title:string;message:string;link:string;read:boolean};
const exists=(name:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(name);
const changed='The notification list changed. Refresh to see the latest activity.';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bookingRoles=['super-admin','venue-manager','box-office-staff'];
const checkinRoles=['super-admin','venue-manager'];
const floorRoles=[...bookingRoles,'box-office-manager','floor-manager'];

function recipients(user:Actor){
  const profile=staffAuthority(user);
  const actor=exists('auth_accounts')&&db().prepare(`SELECT version,salt FROM auth_accounts
    WHERE id=? AND role=? AND enabled=1 AND factor IS NOT NULL`).get(user.id,user.role);
  if(!profile?.venues.length||!actor)return;
  const {role}=profile;
  const bookings=bookingRoles.includes(role)?staffVenues(user,'bookings:manage'):[];
  const checkins=checkinRoles.includes(role)?bookings:[];
  const enquiries=staffVenues(user,'waitlist:manage').filter(v=>bookings.includes(v));
  const floor=floorRoles.includes(role)?profile.venues:[];
  const attendance=noticeScope(user,'attendance');
  const venues:Record<Topic,string[]>={'guest-checked-in':checkins,'new-booking':bookings,'payment-received':bookings,
    'new-corporate-request':enquiries,'booking-cancelled':bookings,'waitlist-promotion':enquiries,
    'attendance-declined':attendance,'floor-assignment-paused':floor};
  const topics=(Object.keys(labels) as Topic[]).filter(topic=>venues[topic].length);
  if(!topics.length)return;
  // Only the current grant may see activity. Reprovisioning or restoring an
  // assignment must never import the previous account's notification history.
  const boundary=Number(db().prepare(`SELECT coalesce(max(id),0) id FROM events WHERE target=?
    AND action IN ('staff.assigned','staff.revoked','auth.reset','auth.provision')`).get(user.id)?.id);
  const identity=hash([user.id,actor.version,actor.salt,boundary]);
  return {identity,boundary,topics,venues,version:Number(actor.version)};
}

type Audience=NonNullable<ReturnType<typeof recipients>>;
function bookingEvents(who:Audience){
  if(!who.venues['new-booking'].length)return [];
  const allowAdmissions=who.venues['guest-checked-in'].length&&exists('admissions');
  const rows=db().prepare(`SELECT e.id,e.action,e.target,s.venue,e.created,r.amount,b.source,
      CASE WHEN (b.source='admin' AND b.payment<>'comp_vip')
        OR (b.source='corporate-direct' AND e.action IN ('booking.created','booking.settled')
          AND json_extract(b.details,'$.corporatePaymentBasis')='online') THEN b.id END sale
    FROM events e JOIN bookings b ON b.ref=e.target JOIN shows s ON s.id=b.show_id
    LEFT JOIN receipts r ON r.booking_id=b.id AND r.id=json_extract(e.data,'$.receipt')
    WHERE e.id>? AND e.action IN ('booking.created','booking.settled','booking.cancel','ticket.admitted')
      AND s.venue=json_extract(e.data,'$.atVenue') AND s.venue IN (SELECT value FROM json_each(?))
      AND (
        (e.action IN ('booking.created','booking.settled') AND b.imported=0
          AND (e.action='booking.settled' OR (json_extract(e.data,'$.show')=s.id AND
            (b.source='online' OR (b.source='admin' AND b.payment IN ('deposit_paid','fully_paid')
              AND json_extract(b.details,'$.createdByStaffId')=e.actor AND json_type(e.data,'$.creatorVersion')='integer')
             OR (b.source='corporate-direct' AND json_extract(b.details,'$.corporatePaymentBasis')='online'
              AND json_extract(b.details,'$.createdByStaffId')=e.actor AND json_extract(e.data,'$.method') IN ('isolated','platform')
              AND json_type(e.data,'$.checkoutProof')='text' AND r.id=(SELECT min(id) FROM receipts WHERE booking_id=b.id)))))
          AND r.amount=json_extract(e.data,'$.paid') AND r.status IN ('deposit_paid','fully_paid'))
        OR (e.action='booking.cancel' AND b.imported=0 AND json_extract(e.data,'$.origin')='staff'
          AND json_extract(e.data,'$.show')=s.id AND json_extract(e.data,'$.after')='cancelled')
        ${allowAdmissions?`OR (e.action='ticket.admitted' AND EXISTS(SELECT 1 FROM admissions a WHERE a.event_id=e.id
          AND a.actor=e.actor AND a.booking_id=b.id AND a.ticket=json_extract(e.data,'$.ticket') AND a.show_id=s.id
          AND NOT EXISTS(SELECT 1 FROM admissions first WHERE first.request=a.request AND first.event_id<a.event_id)))`:''}
      ) ORDER BY e.id DESC LIMIT 100`).all(who.boundary,JSON.stringify(who.venues['new-booking']));
  // A single staff sale can have several receipts and check-ins. Verify the
  // original allocation, receipts and any cancellation once for this read.
  const verified=new Map<number,boolean>();
  return rows.flatMap((row):Item[]=>{
    if(row.sale!==null){
      const id=Number(row.sale);
      if(!verified.has(id)){
        try{
          // The first Corporate receipt belongs to the original checkout,
          // even after a later EFT or cancellation. Verify that full chain.
          if(row.source==='corporate-direct')verifyCorporateSettlement(id);
          else verifyStaffSale(id,true);
          verified.set(id,true);
        }
        catch{verified.set(id,false)}
      }
      if(!verified.get(id))return [];
    }
    const at=Date.parse(String(row.created)+'Z'),ref=String(row.target);
    const base={venue:row.venue as Venue,at,link:'/bookings?selected='+encodeURIComponent(ref),read:false};
    const item=(topic:Topic,title:string,line:string):Item=>({...base,id:topic+':'+row.id,topic,title,message:line+': '+ref});
    if(row.action==='booking.cancel')return [item('booking-cancelled','Booking Cancelled','Booking cancelled')];
    if(row.action==='ticket.admitted')return [item('guest-checked-in','Guest Checked In','Guest checked in')];
    return [...(Number(row.amount)>0?[item('payment-received','Payment Received','Payment received')]:[]),
      ...(row.action==='booking.created'?[item('new-booking','New Booking','New booking received')]:[])];
  });
}

function enquiryEvents(who:Audience){
  if(!who.venues['new-corporate-request'].length||!exists('guest_orders'))return [];
  const promote=exists('enquiry_actions');
  const rows=db().prepare(`SELECT e.id,e.action,e.target,s.venue,e.created
    FROM events e JOIN guest_orders o ON o.ref=e.target JOIN shows s ON s.id=json_extract(o.summary,'$.showId')
    WHERE e.id>? AND e.action IN ('corporate.created','enquiry.promote') AND o.booking_id IS NULL AND o.enquiry IS NOT NULL
      AND s.venue=json_extract(o.summary,'$.venue') AND s.id=json_extract(e.data,'$.show')
      AND s.venue IN (SELECT value FROM json_each(?))
      AND ((e.action='corporate.created' AND e.actor=o.actor AND json_extract(o.summary,'$.kind')='corporate'
          AND json_extract(o.summary,'$.guests')=json_extract(e.data,'$.guests'))
        ${promote?`OR (e.action='enquiry.promote' AND json_extract(o.summary,'$.kind')='waitlist'
          AND EXISTS(SELECT 1 FROM enquiry_actions a WHERE a.ref=e.target AND a.revision=json_extract(e.data,'$.revision')
            AND a.actor=e.actor AND a.action='promote' AND a.after_status='promoted'))`:''})
    ORDER BY e.id DESC LIMIT 100`).all(who.boundary,JSON.stringify(who.venues['new-corporate-request']));
  return rows.map((row):Item=>{
    const corporate=row.action==='corporate.created';
    const topic=corporate?'new-corporate-request':'waitlist-promotion';
    return {topic,id:topic+':'+row.id,at:Date.parse(String(row.created)+'Z'),venue:row.venue as Venue,read:false,
      title:corporate?'Corporate Request':'Waitlist Promotion',
      message:corporate?'New corporate enquiry received':'Waitlist guest promoted to booking',
      link:'/enquiries?kind='+(corporate?'corporate':'waitlist')+'&q='+encodeURIComponent(String(row.target))};
  });
}

// Declines and assignment pauses already have durable, individually addressed
// copies. They must not expand to a role through this activity view.
function personalEvents(who:Audience,user:Actor){
  if(!exists('staff_operational_notices'))return [];
  const floor=staffVenues(user,'tables:manage');
  const rows=db().prepare(`SELECT e.id,n.topic,n.venue,n.subject,n.detail,n.link,n.processed
    FROM staff_operational_notices n JOIN events e ON e.action='notification.operational-filed' AND e.target=n.event
      AND json_extract(e.data,'$.topic')=n.topic AND json_extract(e.data,'$.venue')=n.venue
    WHERE e.id>? AND n.topic IN ('floor-assignment-paused','attendance-declined')
      AND EXISTS(SELECT 1 FROM json_each(n.audience) p WHERE json_extract(p.value,'$.id')=? AND json_extract(p.value,'$.version')=?)
      AND EXISTS(SELECT 1 FROM json_each(?) g,json_each(g.value) v WHERE g.key=n.topic AND v.value=n.venue)
    ORDER BY e.id DESC LIMIT 100`).all(who.boundary,user.id,who.version,JSON.stringify(who.venues));
  return rows.map((row):Item=>({topic:row.topic as Topic,id:row.topic+':'+row.id,at:Number(row.processed),venue:row.venue as Venue,
    title:String(row.subject),message:String(row.detail),read:false,
    link:row.topic==='floor-assignment-paused'&&!floor.includes(String(row.venue))?'':String(row.link)}));
}

function readActivity(who:Audience,user:Actor){
  const prior=db().prepare(`SELECT id,data FROM events WHERE actor=? AND target=? AND action='notification.activity-preference'
    ORDER BY id DESC LIMIT 1`).get(user.id,who.identity);
  const disabled:Topic[]=prior?JSON.parse(String(prior.data)).disabled:[];
  const preferences=who.topics.map(topic=>({topic,label:labels[topic],enabled:!disabled.includes(topic)}));
  const sequence=(item:Item)=>Number(item.id.split(':')[1]);
  const items=[...bookingEvents(who),...enquiryEvents(who),...personalEvents(who,user)]
    .sort((a,b)=>sequence(b)-sequence(a)).slice(0,100).filter(item=>!disabled.includes(item.topic));
  if(items.length){
    const reads=db().prepare(`SELECT DISTINCT p.value id FROM events e,json_each(e.data,'$.ids') p
      WHERE e.actor=? AND e.target=? AND e.action='notification.activity-read' AND e.id>?
        AND p.value IN (SELECT value FROM json_each(?))`)
      .all(user.id,who.identity,sequence(items[items.length-1]),JSON.stringify(items.map(item=>item.id)));
    const seen=new Set(reads.map(r=>r.id));
    for(const item of items)item.read=seen.has(item.id);
  }
  const revision=Number(prior?.id??0);
  return {items,preferences,revision,version:hash([revision,items.map(r=>r.id)]),unread:items.filter(row=>!row.read).length};
}
export function activityDesk(user:Actor){
  const who=recipients(user);
  return who?readActivity(who,user):null;
}
export function updateActivity(access:Access,input:Record<string,unknown>){
  return atomic(()=>{
    const {user}=access;
    const who=recipients(user);
    expectInput(who,'Notification access required.',403);
    const {action,topic,enabled}=input;
    const current=readActivity(who,user);
    if(action==='activity-preference'){
      const before=current.preferences.find(item=>item.topic===topic);
      expectInput(before&&typeof enabled==='boolean','Choose a notification.');
      expectInput(current.revision===input.revision,changed,409);
      if(before.enabled===enabled)return;
      const disabled=current.preferences.filter(row=>row.topic===topic?!enabled:!row.enabled).map(row=>row.topic);
      audit(user.id,'notification.activity-preference',who.identity,{disabled});
      return;
    }
    expectInput(action==='mark-read'||action==='mark-all-read','Choose a notification.');
    if(action==='mark-all-read')expectInput(input.version===current.version,changed,409);
    else expectInput(current.items.some(item=>item.id===input.id),'Notification unavailable.',404);
    const ids=current.items.filter(item=>!item.read&&(action==='mark-all-read'||item.id===input.id)).map(item=>item.id);
    if(ids.length)audit(user.id,'notification.activity-read',who.identity,{ids});
  },access.check);
}
