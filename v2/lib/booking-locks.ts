import {createHash,randomUUID} from 'node:crypto';
import {isExactBookingReferenceSearch} from '@/lib/adminBookingList';
import {expectInput,RequestError,type Access} from './access';
import type {Actor} from './common';
import {atomic,audit,db} from './db';
import {assertStaffAvailable} from './maintenance';
import {assertStaff,canStaff,staffAuthority} from './staff';

export type BookingLock={
  id:string;staffName:string;lastActivityAt:number;expiresAt:number;canForce:boolean;
  takeoverId:string|null;takeoverRequestedByName:string|null;requestedByMe:boolean;
};
export type BookingLockResult={
  status:'acquired'|'blocked'|'recoverable'|'missing'|'released'|'accepted'|'declined';
  lock?:BookingLock;
};
type Booking={id:number;ref:string;show_id:number;venue:string;archived:number};
type Lease={
  booking_id:number;show_id:number;venue:string;id:string;actor:string;generation:string;editor:string;
  started:number;activity:number;takeover:string|null;requester:string|null;requester_generation:string|null;
  requester_editor:string|null;
};
type Profile={id:string;name:string;generation:string;manager:boolean};
type Holder={editor:string;lockId:string};
const ttl=5*60*1000;
const uuid=(value:unknown):value is string=>typeof value==='string'&&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const invalid='Reopen the booking to review editing access.';
const changed='Editing access changed. Refresh and try again.';

export class BookingLockError extends RequestError{
  constructor(){super('Editing access was lost. Reopen editing before saving.',409)}
}

// Only the current lease is transient. Audit events retain handoff and release
// history. Never send an editor nonce to another tab or store one in clear text.
function install(){
  db().exec(`CREATE TABLE IF NOT EXISTS booking_edit_locks(
    booking_id INTEGER PRIMARY KEY REFERENCES bookings,show_id INTEGER NOT NULL REFERENCES shows,venue TEXT NOT NULL,
    id TEXT NOT NULL UNIQUE,actor TEXT NOT NULL,generation TEXT NOT NULL,editor TEXT NOT NULL,
    started INTEGER NOT NULL,activity INTEGER NOT NULL,takeover TEXT,requester TEXT,requester_generation TEXT,requester_editor TEXT,
    CHECK((takeover IS NULL)=(requester IS NULL) AND (takeover IS NULL)=(requester_generation IS NULL)
      AND (takeover IS NULL)=(requester_editor IS NULL))
  )`);
}
function existing(id:number){
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='booking_edit_locks'").get())return;
  return db().prepare('SELECT * FROM booking_edit_locks WHERE booking_id=?').get(id) as unknown as Lease|undefined;
}
function booking(ref:string){
  return db().prepare(`SELECT b.id,b.ref,CASE WHEN b.archived=1 AND b.imported=0 AND b.source='online'
      AND b.status='cancelled' AND b.payment='pending_payment' AND b.paid=0 AND EXISTS(
        SELECT 1 FROM events WHERE target=b.ref AND action='checkout.expired' AND actor='local-checkout'
        AND json_extract(data,'$.reason')='Public payment hold expired') THEN 0 ELSE b.archived END archived,b.show_id,s.venue
    FROM bookings b JOIN shows s ON b.show_id=s.id WHERE b.ref=?`).get(ref) as unknown as Booking|undefined;
}

// Re-check the active account and its current scoped grant. A re-paired account
// or a revoked then restored assignment never inherits the prior generation.
function profile(id:string,venue:string):Profile|undefined{
  const record=db().prepare(`SELECT name,role,salt,version FROM auth_accounts
    WHERE id=? AND enabled=1 AND factor IS NOT NULL`).get(id);
  if(!record)return;
  const user:Actor={id,name:String(record.name),role:record.role as Actor['role']};
  const authority=staffAuthority(user);
  if(!authority||!canStaff(user,'bookings:manage',venue))return;
  const revision=user.role==='owner'?0:db().prepare('SELECT revision FROM staff_grants WHERE actor=?').get(id)?.revision;
  return {id,name:user.name,generation:digest(JSON.stringify([id,record.salt,record.version,authority.role,revision])),
    manager:authority.role==='super-admin'||authority.role==='venue-manager'};
}
function incumbent(row:Lease,b:Booking,now:number){
  if(b.archived||row.activity+ttl<=now||row.show_id!==b.show_id||row.venue!==b.venue)return;
  const current=profile(row.actor,b.venue);
  return current?.generation===row.generation?current:undefined;
}
function requester(row:Lease){
  if(!row.requester)return;
  const current=profile(row.requester,row.venue);
  return current?.generation===row.requester_generation?current:undefined;
}

export function requiredHolder(editor:unknown,lockId:unknown):Holder{
  if(!uuid(editor)||!uuid(lockId))throw new BookingLockError();
  return {editor:digest(editor),lockId};
}

// The booking write calls this under its own BEGIN IMMEDIATE both before the
// revision comparison and at commit. Only trusted non-HTTP calls may omit a
// holder and only while nobody is editing.
export function assertBookingEditor(actor:Actor,ref:string,id:number,holder?:Holder,maxAge=ttl){
  if(!db().isTransaction)throw new BookingLockError();
  const row=existing(id);
  const b=row&&booking(ref);
  const owner=row&&b&&b.id===id&&incumbent(row,b,Date.now());
  if(!holder&&!owner)return;
  if(!row||!owner||!holder||row.activity+Math.min(ttl,maxAge)<=Date.now()||owner.id!==actor.id||holder.lockId!==row.id||holder.editor!==row.editor)
    throw new BookingLockError();
}

const actions=['acquire','force-takeover','reclaim','heartbeat','release','request-takeover','accept-takeover','decline-takeover'];
function command(input:unknown){
  expectInput(input&&typeof input==='object'&&!Array.isArray(input),invalid);
  const {action,ref,editor,lockId,expectedLastActivityAt,takeoverId,reason}=input as Record<string,unknown>;
  expectInput(typeof action==='string'&&actions.includes(action)&&typeof ref==='string'&&ref.length<=90&&
    isExactBookingReferenceSearch(ref)&&ref===ref.trim()&&uuid(editor),invalid);
  const keys=['action','ref','editor'];
  if(action!=='acquire'){
    keys.push('lockId');
    expectInput(uuid(lockId),invalid);
  }
  if(action==='reclaim'||action==='force-takeover'){
    keys.push('expectedLastActivityAt');
    expectInput(Number.isSafeInteger(expectedLastActivityAt),invalid);
  }
  if(action==='accept-takeover'||action==='decline-takeover'){
    keys.push('takeoverId');
    expectInput(uuid(takeoverId),invalid);
  }
  if(action==='release'){
    keys.push('reason','takeoverId');
    expectInput((reason===undefined||typeof reason==='string'&&reason.length<=80&&!/\p{Cc}/u.test(reason))&&
      (takeoverId==null||uuid(takeoverId)),invalid);
  }
  expectInput(Object.keys(input).every(k=>keys.includes(k)),invalid);
  return {action,ref,editor:digest(editor),lockId,expectedLastActivityAt,takeoverId};
}

export function changeBookingLock(access:Access,input:unknown):BookingLockResult{
  const {action,ref,editor,lockId,expectedLastActivityAt,takeoverId}=command(input);
  const {user}=access;
  const guard=()=>{access.check();assertStaffAvailable(user)};
  return atomic<BookingLockResult>(()=>{
    assertStaff(user,'bookings:manage');
    const b=booking(ref);
    if(!b)return {status:'missing'};
    assertStaff(user,'bookings:manage',b.venue);
    const staff=profile(user.id,b.venue);
    expectInput(staff,'Editing access is no longer available.',403);
    const now=Date.now();
    const row=existing(b.id);
    const owner=row&&incumbent(row,b,now);
    const pending=row&&owner&&requester(row);
    const store=db();
    const record=(action:string,outcome='success')=>{
      audit(user.id,'booking-lock.'+action,ref,{atVenue:b.venue,outcome,
        ...(row?.venue===b.venue?{previous:row.actor,requester:row.requester}:{})});
    }
    function view(lease:Lease,current:Profile,asked?:Profile):BookingLock{
      return {id:lease.id,staffName:current.name,lastActivityAt:lease.activity,expiresAt:lease.activity+ttl,
        canForce:!!staff?.manager&&current.id!==staff.id,takeoverRequestedByName:asked?.name??null,
        takeoverId:asked?lease.takeover:null,requestedByMe:asked?.id===user.id&&lease.requester_editor===editor};
    }
    const replace=(next:Profile,nonce:string,action:string):BookingLockResult=>{
      if(!row)install();
      else store.prepare('DELETE FROM booking_edit_locks WHERE booking_id=?').run(row.booking_id);
      const id=randomUUID();
      store.prepare(`INSERT INTO booking_edit_locks(booking_id,show_id,venue,id,actor,generation,editor,started,activity)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(b.id,b.show_id,b.venue,id,next.id,next.generation,nonce,now,now);
      record(action);
      return {status:action==='takeover-accept'?'accepted':'acquired',lock:view(existing(b.id)!,next)};
    }
    if(b.archived)return {status:'missing'};
    if(action==='force-takeover'){
      expectInput(staff.manager,'Only Super Admin or Venue Manager may force takeover.',403);
      expectInput(row&&row.id===lockId&&row.activity===expectedLastActivityAt&&row.show_id===b.show_id&&row.venue===b.venue,
        changed,409);
      expectInput(row.activity+ttl<=now,'The current editor is still active.',409);
      return replace(staff,editor,'force-takeover');
    }
    if(!row||!owner){
      if(row){
        if(action!=='acquire')store.prepare('DELETE FROM booking_edit_locks WHERE booking_id=?').run(b.id);
        record(row.activity+ttl<=now?'stale-expired':'invalidated');
      }
      if(action==='acquire')return replace(staff,editor,'acquire');
      return {status:action==='release'?'released':'missing'};
    }
    const same=owner.id===user.id;
    const mine=same&&row.editor===editor;
    const unavailable:BookingLockResult={status:same?'recoverable':'blocked',lock:view(row,owner,pending)};
    if(action!=='acquire'&&row.id!==lockId)return unavailable;
    // A heartbeat or reclaim may occur within the same millisecond. Retain a
    // strictly increasing comparison value even for those back-to-back writes.
    const touch=(recover=false):BookingLockResult=>{
      const id=recover?randomUUID():row.id;
      const activity=Math.max(now,row.activity+1);
      store.prepare('UPDATE booking_edit_locks SET id=?,editor=?,activity=? WHERE id=?')
        .run(id,editor,activity,row.id);
      if(recover)record('reclaim');
      return {status:'acquired',lock:view({...row,id,activity},staff,pending)};
    }
    if(action==='acquire'||action==='heartbeat'){
      if(!mine){
        if(action==='acquire')record('acquire','blocked');
        return unavailable;
      }
      return touch();
    }
    if(action==='reclaim'){
      if(!same||row.activity!==expectedLastActivityAt)return unavailable;
      return touch(!mine);
    }
    const clear=()=>store.prepare(`UPDATE booking_edit_locks SET takeover=NULL,requester=NULL,
      requester_generation=NULL,requester_editor=NULL WHERE id=?`).run(row.id);
    if(action==='release'){
      if(mine){
        store.prepare('DELETE FROM booking_edit_locks WHERE id=?').run(row.id);
        record('release');
      }else if(pending?.id===user.id&&row.requester_editor===editor&&(!takeoverId||row.takeover===takeoverId)){
        clear();record('takeover-withdrawn');
      }else return unavailable;
      return {status:'released'};
    }
    if(action==='request-takeover'){
      expectInput(!same,'Reclaim your existing editing access instead.',409);
      if(pending)return unavailable;
      const takeover=randomUUID();
      store.prepare(`UPDATE booking_edit_locks SET takeover=?,requester=?,requester_generation=?,requester_editor=?
        WHERE id=?`).run(takeover,user.id,staff.generation,editor,row.id);
      record('takeover-requested');
      return {status:'blocked',lock:view({...row,takeover,requester_editor:editor},owner,staff)};
    }
    expectInput(mine,'Only the current editor can resolve this takeover request.',403);
    expectInput(pending&&row.takeover===takeoverId&&row.requester_editor&&pending.id!==user.id,changed,409);
    if(action==='accept-takeover')return replace(pending,row.requester_editor,'takeover-accept');
    clear();record('takeover-decline');
    return {status:'declined',lock:view(row,owner)};
  },guard);
}
