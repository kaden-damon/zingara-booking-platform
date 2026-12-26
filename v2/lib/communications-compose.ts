import {createHash} from 'node:crypto';
import {getUnverifiedBulkDeliveryGuidance} from '@/lib/staffActionGuidance';
import {isOperationallyActiveBooking,type DemoBooking} from '@/lib/zingaraDemo';
import {atomic,audit,db} from './db';
import {expectInput,owner,type Access} from './access';
import {staffVenues} from './staff';
import {venues,showDate,type Actor,type Venue} from './common';
import {pausedFor} from './communications-pauses';
import {rules} from './communications';
import {format,guestInboxSql} from './guest-copy';

type Input=Record<string,unknown>;
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Version={venue:Venue;name:string;revision:number;subject:string;message:string;created:string};
const topic='custom-message';
function install(){
  db().exec(`CREATE TABLE IF NOT EXISTS message_templates (
    venue TEXT NOT NULL,name TEXT NOT NULL COLLATE NOCASE,revision INTEGER NOT NULL,actor TEXT NOT NULL,
    subject TEXT NOT NULL,message TEXT NOT NULL,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(venue,name,revision)
  );
  CREATE TRIGGER IF NOT EXISTS message_template_keep BEFORE DELETE ON message_templates
    BEGIN SELECT RAISE(ABORT,'Retain template versions'); END;
  CREATE TRIGGER IF NOT EXISTS message_template_fixed BEFORE UPDATE ON message_templates
    BEGIN SELECT RAISE(ABORT,'Immutable template history'); END;
  CREATE UNIQUE INDEX IF NOT EXISTS custom_request ON outbox(json_extract(payload,'$.request'))
    WHERE topic='custom-message';`);
}
function scope(user:Actor){
  const allowed=staffVenues(user,'communications:manage');
  expectInput(allowed.length,'Communications access required.',403);
  return allowed;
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
  return {versions:versions.map(v=>({...v})),venues:allowed as Venue[],manage:user.role==='owner',shows:shows.map(s=>({...s}))};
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
function audience(user:Actor,input:Input){
  const {show,channel}=input;
  expectInput(typeof show==='number'&&Number.isSafeInteger(show)&&['email','sms','push'].includes(String(channel)),'Select a performance and channel.');
  const performance=db().prepare('SELECT id,venue,date,time FROM shows WHERE id=?').get(show);
  expectInput(performance&&scope(user).includes(String(performance.venue)),'Performance unavailable.',404);
  const {subject,message}=validate(input);
  expectInput(!subject.includes('{{')&&!message.includes('{{'),'Enter a show-wide message without guest fields.');
  const rows=db().prepare('SELECT id,status,guests FROM bookings WHERE show_id=? AND archived=0').all(show);
  const active=rows.filter(r=>isOperationallyActiveBooking({status:String(r.status).replaceAll('_','-') as DemoBooking['status']}));
  return {broadcast:true,subject,message,active:active.length,guests:active.reduce((n,r)=>n+Number(r.guests),0),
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
export function compose(access:Access,input:Input,now=Date.now()){
  const {user}=access;
  return atomic(()=>{
    scope(user);
    install();
    if(input.action==='template')return saveTemplate(user,input);
    if(input.action==='broadcast-preview')return audience(user,input);
    expectInput(input.action==='preview'||input.action==='file','Choose a communication action.');
    const row=recipient(user,input.ref,input.venue);
    const fields:Record<string,string>={customerName:row.name,bookingRef:row.ref,partySize:String(row.guests),
      showDate:showDate(row.date),showTime:row.time};
    const render=(line:string)=>line.replace(/\{\{\s*(\w+)\s*\}\}/g,(_,field)=>fields[field]);
    const draft=validate(input);
    // A custom note is filed through the standard branded wrapper. Include
    // the same age policy in the preview and bind that copy to the approval.
    const envelope=format(row.email,render(draft.subject),[render(draft.message)]);
    const {subject,message}=envelope;
    const version=hash([user.id,row,draft,subject,message]);
    const request=input.request;
    const rule=rules().find(item=>item.topic===topic)!;
    const paused=pausedFor(row.id,'custom_message',now);
    const reason=!rule.enabled?'Notification disabled.':paused?'Email updates are temporarily paused for this customer.':null;
    if(input.action==='preview')return {subject,message,version,recipient:row.name+' · '+row.email,venue:venues[row.venue],reason};
    expectInput(input.version===version&&typeof request==='string'&&/^[a-f0-9-]{36}$/i.test(request),
      'The booking or message changed. Preview again.',409);
    const prior=db().prepare(`SELECT d.outbox_id id,d.state,json_extract(q.payload,'$.version') version,d.reason
      FROM outbox q JOIN message_deliveries d ON d.outbox_id=q.id WHERE q.topic='custom-message'
        AND json_extract(q.payload,'$.request')=?`).get(request);
    if(prior){
      expectInput(prior.version===version,'This request was already used.',409);
      return {id:Number(prior.id),replay:true,reason:prior.reason};
    }
    // Mirror the 60-second custom replay window, separately from once-only transactional messages.
    const content=hash([row.id,row.customer_id,row.actor,row.email,subject,message]);
    const recent=db().prepare(`SELECT d.outbox_id id FROM message_deliveries d JOIN outbox q ON q.id=d.outbox_id
      WHERE d.topic='custom-message' AND d.ref=? AND d.state='delivered' AND d.processed>=?
      AND json_extract(q.payload,'$.content')=? LIMIT 1`).get(row.ref,now-60000,content);
    if(recent)return {id:Number(recent.id),replay:true,reason:null};
    const id=Number(db().prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'custom-message',?)")
      .run(row.id,JSON.stringify({ref:row.ref,request,version,content})).lastInsertRowid);
    const body=reason?null:JSON.stringify(envelope);
    db().prepare('INSERT INTO message_deliveries VALUES(?,?,?,?,?,?,?,?,1,?)')
      .run(id,row.ref,topic,row.show,row.actor,reason?'suppressed':'delivered',body,now,reason);
    audit(user.id,'communication.custom-message',row.ref,{id,show:row.show,suppressed:!!reason});
    return {id,reason,replay:false};
  },input.action==='preview'||input.action==='broadcast-preview'?access.check:access.checkFresh);
}
