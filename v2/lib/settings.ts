import {isValidOperationalTime} from '@/lib/bookingDeadlines';
import {parseJohannesburgDateTimeInput,toJohannesburgDateTimeInput} from '@/lib/publicBookingSales';
import {settings} from './availability';
import {owner,expectInput,type Access} from './access';
import type {Actor,Venue} from './common';
import {atomic,audit,db} from './db';
import {idleTtl,validLogin} from './auth-store';
import {securityAlertLabel,securityAlertSql} from './security-alerts';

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
