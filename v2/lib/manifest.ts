import {isOccupyingBookingStatus,type BookingStatus} from '@/lib/zingaraDemo';
import {db} from './db';
import {verifyComplimentary} from './comp-proof';
import {owner} from './access';
import {zones,type Actor,type Show,type Zone} from './common';
import {bookingGuestSql,bookingNameSql} from './register-edits';
import {states,statuses} from './register';
import {importedEvidenceInstalled,importedInspection} from './imported-admission';
import {RequestError} from './access';

type Booking={id:number;source:string;ref:string;name:string;purchaser:string;guests:number;status:keyof typeof statuses;
  payment:keyof typeof states;balance:number;imported:number;zone:Zone|null;entitlements:string};

// One consistent performance snapshot. Keep claims and tickets apart so neither
// multi-table parties nor multiple ticket holders multiply booking-level amounts.
export function dailyManifest(actor:Actor,id:number){
  owner(actor);
  if(!Number.isSafeInteger(id)||id<=0)return null;
  const store=db();
  store.exec('BEGIN');
  try{
    const show=store.prepare(`SELECT id,venue,date,time,status,buyout FROM shows WHERE id=? AND buyout=0
      AND status NOT IN ('archived','venue_closure')`).get(id) as unknown as Show|undefined;
    if(!show){store.exec('COMMIT');return null;}
    const bookings=store.prepare(`SELECT b.id,b.ref,b.guests,b.source,b.status,b.payment,b.balance,b.imported,b.zone,b.entitlements,
      ${bookingGuestSql()} name,${bookingNameSql()} purchaser FROM bookings b JOIN customers c ON c.id=b.customer_id
      WHERE b.show_id=? AND b.archived=0 ORDER BY b.id`).all(id) as unknown as Booking[];
    const claims=new Map<number,string[]>();
    for(const t of store.prepare('SELECT booking_id,code FROM tables WHERE show_id=? AND booking_id IS NOT NULL ORDER BY code').all(id)){
      const key=Number(t.booking_id);
      const list=claims.get(key)??[];
      list.push(String(t.code));
      claims.set(key,list);
    }
    const replies=new Map<string,string>();
    for(const e of store.prepare(`SELECT e.target,e.action FROM events e JOIN bookings b ON b.ref=e.target
      WHERE b.show_id=? AND b.archived=0 AND b.imported=0 AND e.action IN ('attendance.confirmed','attendance.declined')
      AND json_extract(e.data,'$.show')=b.show_id ORDER BY e.id`).all(id)){
      replies.set(String(e.target),e.action==='attendance.confirmed'?'Confirmed':'Declined');
    }
    const evidence=new Map<number,{valid:number;entered:number;names:string[];count:number}>();
    const installed=store.prepare(`SELECT count(*) n FROM sqlite_schema WHERE type='table'
      AND name IN ('admission_tickets','admissions','guest_ticket_names')`).get()?.n===3;
    if(installed){
      const tickets=store.prepare(`SELECT b.id,n.name,t.status,a.ticket issued,d.ticket entered FROM bookings b
        JOIN tickets t ON t.booking_id=b.id LEFT JOIN guest_ticket_names n ON n.id=t.id
        LEFT JOIN admission_tickets a ON a.ticket=t.id AND a.show_id=b.show_id
        LEFT JOIN admissions d ON d.ticket=t.id AND d.show_id=b.show_id AND d.booking_id=b.id
        WHERE b.show_id=? AND b.archived=0 AND b.imported=0
          AND NOT (b.source='admin' AND b.payment='comp_vip' AND t.status='cancelled') ORDER BY t.id`).all(id);
      for(const t of tickets){
        const key=Number(t.id);
        const stats=evidence.get(key)??{valid:0,entered:0,names:[],count:0};
        stats.count++;
        if(t.name)stats.names.push(String(t.name));
        if(t.issued && t.name!==null){
          if(t.status==='checked_in' && t.entered)stats.entered++;
          if(t.status==='valid' && !t.entered)stats.valid++;
        }
        evidence.set(key,stats);
      }
    }
    // Only inspect the small subset with independent, immutable source evidence.
    // The anonymous snapshot carries no pass identities or validation history.
    const verified=new Map<number,ReturnType<typeof importedInspection>>();
    if(importedEvidenceInstalled()){
      for(const row of store.prepare('SELECT booking_id FROM imported_admission_evidence WHERE show_id=?').all(id)){
        const key=Number(row.booking_id);
        try{verified.set(key,importedInspection(key,id,null));}
        catch(error){if(!(error instanceof RequestError))throw error;}
      }
    }
    const rows=bookings.map(b=>{
      const t=evidence.get(b.id);
      const imported=b.imported?verified.get(b.id):undefined;
      const accounted=t && t.count===b.guests && t.entered+t.valid===b.guests &&
        (b.status==='checked_in')===(t.entered===b.guests);
      let comp=false;
      if(!b.imported&&b.payment==='comp_vip'&&b.source==='admin'&&accounted){
        try{verifyComplimentary(b.id);comp=true}
        catch(error){if(!(error instanceof RequestError))throw error}
      }
      const open=['checked_in','confirmed'].includes(b.status)&&(comp||['fully_paid','deposit_paid'].includes(b.payment));
      const allocations=JSON.parse(b.entitlements) as {zoneId:Zone}[];
      const sections=allocations.length?allocations.map(p=>p.zoneId):b.zone?[b.zone]:[];
      const area=sections.map(k=>zones[k]??'Unknown').join(' + ')||'Unallocated';
      return {ref:b.ref,name:b.name,purchaser:b.purchaser,guests:b.guests,area,sections,
        active:isOccupyingBookingStatus(b.status.replaceAll('_','-') as BookingStatus),
        status:b.status,label:statuses[b.status]??b.status,payment:states[b.payment]??b.payment,
        imported:!!b.imported,balance:open&&b.balance>0?b.balance:0,
        rsvp:b.imported?'Unknown':replies.get(b.ref)??'Awaiting',
        entered:imported?.entered??(accounted?t.entered:null),
        valid:imported?imported.guests-imported.entered:accounted&&open?t.valid:null,
        names:imported?imported.tickets.map(t=>t.name).filter(Boolean):t?.names??[],tables:claims.get(b.id)??[]};
    });
    store.exec('COMMIT');
    return {show:{...show},rows};
  }catch(error){if(store.isTransaction)store.exec('ROLLBACK');throw error;}
}
export type Manifest=NonNullable<ReturnType<typeof dailyManifest>>;
