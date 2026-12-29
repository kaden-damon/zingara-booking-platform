import {randomUUID} from 'node:crypto';
import {
  defaultPlatformFeedbackEmailTemplate,platformFeedbackCampaignStatus,platformFeedbackCampaignKey,
  platformFeedbackMessage,validatePlatformFeedbackSubmission,validatePlatformFeedbackEmailTemplate,
  normalizePlatformFeedbackEmail,getPlatformFeedbackEligibilityReason,type PlatformFeedbackEmailTemplate
} from '@/lib/platformFeedback';
import {atomic,audit,db} from './db';
import {expectInput,type Access} from './access';
import type {Actor,Venue} from './common';
import {assertStaffAvailable} from './maintenance';
import {staffAuthority,staffVenues} from './staff';
import {reviewVenues} from './communications-reviews';
import {noticeIdentity} from './communications-notice-storage';
import {pausedFor} from './communications-pauses';
import {format,guestReply,guestInboxSql} from './guest-copy';

type Input=Record<string,unknown>;
type Content=NonNullable<ReturnType<typeof validatePlatformFeedbackSubmission>['value']>;
type Candidate={booking:number;customer:number;show:number;venue:Venue;actor:string;ref:string;name:string;
  email:string;phone:string;status:string;payment:string;date:string;time:string};
const day=86_400_000;
const topic='booking-feedback';
const requestPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// Delivery is a local inbox record. The random identifier only selects an
// invitation belonging to the signed-in account. It grants no access itself.
export function installBookingFeedback(){
  db().exec(`CREATE TABLE IF NOT EXISTS booking_feedback_templates(
    revision INTEGER PRIMARY KEY, actor TEXT NOT NULL, at INTEGER NOT NULL, template TEXT NOT NULL CHECK(json_valid(template))
  );
  CREATE TABLE IF NOT EXISTS booking_feedback_invitations(
    id TEXT PRIMARY KEY,actor TEXT NOT NULL,identity TEXT NOT NULL,issuer TEXT NOT NULL,request TEXT NOT NULL,
    issued INTEGER NOT NULL,expires INTEGER NOT NULL,booking INTEGER REFERENCES bookings,customer INTEGER REFERENCES customers,
    show INTEGER REFERENCES shows,venue TEXT,email TEXT,delivery INTEGER UNIQUE NOT NULL REFERENCES message_deliveries,
    UNIQUE(actor,request),UNIQUE(email),CHECK(expires>issued),
    CHECK((booking IS NULL AND customer IS NULL AND show IS NULL AND venue IS NULL AND email IS NULL)
      OR (booking IS NOT NULL AND customer IS NOT NULL AND show IS NOT NULL AND venue IS NOT NULL AND email IS NOT NULL))
  );
  CREATE INDEX IF NOT EXISTS feedback_request ON booking_feedback_invitations(request);
  CREATE TABLE IF NOT EXISTS booking_feedback_submissions(
    id TEXT PRIMARY KEY REFERENCES booking_feedback_invitations,submitted INTEGER NOT NULL,content TEXT NOT NULL CHECK(json_valid(content)),
    status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN('submitted','resolved'))
  );
  CREATE INDEX IF NOT EXISTS feedback_queue ON booking_feedback_submissions(submitted,id);
  CREATE TABLE IF NOT EXISTS booking_feedback_actions(
    id TEXT NOT NULL REFERENCES booking_feedback_submissions,revision INTEGER NOT NULL,actor TEXT NOT NULL,staff TEXT NOT NULL,
    at INTEGER NOT NULL,kind TEXT NOT NULL CHECK(kind IN('mark','undo','reply')),request TEXT UNIQUE,
    delivery INTEGER UNIQUE REFERENCES message_deliveries,PRIMARY KEY(id,revision),
    CHECK((kind='reply')=(delivery IS NOT NULL)),CHECK((kind='reply')=(request IS NOT NULL))
  );`);
  for(const part of ['templates','invitations','submissions','actions']){
    const table='booking_feedback_'+part;
    db().exec(`CREATE TRIGGER IF NOT EXISTS ${table}_fixed BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'Immutable feedback'); END;
      CREATE TRIGGER IF NOT EXISTS ${table}_keep BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'Retain feedback'); END;`);
  }
}
function config(){
  const row=db().prepare('SELECT template,revision FROM booking_feedback_templates ORDER BY revision DESC LIMIT 1').get();
  return {revision:Number(row?.revision??0),template:row?JSON.parse(String(row.template)) as PlatformFeedbackEmailTemplate:defaultPlatformFeedbackEmailTemplate};
}
function validateTemplate(input:Input){
  const {template}=input;
  expectInput(template&&typeof template==='object'&&Object.values(template).every(v=>typeof v==='string'),'Check your template.');
  const result=validatePlatformFeedbackEmailTemplate(template);
  expectInput(result.value,result.error??'Check the email wording.');
  return result.value;
}
function invitationBody(template:PlatformFeedbackEmailTemplate,name:string,to:string,id:string){
  const url='http://localhost:4270/communications/feedback/guest?invitation='+id;
  const message=platformFeedbackMessage(name.trim().split(/\s+/)[0],url,template.body);
  return format(to,template.subject,[message],{heading:template.heading,includeAgePolicy:false,includeSecurityNotice:false,
    htmlBody:[message.replaceAll(url,'')],cta:{label:template.cta,url}});
}
function file(actor:string,body:ReturnType<typeof format>|ReturnType<typeof guestReply>,now:number,recipient?:Candidate,reply=false){
  const ref=recipient?.ref??'Approval preview',kind=reply?'booking-feedback-reply':topic;
  const delivery=Number(db().prepare('INSERT INTO outbox(booking_id,topic,payload) VALUES(?,?,?)')
    .run(recipient?.booking??null,kind,JSON.stringify({ref})).lastInsertRowid);
  db().prepare("INSERT INTO message_deliveries VALUES(?,?,?,?,?,'delivered',?,?,1,NULL)")
    .run(delivery,ref,kind,recipient?.show??null,actor,JSON.stringify(body),now);
  return delivery;
}
function invite(actor:Actor,now:number,request:string,issuer:string,template:PlatformFeedbackEmailTemplate,guest?:Candidate){
  const identity=noticeIdentity(actor)?.identity;
  expectInput(identity,'The account is no longer available.',409);
  const id=randomUUID();
  const body=invitationBody(template,guest?.name??actor.name,guest?.email??actor.name+' · private staff inbox',id);
  const delivery=file(actor.id,body,now,guest);
  db().prepare('INSERT INTO booking_feedback_invitations VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,actor.id,identity,issuer,request,now,now+(guest?30:14)*day,guest?.booking??null,guest?.customer??null,guest?.show??null,
      guest?.venue??null,guest?.email??null,delivery);
  audit(issuer,guest?'booking-feedback.invited':'booking-feedback.preview',id,{delivery,atVenue:guest?.venue});
}
function staffOptions(scope:string[]){
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='auth_accounts'").get())return [];
  const accounts=db().prepare('SELECT id,name,role FROM auth_accounts WHERE enabled=1 AND factor IS NOT NULL ORDER BY name,id').all() as unknown as Actor[];
  return accounts.filter(actor=>staffAuthority(actor)?.venues.some(v=>scope.includes(v)));
}
const candidatesSql=`SELECT o.actor,b.id booking,b.ref,b.customer_id customer,b.show_id show,b.status,b.payment,s.venue,s.date,s.time,
  json_extract(b.details,'$.customer.email') email,json_extract(b.details,'$.customer.name') name,
  json_extract(b.details,'$.customer.phone') phone FROM guest_orders o JOIN bookings b ON o.booking_id=b.id AND o.ref=b.ref
  JOIN shows s ON s.id=b.show_id WHERE b.imported=0 AND b.archived=0 AND b.source='online'
  AND json_extract(b.details,'$.bookingOrigin')='customer_public' AND ${guestInboxSql}`;
function eligible(row:Candidate){
  return typeof row.name==='string'&&typeof row.email==='string'&&!getPlatformFeedbackEligibilityReason({
    archivedAt:null,bookingId:String(row.booking),bookingOrigin:'customer_public',bookingSource:'online',
    bookingStatus:row.status,customerId:String(row.customer),email:row.email,firstName:row.name,
    paymentStatus:row.payment,showId:String(row.show),venue:row.venue});
}
function *candidates(scope:string[]){
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='guest_orders'").get())return;
  const rows=db().prepare(candidatesSql+' AND s.venue IN (SELECT value FROM json_each(?)) ORDER BY b.created DESC,b.id DESC');
  const seen=new Set<string>();
  for(const row of rows.iterate(JSON.stringify(scope)) as unknown as Iterable<Candidate>){
    if(!eligible(row))continue;
    const email=normalizePlatformFeedbackEmail(row.email);
    if(seen.has(email))continue;
    seen.add(email);
    yield {...row,email};
  }
}

// Only disposable fixtures exercise an approved batch. There is deliberately
// no campaign activation flag, route, or override on the owner preview.
export function simulateFeedbackBatch(now:number){
  expectInput(process.env.Z2_MEMORY==='1'&&db().prepare('PRAGMA database_list').get()?.file==='','Simulation requires in-memory fixtures.',403);
  return atomic(()=>{
    const {template}=config();
    let filed=0,held=0;
    for(const guest of candidates(['cape-town','johannesburg'])){
      if(db().prepare('SELECT 1 FROM booking_feedback_invitations WHERE email=?').get(guest.email))continue;
      const actor=db().prepare('SELECT id,name,role FROM auth_accounts WHERE id=? AND enabled=1 AND factor IS NOT NULL').get(guest.actor) as unknown as Actor|undefined;
      if(!actor||pausedFor(guest.booking,'booking_feedback',now))held++;
      else {invite(actor,now,randomUUID(),'local-scheduler',template,guest);filed++}
      if(filed+held===25)break;
    }
    return {filed,held};
  });
}
function currentGuest(row:{booking:number;customer:number;actor:string;venue:Venue;show:number;email:string}){
  const guest=db().prepare(candidatesSql+' AND b.id=? AND b.customer_id=? AND o.actor=? AND s.venue=? AND s.id=?')
    .get(row.booking,row.customer,row.actor,row.venue,row.show) as unknown as Candidate|undefined;
  return guest&&eligible(guest)&&normalizePlatformFeedbackEmail(guest.email)===row.email?guest:null;
}
export function feedbackInvitation(user:Actor,id:string,now=Date.now()){
  if(!requestPattern.test(id))return null;
  const row=db().prepare(`SELECT i.*,f.submitted FROM booking_feedback_invitations i LEFT JOIN booking_feedback_submissions f ON f.id=i.id
    WHERE i.id=? AND i.actor=?`).get(id,user.id) as unknown as Candidate&{identity:string;issued:number;expires:number;submitted:number|null}|undefined;
  if(!row||row.identity!==noticeIdentity(user)?.identity||now<row.issued||now>=row.expires)return null;
  const preview=row.booking===null;
  if(preview?!staffAuthority(user):!currentGuest(row))return null;
  return {preview,submitted:row.submitted!==null,venue:row.venue};
}
function submit(user:Actor,input:Input,now:number){
  const {id}=input;
  expectInput(typeof id==='string','This invitation is no longer available.',404);
  const invitation=feedbackInvitation(user,id,now);
  expectInput(invitation,'This invitation is no longer available.',404);
  expectInput(['rating','showDateEase','seatingEase','checkoutEase'].every(k=>Number.isInteger(input[k]))&&typeof input.contactRequested==='boolean',
    'Answer each booking experience question.');
  const result=validatePlatformFeedbackSubmission(input);
  expectInput(result.value,result.error??'Check your answers.');
  if(invitation.preview)return {preview:true};
  const content=JSON.stringify(result.value);
  if(invitation.submitted){
    expectInput(db().prepare('SELECT 1 FROM booking_feedback_submissions WHERE id=? AND content=?').get(id,content),
      'Your feedback has already been received.',409);
    return {saved:true};
  }
  db().prepare('INSERT INTO booking_feedback_submissions(id,submitted,content) VALUES(?,?,?)').run(id,now,content);
  audit(user.id,'booking-feedback.submitted',id,{atVenue:invitation.venue});
  return {saved:true};
}

// Derive current contact and revision from the append-only action history.
const queue=` FROM booking_feedback_submissions f JOIN booking_feedback_invitations i ON i.id=f.id
  JOIN bookings b ON b.id=i.booking JOIN shows s ON s.id=i.show
  LEFT JOIN booking_feedback_actions last ON last.id=f.id AND last.revision=(
    SELECT max(revision) FROM booking_feedback_actions WHERE id=f.id AND kind IN ('mark','undo'))
  LEFT JOIN booking_feedback_actions reply ON reply.id=f.id AND reply.revision=(
    SELECT max(revision) FROM booking_feedback_actions WHERE id=f.id AND kind='reply')`;
const select=`SELECT f.id,f.submitted,f.content,f.status,b.ref,i.venue,s.date,s.time,i.actor,i.email,i.booking,i.show,i.customer,
  max(coalesce(last.revision,0),coalesce(reply.revision,0))+1 revision,reply.at replied,
  CASE WHEN last.kind='mark' THEN 'manual' WHEN reply.at IS NOT NULL THEN 'email' END contacted`;
type FeedbackRow=Candidate&{id:string;submitted:number;content:string;status:string;revision:number;replied:number|null;contacted:string|null};
const columns={rating:'rating',device:'bookingDevice',showDateDifficulty:'showDateEase',seatingDifficulty:'seatingEase',
  checkoutDifficulty:'checkoutEase',paymentConfidence:'paymentConfidence',contactRequest:'contactRequested'};
function feedbackDetail(row:FeedbackRow){
  const guest=currentGuest(row);
  const actions=db().prepare(`SELECT a.at,a.kind,a.staff,json_extract(d.body,'$.message') message
    FROM booking_feedback_actions a LEFT JOIN message_deliveries d ON d.outbox_id=a.delivery WHERE a.id=? ORDER BY revision DESC`)
    .all(row.id) as unknown as {at:number;kind:string;staff:string;message:string|null}[];
  return {id:row.id,revision:row.revision,contacted:row.contacted,actions,
    contact:guest?{name:guest.name,email:guest.email,phone:guest.phone}:null};
}
export function bookingFeedback(user:Actor,filters:Record<string,string>){
  const scope=reviewVenues(user);
  const clauses=['i.venue IN (SELECT value FROM json_each(?))'],args:(string|number)[]=[JSON.stringify(scope)];
  for(const [key,field] of Object.entries(columns)){
    const value=filters[key];
    if(!value)continue;
    const column="json_extract(f.content,'$."+field+"')";
    if(key.endsWith('Difficulty')){
      clauses.push(column+(value==='difficult'?'<=2':value==='easy'?'>=4':value==='neutral'?'=3':' IS NULL'));
    }else{
      clauses.push(column+'=?');
      args.push(key==='rating'?Number(value)||0:key==='contactRequest'?Number(value==='requested'):value);
    }
  }
  if(filters.venue){clauses.push('i.venue=?');args.push(filters.venue)}
  if(filters.status){clauses.push('f.status=?');args.push(filters.status)}
  if(filters.contacted)clauses.push("(coalesce(last.kind='mark',0) OR reply.at IS NOT NULL)="+Number(filters.contacted==='contacted'));
  if(filters.reply)clauses.push('(reply.at IS NOT NULL)='+Number(filters.reply==='replied'));
  const from=queue+' WHERE '+clauses.join(' AND ');
  const total=Number(db().prepare('SELECT count(*) n'+from).get(...args)?.n);
  const pages=Math.max(1,Math.ceil(total/10)),page=Math.max(1,Math.min(pages,Math.trunc(Number(filters.page)||1)));
  const rows=db().prepare(select+from+' ORDER BY f.submitted DESC,f.id DESC LIMIT 10 OFFSET ?')
    .all(...args,(page-1)*10) as unknown as FeedbackRow[];
  const items=rows.map(row=>({id:row.id,ref:row.ref,submitted:row.submitted,status:row.status,venue:row.venue,
    date:row.date,time:row.time,replied:row.replied,contacted:row.contacted,content:JSON.parse(row.content) as Content,
    detail:filters.id===row.id?feedbackDetail(row):null}));
  const management=staffVenues(user,'settings:manage').filter(v=>scope.includes(v));
  const approvers=management.length?staffOptions(management):[];
  let eligibleCount=0;
  if(management.length)for(const {email} of candidates(management))if(email)eligibleCount++;
  return {scope,items,total,page,pages,...config(),status:platformFeedbackCampaignStatus,
    approval:management.length?{eligibleCount,approvers:approvers.map(({name,id})=>({name,id}))}:null};
}
function preview(user:Actor,input:Input,now:number){
  const management=staffVenues(user,'settings:manage').filter(v=>reviewVenues(user).includes(v));
  expectInput(management.length,'Management settings access required.',403);
  const {request,recipients}=input;
  expectInput(typeof request==='string'&&requestPattern.test(request)&&Array.isArray(recipients)&&
    recipients.length>0&&recipients.length<=10&&new Set(recipients).size===recipients.length,'Select up to ten staff inboxes.');
  const options=staffOptions(management).filter(o=>recipients.includes(o.id));
  expectInput(options.length===recipients.length,'Choose active staff inboxes in your scope.',409);
  const previous=db().prepare('SELECT issuer,actor FROM booking_feedback_invitations WHERE request=?').all(request);
  if(previous.length){
    expectInput(previous.length===options.length&&previous.every(row=>row.issuer===user.id&&recipients.includes(row.actor)),
      'This request has already been used.',409);
    return {saved:true};
  }
  const current=config();
  expectInput(current.revision===input.revision,'The invitation changed. Refresh and try again.',409);
  for(const actor of options)invite(actor,now,request,user.id,current.template);
  return {saved:true};
}
function followUp(user:Actor,input:Input,now:number,scope:string[]){
  const {id,action,request}=input;
  expectInput(typeof id==='string'&&requestPattern.test(id),'Choose a feedback record.');
  const row=db().prepare(select+queue+' WHERE f.id=? AND i.venue IN (SELECT value FROM json_each(?))')
    .get(id,JSON.stringify(scope)) as unknown as FeedbackRow|undefined;
  expectInput(row,'Feedback unavailable.',404);
  let delivery:number|null=null,key:string|null=null;
  if(action==='reply'){
    expectInput(typeof request==='string'&&requestPattern.test(request),'A reply identity is required.');
    key=request;
    const before=db().prepare('SELECT id,actor FROM booking_feedback_actions WHERE request=?').get(key);
    if(before){
      expectInput(before.id===id&&before.actor===user.id,'Reply identity already used.',409);
      return {saved:true};
    }
  }
  expectInput(input.revision===row.revision,'Feedback changed. Refresh and try again.',409);
  if(action==='reply'){
    const message=typeof input.message==='string'?input.message.trim():'';
    expectInput(message&&message.length<=4000,'Enter a reply of up to 4000 characters.');
    const guest=currentGuest(row);
    expectInput(guest,'Guest contact changed. Check the booking.',409);
    expectInput(!pausedFor(row.booking,'booking_feedback',now),'Email updates are temporarily paused.',409);
    delivery=file(guest.actor,guestReply(guest.email,'A reply from Zingara about your booking experience',guest.name,message,user),now,guest,true);
  }else{
    expectInput(action==='mark'||action==='undo','Choose a contact action.');
    expectInput(action==='mark'?!row.contacted:row.contacted==='manual','Check the current contact status.',409);
  }
  db().prepare('INSERT INTO booking_feedback_actions VALUES(?,?,?,?,?,?,?,?)')
    .run(id,row.revision,user.id,user.name,now,action,key,delivery);
  audit(user.id,'booking-feedback.'+action,id,{revision:row.revision+1,delivery,atVenue:row.venue});
  return {saved:true};
}
export function actOnFeedback(access:Access,input:Input,now=Date.now()){
  const {user}=access,guest=input.action==='submit';
  return atomic(()=>{
    if(guest)return submit(user,input,now);
    assertStaffAvailable(user);
    const scope=reviewVenues(user);
    if(input.action==='template'){
      const template=validateTemplate(input),current=config();
      expectInput(current.revision===input.revision,'The template changed. Refresh and try again.',409);
      db().prepare('INSERT INTO booking_feedback_templates VALUES(?,?,?,?)').run(current.revision+1,user.id,now,JSON.stringify(template));
      audit(user.id,'booking-feedback.template',platformFeedbackCampaignKey,{revision:current.revision+1});
      return {saved:true};
    }
    if(input.action==='preview')return preview(user,input,now);
    expectInput(input.action!=='prepare'&&input.action!=='send_batch','The customer campaign is awaiting approval.',409);
    return followUp(user,input,now,scope);
  },guest?access.check:access.checkFresh);
}
