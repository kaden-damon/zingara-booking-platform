import {canStaff} from './staff';
import {db} from './db';
import {RequestError,expectInput} from './access';
import {exists,verifyCorporateBooking} from './corporate-proof';
import type {Actor} from './common';

export type ManifestKind='daily'|'floor';

// Release Operations roles are narrower than Arrivals (which includes
// Concierge) and distinct from the financial report workspace.
export function canManifest(user:Actor,kind:ManifestKind,venue?:string){
  return canStaff(user,'tickets:validate',venue)&&(canStaff(user,'bookings:manage',venue)||
    kind==='floor'&&canStaff(user,'tables:manage',venue));
}
export function assertManifest(user:Actor,kind:ManifestKind,show:number){
  const venue=db().prepare('SELECT venue FROM shows WHERE id=?').get(show)?.venue;
  expectInput(venue&&canManifest(user,kind,String(venue)),'Access required for this manifest.',403);
}

// A flag on a legacy show does not establish who holds the current contract.
// Historical bookings carried forward for Box Office review stay outside it.
export function exclusiveBooking(show:number){
  const candidates=db().prepare(`SELECT id FROM bookings WHERE show_id=? AND archived=0 AND imported=0
    AND source='corporate-direct' AND status IN ('pending_payment','confirmed','checked_in')
    AND json_extract(details,'$.commercialModel')='fixed-buyout-package'`).all(show);
  if(candidates.length!==1)return null;
  const id=Number(candidates[0].id);
  try{return verifyCorporateBooking(id).buyout?id:null;}
  catch(error){if(error instanceof RequestError)return null;throw error;}
}

// These follow the named guest when a chair changes. An old table, a
// different performance, or a released seat must not inherit the note.
export function chairAnnotations(actor:Actor,show:number,venue:string){
  const notes=new Map<number,string[]>();
  if(!canStaff(actor,'tables:manage',venue)||!canStaff(actor,'bookings:manage',venue)||
    !exists('floor_seats')||!exists('floor_seat_notes'))return notes;
  const rows=db().prepare(`SELECT s.table_id,s.slot,s.guest,n.note FROM floor_seats s
    JOIN floor_seat_notes n ON n.booking_id=s.booking_id AND n.guest=s.guest
    JOIN tables t ON t.id=s.table_id AND t.booking_id=s.booking_id AND t.show_id=s.show_id
    JOIN bookings b ON b.id=s.booking_id AND b.show_id=s.show_id
    WHERE s.show_id=? AND b.archived=0 AND b.imported=0 AND b.status IN ('confirmed','checked_in')
      AND s.guest<=b.guests AND t.parent_id IS NULL AND t.status='booked'
    ORDER BY s.table_id,s.slot`).all(show);
  for(const row of rows){
    const id=Number(row.table_id),items=notes.get(id)??[];
    items.push('Chair '+row.slot+' · Guest '+row.guest+' · '+row.note);
    notes.set(id,items);
  }
  return notes;
}
