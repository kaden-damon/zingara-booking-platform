import type {CapacityTable} from '@/lib/capacityModel';
import {validateCorporateZoneEntitlements} from '@/lib/corporateZoneEntitlements';
import {db,audit} from './db';
import {expectInput} from './access';
import type {Zone} from './common';
import {changed,exists,type NativeBooking,type Terms} from './corporate-proof';

// Reinstatement and existing Corporate seating use operational capacity.
// Merged rows and their children must not become extra temporary seats.
export function recoveryUnits(show:number,sale=false):CapacityTable[]{
  const catalogue=exists('floor_operational_units');
  if(sale&&!catalogue)return [];
  // Staff checkout can use only configured, traceable local units. Existing
  // agreements retain the independent recovery rules for historic capacity.
  const approved=sale?`AND t.status IN ('booked','available')
    AND NOT EXISTS (SELECT 1 FROM tables alias WHERE alias.show_id=t.show_id AND alias.id<>t.id
      AND trim(alias.code)=trim(t.code) COLLATE NOCASE)
    AND EXISTS (SELECT 1 FROM floor_operational_units u WHERE u.table_id=t.id AND u.kind='temporary'
      AND u.retired=0 AND u.members='[]')
    AND (SELECT json_extract(entry.value,'$.seats')=t.capacity AND json_extract(entry.value,'$.status')='available'
        AND json_extract(entry.value,'$.zone')=t.zone AND json_extract(entry.value,'$.code')=t.code
        AND json_extract(entry.value,'$.price') IS t.custom_price AND f.revision IS NOT NULL
      FROM events e JOIN json_each(e.data,'$.after') entry
      LEFT JOIN floor_changes f ON f.show_id=t.show_id AND f.actor=e.actor AND f.revision=json_extract(e.data,'$.revision')
      WHERE e.action='floor.temporary' AND e.target=cast(t.show_id AS TEXT) AND json_extract(entry.value,'$.id')=t.id
      ORDER BY e.id DESC LIMIT 1)=1`:'';
  const exclude=catalogue?`AND NOT EXISTS (
    SELECT 1 FROM floor_operational_units u WHERE u.table_id=t.id AND (u.kind='merged' OR u.retired=1))`:'';
  return db().prepare(`SELECT t.id,t.zone,t.status,t.capacity FROM tables t
    WHERE t.show_id=? AND t.physical=0 AND t.override=1 AND t.scope='operational' AND t.configured=1
      AND t.capacity>0 AND t.status<>'disabled' AND t.parent_id IS NULL AND t.code NOT LIKE '%+%'
      AND t.code NOT LIKE 'Unmapped %' AND NOT EXISTS(SELECT 1 FROM tables c WHERE c.parent_id=t.id)
      ${exclude} ${approved} ORDER BY t.id`).all(show).map(t=>({
        id:String(t.id),zoneId:t.zone as Zone,showId:String(show),status:String(t.status),
        availabilityScope:'operational',seatCapacity:Number(t.capacity),capacityConfigured:true,
        isOverride:true,physicalTable:false,
      }));
}

type Capacity={status:string;pairLimit:boolean;sections:{zone:Zone;operational:number}[]};
export function recoveryPreview(b:NativeBooking,state:Terms,show:Capacity,expiredAt:string,tickets:{status:string}[]){
  const store=db();
  const seats=state.seating.map(a=>{
    const available=show.sections.find(s=>s.zone===a.zoneId)?.operational??0;
    return {...a,available,deficit:Math.max(0,a.pax-available)};
  });
  const issue=validateCorporateZoneEntitlements(state.seating.map(a=>({...a,pax:String(a.pax)})),b.guests);
  const conflict=!!issue||!!b.buyout||!['active','sold_out','sold-out','inactive','blackout','special_event'].includes(show.status)||
    !!store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(b.id)||
    exists('floor_contract_claims')&&!!store.prepare('SELECT 1 FROM floor_contract_claims WHERE booking_id=?').get(b.id)||
    exists('floor_seats')&&!!store.prepare('SELECT 1 FROM floor_seats WHERE booking_id=?').get(b.id)||
    exists('floor_positions')&&!!store.prepare('SELECT 1 FROM floor_positions WHERE assignment=?').get(b.id);
  const recoverable=!tickets.length||tickets.length===b.guests&&tickets.every(t=>t.status==='cancelled')&&
    exists('admission_tickets')&&exists('guest_ticket_names')&&
    store.prepare(`SELECT count(*) n FROM tickets t JOIN admission_tickets a ON a.ticket=t.id
      JOIN guest_ticket_names n ON n.id=t.id WHERE t.booking_id=? AND a.show_id=?`).get(b.id,b.show_id)?.n===tickets.length;
  const code=conflict||!recoverable?'NOT_ELIGIBLE':b.balance?'PAYMENT_REQUIRED':
    (b.guests===2&&show.pairLimit)||seats.some(a=>a.deficit>0)?'CAPACITY_BLOCKED':'READY';
  return {expiredAt,seats,code,priorTickets:tickets.length};
}

// Called after a fresh preview under the same write lock as the agreement,
// edit lease and eventual ticket verification. No table claim is created.
export function restoreExpired(b:NativeBooking,preview:ReturnType<typeof recoveryPreview>,actor:string,request:string){
  const store=db();
  expectInput(store.isTransaction&&preview.code==='READY'&&b.status==='cancelled',changed,409);
  const revoked=exists('balance_links')?Number(store.prepare("UPDATE balance_links SET status='revoked' WHERE booking=? AND status='active'")
    .run(b.id).changes):0;
  expectInput(store.prepare(`UPDATE bookings SET status='confirmed' WHERE id=? AND archived=0 AND imported=0
    AND status='cancelled' AND payment='fully_paid' AND balance=0 AND paid=total AND total>0`).run(b.id).changes===1,changed,409);
  const restored=store.prepare("UPDATE tickets SET status='valid' WHERE booking_id=? AND status='cancelled'").run(b.id);
  expectInput(restored.changes===preview.priorTickets,changed,409);
  audit(actor,'corporate.booking.reinstated',b.ref,{booking:b.id,show:b.show_id,atVenue:b.venue,request,
    before:'cancelled',after:'confirmed',expiredAt:preview.expiredAt,paid:b.paid,balance:b.balance,
    payment:b.payment,revoked,allocations:preview.seats,floorAssignmentRequired:true,
    restored:preview.priorTickets,issued:b.guests-preview.priorTickets});
}
