import { notifyAttendance } from './communications-operational';
import { atomic, audit, db } from './db';
import { GuestError } from './guest';
import type { AttendanceReply, AttendanceState } from './guest-types';
import type { Venue } from './common';

export function attendanceFor(actor:string,ref:string,show:number):AttendanceState|null {
  const store = db();
  // In this preview the link is only a route. It grants no rights. A locally
  // delivered reminder, the authenticated booker and the current show must match.
  if (!store.prepare(`SELECT count(*) FROM sqlite_schema WHERE type='table'
    AND name IN ('message_deliveries','guest_orders') HAVING count(*)=2`).get()) return null;
  const row = store.prepare(`SELECT s.venue,s.date,s.time,b.guests FROM guest_orders o
    JOIN bookings b ON o.booking_id=b.id AND o.ref=b.ref JOIN shows s ON b.show_id=s.id
    WHERE o.ref=? AND o.actor=? AND s.id=? AND b.status='confirmed' AND b.imported=0 AND b.archived=0
    AND b.payment IN ('fully_paid','deposit_paid','comp_vip')
    AND EXISTS(SELECT 1 FROM message_deliveries d WHERE d.ref=b.ref AND d.show_id=s.id
      AND d.actor=o.actor AND d.topic='pre-show' AND d.state='delivered')`).get(ref,actor,show);
  if (!row) return null;
  const time = String(row.time).slice(0,5);
  const expires = Date.parse(row.date+'T'+time+':00+02:00')+6*60*60*1000;
  if (!Number.isFinite(expires) || expires<=Date.now()) return null;
  const previous = store.prepare(`SELECT action,json_extract(data,'$.version') AS version FROM events
    WHERE target=? AND action IN ('attendance.confirmed','attendance.declined')
      AND json_extract(data,'$.show')=? ORDER BY id DESC LIMIT 1`).get(ref,show);
  return {
    ref,show,time,date:String(row.date),venue:row.venue as Venue,guests:Number(row.guests),
    version:Number(previous?.version??0),
    answer:previous?.action==='attendance.confirmed'?'confirmed':previous?'declined':null,
  };
}

export function saveAttendance(actor:string,input:Record<string,unknown>,check:()=>void) {
  const {ref,show,version,answer} = input;
  if (typeof ref!=='string' || !/^ZNG-[A-Z0-9]{6}$/.test(ref) || typeof show!=='number' ||
    !Number.isSafeInteger(show) || typeof version!=='number' || !Number.isSafeInteger(version) || version<0 ||
    !(answer==='confirmed' || answer==='declined')) throw new GuestError('Check your response.');
  return atomic(()=>{
    const current = attendanceFor(actor,ref,show);
    if (!current) throw new GuestError('This attendance link is unavailable.',404);
    // A lost response can be retried without duplicating an event or notifying staff twice.
    if (current.answer===answer) return current;
    if (version!==current.version) throw new GuestError('Your response changed. Reopen the link and try again.',409);
    const next:AttendanceReply = answer;
    audit(actor,'attendance.'+answer,ref,{show,version:version+1,previous:current.answer});
    notifyAttendance(Date.now());
    return {...current,answer:next,version:version+1};
  },check);
}
