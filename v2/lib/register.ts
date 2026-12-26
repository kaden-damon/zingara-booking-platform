import {isExactBookingReferenceSearch,type AdminBookingListKind} from '@/lib/adminBookingList';
import type {CorporateZoneEntitlement} from '@/lib/corporateZoneEntitlements';
import {db} from './db';
import {type Actor,type Venue,type Zone} from './common';

export const states = {
  deposit_paid:'Deposit paid', fully_paid:'Fully paid',pending_payment:'Pending payment',
  comp_vip:'COMP / VIP', cancelled:'Cancelled', refunded:'Refunded',
};
export type Filters={q?:string;venue?:string;show?:string;payment?:string;page?:string;selected?:string;archived?:string;zone?:string;kind?:AdminBookingListKind};
export type Result={id:number;name:string;ref:string;date:string;venue:Venue;guests:number;zone:Zone;
  payment:keyof typeof states;balance:number;status:string;show_id:number;total:number;paid:number;source:string;archived:number};
const join=' FROM bookings b JOIN shows s ON b.show_id=s.id JOIN customers c ON b.customer_id=c.id ';
const fields='b.id,c.name,b.ref,s.date,s.venue,b.guests,b.zone,b.payment,b.balance,b.status,b.show_id,b.total,b.paid,b.source,b.archived';
export function register(filter:Filters){
  const parameters:(number|string)[]=[];
  const clauses:string[]=[];
  const q=filter.q?.trim().slice(0,90)??'';
  if(!isExactBookingReferenceSearch(q)){
    clauses.push('b.archived=?');
    parameters.push(filter.archived==='1'?1:0);
  }
  if(q){
    const match='%'+q.replace(/[!_%]/g,'!$&')+'%';
    clauses.push("(b.ref LIKE ? ESCAPE '!' OR c.name LIKE ? ESCAPE '!')");
    parameters.push(match,match);
  }
  // get_admin_booking_page distinguishes booking kind by source, independently of origin.
  if(filter.kind==='corporate')clauses.push("b.source='corporate-direct'");
  if(filter.kind==='standard')clauses.push("b.source<>'corporate-direct'");
  if(filter.zone){
    clauses.push(`(b.zone=? OR EXISTS (
      SELECT 1 FROM json_each(b.entitlements) part WHERE json_extract(part.value,'$.zoneId')=?
    ))`);
    parameters.push(filter.zone,filter.zone);
  }
  for(const [key,value] of [['s.venue',filter.venue],['b.payment',filter.payment],['b.show_id',filter.show]]){
    if(value){clauses.push(key+'=?');parameters.push(value)}
  }
  const where=' WHERE '+clauses.join(' AND ');
  const source=join+where;
  // The foreign keys are mandatory. Only join a table in the count when a filter uses it.
  const counting=' FROM bookings b'+(filter.venue?' JOIN shows s ON b.show_id=s.id':'')+
    (q?' JOIN customers c ON b.customer_id=c.id':'')+where;
  const total=Number(db().prepare('SELECT count(*) n'+counting).get(...parameters)?.n);
  const pages=Math.max(1,Math.ceil(total/20));
  const page=Math.max(1,Math.min(pages,Math.trunc(Number(filter.page)||1)));
  const rows=db().prepare('SELECT '+fields+source+' ORDER BY b.id DESC LIMIT 20 OFFSET ?')
    .all(...parameters,(page-1)*20) as unknown as Result[];
  return {total,rows,page,pages};
}

export function lookup(reference:string){
  const row=db().prepare('SELECT '+fields+',b.entitlements'+join+' WHERE b.ref=?').get(reference) as unknown as (Result & {entitlements:string})|undefined;
  if(!row)return;
  const {entitlements:stored,...booking}=row;
  const entitlements:CorporateZoneEntitlement[]=JSON.parse(stored);
  const receipts=db().prepare('SELECT status,amount,fee FROM receipts WHERE booking_id=? ORDER BY id').all(booking.id);
  const tickets=db().prepare('SELECT status,count(*) n FROM tickets WHERE booking_id=? GROUP BY status').all(booking.id);
  const tables=db().prepare('SELECT code FROM tables WHERE show_id=? AND booking_id=? ORDER BY code').all(booking.show_id,booking.id);
  return {booking,entitlements,receipts,tickets,tables};
}

type Entry = {
  id:number;actor:string;action:'booking.created'|'ticket.name-edited'|'floor.saved';
  created:string;paid:number|null;fee:number|null;tableCode:string|null;
};
type Service = {attending:string;requests:string;meals:{name:string;quantity:number}[]};

// Keep customer notes out of the event stream. Never use a name or a show alone
// to infer whose activity belongs to the open booking.
export function bookingActivity(user:Actor,ref:string,older?:string){
  if(user.role!=='owner')throw new Error('Owner access required.');
  const store=db();
  const booking=store.prepare(`SELECT id,show_id,
      json_extract(details,'$.attendingGuestName') attending,
      json_extract(details,'$.requests') requests,
      json_extract(details,'$.addons') meals
    FROM bookings WHERE ref=?`).get(ref);
  if(!booking)return;
  const service:Service={
    attending:String(booking.attending??''),requests:String(booking.requests??''),
    meals:JSON.parse(String(booking.meals??'[]')).map(({name,quantity}:Service['meals'][number])=>({name,quantity})),
  };
  const cutoff=Number.isSafeInteger(Number(older)) && Number(older)>0 ? Number(older) : Number.MAX_SAFE_INTEGER;
  const rows=store.prepare(`
    SELECT id,actor,action,created,
      CASE WHEN action='booking.created' THEN json_extract(data,'$.paid') END paid,
      CASE WHEN action='booking.created' THEN json_extract(data,'$.fee') END fee,
      NULL tableCode
    FROM events WHERE target=? AND action IN ('booking.created','ticket.name-edited') AND id<?
    UNION ALL
    SELECT e.id,e.actor,e.action,e.created,NULL,NULL,t.code
    FROM events e JOIN json_each(e.data,'$.bookings') a
      JOIN tables t ON t.id=json_extract(a.value,'$.table') AND t.show_id=?
    WHERE e.target=? AND e.action='floor.saved' AND e.id<? AND json_extract(a.value,'$.id')=?
    ORDER BY id DESC LIMIT 26
  `).all(ref,cutoff,booking.show_id,String(booking.show_id),cutoff,booking.id) as unknown as Entry[];
  return {service,activity:rows.slice(0,25),next:rows.length>25?String(rows[24].id):undefined};
}
