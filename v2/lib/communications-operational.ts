import {recoverDietaryClaims} from './communications-dietary';
import {installOperationalNotices as install} from './communications-notice-storage';
import {expectInput,type Access} from './access';
import {accountVenues} from './accounts';
import {money,venues,zones,type Actor,type Venue} from './common';
import {followupRule,validateFollowup} from './communications-followup';
import {managementRouting,lastReviewSequence,noticeScope,staffNotices} from './communications-staff';
import {contract,verifyCorporateBooking} from './corporate-proof';
import {atomic,audit,db} from './db';
import {automaticReminderState} from './floor-automatic';
import {requestedQuoteBatch} from './quotes';
import {requireGrantOwner} from './scam-access';
import {staffAuthority,staffVenues} from './staff';

const attendance='attendance-confirmations',decline='attendance-declined';
const performanceTime=new Intl.DateTimeFormat('en-ZA',{dateStyle:'full',timeStyle:'short',timeZone:'Africa/Johannesburg'});
const locations=Object.keys(venues) as Venue[];
const invoice='invoice-request-reminders',corporate='corporate-payment-reminder',assignment='floor-assignment-paused';
const venueDate=new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeZone:'Africa/Johannesburg'});
const venueTime=new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Johannesburg'});
const calendar=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg'});
type Recipient={id:string;version:number;copy:'to'|'cc'};
type Topic=typeof attendance|typeof decline|typeof invoice|typeof corporate|typeof assignment;
type Rule={enabled:boolean;revision:number;activation:number;after:number};
const changed='This schedule or its recipients changed. Refresh before saving.';
const exists=(name:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);

// The queue uses the same accepted version, total and request as the reminder.
// No billing address, private acceptance identity or staff details leave here.
export function invoiceRequests(user:Actor,venue:Venue,page=1){
  expectInput(accountVenues(user).includes(venue),'Accounts access required.',403);
  const batch=requestedQuoteBatch(venue,page,0,Date.now());
  return {...batch,rows:batch.rows.map(({ref,reference,venue,version,totalCents,acceptedAt,requestedAt})=>
    ({ref,reference,venue,version,totalCents,acceptedAt,requestedAt}))};
}
function attendanceRule(venue:Venue):Rule&{confirmed:boolean;declined:boolean}{
  const row=db().prepare("SELECT data FROM events WHERE action='notification.attendance-schedule' AND target=? ORDER BY id DESC LIMIT 1").get(venue);
  return row?JSON.parse(String(row.data)):{enabled:false,confirmed:true,declined:true,revision:0,activation:0,after:0};
}
function invoiceRule(venue:Venue):Rule{
  const row=db().prepare("SELECT data FROM events WHERE action='notification.invoice-schedule' AND target=? ORDER BY id DESC LIMIT 1").get(venue);
  return row?JSON.parse(String(row.data)):{enabled:false,revision:0,activation:0,after:0};
}
export function saveOperationalSettings(access:Access,input:Record<string,unknown>,now=Date.now()){
  return atomic(()=>{
    const {user}=access;
    requireGrantOwner(user);
    const {revision,enabled,action}=input;
    expectInput(typeof input.venue==='string'&&locations.includes(input.venue as Venue)&&typeof enabled==='boolean','Choose a venue and schedule.');
    const venue=input.venue as Venue;
    install();
    if(action==='corporate-reminder'){
      const prior=followupRule(venue);
      expectInput(prior.revision===revision,changed,409);
      const rule={revision:revision+1,enabled,durationDays:input.durationDays as number,reminderDaysBefore:input.reminderDaysBefore as number};
      validateFollowup(rule);
      if(enabled===prior.enabled&&rule.durationDays===prior.durationDays&&rule.reminderDaysBefore===prior.reminderDaysBefore)return;
      audit(user.id,'notification.corporate-schedule',venue,rule);
      return;
    }
    if(action==='attendance-route'){
      const prior=attendanceRule(venue),route=managementRouting(venue,attendance);
      const {confirmed,declined}=input;
      expectInput(typeof confirmed==='boolean'&&typeof declined==='boolean','Choose whether each attendance email is on or off.');
      expectInput(prior.revision===revision&&route.revision===input.route,changed,409);
      expectInput(!enabled||route.recipients.some(r=>r.copy==='to'),'Save an active primary recipient before enabling reminders.');
      if(enabled===prior.enabled&&confirmed===prior.confirmed&&declined===prior.declined)return;
      audit(user.id,'notification.attendance-schedule',venue,{revision:revision+1,enabled,confirmed,declined,activation:now,after:lastReviewSequence()});
      return;
    }
    expectInput(action==='invoice-route','Choose a schedule.');
    const prior=invoiceRule(venue),route=managementRouting(venue,invoice);
    expectInput(prior.revision===revision&&route.revision===input.route,changed,409);
    expectInput(!enabled||route.recipients.some(r=>r.copy==='to'),'Save an active primary recipient before enabling reminders.');
    if(enabled===prior.enabled)return;
    audit(user.id,'notification.invoice-schedule',venue,{revision:revision+1,enabled,activation:now,after:lastReviewSequence()});
  },access.checkFresh);
}

function floorRecipients(user:Actor){
  const grant=staffAuthority(user);
  const roles=['super-admin','venue-manager','box-office-manager','box-office-staff','floor-manager'];
  return grant&&roles.includes(grant.role)?grant.venues:[];
}
function scope(user:Actor){
  const attendanceVenues=noticeScope(user,'attendance');
  return {[attendance]:attendanceVenues,[decline]:attendanceVenues,[invoice]:accountVenues(user),[corporate]:staffVenues(user,'bookings:manage'),[assignment]:floorRecipients(user)};
}
export function operationalAccess(user:Actor){
  return !!(accountVenues(user).length||staffVenues(user,'bookings:manage').length||staffVenues(user,'tables:manage').length);
}
export function operationalDesk(user:Actor){
  expectInput(operationalAccess(user),'Operational access required.',403);
  const allowed=scope(user);
  const owner=user.id==='owner'&&user.role==='owner';
  const routes=owner?[...staffNotices(user,'accounts').routes,...staffNotices(user,'attendance').routes]:[];
  const configurations=owner?locations.map(venue=>{
    const recipients=managementRouting(venue,invoice);
    const primary=recipients.recipients.filter(r=>r.copy==='to').length;
    const attendanceRoute=managementRouting(venue,attendance);
    const to=attendanceRoute.recipients.filter(r=>r.copy==='to').length;
    return {venue,attendance:attendanceRule(venue),attendanceRoute:attendanceRoute.revision,to,cc:attendanceRoute.recipients.length-to,
      invoice:invoiceRule(venue),corporate:followupRule(venue),route:recipients.revision,
      primary,copies:recipients.recipients.length-primary};
  }):[];
  // An inbox is private even for a supervisor. Re-authorise both current
  // venue access and the exact account generation of the original recipient.
  const rows=exists('staff_operational_notices')&&exists('auth_accounts')?
    db().prepare(`SELECT n.topic,n.event,n.venue,n.subject,n.detail,n.link,n.processed,json_extract(p.value,'$.copy') copy
      FROM staff_operational_notices n,json_each(n.audience) p JOIN auth_accounts a
        ON a.id=json_extract(p.value,'$.id') AND a.version=json_extract(p.value,'$.version')
      WHERE a.id=? AND a.enabled=1 AND a.factor IS NOT NULL AND a.role=?
        AND EXISTS(SELECT 1 FROM json_each(?) g,json_each(g.value) v WHERE g.key=n.topic AND v.value=n.venue)
      ORDER BY n.processed DESC,n.event DESC LIMIT 50`).all(user.id,user.role,JSON.stringify(allowed)):[];
  const floor=staffVenues(user,'tables:manage');
  const history=rows.map(row=>({topic:String(row.topic),venue:row.venue as Venue,event:String(row.event),subject:String(row.subject),
    detail:String(row.detail),link:row.topic===assignment&&!floor.includes(String(row.venue))?'':String(row.link),processed:Number(row.processed),copy:String(row.copy)}));
  return {configurations,routes,history};
}

function file(topic:Topic,venue:Venue,event:string,audience:Recipient[],subject:string,detail:string,link:string,now:number){
  if(!audience.some(m=>m.copy==='to'))return 0;
  const result=db().prepare(`INSERT INTO staff_operational_notices VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(topic,venue,event) DO NOTHING`).run(topic,venue,event,JSON.stringify(audience),subject,detail,link,now);
  if(result.changes)audit('local-scheduler','notification.operational-filed',event,{topic,venue,recipients:audience.length});
  return Number(result.changes);
}

function invoices(now:number){
  const day=calendar.format(now),start=Date.parse(day+'T08:00:00+02:00');
  if(now<start||now>=start+3600000||!exists('quote_actions'))return 0;
  let count=0;
  for(const venue of locations){
    const rule=invoiceRule(venue);
    if(!rule.enabled||rule.activation>=start||db().prepare('SELECT 1 FROM staff_operational_notices WHERE topic=? AND venue=? AND event=?')
      .get(invoice,venue,day))continue;
    const current=managementRouting(venue,invoice);
    if(!current.recipients.some(r=>r.copy==='to'))continue;
    const batch=requestedQuoteBatch(venue,1,Math.max(rule.after,current.after_id),now);
    if(!batch.total)continue;
    const remainder=batch.total-batch.rows.length,link='/payments/accounts?venue='+venue+'#requests';
    const detail=['Good morning,','',`There are currently ${batch.total} quotations awaiting invoicing.`,'',
      ...batch.rows.map(r=>`${r.reference} | ${r.customerName} | ${money(r.totalCents)} | ${venueDate.format(new Date(r.requestedAt))}`),
      ...(remainder?['',`${remainder} more requests are available in Zingara.`]:[]),'',link].join('\n');
    count+=file(invoice,venue,day,current.recipients,'Zingara | Invoices Awaiting Processing',detail,link,now);
  }
  return count;
}

function followups(now:number){
  if(!exists('corporate_contracts'))return 0;
  const rows=db().prepare(`SELECT b.id,a.id creator,a.name,a.version,a.role,s.venue
    FROM corporate_contracts c JOIN bookings b ON b.id=c.booking JOIN shows s ON s.id=b.show_id
    JOIN auth_accounts a ON a.id=json_extract(c.origin,'$.creator') AND a.version=json_extract(c.origin,'$.creatorVersion')
    WHERE a.enabled=1 AND a.factor IS NOT NULL AND b.source='corporate-direct' AND b.imported=0 AND b.archived=0
      AND b.status='pending_payment' AND b.payment='pending_payment' AND b.paid=0 AND b.balance>0
      AND json_extract(c.origin,'$.followup.reminder')<=? AND json_extract(c.origin,'$.followup.deadline')>?
      AND s.status NOT IN ('archived','venue_closure','cancelled') AND datetime(s.date||'T'||s.time||'+02:00')>datetime(?/1000,'unixepoch')
      AND NOT EXISTS(SELECT 1 FROM staff_operational_notices n WHERE n.topic=? AND n.venue=s.venue AND n.event=b.ref)
    ORDER BY json_extract(c.origin,'$.followup.deadline'),b.id LIMIT 500`).all(now,now,now,corporate);
  let count=0;
  for(const row of rows){
    const actor={id:String(row.creator),name:String(row.name),role:row.role as Actor['role']};
    if(!staffVenues(actor,'bookings:manage').includes(String(row.venue)))continue;
    const {b,origin,state}=contract(Number(row.id));
    verifyCorporateBooking(b.id);
    if(!origin.followup||origin.creator!==actor.id||origin.creatorVersion!==row.version||origin.venue!==row.venue||
      origin.date!==b.date||origin.time!==b.time)continue;
    const link='/corporate?ref='+encodeURIComponent(b.ref);
    const zone=state.seating.map(s=>zones[s.zoneId]).join(' + ')||(state.buyout?'Full Show Buyout':'');
    const detail=[`Hello ${actor.name||'Team'},`,'','1 Corporate booking requires payment follow-up.','',
      `${b.ref} · ${origin.companyName.trim()||'Corporate guest'}`,
      `${b.guests} guests · ${zone} · ${venues[b.venue]} · ${venueTime.format(new Date(b.date+'T'+b.time+'+02:00'))}`,
      `Outstanding: ${money(b.balance)}`,`Payment follow-up: ${venueTime.format(origin.followup.deadline)}`,
      'Action: Follow up on payment. If EFT/POP has been received, record it in Zingara.',`Open booking: ${link}`].join('\n');
    count+=file(corporate,b.venue,b.ref,[{id:actor.id,version:Number(row.version),copy:'to'}],
      'Zingara Corporate payment follow-up (1)',detail,link,now);
  }
  return count;
}

function floorAlerts(now:number){
  const rows=db().prepare(`SELECT e.id,e.data,s.id show,s.date,s.time,s.venue FROM events e
    JOIN shows s ON s.id=CAST(e.target AS INTEGER) WHERE e.action='floor.assignment-control'
      AND json_extract(e.data,'$.state')='threshold_paused'
      AND e.id=(SELECT max(c.id) FROM events c WHERE c.action=e.action AND c.target=e.target)
      AND s.status NOT IN ('archived','cancelled','venue_closure') AND s.buyout=0 AND s.date>=?
    ORDER BY s.date,s.time,s.id`).all(calendar.format(now));
  if(!rows.length)return 0;
  const eligible=db().prepare('SELECT id,role,name,version FROM auth_accounts WHERE enabled=1 AND factor IS NOT NULL')
    .all().map(r=>({id:String(r.id),version:Number(r.version),venues:floorRecipients({id:String(r.id),role:r.role as Actor['role'],name:String(r.name)})}));
  let count=0;
  for(const row of rows){
    const id=Number(row.show),venue=row.venue as Venue;
    const current=automaticReminderState(id);
    const start=Date.parse(row.date+'T'+row.time+'+02:00');
    if(!current.global||current.venue!==venue||current.revision!==row.id||current.state!=='threshold_paused'||!(start>now))continue;
    const audience=eligible.filter(a=>a.venues.includes(venue)).map(({id,version}):Recipient=>({id,version,copy:'to'}));
    const link='/floor?show='+id,event=id+':'+current.revision;
    const performance=[venues[venue],row.date,String(row.time).slice(0,5)].join(' · ');
    const {action,guests,percent,threshold,remainingTicketCapacity}=JSON.parse(String(row.data));
    const detail=[guests,percent,threshold,remainingTicketCapacity].every(Number.isFinite)?
      `${performance}: ${guests} guests (${percent}%) reached the ${threshold}% physical-layout threshold. Automatic assignment paused; ${remainingTicketCapacity} ticket-sale seats remain.`:
      `${performance}: Automatic table assignment needs Box Office review.`;
    if(action==='threshold-reached')count+=file(assignment,venue,'threshold:'+event,audience,'Automatic Assignment Paused',detail,link,now);
    if(count>=10)break;
    if(start<=now+current.defaults.days*86400000)
      count+=file(assignment,venue,'review:'+event,audience,'Table Assignment Review',
        `${performance}: review the remaining physical seating and decide whether to continue manual allocation or resume automatic assignment. Ticket sales remain open.`,link,now);
    if(count>=10)break;
  }
  return count;
}

export function runOperationalNotices(now:number){
  expectInput(db().isTransaction,'A dispatch transaction is required.',409);
  if(!exists('auth_accounts'))return 0;
  // Keep unrelated queues moving on a storage or integrity error. Leave a
  // bounded, non-sensitive marker. The next pass retries the same event.
  let count=0;
  for(const [topic,dispatch] of [[corporate,followups],[invoice,invoices],[assignment,floorAlerts],[attendance,attendanceNotices],['dietary-order',recoverDietaryClaims]] as const){
    db().exec('SAVEPOINT operational_batch');
    try{
      if(!exists('staff_operational_notices'))install();
      const saved=dispatch(now);
      db().exec('RELEASE operational_batch');
      count+=saved;
    }catch{
      db().exec('ROLLBACK TO operational_batch; RELEASE operational_batch');
      const slot=topic+':'+Math.floor(now/900000);
      if(!db().prepare("SELECT 1 FROM events WHERE action='notification.operational-pending' AND target=?").get(slot))
        audit('local-scheduler','notification.operational-pending',slot,{topic});
    }
  }
  return count;
}

// Use the same response version as the guest and the performance anchor as
// the register. A later answer supersedes an unfiled response. A decline has
// its own operational alert even when the email event has been switched off.
function attendanceNotices(now:number,only?:number){
  if(!exists('guest_orders')||!exists('staff_notice_routes')||!exists('message_deliveries'))return 0;
  let count=0;
  for(const venue of locations){
    const route=managementRouting(venue,attendance);
    if(!route.recipients.some(r=>r.copy==='to'))continue;
    const rule=attendanceRule(venue);
    const rows=db().prepare(`WITH answers AS (
      SELECT e.id,s.venue,s.date,s.time,b.ref,b.guests,c.name,e.action='attendance.confirmed' yes,
        b.id||':'||s.id||':'||json_extract(e.data,'$.version') event
      FROM events e JOIN bookings b ON b.ref=e.target JOIN shows s ON s.id=b.show_id
      JOIN guest_orders o ON o.ref=e.target AND o.booking_id=b.id AND o.actor=e.actor JOIN customers c ON c.id=b.customer_id
      WHERE e.action IN ('attendance.confirmed','attendance.declined') AND e.id>? ${only?'AND e.id=?':''}
        AND s.venue=? AND json_extract(e.data,'$.atVenue')=s.venue AND json_extract(e.data,'$.show')=s.id
        AND b.status='confirmed' AND b.payment IN ('deposit_paid','fully_paid','comp_vip') AND b.archived=0 AND b.imported=0
        AND s.status NOT IN ('cancelled','archived','venue_closure') AND datetime(s.date||'T'||s.time||'+02:00','+6 hours')>datetime(?/1000,'unixepoch')
        AND EXISTS(SELECT 1 FROM message_deliveries d WHERE d.ref=b.ref AND d.actor=o.actor AND d.topic='pre-show' AND d.show_id=s.id AND d.state='delivered')
        AND NOT EXISTS(SELECT 1 FROM events l WHERE l.target=e.target AND l.action IN ('attendance.confirmed','attendance.declined')
          AND json_extract(l.data,'$.show')=s.id AND l.id>e.id)
    ) SELECT * FROM answers a WHERE event IS NOT NULL AND (
      (yes=0 AND NOT EXISTS(SELECT 1 FROM staff_operational_notices n WHERE n.topic='attendance-declined' AND n.venue=a.venue AND n.event=a.event))
      OR (id>? AND (yes=1 AND ? OR yes=0 AND ?) AND NOT EXISTS(SELECT 1 FROM staff_operational_notices n
        WHERE n.topic='attendance-confirmations' AND n.venue=a.venue AND n.event=a.event))
    ) ORDER BY id LIMIT 50`).all(route.after_id,...(only?[only]:[]),venue,now,rule.after,
      Number(rule.enabled&&rule.confirmed),Number(rule.enabled&&rule.declined));
    for(const row of rows){
      const event=String(row.event),link='/bookings?selected='+encodeURIComponent(String(row.ref));
      if(rule.enabled&&Number(row.id)>rule.after&&(row.yes?rule.confirmed:rule.declined)){
        const subject=`${row.yes?'Guest attending':'Guest cannot attend'} · ${row.ref}`;
        const date=new Date(row.date+'T'+String(row.time).slice(0,5)+':00+02:00');
        const detail=[row.yes?'A guest has confirmed that they will attend.':'A guest has confirmed that they cannot attend.',
          '',`Booking: ${row.ref}`,`Guest: ${row.name||'Guest'}`,`Guests: ${row.guests}`,`Venue: ${venue}`,
          `Performance: ${performanceTime.format(date)}`,'',
          row.yes?'The booking remains active. This response does not mark the guest as arrived.':
            'The booking remains active and requires Box Office review.'].join('\n');
        count+=file(attendance,venue,event,route.recipients,subject,detail,link,now);
      }
      if(!row.yes)count+=file(decline,venue,event,route.recipients,'Guest Cannot Attend',
        `${row.ref} can no longer attend. The booking remains active and requires Box Office review.`,link,now);
    }
  }
  return count;
}

export function notifyAttendance(now:number){
  expectInput(db().isTransaction,'A response transaction is required.',409);
  if(!exists('staff_notice_routes'))return;
  const event=lastReviewSequence();
  // Bind this response before the next one can be accepted. Only failures
  // with a still-current reply can be retried by the normal dispatch pass.
  db().exec('SAVEPOINT attendance_notice');
  try{
    if(!exists('staff_operational_notices'))install();
    attendanceNotices(now,event);
    db().exec('RELEASE attendance_notice');
  }catch{
    db().exec('ROLLBACK TO attendance_notice; RELEASE attendance_notice');
    audit('local-scheduler','notification.attendance-pending',String(event));
  }
}
