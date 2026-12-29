import {createHash} from 'node:crypto';
import {rolePermissions,type Permission,type AdminRole} from '@/lib/zingaraAccess';
import {hasBookingOperationalAuthority} from '@/lib/bookingOperationalAuthority';
import {adminIpUndertaking} from '@/lib/adminIpUndertaking';
import {expectInput,type Access} from './access';
import {AuthError} from './auth-store';
import {canPreview,requireGrantOwner} from './scam-access';
import {atomic,audit,db} from './db';
import {venues,type Actor} from './common';

const locations=Object.keys(venues);
function storage(){
  db().exec(`CREATE TABLE IF NOT EXISTS staff_grants(
    actor TEXT PRIMARY KEY REFERENCES auth_accounts, account_version INTEGER NOT NULL,
    role TEXT NOT NULL, venues TEXT NOT NULL CHECK(json_valid(venues)), revision INTEGER NOT NULL CHECK(revision>0)
  );
  CREATE TABLE IF NOT EXISTS staff_acceptances(
    actor TEXT NOT NULL, generation TEXT NOT NULL, version TEXT NOT NULL, accepted TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(actor,generation,version)
  );
  CREATE TRIGGER IF NOT EXISTS acceptance_update BEFORE UPDATE ON staff_acceptances BEGIN SELECT RAISE(ABORT,'Immutable acceptance'); END;
  CREATE TRIGGER IF NOT EXISTS acceptance_delete BEFORE DELETE ON staff_acceptances BEGIN SELECT RAISE(ABORT,'Immutable acceptance'); END;`);
}
function exists(table:string){
  return !!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);
}
function grant(user:Actor){
  if(!exists('staff_grants'))return;
  const g=db().prepare(`SELECT g.role,g.venues FROM staff_grants g JOIN auth_accounts a ON a.id=g.actor
    WHERE g.actor=? AND a.role='reviewer' AND a.version=g.account_version AND a.enabled=1 AND a.factor IS NOT NULL`).get(user.id);
  if(!g||!Object.hasOwn(rolePermissions,String(g.role)))return;
  const scope=JSON.parse(String(g.venues));
  if(!Array.isArray(scope))return;
  return {role:g.role as AdminRole,venues:locations.filter(k=>scope.includes(k))};
}
// No local login, owner flag, role or submitted profile ID proves a named
// exception. Only an independently bound active profile can supply one.
export function operationalProfile(user:Actor,venue?:string){
  if(user.role!=='reviewer'||!exists('staff_profile_bindings')||!canStaff(user,'bookings:manage',venue))return;
  const record=db().prepare(`SELECT p.profile FROM staff_profile_bindings p
    JOIN staff_grants g ON g.actor=p.actor AND g.revision=p.grant_revision AND g.account_version=p.account_version
    JOIN auth_accounts a ON a.id=p.actor AND a.version=p.account_version
    WHERE p.actor=? AND p.active=1 AND a.enabled=1 AND a.role='reviewer' AND a.factor IS NOT NULL`).get(user.id);
  if(record&&hasBookingOperationalAuthority({id:String(record.profile),active:true}))return String(record.profile);
}
export function staffVenues(user:Actor,permission:Permission):string[]{
  if(user.role==='owner')return [...locations];
  const g=grant(user);
  return g&&rolePermissions[g.role].includes(permission)?g.venues:[];
}
export function canStaff(user:Actor,permission:Permission,venue?:string){
  const scope=staffVenues(user,permission);
  return venue===undefined?scope.length>0:scope.includes(venue);
}
export function assertStaff(user:Actor,permission:Permission,venue?:string){
  if(!canStaff(user,permission,venue))throw new AuthError(403,'Owner access required or a staff assignment for this venue.');
}
export function scopedFilters<T extends {venue?:string}>(user:Actor,permission:Permission,filter:T):T{
  const scope=staffVenues(user,permission);
  if(!scope.length)throw new AuthError(403,'Owner access required or a staff assignment for this venue.');
  if(filter.venue&&!scope.includes(filter.venue))return {...filter,venue:'unavailable'};
  return scope.length===1?{...filter,venue:scope[0]}:filter;
}
export function staffShow(user:Actor,permission:Permission,showId:number){
  const show=db().prepare('SELECT venue FROM shows WHERE id=?').get(showId);
  return !!show&&canStaff(user,permission,String(show.venue));
}
export function assertShow(user:Actor,permission:Permission,showId:number){
  if(!staffShow(user,permission,showId))throw new AuthError(403,'Access required for this show.');
}
export type StaffGrant={id:string;version:number;revision:number;role:AdminRole|'';venues:string[]};
export function staffList(user:Actor):StaffGrant[]{
  requireGrantOwner(user);
  storage();
  return db().prepare(`SELECT a.id,a.version,coalesce(g.revision,0) revision FROM auth_accounts a LEFT JOIN staff_grants g ON g.actor=a.id
    WHERE a.enabled=1 AND a.factor IS NOT NULL AND a.role='reviewer' ORDER BY a.id`).all().map(a=>{
    const id=String(a.id);
    return {id,version:Number(a.version),revision:Number(a.revision),...grant({id,name:id,role:'reviewer'})??{role:'',venues:[]}};
  });
}
export function changeStaff(access:Access,input:Record<string,unknown>){
  requireGrantOwner(access.user);
  const {target,version,revision,role,venues:scope}=input;
  expectInput(typeof target==='string'&&target!==access.user.id&&Number.isSafeInteger(version)&&Number.isSafeInteger(revision)
    &&typeof role==='string'&&Array.isArray(scope)&&scope.every(v=>locations.includes(v))&&new Set(scope).size===scope.length
    &&(role===''?scope.length===0:Object.hasOwn(rolePermissions,role)&&scope.length>0)
    &&Object.keys(input).every(k=>['action','target','version','revision','role','venues'].includes(k)),'Check the staff assignment.');
  return atomic(()=>{
    const current=staffList(access.user).find(s=>s.id===target);
    expectInput(current&&current.version===version&&current.revision===revision,'Staff access changed. Refresh and try again.',409);
    const selected=locations.filter(v=>scope.includes(v));
    if(role===current.role&&selected.join()===current.venues.join())return current;
    db().prepare(`INSERT INTO staff_grants VALUES(?,?,?,?,1) ON CONFLICT(actor) DO UPDATE SET
      account_version=excluded.account_version,role=excluded.role,venues=excluded.venues,revision=revision+1`)
      .run(target,version,role,JSON.stringify(selected));
    for(const table of ['auth_sessions','auth_challenges','auth_passkey_requests'])
      if(exists(table))db().prepare('DELETE FROM '+table+' WHERE actor=?').run(target);
    const after={...current,role,venues:selected,revision:revision+1};
    audit(access.user.id,role?'staff.assigned':'staff.revoked',target,{before:current,after});
    return after;
  },access.checkFresh);
}
function identity(user:Actor){
  const row=db().prepare('SELECT salt,version FROM auth_accounts WHERE id=? AND enabled=1 AND factor IS NOT NULL').get(user.id);
  if(!row)throw new AuthError();
  return createHash('sha256').update(JSON.stringify([user.id,row.version,row.salt])).digest('hex');
}
function privileged(user:Actor){return user.role==='owner'||!!grant(user)||canPreview(user)}
export function requiresTerms(user:Actor){
  if(!privileged(user))return false;
  return !exists('staff_acceptances')||!db().prepare('SELECT 1 FROM staff_acceptances WHERE actor=? AND generation=? AND version=?')
    .get(user.id,identity(user),adminIpUndertaking.version);
}
export function acceptTerms(access:Access,input:Record<string,unknown>){
  expectInput(input?.accepted===true&&input.version===adminIpUndertaking.version,'Review and accept the current terms.');
  return atomic(()=>{
    expectInput(privileged(access.user),'Staff access required.',403);
    storage();
    const changed=db().prepare('INSERT OR IGNORE INTO staff_acceptances(actor,generation,version) VALUES(?,?,?)')
      .run(access.user.id,identity(access.user),adminIpUndertaking.version);
    if(changed.changes)audit(access.user.id,'terms.accepted',adminIpUndertaking.version);
    return {accepted:true};
  },access.check);
}
export function termsRegister(user:Actor){
  requireGrantOwner(user);
  storage();
  return db().prepare('SELECT actor,version,accepted FROM staff_acceptances ORDER BY rowid DESC').all() as unknown as {actor:string;version:string;accepted:string}[];
}
export function auditVenues(user:Actor){
  if(user.role==='owner'&&user.id==='owner')return [...locations];
  const g=grant(user);
  return g&&['venue-manager','super-admin'].includes(g.role)?g.venues:[];
}
export function staffAuthority(user:Actor){
  if(user.role==='owner'&&user.id==='owner')return {role:'super-admin' as const,venues:[...locations]};
  return grant(user);
}
export function staffLinks(user:Actor){
  const links:string[]=[];
  if(canStaff(user,'bookings:manage')){
    links.push('/bookings','/complimentary','/quotes');
    if(canStaff(user,'waitlist:manage'))links.push('/enquiries');
  }
  if(canStaff(user,'crm:read')||canStaff(user,'bookings:manage'))links.push('/customers');
  if(canStaff(user,'tables:manage'))links.push('/floor');
  if(canStaff(user,'tickets:validate'))links.push('/arrivals');
  if(canStaff(user,'analytics:read')||canStaff(user,'bookings:manage'))links.push('/reports','/calendar');
  if(canStaff(user,'bookings:reconcile'))links.push('/payments/reconciliation');
  if(canStaff(user,'bookings:reconcile')||staffAuthority(user)?.role==='finance')links.push('/payments/accounts');
  if(canStaff(user,'communications:manage'))links.push('/communications');
  if(staffAuthority(user)?.venues.length)links.push('/issues','/training');
  if(auditVenues(user).length)links.push('/audit');
  if(canPreview(user))links.push('/scam-reports','/verification');
  return links;
}
