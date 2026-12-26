import {createHash} from 'node:crypto';
import {normalizeComplimentaryBookingCategory,type ComplimentaryBookingCategory} from '@/lib/internalComplimentaryBooking';
import {deriveZoneEntitlements,parseBookingGuestAllocations,validateBookingGuestAllocations,type BookingGuestAllocationDraft} from '@/lib/bookingGuestAllocations';
import {corporatePartySizeThreshold} from '@/lib/bookingClassification';
import {db} from './db';
import {expectInput} from './access';
import {zones,type Zone} from './common';

const denied='Review the complimentary booking and ticket history before continuing.';
export const compActor=(ref:string)=>'internal-comp:'+ref;
export type CompAllocation={zoneId:Zone;paidPax:0;complimentaryPax:number;complimentaryCategory:ComplimentaryBookingCategory};

export function compAllocations(input:unknown,guests:number,status=400){
  const error=status===409?denied:'Check the complimentary guest allocations.';
  expectInput(Array.isArray(input)&&input.length>0&&input.length<=Object.keys(zones).length&&
    Number.isSafeInteger(guests)&&guests>0&&guests<corporatePartySizeThreshold,error,status);
  const rows=input.map<BookingGuestAllocationDraft>(row=>{
    expectInput(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===4&&
      typeof row.zoneId==='string'&&Object.hasOwn(zones,row.zoneId)&&row.paidPax===0&&
      Number.isSafeInteger(row.complimentaryPax)&&row.complimentaryPax>0&&row.complimentaryPax<=guests,error,status);
    const category=normalizeComplimentaryBookingCategory(row.complimentaryCategory);
    expectInput(category,error,status);
    return {zoneId:row.zoneId,complimentaryCategory:category,paidPax:'0',complimentaryPax:String(row.complimentaryPax)};
  });
  const problem=validateBookingGuestAllocations(rows,guests);
  expectInput(!problem,status===409?denied:problem||error,status);
  return parseBookingGuestAllocations(rows,guests) as CompAllocation[];
}

export const compSeating=(rows:CompAllocation[])=>deriveZoneEntitlements(rows) as {zoneId:Zone;pax:number}[];
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

// An imported label, an admin source or a zero balance alone grants nothing.
// Bind each live ticket to the latest immutable, locally authorised event.
function proofFor(id:number,history:boolean){
  const store=db();
  const b=store.prepare(`SELECT b.*,o.actor,o.summary,o.request,o.fingerprint,s.venue FROM bookings b JOIN guest_orders o
    ON o.booking_id=b.id AND o.ref=b.ref JOIN shows s ON s.id=b.show_id WHERE b.id=? AND b.source='admin' AND b.imported=0
    AND b.archived=0 AND b.status IN ('confirmed','checked_in','cancelled') AND b.payment='comp_vip'
    AND b.total=0 AND b.paid=0 AND b.balance=0 AND b.subtotal=0
    AND b.gratuity=0 AND b.discount=0 AND b.addons=0
    AND NOT EXISTS(SELECT 1 FROM receipts r WHERE r.booking_id=b.id)`).get(id);
  expectInput(b&&b.actor===compActor(String(b.ref))&&Object.hasOwn(zones,String(b.zone))&&
    Number.isSafeInteger(b.guests)&&Number(b.guests)>0&&Number(b.guests)<corporatePartySizeThreshold,denied,409);
  const events=store.prepare(`SELECT id,actor,action,data FROM events WHERE target=? AND
    action IN ('comp.created','comp.amended','comp.cancelled') ORDER BY id`).all(b.ref);
  const latest=events.at(-1);
  const cancelled=b.status==='cancelled';
  expectInput(latest&&(!cancelled||history)&&(latest.action==='comp.cancelled')===cancelled&&events[0].action==='comp.created',denied,409);
  const proof=JSON.parse(String(latest.data));
  const category=normalizeComplimentaryBookingCategory(proof.category);
  const details=JSON.parse(String(b.details));
  const summary=JSON.parse(String(b.summary));
  const tickets=store.prepare('SELECT id,status FROM tickets WHERE booking_id=? ORDER BY id').all(id);
  const valid=tickets.filter(t=>t.status!=='cancelled');
  const issued=new Set<number>();
  let allocations:CompAllocation[]|undefined;
  let previous:number[]=[];
  for(const event of events){
    const data=JSON.parse(String(event.data));
    const first=event===events[0],closing=event.action==='comp.cancelled';
    expectInput(data.id===id&&data.show===b.show_id&&data.atVenue===b.venue&&data.creator===events[0].actor&&
      (first||event.action==='comp.amended'||closing&&event===latest)&&
      Array.isArray(data.tickets)&&data.tickets.length===data.guests&&data.tickets.every(Number.isSafeInteger)&&
      new Set(data.tickets).size===data.guests&&(!first||data.tickets.length>0),denied,409);
    if(!first)expectInput(data.previous===previous.length&&(data.allocations!==undefined)===!!allocations&&
      data.tickets.every((ticket:number,i:number)=>i<previous.length?ticket===previous[i]:!issued.has(ticket))&&
      (!closing||same(data.tickets,previous)),denied,409);
    if(data.allocations!==undefined){
      const rows=compAllocations(data.allocations,data.guests,409);
      expectInput(same(data.allocations,rows)&&rows[0].zoneId===data.zone&&rows[0].complimentaryCategory===data.category&&
        (first?data.request===b.request&&data.fingerprint===b.fingerprint:same(data.previousAllocations,allocations))&&
        (!closing||same(rows,allocations)),denied,409);
      allocations=rows;
    }
    previous=data.tickets;
    for(const ticket of data.tickets)issued.add(ticket);
  }
  const seating=compSeating(allocations??[]);
  expectInput(tickets.length===issued.size&&tickets.every(t=>issued.has(Number(t.id)))&&
    same(details.guestAllocations,allocations)&&b.entitlements===JSON.stringify(seating),denied,409);
  if(allocations)expectInput(Array.isArray(details.addons)&&!details.addons.length&&!details.promoRedemption&&
    !details.valueAllocation&&!details.staffSale&&!details.operationalFinancialAgreement&&
    details.pricingProvenance?.depositPerPerson===0&&details.pricingProvenance?.paymentModel==='full',denied,409);
  expectInput(category&&proof.id===id&&proof.guests===b.guests&&proof.zone===b.zone&&proof.show===b.show_id&&
    proof.creator===events[0].actor&&details.createdByStaffId===proof.creator&&details.bookingOrigin==='admin_staff'&&
    details.agreedPriceSource==='complimentary'&&details.complimentaryCategory===category&&
    details.pricingProvenance?.source==='complimentary'&&details.pricingProvenance.agreedPricePerPerson===0&&
    details.pricingProvenance.authorizedByStaffId===proof.creator&&!details.corporateRequestId&&
    summary.kind==='booking'&&summary.showId===b.show_id&&summary.guests===b.guests&&summary.venue===proof.atVenue&&
    summary.section===zones[b.zone as Zone]&&['price','addons','total','payment','balance','fee'].every(k=>summary[k]===0)&&
    (cancelled?!valid.length&&!store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(id):
      valid.length===b.guests&&valid.every(t=>t.status==='valid'||t.status==='checked_in')&&same(valid.map(t=>t.id),proof.tickets)),denied,409);
  // Contact corrections and scans leave the seating agreement intact. Only
  // the immutable COMP decision and its issued ticket set define the version.
  const version=createHash('sha256').update(JSON.stringify([b.ref,latest.id,latest.actor,latest.data])).digest('hex');
  return {category,creator:String(proof.creator),tickets:valid.map(t=>Number(t.id)),revision:Number(latest.id),
    allocations,seating,version,show:Number(b.show_id),guests:Number(b.guests),ticketCount:valid.length};
}

export function verifyComplimentary(id:number){return proofFor(id,false)}
export function compAllocationHistory(id:number){return proofFor(id,true).allocations}
