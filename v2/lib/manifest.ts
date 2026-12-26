import {isOccupyingBookingStatus,type BookingStatus} from '@/lib/zingaraDemo';
import {isLegacyPlaceholderTableCode} from '@/lib/physicalTables';
import {db} from './db';
import {verifyComplimentary} from './comp-proof';
import {canManifest,chairAnnotations,exclusiveBooking,type ManifestKind} from './manifest-scope';
import {exists} from './corporate-proof';
import {contractClaims,staffSaleClaims} from './floor-contract';
import {bookingDistribution,distributionSummary} from './booking-distribution';
import {verifyAmendment} from './amend-proof';
import {zones,type Actor,type Show,type Zone} from './common';
import {bookingGuestSql,bookingNameSql,hasBookingEdits} from './register-edits';
import {states,statuses} from './register';
import {importedEvidenceInstalled,importedInspection} from './imported-admission';
import {RequestError,expectInput} from './access';

type Booking={id:number;source:string;ref:string;name:string;purchaser:string;guests:number;status:keyof typeof statuses;
  payment:keyof typeof states;paid:number;balance:number;imported:number;zone:Zone|null;entitlements:string;
  company:string|null;notes:string|null};

// One consistent performance snapshot. Keep claims and tickets apart so neither
// multi-table parties nor multiple ticket holders multiply booking-level amounts.
export function dailyManifest(actor:Actor,id:number,kind:ManifestKind='daily'){
  expectInput(canManifest(actor,kind),'Manifest access required.',403);
  if(!Number.isSafeInteger(id)||id<=0)return null;
  const store=db();
  const nested=store.isTransaction;
  if(!nested)store.exec('BEGIN');
  try{
    const show=store.prepare(`SELECT id,venue,date,time,status,buyout FROM shows WHERE id=?
      AND status NOT IN ('archived','venue_closure')`).get(id) as unknown as Show|undefined;
    if(!show){if(!nested)store.exec('COMMIT');return null;}
    expectInput(canManifest(actor,kind,show.venue),'Manifest access required.',403);
    const exclusive=show.buyout?exclusiveBooking(id):null;
    if(show.buyout&&!exclusive){if(!nested)store.exec('COMMIT');return null;}
    const edited=hasBookingEdits()?`(SELECT json_extract(x.current,'$.notes') FROM booking_edits x
      WHERE x.booking_id=b.id ORDER BY x.event_id DESC LIMIT 1)`:'NULL';
    const bookings=store.prepare(`SELECT b.id,b.ref,b.guests,b.source,b.status,b.payment,b.paid,b.balance,b.imported,b.zone,b.entitlements,
      json_extract(b.details,'$.companyName') company,coalesce(${edited},json_extract(b.details,'$.operationalNotes')) notes,
      ${bookingGuestSql()} name,${bookingNameSql()} purchaser FROM bookings b JOIN customers c ON c.id=b.customer_id
      WHERE b.show_id=? AND b.archived=0 AND (? IS NULL OR b.id=?) ORDER BY b.id`).all(id,exclusive,exclusive) as unknown as Booking[];
    const matching=new Map(bookings.map(b=>[b.id,b]));
    const claims=new Map<number,string[]>();
    const claimedZones=new Map<number,Set<string>>(),manual=new Map<number,number>();
    const annotations=kind==='floor'?chairAnnotations(actor,id,show.venue):new Map<number,string[]>();
    const seats=exists('floor_seats')?`(SELECT count(*) FROM floor_seats s WHERE s.table_id=t.id
      AND s.booking_id=t.booking_id AND s.show_id=t.show_id)`:'0';
    const notes=exists('floor_positions')?'(SELECT note FROM floor_positions WHERE table_id=t.id)':'NULL';
    const active=exists('floor_operational_units')?'AND NOT EXISTS(SELECT 1 FROM floor_operational_units u WHERE u.table_id=t.id AND u.retired=1)':'';
    const tables=store.prepare(`SELECT t.id,t.zone,t.booking_id,t.code,t.status,t.physical,t.override,${seats} seats,${notes} notes
      FROM tables t WHERE t.show_id=? AND t.parent_id IS NULL ${active} ORDER BY t.code`).all(id).flatMap(t=>{
        const key=Number(t.booking_id),party=matching.get(key);
        if(t.booking_id!==null&&!party)return [];
        if(!party&&!t.physical&&!t.override&&(!Object.hasOwn(zones,String(t.zone))||
          isLegacyPlaceholderTableCode(t.zone as Zone,String(t.code))))return [];
        if(party){
          const list=claims.get(key)??[];
          list.push(String(t.code));
          claims.set(key,list);
          const used=claimedZones.get(key)??new Set<string>();
          used.add(String(t.zone));
          claimedZones.set(key,used);
          if(t.seats)manual.set(key,(manual.get(key)??0)+Number(t.seats));
        }
        return [{zone:Object.hasOwn(zones,String(t.zone))?t.zone as Zone:null,ref:party?.ref??'',code:String(t.code),
          status:t.status==='available'?'Available':'Blocked',seats:Number(t.seats),
          notes:[t.notes,...annotations.get(Number(t.id))??[]].filter(Boolean).join('\n')}];
      });
    const retired=new Set<number>(),unproved=new Set<number>(),shortDeposit=new Set<number>();
    const credit=new Map<number,number>(),entitled=new Map<number,number>();
    const amended=exists('booking_amendments')?store.prepare(`SELECT DISTINCT a.booking_id FROM booking_amendments a
      JOIN bookings b ON b.id=a.booking_id WHERE b.show_id=?`).all(id):[];
    for(const a of amended){
      const key=Number(a.booking_id);
      if(!matching.has(key))continue;
      try{
        const proof=verifyAmendment(key);
        if(proof){
          for(const ticket of proof.retired)retired.add(ticket);
          credit.set(key,proof.barCredit);
          if(proof.depositDue>0)shortDeposit.add(key);
        }
      }catch(error){if(!(error instanceof RequestError))throw error;unproved.add(key);}
    }
    const breakdowns=new Map<number,ReturnType<typeof distributionSummary>>();
    const bookingNotes=canManifest(actor,'daily',show.venue);
    for(const b of bookings)if(!b.imported&&b.source==='corporate-direct'&&['pending_payment','confirmed','checked_in'].includes(b.status)){
      const proof=contractClaims(show.id,b.id,!!exclusive);
      entitled.set(b.id,proof.ticketCount);
      if(bookingNotes&&proof.state.distribution)breakdowns.set(b.id,distributionSummary(proof.state));
    }
    for(const b of bookings)if(!b.imported&&b.source==='admin'&&(['deposit_paid','fully_paid'].includes(b.payment)||
      b.payment==='comp_vip'&&b.entitlements!=='[]')&&
      ['confirmed','checked_in'].includes(b.status)){
      const {proof}=staffSaleClaims(show.id,b.id);
      entitled.set(b.id,proof.ticketCount);
      if(bookingNotes)breakdowns.set(b.id,bookingDistribution(b.id));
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
      const tickets=store.prepare(`SELECT b.id,t.id ticket,n.name,t.status,a.ticket issued,d.ticket entered FROM bookings b
        JOIN tickets t ON t.booking_id=b.id LEFT JOIN guest_ticket_names n ON n.id=t.id
        LEFT JOIN admission_tickets a ON a.ticket=t.id AND a.show_id=b.show_id
        LEFT JOIN admissions d ON d.ticket=t.id AND d.show_id=b.show_id AND d.booking_id=b.id
        WHERE b.show_id=? AND b.archived=0 AND b.imported=0
          AND NOT (b.source='admin' AND b.payment='comp_vip' AND t.status='cancelled') ORDER BY t.id`).all(id);
      for(const t of tickets){
        const key=Number(t.id);
        if(!matching.has(key)||retired.has(Number(t.ticket)))continue;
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
    if(!exclusive&&importedEvidenceInstalled()){
      for(const row of store.prepare('SELECT booking_id FROM imported_admission_evidence WHERE show_id=?').all(id)){
        const key=Number(row.booking_id);
        try{verified.set(key,importedInspection(key,id,null));}
        catch(error){if(!(error instanceof RequestError))throw error;}
      }
    }
    const rows=bookings.map(b=>{
      const t=evidence.get(b.id);
      const imported=b.imported?verified.get(b.id):undefined;
      const tickets=entitled.get(b.id)??b.guests;
      const accounted=t && !unproved.has(b.id)&&tickets>0&&t.count===tickets && t.entered+t.valid===tickets &&
        (b.status==='checked_in')===(t.entered===tickets);
      let comp=false;
      if(!b.imported&&b.payment==='comp_vip'&&b.source==='admin'&&accounted){
        try{verifyComplimentary(b.id);comp=true}
        catch(error){if(!(error instanceof RequestError))throw error}
      }
      const open=['checked_in','confirmed'].includes(b.status)&&(comp||['fully_paid','deposit_paid'].includes(b.payment));
      const parts=JSON.parse(b.entitlements) as {zoneId:Zone;pax:number}[];
      const validParts=parts.length&&parts.every(p=>Object.hasOwn(zones,p.zoneId)&&Number.isSafeInteger(p.pax)&&p.pax>0)&&
        parts.reduce((n,p)=>n+p.pax,0)<=b.guests&&new Set(parts.map(p=>p.zoneId)).size===parts.length;
      const allocations=validParts?parts.map(p=>({zoneId:p.zoneId,pax:p.pax})):
        !parts.length&&b.zone&&Object.hasOwn(zones,b.zone)?[{zoneId:b.zone,pax:b.guests}]:[];
      const sections=allocations.map(p=>p.zoneId);
      const area=sections.map(k=>zones[k]).join(' + ')||(exclusive?'Full Show Buyout':'Unallocated');
      // A Corporate deposit or subsequent price change can leave the reservation
      // confirmed while the issued identities are held for full settlement.
      const eligible=open&&(b.source!=='corporate-direct'||b.payment==='fully_paid'&&b.balance===0);
      const owing=open||entitled.has(b.id)&&b.status==='pending_payment';
      const seated=manual.get(b.id)??allocations.reduce((n,p)=>n+(claimedZones.get(b.id)?.has(p.zoneId)?p.pax:0),0);
      return {ref:b.ref,name:b.name,purchaser:kind==='daily'?b.purchaser:b.name,guests:b.guests,area,sections,
        unassigned:Math.max(0,b.guests-seated),collect:open&&!shortDeposit.has(b.id)&&b.balance>0&&
          (!!imported||!!accounted&&(b.source==='online'||b.source==='admin'&&b.payment==='deposit_paid')),
        tickets,allocations,distribution:breakdowns.get(b.id)??null,company:b.company??'',notes:bookingNotes?b.notes??'':'',
        paid:b.paid,barCredit:credit.get(b.id)??null,
        active:isOccupyingBookingStatus(b.status.replaceAll('_','-') as BookingStatus),
        status:b.status,label:statuses[b.status]??b.status,payment:states[b.payment]??b.payment,
        imported:!!b.imported,balance:owing&&b.balance>0?b.balance:0,
        rsvp:b.imported?'Unknown':replies.get(b.ref)??'Awaiting',
        entered:imported?.entered??(accounted?t.entered:null),
        valid:imported?imported.guests-imported.entered:accounted&&eligible?t.valid:null,
        names:kind==='floor'?[]:imported?imported.tickets.map(t=>t.name).filter(Boolean):t?.names??[],tables:claims.get(b.id)??[]};
    });
    if(!nested)store.exec('COMMIT');
    return {show:{...show},rows,tables};
  }catch(error){if(!nested&&store.isTransaction)store.exec('ROLLBACK');throw error;}
}
export type Manifest=NonNullable<ReturnType<typeof dailyManifest>>;
