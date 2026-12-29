import {runOperationalNotices} from './communications-operational';
import {activeLinkAmount} from './balance-links';
import {corporateInbox,fileNotice,prepareNotice} from './communications-staff';
import {runReviewNotices} from './communications-review-notices';
import {installDaily,runDaily} from './communications-daily';
import {installPauses,pausedFor} from './communications-pauses';
import type {OperationalCommunicationKind} from '@/lib/customerCommunicationPreferences';
import {atomic,audit,db} from './db';
import {expectInput,owner,type Access} from './access';
import type {Actor,Venue} from './common';
import {settings} from './availability';
import {guestInboxSql,reminderDue,renderGuestMessage,type GuestMessageKind} from './guest-copy';

import {installMessageRules} from './enquiry-secret';
import {dailyWaitlist} from './enquiry-actions';
import {staffVenues} from './staff';
import {installReviews,inviteDue,reviewDelaySql,reviewSchedule,reviewDisposition} from './communications-reviews';
import {installBookingFeedback} from './communications-feedback';

export type MessageKind=GuestMessageKind|'custom-message'|'daily-waitlist'|'post-show-review'|'review-reply'|'ticket-resend'|'confirmation-resend'|'booking-feedback-reply'|'booking-feedback';
export const topics:Record<MessageKind,string>={
  'ticket-resend':'Ticket Resend','confirmation-resend':'Confirmation Resend',
  'custom-message':'Custom Guest Message','balance-link':'Payment links','booking-transfer':'Updated tickets','cancellation-refund':'Cancellation notices',
  'post-show-review':'Review invitations','review-reply':'Review replies','booking-feedback-reply':'Booking feedback replies',
  'booking-feedback':'Booking feedback invitations',
  'booking-confirmation':'Booking confirmations','payment-received':'Payment receipts',
  'secret-acknowledgement':'Secret Guest List acknowledgement','secret-staff':'Secret Guest List staff notifications',
  'waitlist-staff':'Waitlist staff notifications','corporate-staff':'Corporate enquiry staff notifications',
  'daily-waitlist':'Daily Waitlist summary','waitlist-promotion':'Waitlist promotions',
  'waitlist-acknowledgement':'Waitlist','corporate-acknowledgement':'Corporate enquiries','pre-show':'Pre-show reminders'
};
const windowMs=20*60*1000; // automatedWorkflows.preShowReminderDeliveryWindowMs
export function installCommunications(){
  installMessageRules();
  installPauses();
  installDaily();
  db().exec(`CREATE TABLE IF NOT EXISTS message_deliveries(
    outbox_id INTEGER PRIMARY KEY REFERENCES outbox, ref TEXT NOT NULL, topic TEXT NOT NULL, show_id INTEGER,
    actor TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('delivered','suppressed','failed')),
    body TEXT, processed INTEGER NOT NULL, attempts INTEGER NOT NULL, reason TEXT,
    CHECK((state='delivered')=(body IS NOT NULL))
  );
  CREATE TABLE IF NOT EXISTS staff_reply_bindings(
    actor TEXT PRIMARY KEY,identity TEXT NOT NULL,address TEXT NOT NULL,active INTEGER NOT NULL CHECK(active IN(0,1))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS reminder_once ON message_deliveries(ref,show_id) WHERE topic='pre-show';
  CREATE INDEX IF NOT EXISTS delivery_history ON message_deliveries(show_id,processed,outbox_id);
  CREATE INDEX IF NOT EXISTS guest_inbox ON message_deliveries(actor,state,outbox_id);
  CREATE INDEX IF NOT EXISTS message_booking ON message_deliveries(ref,topic,show_id);
  CREATE TRIGGER IF NOT EXISTS preserve_message BEFORE UPDATE ON message_deliveries
    WHEN old.state<>'failed' BEGIN SELECT RAISE(ABORT,'Message is final'); END;
  CREATE TRIGGER IF NOT EXISTS retain_message BEFORE DELETE ON message_deliveries
    BEGIN SELECT RAISE(ABORT,'Message is retained'); END;`);
  installReviews();
  installBookingFeedback();
}
export function rules(){
  installCommunications();
  return readRules();
}
function readRules(){
  const saved=db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='message_rules'").get()
    ? db().prepare(`SELECT *,CASE WHEN topic='post-show-review' THEN ${reviewDelaySql} END days FROM message_rules`).all():[];
  return (Object.keys(topics) as MessageKind[]).filter(t=>!['review-reply','booking-feedback','booking-feedback-reply','ticket-resend','confirmation-resend'].includes(t)).map(topic=>{
    const r=saved.find(v=>v.topic===topic);
    return {topic,label:topics[topic],enabled:r?!!r.enabled:!['pre-show','post-show-review','daily-waitlist','corporate-staff'].includes(topic),
      revision:Number(r?.revision??0),activation:Number(r?.activation??0),
      timingOffsetDays:topic==='post-show-review'?Number(r?.days??1):topic==='pre-show'?1:undefined};
  });
}
export function changeRule(access:Access,body:Record<string,unknown>){
  owner(access.user);
  return atomic(()=>{
    const current=rules().find(r=>r.topic===body.topic);
    const enabled=body.enabled;
    expectInput(current&&!current.topic.startsWith('secret-')&&typeof enabled==='boolean','Choose a notification.');
    expectInput(current.revision===body.revision,'Settings changed. Refresh before saving.',409);
    const review=current.topic==='post-show-review';
    const days=body.timingOffsetDays===undefined?current.timingOffsetDays:body.timingOffsetDays;
    if(review)expectInput(typeof days==='number'&&Number.isInteger(days)&&days>=1&&days<=7,'Choose 1 to 7 days after the show.');
    else expectInput(days===current.timingOffsetDays,'Only review invitations have an adjustable delay.');
    if(enabled===current.enabled&&days===current.timingOffsetDays)return;
    // Saving timing alone must neither activate invitations nor move the
    // current activation boundary. Re-enabling starts a new cohort.
    const at=review?(!enabled?0:current.enabled?current.activation:Date.now()):Date.now();
    db().prepare(`INSERT INTO message_rules VALUES(?,?,?,?,?) ON CONFLICT(topic) DO UPDATE SET
      enabled=excluded.enabled,activation=excluded.activation,revision=excluded.revision,actor=excluded.actor`)
      .run(current.topic,Number(enabled),at,current.revision+1,access.user.id);
    audit(access.user.id,'notification.changed',current.topic,{before:current.enabled,after:enabled,revision:current.revision+1,
      ...(review?{previousTimingOffsetDays:current.timingOffsetDays,timingOffsetDays:days,activation:at}:{})});
  },access.checkFresh);
}
const ready=()=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='guest_orders' AND type='table'").get();
function schedules(now:number,activation:number){
  if(!ready())return [];
  const config=settings();
  // Search only the local orders that can enter the reminder window.
  const rows=db().prepare(`SELECT b.id,b.ref,b.show_id,s.date,s.venue FROM guest_orders o
    JOIN bookings b ON b.id=o.booking_id AND b.ref=o.ref JOIN shows s ON s.id=b.show_id
    WHERE b.imported=0 AND b.archived=0 AND ${guestInboxSql} AND b.status='confirmed'
    AND b.payment IN ('deposit_paid','fully_paid','comp_vip') AND s.status NOT IN ('cancelled','archived','venue_closure')
    AND s.date BETWEEN date(?/1000,'unixepoch','+2 hours') AND date(?/1000,'unixepoch','+2 hours','+2 days')
    AND NOT EXISTS(SELECT 1 FROM message_deliveries d WHERE d.ref=b.ref AND d.topic='pre-show' AND d.show_id=s.id)
    ORDER BY s.date,b.id`).all(now,now);
  return rows.flatMap(row=>{
    const due=reminderDue(String(row.date),row.venue as Venue,config);
    return due>=activation&&now<due+windowMs?[{ref:String(row.ref),booking:Number(row.id),show:Number(row.show_id),due}]:[];
  }).sort((a,b)=>a.due-b.due||a.booking-b.booking);
}

export function schedulePreview(user:Actor,now=Date.now()){
  owner(user);
  const config=rules();
  const rule=config.find(r=>r.topic==='pre-show')!;
  const next=schedules(now,rule.enabled?rule.activation:now);
  const review=config.find(r=>r.topic==='post-show-review')!;
  const reviews=review.enabled&&review.activation>0?reviewSchedule(now,review.activation,now,review.timingOffsetDays!).length:0;
  return {config,reviews,count:next.length,due:next.filter(r=>r.due<=now).length,next:next[0]?.due??null};
}

// Production's wall-clock boundaries. Delayed polls can continue a current
// cohort, but eligibility and expiry are always checked at the actual run time.
const minute=60_000,quarter=15*minute,batchSize=50;
export function scheduleTicks(now:number){
  expectInput(Number.isSafeInteger(now)&&now>0&&Number.isFinite(new Date(now).getTime()),'Invalid schedule time.');
  const pre=Math.floor(now/quarter)*quarter;
  const review=Math.floor((now-7*minute)/quarter)*quarter+7*minute;
  return {pre,review};
}

type Rule=ReturnType<typeof readRules>[number];
function scheduledBatch(now:number,config:Rule[],worker:boolean){
  const tick=scheduleTicks(now);
  const pre=config.find(r=>r.topic==='pre-show')!,review=config.find(r=>r.topic==='post-show-review')!;
  const available=(rule:Rule)=>rule.enabled&&rule.activation>0&&rule.activation<=now;
  const reminders=available(pre)?schedules(now,pre.activation).filter(row=>row.due<=(worker?tick.pre:now)):[];
  const aftercare=available(review)?reviewSchedule(now,review.activation,worker?tick.review:now,review.timingOffsetDays!):[];
  return {tick,pre,review,reminders,aftercare};
}
type Reminder={ref:string;booking:number|null;show:number;due:number;revision?:number};
function reminderDecision(item:Reminder,now:number,rule:Rule){
  const reject=(reason:string)=>({state:'suppressed' as const,body:null,reason});
  if(!item.booking||!Number.isSafeInteger(item.show)||!Number.isFinite(item.due)||
      !rule.enabled||rule.activation<=0||item.due<rule.activation||now<item.due||now>=item.due+windowMs)
    return reject('Reminder is outside the eligible window.');
  const current=db().prepare(`SELECT s.date,s.venue FROM guest_orders o JOIN bookings b ON b.id=o.booking_id AND b.ref=o.ref
    JOIN shows s ON s.id=b.show_id WHERE b.id=? AND b.ref=? AND s.id=? AND b.imported=0 AND b.archived=0
    AND b.status='confirmed' AND b.payment IN ('deposit_paid','fully_paid','comp_vip') AND ${guestInboxSql}
    AND s.status NOT IN ('cancelled','archived','venue_closure')`).get(item.booking,item.ref,item.show);
  if(!current||(item.revision!==undefined&&item.revision!==rule.revision)||
      reminderDue(String(current.date),current.venue as Venue)!==item.due)
    return reject('The reminder schedule or booking has changed.');
  if(pausedFor(item.booking,'show_reminder',now))return reject('Email operational updates are temporarily paused.');
  try{
    return {state:'delivered' as const,body:JSON.stringify(renderGuestMessage(item.ref,'pre-show')),reason:null};
  }catch{
    return {state:'failed' as const,body:null,reason:'Check the order, contact and template before retrying.'};
  }
}

// Read the same candidate lists and dispositions as the worker. Do not claim a
// delivery, issue an invitation, return personal data or update the schedule.
export function dryRunSchedule(access:Access,now=Date.now()){
  owner(access.user);
  return atomic(()=>{
    const config=readRules();
    const {tick,pre,review,reminders,aftercare}=scheduledBatch(now,config,true);
    const summary=(rule:Rule,total:number,slot:number)=>({topic:rule.topic,enabled:rule.enabled,revision:rule.revision,timingOffsetDays:rule.timingOffsetDays,
      slot,next:slot+quarter,total,pending:Math.max(0,total-batchSize),eligible:0,suppressed:0,failed:0,reasons:{} as Record<string,number>});
    const before=summary(pre,reminders.length,tick.pre),after=summary(review,aftercare.length,tick.review);
    for(const item of reminders.slice(0,batchSize)){
      const {state,reason}=reminderDecision(item,now,pre);
      if(state==='delivered')before.eligible++;
      else before[state]++;
      if(reason)before.reasons[reason]=(before.reasons[reason]??0)+1;
    }
    for(const row of aftercare.slice(0,batchSize)){
      const {reason}=reviewDisposition(row,now);
      if(reason){after.suppressed++;after.reasons[reason]=(after.reasons[reason]??0)+1;}
      else after.eligible++;
    }
    return {asOf:now,workflows:[before,after]};
  },access.checkFresh);
}

type QueueItem={inbox:number;callback:string|null;id:number;topic:GuestMessageKind;ref:string;actor:string;show_id:number;booking_id:number|null;payload:string;created:string;status:string;archived:number;imported:number;payment:string};
const queued=`SELECT q.id,q.topic,q.booking_id,q.payload,q.created,b.status,b.archived,b.imported,b.payment,o.ref,o.actor,
  ${guestInboxSql} inbox,CASE WHEN q.topic='corporate-acknowledgement' AND json_valid(o.enquiry) THEN json_type(o.enquiry,'$.callback') END callback,
  coalesce(b.show_id,json_extract(o.summary,'$.showId')) show_id
  FROM outbox q JOIN guest_orders o ON o.ref=json_extract(q.payload,'$.ref') AND o.booking_id IS q.booking_id
  LEFT JOIN bookings b ON b.id=o.booking_id`;

const kindByTopic:Partial<Record<GuestMessageKind,OperationalCommunicationKind>>={
  'balance-link':'payment_link','payment-received':'payment_confirmation','pre-show':'show_reminder',
  'cancellation-refund':'cancellation_notice','booking-confirmation':'booking_confirmation',
};
function processMessage(row:QueueItem,config:ReturnType<typeof rules>,now:number){
  const {id,topic,ref,actor,show_id}=row;
  const rule=config.find(r=>r.topic===topic);
  const payload=JSON.parse(row.payload);
  let state:'delivered'|'suppressed'|'failed'='delivered',reason=null,body=null;
  let fileCorporate:ReturnType<typeof prepareNotice>;
  if(!rule?.enabled){state='suppressed';reason='Notification disabled.'}
  else if(!row.inbox){state='suppressed';reason='No linked guest inbox.'}
  else if(topic==='corporate-acknowledgement'&&row.callback!=='false'){
    // The release sends a request to the team for callbacks, never a quote
    // acknowledgement to the guest. Recheck the saved intent on retries too.
    state='suppressed';reason='No Corporate booking enquiry acknowledgement requested.';
  }else if(topic==='pre-show'){
    const decision=reminderDecision({ref,booking:row.booking_id,show:payload.show,due:payload.due,revision:payload.revision},now,rule);
    state=decision.state;reason=decision.reason;body=decision.body;
  }else if(row.booking_id!==null&&pausedFor(row.booking_id,kindByTopic[topic]??'booking_update',now)){
    state='suppressed';reason='Email operational updates are temporarily paused.';
  }else if((topic.startsWith('secret-')||topic==='corporate-staff')&&payload.revision!==rule.revision){
    state='suppressed';reason='Notification settings changed.';
  }else if(topic==='balance-link'&&(!Number.isSafeInteger(payload.amount)||activeLinkAmount(row.booking_id,payload.link,now)!==payload.amount)){
    state='suppressed';reason='The payment link is no longer available.';
  }else if(topic==='payment-received'&&(!Number.isSafeInteger(payload.receipt)||!Number.isSafeInteger(payload.amount)||
    !db().prepare("SELECT 1 FROM receipts WHERE id=? AND booking_id=? AND amount=? AND amount>0 AND status IN ('deposit_paid','fully_paid')")
      .get(payload.receipt,row.booking_id,payload.amount))){
    state='suppressed';reason='Receipt changed or no longer eligible.';
  }else if(topic==='payment-received'&&db().prepare(`SELECT 1 FROM message_deliveries d
    JOIN outbox q ON q.id=d.outbox_id WHERE d.ref=? AND d.topic='payment-received' AND d.state='delivered'
    AND q.booking_id=? AND json_extract(q.payload,'$.receipt')=? LIMIT 1`).get(ref,row.booking_id,payload.receipt)){
    state='suppressed';reason='Receipt already filed.';
  }else if(topic==='waitlist-promotion'&&(payload.show!==show_id||row.booking_id!==null||
    !db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='enquiry_cases'").get()||
    !db().prepare(`SELECT 1 FROM enquiry_cases c JOIN shows s ON s.id=? WHERE c.ref=? AND c.status='promoted' AND c.archived=0
      AND s.buyout=0 AND s.status NOT IN ('archived','venue_closure','cancelled','special_event')
      AND datetime(s.date||'T'||substr(s.time,1,5)||':00+02:00')>datetime(?/1000,'unixepoch')`).get(show_id,ref,now))){
    state='suppressed';reason='The Waitlist promotion is no longer active.';
  }else if((topic==='booking-transfer'||topic==='cancellation-refund')&&(payload.show!==show_id||!row.booking_id)){
    state='suppressed';reason='The booking has changed.';
  }else if(topic==='cancellation-refund'&&id!==db().prepare(
    "SELECT max(id) id FROM outbox WHERE booking_id=? AND topic='cancellation-refund'").get(row.booking_id)?.id){
    state='suppressed';reason='A later cancellation superseded this notice.';
  }else if(row.booking_id!==null&&(row.imported||row.archived||(topic==='cancellation-refund'?row.status!=='cancelled':
    !['deposit_paid','fully_paid','comp_vip'].includes(row.payment)||
    (row.status!=='confirmed'&&!(row.status==='checked_in'&&topic==='payment-received'))))){
    state='suppressed';reason='Booking is no longer eligible.';
  }else{
    if(topic==='corporate-staff'){
      const show=db().prepare('SELECT venue FROM shows WHERE id=?').get(show_id);
      if(!row.booking_id&&show&&payload.kind==='corporate'&&show.venue===payload.venue&&payload.showId===show_id)
        fileCorporate=prepareNotice(String(show.venue),topic,ref,id,now);
      if(!fileCorporate){
        state='suppressed';reason='No current Corporate enquiry route with an active primary recipient for this event.';
      }
    }
    if(state==='delivered')try{
      body=JSON.stringify(renderGuestMessage(ref,topic,payload.receipt,payload.link));
    }catch{state='failed';reason='Check the order, contact and template before retrying.'}
  }
  // The database is the only transport. Commit the complete envelope together with
  // its terminal state. No SMTP, provider call, push or external URL resolution.
  db().prepare(`INSERT INTO message_deliveries VALUES(?,?,?,?,?,?,?,?,1,?)
    ON CONFLICT(outbox_id) DO UPDATE SET attempts=attempts+1,state=excluded.state,body=excluded.body,
    reason=excluded.reason,processed=excluded.processed,
    show_id=CASE WHEN excluded.topic='pre-show' THEN message_deliveries.show_id ELSE excluded.show_id END
    WHERE message_deliveries.state='failed'`)
    .run(id,ref,topic,show_id,topic.endsWith('-staff')?'local-box-office':actor,state,body,now,reason);
  if(state==='delivered')fileCorporate?.();
  if(state==='delivered'&&(topic==='waitlist-staff'||topic==='secret-staff')){
    const show=db().prepare('SELECT venue FROM shows WHERE id=?').get(show_id);
    if(show&&show.venue===payload.venue)fileNotice(String(show.venue),topic,ref,id,now);
  }
  return state;
}

// SQLite serialises writers. Multiple workers see the same durable result after a restart.
export function dispatchScheduled(now=Date.now()){
  return processBatch(now,true);
}
export function dispatch(now=Date.now(),access?:Access,retry?:number){
  return processBatch(now,false,access,retry);
}
function processBatch(now:number,worker:boolean,access?:Access,retry?:number){
  if(access)owner(access.user);
  return atomic(()=>{
    const config=rules();
    const result={delivered:0,failed:0,suppressed:0};
    if(retry===undefined)result.delivered+=runOperationalNotices(now);
    if(!ready())return result;
    if(retry===undefined)result.delivered+=runDaily(now)+runReviewNotices(now);
    const store=db();
    if(retry!==undefined){
      expectInput(access&&Number.isSafeInteger(retry),'Select a failed message.');
      const row=store.prepare(queued+" JOIN message_deliveries d ON d.outbox_id=q.id WHERE q.id=? AND d.state='failed'").get(retry) as unknown as QueueItem;
      expectInput(row,'This message is no longer awaiting retry.',409);
      result[processMessage(row,config,now)]++;
      audit(access.user.id,'notification.retry',String(retry),result);
      return result;
    }
    const {tick,pre,review,reminders,aftercare}=scheduledBatch(now,config,worker);
    if(reminders.length){
      const add=store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'pre-show',?)");
      const get=store.prepare(queued+' WHERE q.id=?');
      for(const item of reminders.slice(0,batchSize)){
        const id=add.run(item.booking,JSON.stringify({...item,revision:pre.revision})).lastInsertRowid;
        result[processMessage(get.get(id) as unknown as QueueItem,config,now)]++;
      }
    }
    inviteDue(now,aftercare.slice(0,batchSize),result);
    if(worker&&(reminders.length||aftercare.length))audit('local-scheduler','notification.scheduled','workflows',{
      at:now,tick,pre:pre.revision,review:review.revision,reminders:Math.min(batchSize,reminders.length),
      aftercare:Math.min(batchSize,aftercare.length),carry:Math.max(0,reminders.length-batchSize)+Math.max(0,aftercare.length-batchSize)
    });
    const daily=config.find(r=>r.topic==='daily-waitlist')!;
    if(daily.enabled)result.delivered+=dailyWaitlist(now,daily.activation);
    const batch=store.prepare(queued+` WHERE q.topic<>'pre-show' AND NOT EXISTS(
      SELECT 1 FROM message_deliveries d WHERE d.outbox_id=q.id) ORDER BY q.id LIMIT 50`).all() as unknown as QueueItem[];
    for(const item of batch)result[processMessage(item,config,now)]++;
    if(access||result.failed||result.delivered||result.suppressed)
      audit(access?.user.id??'local-scheduler','notification.batch','outbox',result);
    return result;
  },access?.checkFresh);
}

export function mailbox(actor:Actor,filters:{q?:string;search?:string;show?:string;topic?:string;state?:string;page?:string;id?:string},personal:boolean){
  const scope=personal||actor.role==='owner'?null:staffVenues(actor,'communications:manage');
  expectInput(!scope||scope.length,'Communications access required.',403);
  installCommunications();
  const where:string[]=[],args:(string|number)[]=[];
  if(scope){
    where.push('d.show_id IN (SELECT id FROM shows WHERE venue IN ('+scope.map(()=>'?').join(',')+'))');
    args.push(...scope);
    const waitScope=staffVenues(actor,'waitlist:manage').filter(v=>staffVenues(actor,'bookings:manage').includes(v));
    where.push("(d.topic NOT IN ('secret-staff','waitlist-staff','corporate-staff') OR d.show_id IN (SELECT id FROM shows WHERE venue IN (SELECT value FROM json_each(?))))");
    args.push(JSON.stringify(waitScope));
    const personalCopy=corporateInbox();
    where.push("(d.topic<>'corporate-staff' OR "+(personalCopy??'0')+")");
    if(personalCopy)args.push(actor.id);
  }
  if(personal){where.push("d.topic NOT IN ('secret-staff','waitlist-staff','corporate-staff') AND d.actor=? AND d.state='delivered'");args.push(actor.id)}
  const shows=db().prepare('SELECT DISTINCT s.id,s.date,s.venue,s.time FROM message_deliveries d JOIN shows s ON s.id=d.show_id WHERE '+
    (where.join(' AND ')||'1')+' ORDER BY s.date DESC,s.time DESC,s.venue').all(...args) as unknown as {id:number;date:string;venue:Venue;time:string}[];
  if(filters.show){where.push('d.show_id=?');args.push(Number(filters.show)||-1)}
  if(filters.search?.trim()){
    where.push("instr(lower(coalesce(json_extract(d.body,'$.subject'),'')||' '||coalesce(json_extract(d.body,'$.message'),'')||' '||coalesce(d.reason,'')),lower(?))>0");
    args.push(filters.search.trim().slice(0,90));
  }
  if(filters.topic){where.push('d.topic=?');args.push(filters.topic)}
  if(filters.state){where.push('d.state=?');args.push(filters.state)}
  if(filters.q){
    where.push("instr(lower(d.ref),lower(?))>0");args.push(filters.q.trim().slice(0,90));
  }
  const base=' FROM message_deliveries d WHERE '+(where.join(' AND ')||'1');
  const store=db();
  const count=Number(store.prepare('SELECT count(*) count'+base).get(...args)?.count);
  const pages=Math.max(1,Math.ceil(count/20)),page=Math.max(1,Math.min(pages,Math.trunc(Number(filters.page)||1)));
  const rows=store.prepare(`SELECT d.outbox_id id,d.ref,d.processed,d.topic,d.state,d.attempts,d.reason,
    json_extract(d.body,'$.subject') subject,
    (SELECT e.action FROM events e WHERE e.target=d.ref AND e.action IN ('attendance.confirmed','attendance.declined')
      AND json_extract(e.data,'$.show')=d.show_id ORDER BY e.id DESC LIMIT 1) attendance
    ${base} ORDER BY d.processed DESC,d.outbox_id DESC LIMIT 20 OFFSET ?`).all(...args,(page-1)*20);
  const match=rows.find(r=>r.id===Number(filters.id));
  const item=match?store.prepare('SELECT body'+base+' AND d.outbox_id=?').get(...args,match.id):null;
  const body=item?.body?JSON.parse(String(item.body)) as ReturnType<typeof renderGuestMessage>:null;
  return {rows,count,pages,page,body,shows,pending:personal||scope?0:Number(store.prepare(`SELECT count(*) n FROM outbox o
    WHERE NOT EXISTS(SELECT 1 FROM message_deliveries d WHERE d.outbox_id=o.id)`).get()?.n)};
}
