import {verifyCorporateBooking} from './corporate-proof';
import {verifyStaffSale} from './staff-sale-proof';
import {db,audit,atomic} from './db';
import {owner,expectInput,type Access} from './access';
import {staffVenues} from './staff';
import type {Actor,Venue} from './common';
import {noticeIdentity} from './communications-notice-storage';
import {staffEmailNotificationRegistry,isManagementCopyKey} from '@/lib/email/staffEmailNotifications';

const topic='daily-booking-review';
const copies=staffEmailNotificationRegistry.filter(item=>isManagementCopyKey(item.key));
const defaults={enabled:false,revision:0,activation:0,time:'08:00',subject:'Your Zingara bookings - {{reportDate}}'};
export function installDaily(){
  db().exec(`CREATE TABLE IF NOT EXISTS booking_digest_settings(
    revision INTEGER PRIMARY KEY,enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),activation INTEGER NOT NULL,
    time TEXT NOT NULL,subject TEXT NOT NULL,actor TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS staff_subscriptions(
    actor TEXT NOT NULL,topic TEXT NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),revision INTEGER NOT NULL,
    PRIMARY KEY(actor,topic)
  );
  CREATE TABLE IF NOT EXISTS booking_digests(
    actor TEXT NOT NULL,day TEXT NOT NULL,at INTEGER NOT NULL,subject TEXT NOT NULL,items TEXT NOT NULL CHECK(json_valid(items)),
    revision INTEGER NOT NULL REFERENCES booking_digest_settings,PRIMARY KEY(actor,day)
  );
  CREATE TABLE IF NOT EXISTS booking_digest_copies(
    actor TEXT NOT NULL,day TEXT NOT NULL,creator TEXT NOT NULL,identity TEXT NOT NULL,subject TEXT NOT NULL,
    items TEXT NOT NULL CHECK(json_valid(items) AND json_array_length(items)>0),
    PRIMARY KEY(actor,day,creator),FOREIGN KEY(creator,day) REFERENCES booking_digests(actor,day)
  );
  CREATE TRIGGER IF NOT EXISTS digest_copy_fixed BEFORE UPDATE ON booking_digest_copies BEGIN SELECT RAISE(ABORT,'Immutable copy'); END;
  CREATE TRIGGER IF NOT EXISTS digest_copy_keep BEFORE DELETE ON booking_digest_copies BEGIN SELECT RAISE(ABORT,'Retain copy'); END;
  CREATE TRIGGER IF NOT EXISTS digest_fixed BEFORE UPDATE ON booking_digests BEGIN SELECT RAISE(ABORT,'Immutable delivery'); END;
  CREATE TRIGGER IF NOT EXISTS digest_keep BEFORE DELETE ON booking_digests BEGIN SELECT RAISE(ABORT,'Retain delivery'); END;
  CREATE TRIGGER IF NOT EXISTS digest_config_fixed BEFORE UPDATE ON booking_digest_settings BEGIN SELECT RAISE(ABORT,'Immutable settings'); END;
  CREATE TRIGGER IF NOT EXISTS digest_config_keep BEFORE DELETE ON booking_digest_settings BEGIN SELECT RAISE(ABORT,'Retain settings'); END;`);
}
function config(){
  const row=db().prepare('SELECT revision,enabled,time,subject,activation FROM booking_digest_settings ORDER BY revision DESC LIMIT 1').get();
  return row?{enabled:!!row.enabled,time:String(row.time),subject:String(row.subject),revision:Number(row.revision),activation:Number(row.activation)}:defaults;
}
const calendar=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg'});
const reportDate=new Intl.DateTimeFormat('en-ZA',{day:'numeric',month:'long',timeZone:'Africa/Johannesburg'});
function subscription(actor:string,key=topic,identity?:string){
  const row=db().prepare('SELECT enabled,revision FROM staff_subscriptions WHERE actor=? AND topic=?').get(actor,key);
  const revision=Number(row?.revision??0);
  if(key===topic)return {enabled:row?!!row.enabled:true,revision};
  // A manager must opt in explicitly from the current assignment.
  const enabled=!!row?.enabled&&!!identity&&!!db().prepare(`SELECT 1 FROM events
    WHERE actor=? AND action='notification.subscription' AND target=? AND json_extract(data,'$.revision')=?
      AND json_extract(data,'$.enabled')=1 AND json_extract(data,'$.identity')=? LIMIT 1`).get(actor,key,revision,identity);
  return {enabled,revision};
}
function management(user:Actor){
  const venues=staffVenues(user,'settings:manage');
  const identity=venues.length&&noticeIdentity(user)?.identity;
  if(!identity)return;
  return {venues,identity,preferences:copies.map(({key,label})=>({key,label,...subscription(user.id,key,identity)}))};
}
function scope(user:Actor){
  const list=staffVenues(user,'bookings:manage').filter(v=>staffVenues(user,'communications:manage').includes(v));
  expectInput(list.length,'Booking management required.',403);
  return list;
}
export function updateDaily(access:Access,input:Record<string,unknown>,now=Date.now()){
  return atomic(()=>{
    const {user}=access;
    scope(user);
    installDaily();
    const {action,enabled,revision,subject,time}=input;
    expectInput(typeof enabled==='boolean','Choose the daily review setting.');
    if(action==='subscription'){
      const key=input.topic===undefined?topic:input.topic;
      expectInput(typeof key==='string'&&(key===topic||isManagementCopyKey(key)),'Choose a daily review subscription.');
      const identity=key===topic?undefined:management(user)?.identity;
      expectInput(key===topic||identity,'Management access required.',403);
      const previous=subscription(user.id,key,identity);
      expectInput(revision===previous.revision,'The subscription changed. Refresh before saving.',409);
      if(enabled===previous.enabled)return;
      db().prepare(`INSERT INTO staff_subscriptions VALUES(?,?,?,?) ON CONFLICT(actor,topic)
        DO UPDATE SET enabled=excluded.enabled,revision=excluded.revision`).run(user.id,key,Number(enabled),revision+1);
      audit(user.id,'notification.subscription',key,{revision:revision+1,enabled,identity});
      return;
    }
    owner(user);
    expectInput(action==='daily'&&typeof time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time),'Enter a valid daily time.');
    expectInput(typeof subject==='string'&&subject.trim()&&subject.length<=180&&!/[\x00-\x1f\x7f]/.test(subject),'Enter an email subject.');
    const before=config();
    expectInput(revision===before.revision,'The configuration changed. Refresh before saving.',409);
    if(enabled===before.enabled&&time===before.time&&subject.trim()===before.subject)return;
    // A change after today's run must not backfill an earlier window.
    db().prepare('INSERT INTO booking_digest_settings VALUES(?,?,?,?,?,?)')
      .run(revision+1,Number(enabled),enabled?now:0,time,subject.trim(),user.id);
    audit(user.id,'notification.changed',topic,{revision:revision+1,time,enabled});
  },access.checkFresh);
}
type Item={ref:string;venue:Venue;date:string;time:string;guest:string;guests:number;state:string;payment:string;tables:string;attention:string[];staffSale?:true;corporate?:true};
// The immutable creation event identifies the original staff account and grant.
// Restoring access later must not inherit that creator's saved daily reviews.
const saleCreators=`FROM events e JOIN bookings b ON b.ref=e.target
    JOIN auth_accounts a ON a.id=e.actor AND a.version=json_extract(e.data,'$.creatorVersion')
    JOIN shows s ON s.id=b.show_id AND s.venue=json_extract(e.data,'$.atVenue')
    WHERE e.action='booking.created' AND a.enabled=1 AND a.factor IS NOT NULL
      AND b.source='admin' AND b.imported=0 AND b.archived=0 AND b.payment IN ('deposit_paid','fully_paid')
      AND a.id=json_extract(b.details,'$.createdByStaffId') AND s.id=json_extract(e.data,'$.show')
      AND NOT EXISTS(SELECT 1 FROM events later WHERE later.id>e.id AND later.target=e.actor
        AND later.action IN ('staff.assigned','staff.revoked','auth.reset','auth.provision'))`;
function creators(now:number,day:string){
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='auth_accounts'").get())return [];
  // A release creator is a staff account, never a customer's guest_orders actor, a name, or the last editor.
  // Only native staff records with corroborating immutable creation evidence currently qualify.
  const rows=db().prepare(`SELECT DISTINCT a.id,a.role,a.name,b.ref,b.guests,b.status,b.payment,c.name guest,s.date,s.time,s.venue,
    (SELECT json_group_array(t.code) FROM tables t WHERE t.booking_id=b.id AND t.show_id=b.show_id AND t.status IN ('booked','merged')) tables,
    EXISTS(SELECT 1 FROM events m WHERE m.target=b.ref AND m.action='booking.show-transfer' AND m.created>=datetime(?1/1000,'unixepoch','-7 days')) moved
    FROM events e JOIN bookings b ON b.ref=e.target AND json_extract(e.data,'$.id')=b.id
    JOIN auth_accounts a ON a.id=e.actor AND a.id=json_extract(b.details,'$.createdByStaffId')
    JOIN shows s ON s.id=b.show_id JOIN customers c ON c.id=b.customer_id
    WHERE a.enabled=1 AND a.factor IS NOT NULL AND e.action='comp.created' AND json_extract(e.data,'$.creator')=a.id
      AND b.imported=0 AND b.source='admin' AND b.payment='comp_vip' AND json_extract(b.details,'$.bookingOrigin')='admin_staff'
      AND ((b.archived=0 AND b.status IN('confirmed','checked_in') AND s.date>=?2)
       OR (b.status='cancelled' AND EXISTS(SELECT 1 FROM events x WHERE x.target=b.ref AND x.action='comp.cancelled'
         AND x.created>=datetime(?1/1000,'unixepoch','-7 days') AND x.created<=datetime(?1/1000,'unixepoch'))))
    ORDER BY s.date,s.time,b.ref`).all({'1':now,'2':day});
  const sales=db().prepare(`SELECT a.id,a.role,a.name,b.ref,b.guests,b.status,b.payment,b.id sale,b.balance,
    json_extract(b.details,'$.customer.name') guest,s.date,s.time,s.venue,
    (SELECT json_group_array(t.code) FROM tables t WHERE t.booking_id=b.id AND t.show_id=b.show_id AND t.status IN ('booked','merged')) tables
    ${saleCreators}
      AND ((b.status IN ('confirmed','checked_in') AND s.date>=?2)
        OR (b.status='cancelled' AND EXISTS(SELECT 1 FROM events x WHERE x.target=b.ref AND x.action='booking.cancel'
          AND x.created BETWEEN datetime(?1/1000,'unixepoch','-7 days') AND datetime(?1/1000,'unixepoch'))))`)
    .all({'1':now,'2':day});
  for(const row of sales){
    try{verifyStaffSale(Number(row.sale),true)}catch{continue}
    rows.push(row);
  }
  if(db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='corporate_contracts'").get()){
    const corporate=db().prepare(`SELECT a.id,a.role,a.name,b.ref,b.guests,b.status,b.payment,b.id corporate,b.balance,
      c.name guest,s.date,s.time,s.venue,json_extract(k.origin,'$.followup.deadline') deadline,
      (SELECT json_group_array(t.code) FROM tables t WHERE t.booking_id=b.id AND t.show_id=b.show_id AND t.status IN ('booked','merged')) tables
      FROM corporate_contracts k JOIN bookings b ON k.booking=b.id
      JOIN auth_accounts a ON a.id=json_extract(k.origin,'$.creator') AND a.version=json_extract(k.origin,'$.creatorVersion')
      JOIN shows s ON s.id=b.show_id AND s.venue=json_extract(k.origin,'$.venue') JOIN customers c ON c.id=b.customer_id
      WHERE a.enabled=1 AND a.factor IS NOT NULL AND b.imported=0 AND b.archived=0 AND b.source='corporate-direct'
        AND b.status IN('pending_payment','confirmed','checked_in') AND s.date>=?`).all(day);
    for(const row of corporate){
      try{verifyCorporateBooking(Number(row.corporate))}catch{continue}
      rows.push(row);
    }
  }
  rows.sort((a,b)=>(String(a.date)+a.time+a.ref).localeCompare(String(b.date)+b.time+b.ref));
  const reports=new Map<string,{user:Actor;scope:string[];items:Item[];enabled:boolean}>();
  for(const row of rows){
    const user={id:String(row.id),role:row.role as Actor['role'],name:String(row.name)};
    if(!reports.has(user.id)){
      const destinations=staffVenues(user,'communications:manage');
      reports.set(user.id,{user,scope:staffVenues(user,'bookings:manage').filter(v=>destinations.includes(v)),items:[],enabled:subscription(user.id).enabled});
    }
    const report=reports.get(user.id)!;
    if(!report.scope.includes(String(row.venue)))continue;
    const tables=(JSON.parse(String(row.tables)) as string[]).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
    const cancelled=row.status==='cancelled';
    const attention=[...(cancelled?['Cancelled record']:[]),...(row.moved?['Booking moved']:[]),
      ...(!cancelled&&!tables.length?['Table needed']:[]),
      ...(!cancelled&&row.sale&&Number(row.balance)>0?['Payment outstanding']:[]),
      ...(row.corporate&&row.deadline&&Number(row.deadline)<=now&&Number(row.balance)>0?['Payment follow-up due']:[])];
    const payment=row.payment==='fully_paid'?'Paid':row.payment==='deposit_paid'?'Deposit paid':row.payment==='comp_vip'?'Complimentary':'Unpaid';
    report.items.push({...(row.sale?{staffSale:true as const}:{}),...(row.corporate?{corporate:true as const}:{}),
      ref:String(row.ref),venue:row.venue as Venue,date:String(row.date),time:String(row.time),guest:String(row.guest),
      guests:Number(row.guests),state:cancelled?'Cancelled record':row.status==='checked_in'?'Checked in':row.status==='pending_payment'?'Awaiting payment':'Confirmed',
      payment,attention,tables:cancelled?'Not required':!tables.length?'Table needed':(tables.length===1?'Table ':'Tables ')+tables.join(' + ')});
  }
  return [...reports.values()].filter(report=>report.items.length);
}
function copyRecipients(){
  const accounts=db().prepare(`SELECT DISTINCT a.id,a.name,a.role FROM staff_subscriptions s JOIN auth_accounts a ON a.id=s.actor
    WHERE s.enabled=1 AND s.topic IN (SELECT value FROM json_each(?)) AND a.enabled=1 AND a.factor IS NOT NULL`)
    .all(JSON.stringify(copies.map(c=>c.key))) as unknown as Actor[];
  return accounts.flatMap(account=>{
    const manager=management(account);
    if(!manager)return [];
    const enabled=manager.preferences.filter(p=>p.enabled).map(p=>p.key);
    return enabled.length?[{actor:account.id,identity:manager.identity,venues:manager.venues,
      standard:enabled.includes('management-standard-booking-reviews'),corporate:enabled.includes('management-corporate-booking-reviews')}]:[];
  });
}
export function runDaily(now:number){
  expectInput(db().isTransaction,'A dispatch transaction is required.',409);
  const rule=config();
  if(!rule.enabled)return 0;
  const day=calendar.format(now);
  const scheduled=Date.parse(day+'T'+rule.time+':00+02:00');
  if(!rule.activation||scheduled<=rule.activation||now<scheduled||now>=scheduled+3600000)return 0;
  const subject=rule.subject.replaceAll('{{reportDate}}',reportDate.format(now));
  const insert=db().prepare('INSERT INTO booking_digests VALUES(?,?,?,?,?,?) ON CONFLICT(actor,day) DO NOTHING');
  const copy=db().prepare('INSERT INTO booking_digest_copies VALUES(?,?,?,?,?,?)');
  let recipients:ReturnType<typeof copyRecipients>|undefined;
  let filed=0;
  for(const {user,items,enabled} of creators(now,day)){
    const {changes}=insert.run(user.id,day,now,subject,JSON.stringify(enabled?items:[]),rule.revision);
    // Claim each creator/day once, including an opted-out creator. Copy
    // subscriptions are independent and never replay an earlier report.
    if(!changes)continue;
    if(enabled){
      filed++;
      audit('local-scheduler','workflow.daily-booking-review.filed',user.id,{day,count:items.length,revision:rule.revision});
    }
    recipients??=copyRecipients();
    for(const recipient of recipients){
      if(recipient.actor===user.id&&enabled)continue;
      const selected=items.filter(item=>recipient.venues.includes(item.venue)&&(item.corporate?recipient.corporate:recipient.standard));
      if(!selected.length)continue;
      copy.run(recipient.actor,day,user.id,recipient.identity,subject+' · '+user.name+' (management copy)',JSON.stringify(selected));
      audit('local-scheduler','workflow.daily-booking-review.management',recipient.actor,
        {day,creator:user.id,count:selected.length,revision:rule.revision});
      filed++;
    }
  }
  return filed;
}
export function dailyReviews(user:Actor,now=Date.now()){
  const venues=scope(user);
  installDaily();
  const rule=config();
  const manager=management(user);
  const personal=db().prepare(`SELECT day,actor creator,subject,items FROM booking_digests
    WHERE actor=? AND json_array_length(items)>0 ORDER BY day DESC LIMIT 30`).all(user.id);
  const managed=manager?db().prepare(`SELECT day,creator,subject,items FROM booking_digest_copies
    WHERE actor=? AND identity=? ORDER BY day DESC,creator LIMIT 30`).all(user.id,manager.identity):[];
  const rows=[...personal,...managed].map(row=>({day:String(row.day),creator:String(row.creator),subject:String(row.subject),
    items:JSON.parse(String(row.items)) as Item[]})).sort((a,b)=>b.day.localeCompare(a.day));
  // A venue change or transfer cannot expose either the former or current booking to a revoked recipient.
  const entries=[...new Set(rows.flatMap(row=>row.items.map(i=>i.ref)))];
  const visible=entries.length?db().prepare(`SELECT b.ref FROM bookings b JOIN shows s ON s.id=b.show_id
    WHERE b.ref IN (SELECT value FROM json_each(?)) AND s.venue IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(entries),JSON.stringify(venues)):[];
  const refs=new Set(visible.map(r=>r.ref));
  const sales=new Set<string>();
  if(rows.length&&db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='auth_accounts'").get()){
    const owned=db().prepare(`SELECT b.id,b.ref,a.id creator ${saleCreators} AND b.ref IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify([...refs]));
    for(const row of owned){
      try{verifyStaffSale(Number(row.id),true)}catch{continue}
      sales.add(row.creator+':'+row.ref);
    }
  }
  const history=rows.flatMap(row=>{
    const items=row.items.filter(item=>venues.includes(item.venue)&&refs.has(item.ref)&&
      (!item.staffSale||sales.has(row.creator+':'+item.ref)));
    return items.length?[{...row,items}]:[];
  });
  const preview=user.role==='owner'?creators(now,calendar.format(now)).map(r=>({id:r.user.id,name:r.user.name,enabled:r.enabled,
    bookings:r.items.length,guests:r.items.reduce((sum,item)=>sum+item.guests,0),attention:r.items.filter(i=>i.attention.length).length})):[];
  return {history,enabled:rule.enabled,time:rule.time,settings:user.role==='owner'?rule:null,preview,
    subscription:subscription(user.id),copies:manager?.preferences??[]};
}
