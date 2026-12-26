import {atomic,audit,db} from './db';
import {expectInput,owner,type Access} from './access';
import {installDaily} from './communications-daily';
import {staffVenues} from './staff';
import type {Actor,Venue} from './common';

const definitions={
  'waitlist-staff':['new-waitlist-enquiry','New Waitlist Enquiry'],
  'corporate-staff':['corporate-enquiry','New Corporate Enquiries'],
  'secret-staff':['secret-guest-list','The Secret Guest List'],
  'daily-waitlist':['daily-waitlist-reminder','Daily Waitlist Reminder'],
} as const;
type Key=keyof typeof definitions;
type Recipient={id:string;version:number;copy:'to'|'cc'};
type Rule={revision:number;recipients:Recipient[];after_id:number};
function install(){
  installDaily();
  db().exec(`CREATE TABLE IF NOT EXISTS staff_notice_routes (
    venue TEXT NOT NULL,topic TEXT NOT NULL,revision INTEGER NOT NULL,actor TEXT NOT NULL,
    after_id INTEGER NOT NULL,recipients TEXT NOT NULL CHECK(json_valid(recipients)),PRIMARY KEY(venue,topic,revision)
  );
  CREATE TABLE IF NOT EXISTS staff_notice_copies (
    venue TEXT NOT NULL,topic TEXT NOT NULL,revision INTEGER NOT NULL,actor TEXT NOT NULL,copy TEXT NOT NULL CHECK(copy IN('to','cc')),
    event TEXT NOT NULL,delivery INTEGER REFERENCES message_deliveries,at INTEGER NOT NULL,
    PRIMARY KEY(venue,topic,actor,event),FOREIGN KEY(venue,topic,revision) REFERENCES staff_notice_routes(venue,topic,revision)
  );
  CREATE INDEX IF NOT EXISTS personal_notices ON staff_notice_copies(actor,at);
  CREATE TRIGGER IF NOT EXISTS notice_route_fixed BEFORE UPDATE ON staff_notice_routes BEGIN SELECT RAISE(ABORT,'Immutable route'); END;
  CREATE TRIGGER IF NOT EXISTS notice_route_keep BEFORE DELETE ON staff_notice_routes BEGIN SELECT RAISE(ABORT,'Retain route'); END;
  CREATE TRIGGER IF NOT EXISTS notice_copy_fixed BEFORE UPDATE ON staff_notice_copies BEGIN SELECT RAISE(ABORT,'Immutable notice'); END;
  CREATE TRIGGER IF NOT EXISTS notice_copy_keep BEFORE DELETE ON staff_notice_copies BEGIN SELECT RAISE(ABORT,'Retain notice'); END;`);
}
export function noticeScope(user:Actor){
  const bookings=staffVenues(user,'bookings:manage'),waitlist=staffVenues(user,'waitlist:manage');
  return staffVenues(user,'communications:manage').filter(v=>bookings.includes(v)&&waitlist.includes(v)) as Venue[];
}
function allowed(user:Actor){
  const scope=noticeScope(user);
  expectInput(scope.length,'Enquiry communications access required.',403);
  return scope;
}
const exists=(table:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);
function recipients(){
  if(!exists('auth_accounts'))return [];
  const accounts=db().prepare("SELECT id,name,role,version FROM auth_accounts WHERE enabled=1 AND factor IS NOT NULL ORDER BY name,id").all();
  return accounts.flatMap(account=>{
    const user:Actor={id:String(account.id),name:String(account.name),role:account.role as Actor['role']};
    const venues=noticeScope(user);
    return venues.length?[{...user,version:Number(account.version),venues}]:[];
  });
}
function route(venue:string,topic:Key):Rule{
  const row=db().prepare('SELECT revision,recipients,after_id FROM staff_notice_routes WHERE venue=? AND topic=? ORDER BY revision DESC LIMIT 1')
    .get(venue,topic);
  return row?{revision:Number(row.revision),after_id:Number(row.after_id),recipients:JSON.parse(String(row.recipients))}:{revision:0,after_id:0,recipients:[]};
}
function preference(user:Actor,topic:Key){
  const [key,label]=definitions[topic];
  const row=db().prepare('SELECT enabled,revision FROM staff_subscriptions WHERE actor=? AND topic=?').get(user.id,key);
  // No inferred live profile mapping. Preserve the separate owner opt-outs and never pre-populate a route.
  return {topic,label,enabled:row?!!row.enabled:user.role!=='owner',revision:Number(row?.revision??0)};
}
export function saveNotice(access:Access,input:Record<string,unknown>){
  return atomic(()=>{
    const {user}=access,{topic,venue,action,revision,enabled}=input;
    const scope=allowed(user);
    expectInput(typeof topic==='string'&&Object.hasOwn(definitions,topic),'Choose a notification.');
    const key=topic as Key;
    const changed='Settings changed. Refresh and review the recipients.';
    install();
    if(action==='subscription'){
      expectInput(key!=='corporate-staff','Corporate enquiry routing is managed centrally.',403);
      const previous=preference(user,key);
      expectInput(previous.revision===revision,changed,409);
      expectInput(typeof enabled==='boolean','Choose a subscription.');
      if(previous.enabled===enabled)return;
      db().prepare(`INSERT INTO staff_subscriptions VALUES(?,?,?,?) ON CONFLICT(actor,topic)
        DO UPDATE SET enabled=excluded.enabled,revision=excluded.revision`).run(user.id,definitions[key][0],Number(enabled),revision+1);
      audit(user.id,'notification.subscription',definitions[key][0],{revision:revision+1,enabled});
      return;
    }
    owner(user);
    expectInput(action==='route'&&typeof venue==='string'&&scope.includes(venue as Venue)&&Array.isArray(input.recipients),
      'Choose a venue and recipients.');
    const before=route(venue,key);
    expectInput(before.revision===revision,changed,409);
    const available=recipients().filter(row=>row.venues.includes(venue as Venue));
    const audience:Recipient[]=[];
    for(const record of input.recipients){
      expectInput(record&&typeof record==='object'&&(record.copy==='to'||record.copy==='cc')&&
        available.some(r=>r.id===record.id&&r.version===record.version)&&!audience.some(r=>r.id===record.id),
        'Select each currently eligible staff member at most once.');
      audience.push({id:record.id,version:record.version,copy:record.copy});
    }
    expectInput(!audience.length||audience.some(row=>row.copy==='to'),'Choose a primary recipient or clear the route.');
    const last=Number(db().prepare('SELECT coalesce(max(id),0) n FROM outbox').get()?.n);
    db().prepare('INSERT INTO staff_notice_routes VALUES(?,?,?,?,?,?)').run(venue,key,revision+1,user.id,last,JSON.stringify(audience));
    audit(user.id,'notification.routed',definitions[key][0],{venue,revision:revision+1,recipients:audience});
  },access.checkFresh);
}

// Central Box Office records and personal copies are distinct. Only new events may produce copies.
export function prepareNotice(venue:string,topic:Key,event:string,delivery:number|null,now:number){
  if(!exists('staff_notice_routes'))return;
  expectInput(db().isTransaction,'Notification transaction required.',409);
  const current=route(venue,topic);
  if(!current.recipients.length||(delivery!==null&&delivery<=current.after_id))return;
  if(db().prepare('SELECT 1 FROM staff_notice_copies WHERE venue=? AND topic=? AND event=? LIMIT 1').get(venue,topic,event))return;
  const people=recipients();
  const eligible=current.recipients.filter(r=>{
    const account=people.find(person=>person.id===r.id&&person.version===r.version&&person.venues.includes(venue as Venue));
    // corporate-enquiry is a management route in the release registry.
    return account&&(topic==='corporate-staff'||preference(account,topic).enabled);
  });
  if(!eligible.some(r=>r.copy==='to')){
    audit('local-scheduler','notification.no-primary',event,{topic,venue,revision:current.revision});
    return;
  }
  return ()=>{
    expectInput(db().isTransaction,'Notification transaction required.',409);
    const add=db().prepare('INSERT INTO staff_notice_copies VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(venue,topic,actor,event) DO NOTHING');
    for(const person of eligible)add.run(venue,topic,current.revision,person.id,person.copy,event,delivery,now);
  };
}
export function fileNotice(venue:string,topic:Key,event:string,delivery:number|null,now:number){
  prepareNotice(venue,topic,event,delivery,now)?.();
}

// Only the same active account generation can read a personal staff copy.
const sameAccount=`EXISTS(SELECT 1 FROM staff_notice_routes r,json_each(r.recipients) p
  JOIN auth_accounts a ON a.id=n.actor AND a.enabled=1 AND a.factor IS NOT NULL
  WHERE r.venue=n.venue AND r.topic=n.topic AND r.revision=n.revision
    AND json_extract(p.value,'$.id')=n.actor AND json_extract(p.value,'$.version')=a.version)`;
export function corporateInbox(){
  if(!exists('auth_accounts')||!exists('staff_notice_copies'))return null;
  return `EXISTS(SELECT 1 FROM staff_notice_copies n JOIN shows s ON s.id=d.show_id AND s.venue=n.venue
    WHERE n.topic='corporate-staff' AND n.event=d.ref AND n.actor=? AND n.delivery=d.outbox_id AND ${sameAccount})`;
}
export function staffNotices(user:Actor){
  const scope=allowed(user);
  install();
  const keys=Object.keys(definitions) as Key[];
  const subscriptions=keys.filter(topic=>topic!=='corporate-staff').map(topic=>preference(user,topic));
  const people=user.role==='owner'?recipients():[];
  const routes=user.role==='owner'?scope.flatMap(venue=>keys.map(topic=>{
    const rule=route(venue,topic);
    const members=people.filter(person=>person.venues.includes(venue)).map(person=>{
      const saved=rule.recipients.find(r=>r.id===person.id&&r.version===person.version);
      return {id:person.id,name:person.name,version:person.version,copy:saved?.copy??''};
    });
    const unavailable=rule.recipients.length-members.filter(m=>m.copy).length;
    return {venue,topic,label:definitions[topic][1],revision:rule.revision,members,unavailable};
  })):[];
  const hasDeliveries=exists('message_deliveries');
  const rows=db().prepare(`SELECT n.venue,n.topic,n.event,n.copy,n.at,
    ${hasDeliveries?"json_extract(d.body,'$.subject') subject,json_extract(d.body,'$.replyTo') replyTo":"NULL subject,NULL replyTo"}
    FROM staff_notice_copies n ${hasDeliveries?'LEFT JOIN message_deliveries d ON d.outbox_id=n.delivery':''}
    WHERE n.actor=? AND n.venue IN (SELECT value FROM json_each(?)) AND ${exists('auth_accounts')?sameAccount:'0'}
    ORDER BY n.at DESC,n.event DESC LIMIT 50`)
    .all(user.id,JSON.stringify(scope));
  return {subscriptions,routes,history:rows.map(row=>({topic:row.topic as Key,venue:row.venue as Venue,event:String(row.event),copy:String(row.copy),
    replyTo:String(row.replyTo??''),at:Number(row.at),subject:String(row.subject??'Zingara Box Office — Your Daily Guest List')}))};
}
