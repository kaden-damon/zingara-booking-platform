import {createHash,randomUUID} from 'node:crypto';
import {expectInput,type Access} from './access';
import {atomic,audit,db} from './db';
import {assertShow,canStaff} from './staff';
import {calendarRevisionSql} from './calendar-public';
import type {Actor} from './common';

const expiry=5*60*1000;
const changed='Show editing access changed. Reopen the editor.';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
type Lease={actor:string;generation:string;editor:string;id:string;activity:number};

function generation(actor:string,venue:string){
  const account=db().prepare('SELECT name,role,version,salt FROM auth_accounts WHERE enabled=1 AND factor IS NOT NULL AND id=?').get(actor);
  if(!account)return;
  const user={id:actor,role:account.role,name:account.name} as Actor;
  if(!canStaff(user,'settings:manage',venue))return;
  const grant=account.role==='owner'?0:db().prepare('SELECT revision FROM staff_grants WHERE actor=?').get(actor)?.revision;
  return hash(JSON.stringify([actor,account.salt,account.version,grant,venue]));
}
function active(show:number){
  const store=db();
  if(!store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='show_edit_locks'").get())return;
  const current=store.prepare('SELECT * FROM show_edit_locks WHERE show=?').get(show) as unknown as Lease|undefined;
  if(!current)return;
  const venue=store.prepare('SELECT venue FROM shows WHERE id=?').get(show)!.venue;
  if(Date.now()-current.activity<expiry&&generation(current.actor,String(venue))===current.generation)return current;
  store.prepare('DELETE FROM show_edit_locks WHERE show=?').run(show);
  audit(current.actor,'show.lock-expired',String(show),{activity:current.activity});
}
export function assertShowEditor(show:number,holder?:{actor:string;editor:unknown;id:unknown}){
  const lease=active(show);
  if(holder)expectInput(lease&&uuid(holder.id)&&uuid(holder.editor)&&lease.id===holder.id&&
    lease.actor===holder.actor&&lease.editor===hash(holder.editor),changed,409);
  else expectInput(!lease,'This show is being edited. Try again after the editor closes.',409);
}

export function showEditor(access:Access,input:Record<string,unknown>){
  const {show,action,editor,id,revision}=input;
  expectInput(typeof show==='number'&&Number.isSafeInteger(show)&&uuid(editor)&&
    (action==='acquire'||action==='takeover'||action==='heartbeat'||action==='release')&&Number.isSafeInteger(revision)&&
    (action==='acquire'?id===undefined:uuid(id))&&Object.keys(input).every(k=>['show','action','editor','id','revision'].includes(k)),
    'Check the show editor.');
  const actor=access.user.id;
  const guard=()=>{access.checkFresh();assertShow(access.user,'settings:manage',show)};
  return atomic(()=>{
    const store=db();
    const row=store.prepare(`SELECT venue,status,buyout,date,time,${calendarRevisionSql} revision FROM shows WHERE id=?`).get(show);
    expectInput(row,changed,409);
    const current=active(show);
    const nonce=hash(editor),now=Date.now();
    const mine=current&&current.actor===actor&&current.editor===nonce;
    if(action==='release'){
      if(mine&&current.id===id){
        store.prepare('DELETE FROM show_edit_locks WHERE show=?').run(show);
        audit(actor,'show.lock-released',String(show),{});
      }
      return {status:'released'};
    }
    const stamp=generation(actor,String(row.venue));
    expectInput(stamp&&row.revision===revision&&row.status!=='archived'&&!row.buyout&&
      Date.parse(row.date+'T'+row.time+'+02:00')>now,changed,409);
    if(action==='heartbeat')expectInput(mine&&current.id===id,changed,409);
    if(mine){
      store.prepare('UPDATE show_edit_locks SET activity=? WHERE show=?').run(now,show);
      return {status:'acquired',id:current.id};
    }
    if(current&&action!=='takeover')return {status:'blocked',id:current.id};
    if(action==='takeover')expectInput(current&&current.id===id,changed,409);
    // Only current settings managers can open the show editor. Existing
    // settings permission is narrower than the release takeover role list.
    store.exec(`CREATE TABLE IF NOT EXISTS show_edit_locks(
      show INTEGER PRIMARY KEY REFERENCES shows,id TEXT NOT NULL UNIQUE,actor TEXT NOT NULL,
      editor TEXT NOT NULL,generation TEXT NOT NULL,activity INTEGER NOT NULL)`);
    const lock=randomUUID();
    store.prepare('INSERT OR REPLACE INTO show_edit_locks(show,id,actor,editor,generation,activity) VALUES(?,?,?,?,?,?)')
      .run(show,lock,actor,nonce,stamp,now);
    audit(actor,current?'show.lock-takeover':'show.lock-acquired',String(show),{previous:current?.actor});
    return {status:'acquired',id:lock};
  },guard);
}
