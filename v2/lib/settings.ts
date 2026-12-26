import {isValidOperationalTime} from '@/lib/bookingDeadlines';
import {parseJohannesburgDateTimeInput,toJohannesburgDateTimeInput} from '@/lib/publicBookingSales';
import {settings} from './availability';
import {owner,expectInput,type Access} from './access';
import type {Actor,Venue} from './common';
import {atomic,audit,db} from './db';
import {idleTtl,validLogin} from './auth-store';
import {securityAlertLabel,securityAlertSql} from './security-alerts';
import {requireGrantOwner} from './scam-access';

export function familyRate(actor:Actor,venue:Venue){
  requireGrantOwner(actor);
  const {enabled,ratePerPerson}=settings().operationalSettings.friendsAndFamily[venue];
  const row=db().prepare("SELECT max(id) version FROM events WHERE action='venue.family-rate' AND target=?").get(venue);
  return {venue,enabled,ratePerPerson,version:Number(row?.version??0)};
}

export function saveFamilyRate(access:Access,body:Record<string,unknown>){
  requireGrantOwner(access.user);
  const {venue,enabled,version,ratePerPerson:rate}=body;
  // Match the released cent step and numeric(10,2) booking amounts. Never
  // round a submitted rate or leave an old price active after disabling it.
  expectInput(body.action==='family-rate'&&Object.keys(body).every(k=>['action','venue','enabled','version','ratePerPerson'].includes(k))&&
    (venue==='cape-town'||venue==='johannesburg')&&typeof enabled==='boolean'&&Number.isSafeInteger(version)&&
    typeof rate==='string'&&/^\d{1,8}(?:\.\d{1,2})?$/.test(rate)&&(enabled?Number(rate)>0:Number(rate)===0),
    'Enter a positive Friends & Family rate with up to two decimal places.');
  const ratePerPerson=Number(rate);
  return atomic(()=>{
    const current=familyRate(access.user,venue);
    expectInput(version===current.version,'Another operator saved changes. Reload these settings first.',409);
    if(current.enabled===enabled&&current.ratePerPerson===ratePerPerson)return current;
    const path='$.operationalSettings.friendsAndFamily."'+venue+'"';
    const result=db().prepare(`UPDATE environment SET settings=json_set(settings,?,json(?),?,?)
      WHERE id='zingara-2-local'`).run(path+'.enabled',JSON.stringify(enabled),path+'.ratePerPerson',ratePerPerson);
    expectInput(result.changes===1,'Venue settings are unavailable.',409);
    audit(access.user.id,'venue.family-rate',venue,{atVenue:venue,before:current,after:{enabled,ratePerPerson}});
    const saved=familyRate(access.user,venue);
    expectInput(saved.enabled===enabled&&saved.ratePerPerson===ratePerPerson,'Venue settings are unavailable.',409);
    return saved;
  },access.checkFresh);
}

export function venueSales(actor:Actor,venue:Venue){
  owner(actor);
  const conf=settings().operationalSettings.publicBookings[venue];
  const rev=db().prepare("SELECT max(id) version FROM events WHERE action='venue.sales' AND target=?").get(venue);
  return {venue,enabled:conf.enabled,opensAt:toJohannesburgDateTimeInput(conf.opensAt),
    cutoff:conf.sameDayCutoffTime,sameDay:conf.sameDayCutoffEnabled,version:Number(rev?.version||0)};
}
export function saveVenue(access:Access,body:Record<string,unknown>){
  owner(access.user);
  const {venue,enabled,opensAt,cutoff,sameDay,version}=body;
  expectInput((venue==='cape-town'||venue==='johannesburg')&&typeof sameDay==='boolean'&&typeof enabled==='boolean'&&
    typeof opensAt==='string'&&typeof cutoff==='string'&&isValidOperationalTime(cutoff),'Check the venue and cutoff time.');
  const date=parseJohannesburgDateTimeInput(opensAt);
  expectInput(date!==undefined,'Choose a valid opening date and time.');
  return atomic(()=>{
    const current=venueSales(access.user,venue);
    expectInput(version===current.version,'Another operator saved changes. Reload these settings first.',409);
    const change={enabled,opensAt:date,sameDayCutoffEnabled:sameDay,sameDayCutoffTime:cutoff};
    const row=db().prepare('SELECT settings FROM environment').get()!;
    const original=JSON.parse(String(row.settings));
    const saved=original.operationalSettings.publicBookings[venue];
    if(Object.entries(change).every(([key,value])=>saved[key]===value))return current;
    original.operationalSettings.publicBookings[venue]={...saved,...change};
    db().prepare("UPDATE environment SET settings=? WHERE id='zingara-2-local'").run(JSON.stringify(original));
    audit(access.user.id,'venue.sales',venue,{before:current,after:change});
    return venueSales(access.user,venue);
  },access.checkFresh);
}

export function securityActivity(actor:Actor,now=Date.now()){
  owner(actor);
  const users=db().prepare(`SELECT a.id,a.role,a.enabled,a.factor IS NOT NULL paired,count(s.ticket) sessions,max(s.seen) lastSeen
    FROM auth_accounts a LEFT JOIN auth_sessions s ON a.id=s.actor AND s.expires>? AND s.seen>?
    GROUP BY a.id ORDER BY a.role,a.id`).all(now,now-idleTtl);
  const alerts=db().prepare(`SELECT id,actor,action,created,CASE WHEN action='auth.rate-limit' THEN target END kind
    FROM events WHERE action IN ${securityAlertSql} ORDER BY id DESC LIMIT 20`).all()
    .map(({id,actor,action,created,kind})=>({id:Number(id),actor:String(actor),action:String(action),created:String(created),
      label:securityAlertLabel(String(action),kind)}));
  return {users,alerts};
}

export function revokeSessions(access:Access,target:unknown){
  owner(access.user);
  expectInput(typeof target==='string'&&validLogin(target)&&target!==access.user.id,'Choose another account.');
  return atomic(()=>{
    const store=db();
    const row=store.prepare("SELECT id FROM auth_accounts WHERE id=? AND role='reviewer'").get(target);
    expectInput(row,'Account unavailable.',404);
    const ended=store.prepare('DELETE FROM auth_sessions WHERE actor=?').run(target);
    store.prepare('DELETE FROM auth_challenges WHERE actor=?').run(target);
    if(store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='auth_passkey_requests'").get())
      store.prepare('DELETE FROM auth_passkey_requests WHERE actor=?').run(target);
    audit(access.user.id,'auth.sessions-ended',target,{sessions:ended.changes});
    return {ended:ended.changes};
  },access.checkFresh);
}
