import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { normalizeBookingCustomer, validateBookingCreate, getFirstBookingCreateError } from '@/lib/bookingCreateValidation';
import { getBookingGuestName, normalizeAttendingGuestName } from '@/lib/bookingGuestName';
import { atomic, audit, db } from './db';
import type { Actor } from './common';
import {canStaff} from './staff';
import {assertBookingEditor,requiredHolder} from './booking-locks';
import { changesBetween, contactKeys, type BookingContact, type ContactSnapshot } from './register-fields';

export function installBookingEdits(store:DatabaseSync) {
  store.exec(`
    CREATE TABLE IF NOT EXISTS booking_edits (
      event_id INTEGER PRIMARY KEY REFERENCES events,
      booking_id INTEGER NOT NULL REFERENCES bookings,
      request TEXT NOT NULL UNIQUE,
      fingerprint TEXT NOT NULL,
      previous TEXT NOT NULL CHECK(json_valid(previous)),
      current TEXT NOT NULL CHECK(json_valid(current))
    );
    CREATE INDEX IF NOT EXISTS booking_history ON booking_edits(booking_id,event_id);
    CREATE TRIGGER IF NOT EXISTS immutable_booking_edit_update BEFORE UPDATE ON booking_edits
      BEGIN SELECT RAISE(ABORT,'Booking history cannot be changed'); END;
    CREATE TRIGGER IF NOT EXISTS immutable_booking_edit_delete BEFORE DELETE ON booking_edits
      BEGIN SELECT RAISE(ABORT,'Booking history cannot be deleted'); END;
  `);
}

export const hasBookingEdits=()=>!!db().prepare(
  "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='booking_edits'"
).get();

// These expressions use b (booking) and c (customer). A booking-specific correction
// must never change other bookings belonging to the same customer or rewrite an import.
function latestEdit(column:string,fallback:string) {
  return hasBookingEdits() ? `coalesce((SELECT ${column} FROM booking_edits x
    WHERE x.booking_id=b.id ORDER BY event_id DESC LIMIT 1),${fallback})` : fallback;
}
export const bookingNameSql=()=>latestEdit("json_extract(x.current,'$.name')",`CASE
  WHEN b.source='admin' AND b.imported=0 AND json_type(b.details,'$.staffSale')='object'
  THEN coalesce(json_extract(b.details,'$.customer.name'),c.name) ELSE c.name END`);
export const bookingGuestSql=()=>`CASE WHEN b.imported=0 THEN
  coalesce(nullif(json_extract(b.details,'$.attendingGuestName'),''),json_extract(b.details,'$.customer.name'),c.name)
  ELSE ${latestEdit(
  "coalesce(nullif(json_extract(x.current,'$.attending'),''),json_extract(x.current,'$.name'))",
  "coalesce(nullif(json_extract(b.details,'$.attendingGuestName'),''),c.name)"
)} END`;

export class BookingEditError extends Error {
  constructor(message:string,readonly status=400,readonly latest?:ContactSnapshot){super(message)}
}

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function allowed(actor:Actor,venue?:string){
  if(!canStaff(actor,'bookings:manage',venue)) throw new BookingEditError('Booking management access is required.',403);
}

function current(ref:string){
  const store=db();
  const row=store.prepare(`SELECT b.id,b.customer_id,b.show_id,b.imported,b.archived,b.status,b.guests,
    b.payment,b.total,b.paid,b.balance,b.details,c.name,s.venue
    FROM bookings b JOIN customers c ON c.id=b.customer_id JOIN shows s ON s.id=b.show_id WHERE b.ref=?`).get(ref);
  if(!row) throw new BookingEditError('Booking unavailable.',404);
  const last=hasBookingEdits() ? store.prepare(`SELECT event_id,current FROM booking_edits
    WHERE booking_id=? ORDER BY event_id DESC LIMIT 1`).get(row.id) : undefined;
  const details=JSON.parse(String(row.details));
  const values:BookingContact=last&&row.imported?JSON.parse(String(last.current)):{
    name: details.customer?.name??String(row.name), email: details.customer?.email??'', phone: details.customer?.phone??'',
    attending: details.attendingGuestName??'', requests: details.requests??'', notes: details.operationalNotes??'',
  };
  const revision=hash([ref,row,last?.event_id]);
  return {row,details,snapshot:{ref,revision,values}};
}

export function readBookingContact(actor:Actor,ref:string){
  allowed(actor);
  const saved=current(ref);
  allowed(actor,String(saved.row.venue));
  return saved.snapshot;
}

type Command=ContactSnapshot & {request:string};
function parse(input:unknown):Command{
  const body=input as Command;
  if(!body || typeof body!=='object' || Object.keys(body).some(k=>!['ref','revision','request','values'].includes(k)) ||
    typeof body.ref!=='string' || !body.ref || body.ref.length>90 ||
    typeof body.request!=='string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(body.request) ||
    typeof body.revision!=='string' || !/^[a-f0-9]{64}$/.test(body.revision) ||
    !body.values || typeof body.values!=='object' || Object.keys(body.values).length!==contactKeys.length)
    throw new BookingEditError('Reopen this booking to make changes.');
  const v=body.values;
  for(const key of contactKeys){
    const text=v[key], multi=key==='requests' || key==='notes';
    if(typeof text!=='string' || text.length>(multi?2000:key==='name'?510:254) ||
      Array.from(text).some(ch=>(ch<' ' && !(multi && '\n\r\t'.includes(ch))) || ch==='\x7f'))
      throw new BookingEditError('Check the booking details for invalid or oversized text.');
  }
  let attending:string;
  try {attending=normalizeAttendingGuestName(v.attending)??''}
  catch {throw new BookingEditError('Enter an attending guest name of no more than 120 characters.')}
  const customer=normalizeBookingCustomer(v);

  return {...body,values:{name:customer.name,email:customer.email,phone:customer.phone,
    attending,requests:v.requests.trim(),notes:v.notes.trim()}};
}

// Only refresh an automatically supplied label. A guest's explicit ticket edit
// wins even when the edited label happens to equal the original purchaser name.
function refreshTicketLabel(id:number,ref:string,before:BookingContact,after:BookingContact){
  const name=(v:BookingContact)=>getBookingGuestName({attendingGuestName:v.attending,customer:v});
  if(name(before)===name(after))return;
  const store=db();
  if(!store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='guest_ticket_names'").get())return;
  store.prepare(`UPDATE guest_ticket_names AS n SET name=?,revision=revision+1
    WHERE n.id=(SELECT id FROM tickets WHERE booking_id=? ORDER BY id LIMIT 1)
      AND n.name=? AND EXISTS (SELECT 1 FROM tickets t WHERE t.id=n.id AND t.status='valid')
      AND NOT EXISTS(SELECT 1 FROM events e WHERE e.target=? AND e.action='ticket.name-edited'
        AND json_extract(e.data,'$.id')=n.id)`).run(name(after),id,name(before),ref);
}

// HTTP commands must always present the exact editor, even when the lease
// expired and the original save result was lost on its way back to the tab.
export function saveLockedBookingContact(actor:Actor,input:unknown,checkAccess:()=>void){
  allowed(actor);
  if(!input||typeof input!=='object'||Array.isArray(input))throw new BookingEditError('Reopen this booking to make changes.');
  const {editor,lockId,...body}=input as Record<string,unknown>;
  return saveBookingContact(actor,body,checkAccess,requiredHolder(editor,lockId));
}

export function saveBookingContact(actor:Actor,input:unknown,checkAccess:()=>void,holder?:ReturnType<typeof requiredHolder>){
  allowed(actor);
  const {ref,request,revision,values}=parse(input);
  // The same editing tab can reclaim a new lease after losing a save reply.
  // Bind the operation to its editor and revalidate the live lease separately.
  const fingerprint=hash([actor.id,ref,revision,values,...(holder?[holder.editor]:[])]);
  let verifyHolder:(()=>void)|undefined;
  return atomic(()=>{
    const store=db();
    if(!hasBookingEdits())installBookingEdits(store);
    const {row,details,snapshot}=current(ref);
    allowed(actor,String(row.venue));
    if(row.archived)throw new BookingEditError('Archived bookings must be restored before editing.',409);
    verifyHolder=()=>assertBookingEditor(actor,ref,Number(row.id),holder);
    verifyHolder();
    const existing=store.prepare('SELECT fingerprint,event_id FROM booking_edits WHERE request=?').get(request);
    if(existing){
      if(existing.fingerprint!==fingerprint)throw new BookingEditError('This request was used for another change.',409);
      const latest=store.prepare('SELECT max(event_id) AS id FROM booking_edits WHERE booking_id=?').get(row.id);
      if(latest?.id!==existing.event_id||changesBetween(snapshot.values,values).length)
        throw new BookingEditError('Your changes were saved, then edited again. Review the latest details.',409,snapshot);
      return snapshot;
    }
    if(revision!==snapshot.revision)
      throw new BookingEditError('This booking changed. Review the saved details before continuing.',409,snapshot);
    const before=snapshot.values;
    const changed=changesBetween(before,values).map(change=>change.key);
    if(!changed.length)return snapshot;
    if(changed.some(key=>key==='name'||key==='email'||key==='phone')){
      // Reuse staff contact validation without granting authority to change attendance.
      const errors=validateBookingCreate({
        customer:values,isTrustedStaff:true,isCreate:true,partySize:Number(row.guests),
      });
      const error=getFirstBookingCreateError({name:errors.name,email:errors.email,phone:errors.phone});
      if(error) throw new BookingEditError(error);
    }
    if(!row.imported){
      const updated={...details,customer:{...details.customer,name:values.name,email:values.email,phone:values.phone},
        attendingGuestName:values.attending,requests:values.requests,operationalNotes:values.notes};
      store.prepare('UPDATE bookings SET details=? WHERE id=?').run(JSON.stringify(updated),row.id);
      refreshTicketLabel(Number(row.id),ref,before,values);
    }
    // Only changed field names go in the shared event. Private before/after
    // evidence lives in the booking-specific staff history.
    audit(actor.id,'booking.metadata-edit',ref,{fields:changed});
    store.prepare(`INSERT INTO booking_edits(event_id,booking_id,request,fingerprint,previous,current)
      VALUES(last_insert_rowid(),?,?,?,?,?)`).run(row.id,request,fingerprint,JSON.stringify(before),JSON.stringify(values));
    const saved=current(ref);
    allowed(actor,String(saved.row.venue));
    return saved.snapshot;
  },()=>{checkAccess();verifyHolder?.()});
}
