import {createHash} from 'node:crypto';
import {getUnverifiedBulkDeliveryGuidance} from '@/lib/staffActionGuidance';
import {communicationVariableHints,defaultCommunicationTemplates,isOperationallyActiveBooking,type DemoBooking,type CommunicationTemplate} from '@/lib/zingaraDemo';
import {atomic,audit,db} from './db';
import {expectInput,owner,type Access} from './access';
import {staffVenues} from './staff';
import {venues,showDate,type Actor,type Venue} from './common';
import {pausedFor} from './communications-pauses';
import {rules} from './communications';
import {invitationText} from './communications-reviews';
import {format,guestInboxSql,renderGuestMessage} from './guest-copy';
import {admissionCode,verifyTicketBooking} from './admission';
import {assertBookingEditor} from './booking-locks';
import {readPayments} from './calendar-financial';

type Input=Record<string,unknown>;
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Version={venue:Venue;name:string;revision:number;subject:string;message:string;created:string};
type Resend='ticket-resend'|'confirmation-resend';
function install(){
  db().exec(`CREATE TABLE IF NOT EXISTS message_templates (
    venue TEXT NOT NULL,name TEXT NOT NULL COLLATE NOCASE,revision INTEGER NOT NULL,actor TEXT NOT NULL,
    subject TEXT NOT NULL,message TEXT NOT NULL,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(venue,name,revision)
  );
  CREATE TABLE IF NOT EXISTS manual_message_templates (
    venue TEXT NOT NULL,template TEXT NOT NULL,revision INTEGER NOT NULL,actor TEXT NOT NULL,channel TEXT NOT NULL,
    subject TEXT NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(venue,template,revision)
  );
  CREATE TRIGGER IF NOT EXISTS manual_template_keep BEFORE DELETE ON manual_message_templates
    BEGIN SELECT RAISE(ABORT,'Retain manual template versions'); END;
  CREATE TRIGGER IF NOT EXISTS manual_template_fixed BEFORE UPDATE ON manual_message_templates
    BEGIN SELECT RAISE(ABORT,'Immutable manual template history'); END;
  CREATE TRIGGER IF NOT EXISTS message_template_keep BEFORE DELETE ON message_templates
    BEGIN SELECT RAISE(ABORT,'Retain template versions'); END;
  CREATE TRIGGER IF NOT EXISTS message_template_fixed BEFORE UPDATE ON message_templates
    BEGIN SELECT RAISE(ABORT,'Immutable template history'); END;
  CREATE UNIQUE INDEX IF NOT EXISTS custom_request ON outbox(json_extract(payload,'$.request'))
    WHERE topic='custom-message';
  CREATE UNIQUE INDEX IF NOT EXISTS resend_request ON outbox(json_extract(payload,'$.request'))
    WHERE topic IN ('ticket-resend','confirmation-resend');`);
}
function scope(user:Actor){
  const allowed=staffVenues(user,'communications:manage');
  expectInput(allowed.length,'Communications access required.',403);
  return allowed;
}
// Both the Booking Management workspace and its communication action must
// be available for the same venue (admin/page.tsx:7228,38010,39822).
function resendScope(user:Actor){
  const visible=[...staffVenues(user,'bookings:manage'),...staffVenues(user,'tickets:validate')];
  return scope(user).filter(venue=>visible.includes(venue));
}
function validate(input:Input){
  expectInput(typeof input.message==='string'&&input.message.trim()&&input.message.length<=4000&&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(input.message),'Enter a message up to 4000 characters.');
  expectInput(typeof input.subject==='string'&&input.subject.length<=180&&!/[\x00-\x1f\x7f]/.test(input.subject),'Check the subject.');
  const subject=input.subject.trim()||'Zingara guest message';
  const message=input.message.trim();
  expectInput([subject,message].every(text=>!/[{}]/.test(text.replace(/\{\{\s*(customerName|bookingRef|partySize|showDate|showTime)\s*\}\}/g,''))),
    'Choose a supported guest field.');
  return {subject,message};
}
export function composeOptions(user:Actor){
  const allowed=scope(user);
  install();
  const versions=db().prepare(`SELECT venue,name,revision,subject,message,created FROM message_templates
    WHERE venue IN (SELECT value FROM json_each(?)) ORDER BY venue,name,revision DESC`)
    .all(JSON.stringify(allowed)) as unknown as Version[];
  const shows=db().prepare(`SELECT id,venue,date,time FROM shows s WHERE venue IN (SELECT value FROM json_each(?))
    AND EXISTS(SELECT 1 FROM bookings b WHERE b.show_id=s.id AND b.archived=0)
    ORDER BY date DESC,time DESC,id`).all(JSON.stringify(allowed)) as unknown as {id:number;venue:Venue;date:string;time:string}[];
  const edits=db().prepare(`SELECT venue,template,revision,channel,subject,body FROM manual_message_templates
    WHERE venue IN (SELECT value FROM json_each(?)) ORDER BY template,revision DESC`)
    .all(JSON.stringify(allowed)) as unknown as {venue:Venue;template:string;revision:number;channel:string;subject:string;body:string}[];
  return {edits:edits.map(row=>({...row})),templates:defaultCommunicationTemplates,variables:communicationVariableHints,
    versions:versions.map(v=>({...v})),venues:allowed as Venue[],resendVenues:resendScope(user),manage:user.role==='owner',shows:shows.map(s=>({...s}))};
}
function saveTemplate(user:Actor,input:Input){
  owner(user);
  const {name,venue,revision}=input;
  expectInput(typeof name==='string'&&name.trim()&&name.length<=70&&!/[\x00-\x1f\x7f]/.test(name),'Name the custom template.');
  expectInput(typeof venue==='string'&&scope(user).includes(venue),'Venue unavailable.',403);
  const {subject,message}=validate(input);
  const previous=db().prepare('SELECT revision,subject,message FROM message_templates WHERE venue=? AND name=? ORDER BY revision DESC LIMIT 1')
    .get(venue,name.trim());
  expectInput((previous?.revision??0)===revision,'Template changed. Reload the latest version.',409);
  const next=Number(revision)+1;
  if(previous?.subject===subject&&previous.message===message)return {saved:true};
  db().prepare('INSERT INTO message_templates(venue,name,revision,actor,subject,message) VALUES(?,?,?,?,?,?)')
    .run(venue,name.trim(),next,user.id,subject,message);
  audit(user.id,'communication.template-saved',venue,{name:name.trim(),revision:next});
  return {saved:true};
}
function manualTemplate(user:Actor,input:Input,save:boolean){
  const original=defaultCommunicationTemplates.find(t=>t.id===input.template);
  const {venue,subject,message,channel}=input;
  expectInput(original&&typeof venue==='string'&&scope(user).includes(venue),'Template unavailable.',404);
  const scheduled=['show-reminder','post-show-review'].includes(original.trigger);
  if(scheduled){
    expectInput(!save,'Scheduled templates use the notification settings.',409);
    return original;
  }
  expectInput(typeof channel==='string'&&['email','sms','push'].includes(channel)&&
    typeof subject==='string'&&subject.trim()&&subject.length<=180&&!/[\x00-\x1f\x7f]/.test(subject)&&
    typeof message==='string'&&message.trim()&&message.length<=4000&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(message),
    'Check the template subject, channel and message.');
  const fields:Set<string>=new Set(communicationVariableHints);
  for(const text of [subject,message])expectInput(!/[{}]/.test(text.replace(/\{\{\s*(\w+)\s*\}\}/g,
    (token,key)=>fields.has(key)?'':token)),'Choose a supported message field.');
  const template={...original,subject:subject.trim(),body:message.trim(),channel:channel as CommunicationTemplate['channel']};
  if(save){
    const prior=db().prepare('SELECT revision FROM manual_message_templates WHERE venue=? AND template=? ORDER BY revision DESC LIMIT 1')
      .get(venue,original.id);
    const revision=Number(prior?.revision??0);
    expectInput(input.revision===revision,'Template changed. Reload the latest version.',409);
    db().prepare('INSERT INTO manual_message_templates(venue,template,revision,actor,channel,subject,body) VALUES(?,?,?,?,?,?,?)')
      .run(venue,original.id,revision+1,user.id,channel,template.subject,template.body);
    audit(user.id,'communication.manual-template',original.id,{atVenue:venue,revision:revision+1,channel});
  }
  return template;
}
function previewTemplate(template:CommunicationTemplate,show:number,venue:string){
  const preShow=template.trigger==='show-reminder'&&template.channel==='email';
  const review=template.trigger==='post-show-review';
  const sender=template.channel==='email'?(review?'Zingara':'Zingara Bookings')+' <bookings@zingara.co.za>':undefined;
  const row=db().prepare("SELECT 1 FROM sqlite_schema WHERE name='guest_orders'").get()&&
    db().prepare(`SELECT b.ref FROM bookings b JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
      JOIN shows s ON s.id=b.show_id WHERE b.show_id=? AND s.venue=? AND b.imported=0 AND b.archived=0 AND b.status='confirmed'
      AND b.source='online' AND b.payment IN ('deposit_paid','fully_paid') AND ${guestInboxSql} ORDER BY b.id DESC LIMIT 1`).get(show,venue);
  if(review)return {subject:template.subject,message:invitationText,sender};
  if(!row)return {subject:template.subject,message:template.body,sender,sample:'Fallback wording · No matching linked booking'};
  const {subject,message}=renderGuestMessage(String(row.ref),preShow?'pre-show':'booking-confirmation',
    undefined,undefined,preShow?undefined:template);
  return {subject,message,sender,sample:'Preview · '+row.ref};
}
function audience(user:Actor,input:Input){
  const {show,channel}=input;
  expectInput(typeof show==='number'&&Number.isSafeInteger(show)&&typeof channel==='string'&&['email','sms','push'].includes(channel),
    'Select a show and channel.');
  const performance=db().prepare('SELECT id,venue,date,time FROM shows WHERE id=?').get(show);
  expectInput(performance&&scope(user).includes(String(performance.venue))&&
    (input.venue===undefined||performance.venue===input.venue),'Show unavailable.',404);
  const template=input.action==='audience-template'?manualTemplate(user,input,false):null;
  const preview=template?previewTemplate(template,show,String(performance.venue)):validate(input);
  if(!template)expectInput(!preview.subject.includes('{{')&&!preview.message.includes('{{'),'Enter a show-wide message without guest fields.');
  const rows=db().prepare('SELECT id,status,guests FROM bookings WHERE show_id=? AND archived=0').all(show);
  const active=rows.filter(r=>(template?.trigger!=='show-reminder'||r.status!=='checked_in')&&isOperationallyActiveBooking({status:String(r.status).replaceAll('_','-') as DemoBooking['status']}));
  return {broadcast:true,...preview,active:active.length,guests:active.reduce((n,r)=>n+Number(r.guests),0),
    notice:active.length?getUnverifiedBulkDeliveryGuidance().message:'No active bookings are available for this broadcast.'};
}
type Target={id:number;actor:string;ref:string;customer_id:number;venue:Venue;date:string;time:string;guests:number;show:number;name:string;email:string};
function recipient(user:Actor,ref:unknown,venue:unknown){
  expectInput(typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/i.test(ref.trim()),'Enter a booking reference.');
  const destinations=scope(user);
  const missing='No eligible guest inbox for this booking.';
  expectInput(db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='guest_orders'").get(),missing,404);
  const row=db().prepare(`SELECT b.id,b.ref,b.customer_id,b.guests,o.actor,s.id show,s.venue,s.date,s.time,
    json_extract(b.details,'$.customer.name') name,json_extract(b.details,'$.customer.email') email
    FROM bookings b JOIN guest_orders o ON o.ref=b.ref AND o.booking_id=b.id JOIN shows s ON s.id=b.show_id
    WHERE b.ref=? AND b.source='online' AND b.imported=0 AND b.archived=0 AND b.status IN('confirmed','checked_in')
      AND b.payment IN('fully_paid','deposit_paid') AND ${guestInboxSql}`)
    .get(ref.trim().toUpperCase()) as unknown as Target|undefined;
  expectInput(row&&row.venue===venue&&destinations.includes(row.venue),missing,404);
  expectInput(row.name&&row.email&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)&&!/[\x00-\x1f\x7f]/.test(row.name),
    'Email address required. No communication was sent.',409);
  return row;
}
function custom(user:Actor,row:Target,input:Input,now:number){
    const fields:Record<string,string>={customerName:row.name,bookingRef:row.ref,partySize:String(row.guests),
      showDate:showDate(row.date),showTime:row.time};
    const render=(line:string)=>line.replace(/\{\{\s*(\w+)\s*\}\}/g,(_,field)=>fields[field]);
    const draft=validate(input);
    // A custom note is filed through the standard branded wrapper. Include
    // the same age policy in the preview and bind that copy to the approval.
    const envelope=format(row.email,render(draft.subject),[render(draft.message)]);
    const {subject,message}=envelope;
    const version=hash([user.id,row,draft,subject,message]);
    const rule=rules().find(item=>item.topic==='custom-message')!;
    const paused=pausedFor(row.id,'custom_message',now);
    const reason=!rule.enabled?'Notification disabled.':paused?'Email updates are temporarily paused for this customer.':null;
    return {envelope,version,reason};
}
function currentNotice(user:Actor,row:Target,topic:Resend,now:number){
  const unavailable='Review the current booking and its issued tickets before resending.';
  assertBookingEditor(user,row.ref,row.id);
  const store=db();
  const source=store.prepare(`SELECT b.paid,b.balance,b.payment,b.total,t.id ticket,t.status
    FROM bookings b JOIN events e ON e.target=b.ref AND e.action='booking.created' AND e.actor=?
    JOIN tickets t ON t.booking_id=b.id
    WHERE b.id=? AND b.status='confirmed' ORDER BY t.id LIMIT 1`).get(row.actor,row.id);
  expectInput(source,unavailable,409);
  verifyTicketBooking(row.ref,row.show);
  readPayments([{id:String(row.id),amountPaid:Number(source.paid)/100}]);
  // Only verify that the current lead pass can still open. Its secret is
  // never returned to staff, embedded in the message or written to the log.
  if(topic==='ticket-resend')expectInput(source.status==='valid'&&admissionCode(Number(source.ticket),row.show),unavailable,409);
  const rule=rules().find(item=>item.topic==='booking-confirmation')!;
  const ticket=topic==='ticket-resend';
  const paused=pausedFor(row.id,ticket?'ticket_resend':'booking_update',now);
  const reason=!ticket&&!rule.enabled?'Notification disabled.':paused?'Email updates are temporarily paused for this customer.':null;
  const envelope=renderGuestMessage(row.ref,ticket?'ticket-resend':'booking-confirmation');
  const version=hash([user.id,row,topic,source,envelope.subject,envelope.message]);
  return {envelope,version,reason};
}
export function compose(access:Access,input:Input,now=Date.now()){
  const {user}=access;
  return atomic(()=>{
    scope(user);
    install();
    if(input.action==='template')return saveTemplate(user,input);
    if(input.action==='manual-template'){manualTemplate(user,input,true);return {saved:true}}
    if(input.action==='broadcast-preview'||input.action==='audience-template')return audience(user,input);
    expectInput(input.action==='preview'||input.action==='file','Choose a communication action.');
    const topic=input.kind===undefined?'custom-message':input.kind;
    if(topic!=='custom-message'){
      expectInput((topic==='ticket-resend'||topic==='confirmation-resend')&&Object.keys(input).every(key=>
        ['kind','action','ref','venue','request','version'].includes(key)),'Choose the original message.');
      expectInput(typeof input.venue==='string'&&resendScope(user).includes(input.venue),'Booking access required.',403);
    }
    const row=recipient(user,input.ref,input.venue);
    const {envelope,version,reason}=topic==='custom-message'?custom(user,row,input,now):currentNotice(user,row,topic,now);
    const {subject,message}=envelope;
    const request=input.request;
    if(input.action==='preview')return {subject,message,version,recipient:row.name+' · '+row.email,venue:venues[row.venue],reason};
    expectInput(input.version===version&&typeof request==='string'&&/^[a-f0-9-]{36}$/i.test(request),
      'The booking or message changed. Preview again.',409);
    const prior=db().prepare(`SELECT d.outbox_id id,d.state,json_extract(q.payload,'$.version') version,d.reason
      FROM outbox q JOIN message_deliveries d ON d.outbox_id=q.id WHERE (q.topic='custom-message' OR q.topic IN ('ticket-resend','confirmation-resend'))
        AND json_extract(q.payload,'$.request')=?`).get(request);
    if(prior){
      expectInput(prior.version===version,'This request was already used.',409);
      return {id:Number(prior.id),replay:true,reason:prior.reason};
    }
    // Explicit resends and custom messages have a 60-second replay window,
    // separate from the original automated confirmation and its receipt.
    const content=hash([row.id,row.customer_id,row.actor,row.email,subject,message]);
    const recent=db().prepare(`SELECT d.outbox_id id FROM message_deliveries d JOIN outbox q ON q.id=d.outbox_id
      WHERE d.topic=? AND d.ref=? AND d.state='delivered' AND d.processed>=?
      AND json_extract(q.payload,'$.content')=? LIMIT 1`).get(topic,row.ref,now-60000,content);
    if(recent)return {id:Number(recent.id),replay:true,reason:null};
    const id=Number(db().prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,?,?)")
      .run(row.id,topic,JSON.stringify({ref:row.ref,request,version,content})).lastInsertRowid);
    const body=reason?null:JSON.stringify(envelope);
    db().prepare('INSERT INTO message_deliveries VALUES(?,?,?,?,?,?,?,?,1,?)')
      .run(id,row.ref,topic,row.show,row.actor,reason?'suppressed':'delivered',body,now,reason);
    audit(user.id,'communication.'+topic,row.ref,{id,show:row.show,atVenue:row.venue,suppressed:!!reason});
    return {id,reason,replay:false};
  },input.action==='preview'||input.action==='broadcast-preview'?access.check:access.checkFresh);
}
