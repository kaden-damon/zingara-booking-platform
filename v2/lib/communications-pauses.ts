import {
  getOperationalPauseExpiry,getOperationalPauseReason,operationalPauseDurations,operationalPauseReasons,
  type OperationalCommunicationChannel,type OperationalPauseDuration,type OperationalCommunicationKind,
  shouldRespectCustomerOperationalPause,
} from '@/lib/customerCommunicationPreferences';
import {expectInput,type Access} from './access';
import {db,audit,atomic} from './db';
import {staffVenues} from './staff';
import type {Actor} from './common';

export type Pause={channel:OperationalCommunicationChannel;revision:number;action:'pause'|'resume';at:number;expires:number;reason:string;staff:string};
const exists=(name:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
export function installPauses(){
  db().exec(`CREATE TABLE IF NOT EXISTS customer_pauses (
    customer INTEGER NOT NULL REFERENCES customers,channel TEXT NOT NULL CHECK(channel IN('email','push')),
    revision INTEGER NOT NULL,request TEXT NOT NULL UNIQUE,action TEXT NOT NULL CHECK(action IN('pause','resume')),
    actor TEXT NOT NULL,staff TEXT NOT NULL,at INTEGER NOT NULL,expires INTEGER NOT NULL,reason TEXT NOT NULL,
    PRIMARY KEY(customer,channel,revision),CHECK(expires>=at)
  );
  CREATE TRIGGER IF NOT EXISTS customer_pause_keep BEFORE DELETE ON customer_pauses
    BEGIN SELECT RAISE(ABORT,'Pause history is retained'); END;
  CREATE TRIGGER IF NOT EXISTS customer_pause_fixed BEFORE UPDATE ON customer_pauses
    BEGIN SELECT RAISE(ABORT,'Pause history is immutable'); END;`);
}
function permissions(user:Actor,customer:number,write=false){
  const scope=staffVenues(user,'crm:read');
  const updates=staffVenues(user,'communications:manage');
  expectInput(scope.length&&(!write||updates.length),'Customer communication management access is required.',403);
  expectInput(Number.isSafeInteger(customer)&&customer>0,'Choose a customer.');
  const profile=exists('customer_profiles');
  const row=db().prepare(`SELECT c.id,${profile?'p.venue location,p.archived':'NULL location,0 archived'},
    EXISTS(SELECT 1 FROM bookings b JOIN shows s ON s.id=b.show_id WHERE b.customer_id=c.id
      AND s.venue NOT IN (SELECT value FROM json_each(?1))) restricted,
    EXISTS(SELECT 1 FROM bookings b JOIN shows s ON s.id=b.show_id WHERE b.customer_id=c.id
      AND s.venue IN (SELECT value FROM json_each(?1))) visit
    FROM customers c ${profile?'LEFT JOIN customer_profiles p ON p.customer=c.id':''}
    WHERE c.id=?2 ${profile?"AND json_extract(p.data,'$.mergedInto') IS NULL":''}`)
    .get({'1':JSON.stringify(scope),'2':customer});
  expectInput(row&&!row.restricted&&(row.location?scope.includes(String(row.location)):scope.length===2||row.visit),'Customer unavailable.',404);
  const manage=scope.every(v=>updates.includes(v))&&!row.archived;
  if(write)expectInput(manage,'Communication settings cannot be changed for this customer.',403);
  return manage;
}
const latest=`SELECT channel,revision,action,at,expires,reason,staff FROM customer_pauses
  WHERE customer=? AND channel=? ORDER BY revision DESC LIMIT 1`;
function last(customer:number,channel:Pause['channel']){
  return db().prepare(latest).get(customer,channel) as unknown as Pause|undefined;
}
export function activePause(customer:number,channel:Pause['channel'],now=Date.now()){
  return exists('customer_pauses')&&(last(customer,channel)?.expires??0)>now;
}
export function pausedFor(booking:number,kind:OperationalCommunicationKind,now:number){
  if(!shouldRespectCustomerOperationalPause(kind)||!exists('customer_pauses'))return false;
  const row=db().prepare(`SELECT p.expires FROM bookings b JOIN customer_pauses p ON p.customer=b.customer_id
    WHERE b.id=? AND p.channel='email' ORDER BY p.revision DESC LIMIT 1`).get(booking);
  return Number(row?.expires??0)>now;
}
function presentation(row:Pause){
  const stamp=(time:number)=>new Date(time).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'})+' SAST';
  return {...row,expiresLabel:stamp(row.expires),atLabel:stamp(row.at)};
}
export function pauses(user:Actor,customer:number,now=Date.now()){
  const manage=permissions(user,customer);
  const rows=exists('customer_pauses')?db().prepare(`SELECT channel,revision,action,at,expires,reason,staff
    FROM customer_pauses WHERE customer=? ORDER BY at DESC,revision DESC LIMIT 20`).all(customer) as unknown as Pause[]:[];
  const channels=(['email','push'] as const).map(channel=>{
    const row=rows.length?last(customer,channel):undefined;
    return {channel,revision:row?.revision??0,current:row&&row.expires>now?presentation(row):null};
  });
  return {manage,channels,rows:rows.map(presentation)};
}
export function changePause(access:Access,input:Record<string,unknown>,now=Date.now()){
  const {user}=access;
  return atomic(()=>{
    const {customer,channel,action,request,revision,duration,reason,otherReason}=input;
    expectInput(typeof customer==='number'&&(channel==='email'||channel==='push')&&(action==='pause'||action==='resume')&&
      typeof request==='string'&&/^[a-f0-9-]{36}$/i.test(request)&&Number.isSafeInteger(revision),'Choose a customer and action.');
    permissions(user,customer,true);
    let until=now,note='Resumed by authorised staff';
    if(action==='pause'){
      expectInput(typeof reason==='string'&&operationalPauseReasons.some(r=>r===reason)&&
        operationalPauseDurations.some(item=>item.value===duration),'Choose a pause reason and duration.');
      note=getOperationalPauseReason(reason,typeof otherReason==='string'?otherReason:'');
      expectInput(note.length>=3&&note.length<=240&&!/[\x00-\x1f\x7f]/.test(note),'Enter a concise operational pause reason.');
      until=Date.parse(getOperationalPauseExpiry(duration as OperationalPauseDuration,new Date(now)));
    }
    installPauses();
    const prior=db().prepare('SELECT * FROM customer_pauses WHERE request=?').get(request);
    if(prior){
      expectInput(prior.actor===user.id&&prior.customer===customer&&prior.action===action&&prior.channel===channel&&
        prior.revision===Number(revision)+1&&prior.reason===note&&Number(prior.expires)-Number(prior.at)===until-now,
        'The request has changed. Refresh and try again.',409);
      return pauses(user,customer,now);
    }
    const current=last(customer,channel);
    expectInput((current?.revision??0)===revision,'This preference changed. Refresh before saving.',409);
    if(action==='resume')expectInput(current&&current.expires>now,'This pause has already ended.',409);
    const next=Number(revision)+1;
    db().prepare('INSERT INTO customer_pauses VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(customer,channel,next,request,action,user.id,user.name,now,until,note);
    audit(user.id,'customer.communication-'+action,'customer/'+customer,{channel,revision:next,until});
    return pauses(user,customer,now);
  },access.checkFresh);
}
