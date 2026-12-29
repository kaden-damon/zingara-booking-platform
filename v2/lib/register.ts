import {promoFilter,promoCodeSql,promoStateSql,promoClause,promoAmounts,type PromoEvidence} from './register-promo';
import {isExactBookingReferenceSearch,type AdminBookingListKind} from '@/lib/adminBookingList';
import {expandBookingAddonFilter,getBookingAddonFilterOptions,normalizeBookingAddonFilter} from '@/lib/bookingAddons';
import type {CorporateZoneEntitlement} from '@/lib/corporateZoneEntitlements';
import {db} from './db';
import {hasOverrides} from './expired-order';
import {type Actor,type Venue,type Zone} from './common';
import {validDate,RequestError} from './access';
import {allocationCandidate,bookingDistribution} from './booking-distribution';
import {assertStaff,assertShow,canStaff,staffVenues,operationalProfile} from './staff';
import {bookingNameSql,hasBookingEdits} from './register-edits';
import {changesBetween} from './register-fields';

export const states = {
  deposit_paid:'Deposit paid', fully_paid:'Fully paid',pending_payment:'Pending payment',
  comp_vip:'COMP / VIP', cancelled:'Cancelled', refunded:'Refunded',
};
export const statuses={
  new:'New',pending:'Pending',pending_payment:'Pending payment',confirmed:'Confirmed',checked_in:'Checked in',
  completed:'Completed',cancelled:'Cancelled',refunded:'Refunded',no_show:'No show',waitlisted:'Waitlisted',
};
const keys=['q','venue','show','payment','page','selected','archived','zone','status','source','attendance',
  'performanceFrom','performanceTo','createdFrom','createdTo'] as const;
export type Filters=Partial<Record<typeof keys[number]|'addons'|'promo',string>> & {kind?:AdminBookingListKind};
export function selectedAddons(input?:string):string[]{
  if(!input||input.length>22000)return [];
  try{return normalizeBookingAddonFilter(JSON.parse(input))}catch{return []}
}
// Use the same names, legacy aliases and catalogue identifiers as the SQL
// report. Only stored, positive quantities count. No inference from gross value.
const addonRecords=`json_each(b.details,'$.addons') item
  WHERE item.type='object' AND json_type(item.value,'$.quantity') IN ('real','integer')
    AND json_extract(item.value,'$.quantity')>0`;
export function registerAddonOptions(actor?:Actor){
  const scope=actor?staffVenues(actor,'bookings:manage'):null;
  const names=db().prepare(`SELECT DISTINCT json_extract(item.value,'$.name') name
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN ${addonRecords} AND b.imported=0 AND s.venue IN (SELECT value FROM json_each(?))
    AND json_type(item.value,'$.name')='text' AND length(json_extract(item.value,'$.name')) BETWEEN 1 AND 200`).all(JSON.stringify(scope??['cape-town','johannesburg']));
  return getBookingAddonFilterOptions(names.map(row=>String(row.name)));
}
let addonKeyInstalled=false;
function installAddonKey(){
  if(addonKeyInstalled)return;
  db().function('booking_addon_key',{deterministic:true},value=>
    typeof value==='string'&&value.trim()&&value.length<=200?normalizeBookingAddonFilter([value])[0]:null);
  addonKeyInstalled=true;
}
export function filtersFromParams(params:Record<string,string|string[]|undefined>):Filters{
  const filter:Filters={};
  for(const key of keys){
    const value=params[key];
    if(typeof value==='string'&&value.trim())filter[key]=value.trim().slice(0,90);
  }
  const promo=promoFilter(params.promo);
  if(promo)filter.promo=promo;
  if(params.kind==='standard'||params.kind==='corporate')filter.kind=params.kind;
  if(params.addon!==undefined || params.addons!==undefined){
    const submitted=params.addon!==undefined&&params.addons===undefined
      ?JSON.stringify(Array.isArray(params.addon)?params.addon:[params.addon])
      :typeof params.addons==='string'&&params.addon===undefined?params.addons:'null';
    // Reject malformed or conflicting selections instead of expanding the
    // result set on a report or download.
    if(submitted!=='[]')filter.addons=JSON.stringify(selectedAddons(submitted));
    if(filter.addons==='[]')filter.addons='null';
  }
  return filter;
}
export type Result=Pick<PromoEvidence,'promoCode'|'promoState'>&{id:number;name:string;ref:string;date:string;venue:Venue;guests:number;zone:Zone;
  payment:keyof typeof states;balance:number;status:string;show_id:number;total:number;paid:number;source:string;archived:number};
const join=' FROM bookings b JOIN shows s ON b.show_id=s.id JOIN customers c ON b.customer_id=c.id ';
const columns=(promotion=true)=>`b.id,${bookingNameSql()} AS name,b.ref,s.date,s.venue,b.guests,b.zone,b.payment,b.balance,b.status,b.show_id,b.total,b.paid,b.source,b.archived${promotion?','+promoCodeSql()+' promoCode,'+promoStateSql()+' promoState':''}`;
const origin="coalesce(json_extract(b.details,'$.bookingOrigin'),json_extract(b.details,'$.origin'))";

// Same source precedence as bookingSalesFilters and get_admin_booking_page.
// The anonymised snapshot carries only the presence of a conversion reference.
const salesSource=`CASE
  WHEN ${origin}='customer_public' THEN 'customer_public'
  WHEN ${origin}='data_import' THEN 'data_import'
  WHEN ${origin}='corporate' AND (json_extract(b.details,'$.corporate')=1 OR json_extract(b.details,'$.corporateRequestId') IS NOT NULL) THEN 'corporate_conversion'
  WHEN ${origin} IN ('admin_staff','corporate') THEN 'staff_internal'
  WHEN ${origin} IS NULL OR ${origin}='legacy_unknown' THEN 'legacy_unknown'
  ELSE 'other' END`;

const attendanceSql=`(SELECT substr(response.action,12) FROM events response
  WHERE response.target=b.ref AND response.action IN ('attendance.confirmed','attendance.declined')
    AND json_extract(response.data,'$.show')=b.show_id ORDER BY response.id DESC LIMIT 1)`;

export function registerQuery(filter:Filters,promotion=true){
  const parameters:(number|string)[]=[];
  const clauses:string[]=[];
  const q=filter.q?.trim().slice(0,90)??'';
  const reference=isExactBookingReferenceSearch(q);
  if(!reference){
    clauses.push('b.archived=?');
    parameters.push(filter.archived==='1'?1:0);
  }
  let searching='';
  if(q){
    const match='%'+q.replace(/[!_%]/g,'!$&')+'%';
    const search=['b.ref'];
    if(!reference){
      const overlay=hasBookingEdits();
      if(overlay)searching=` LEFT JOIN booking_edits ed ON ed.event_id=(
        SELECT event_id FROM booking_edits x WHERE x.booking_id=b.id ORDER BY event_id DESC LIMIT 1) `;
      const value=(key:string,base:string)=>overlay?`CASE WHEN b.imported=1 THEN coalesce(json_extract(ed.current,'$.${key}'),${base}) ELSE ${base} END`:base;
      search.push(value('name',"coalesce(json_extract(b.details,'$.customer.name'),c.name)"),value('attending',"json_extract(b.details,'$.attendingGuestName')"),
        value('email',"json_extract(b.details,'$.customer.email')"),value('phone',"json_extract(b.details,'$.customer.phone')"),
        "replace(b.zone,'-',' ')","replace(s.venue,'-',' ')",'s.date','s.time',"replace(b.status,'_',' ')",
        "replace(b.payment,'_',' ')",'b.guests');
    }
    clauses.push('('+search.map(column=>column+" LIKE ? ESCAPE '!'").join(' OR ')+')');
    parameters.push(...search.map(()=>match));
  }
  const promo=filter.promo&&promoClause(filter.promo);
  if(promo){clauses.push(promo.sql);parameters.push(...promo.values)}
  if(filter.attendance){
    // Imported records have no projected attendance history. Do not report them as unanswered.
    clauses.push(`b.imported=0 AND coalesce(${attendanceSql},'awaiting')=?`);
    parameters.push(filter.attendance);
  }
  if(filter.addons){
    const selected=selectedAddons(filter.addons);
    if(!selected.length)clauses.push('0');
    else {
      installAddonKey();
      const expanded=JSON.stringify(expandBookingAddonFilter(selected));
      clauses.push(`b.imported=0 AND EXISTS(SELECT 1 FROM ${addonRecords}
        AND (booking_addon_key(json_extract(item.value,'$.name')) IN (SELECT value FROM json_each(?))
          OR lower(trim(json_extract(item.value,'$.id'))) IN (SELECT value FROM json_each(?))))`);
      parameters.push(expanded,expanded);
    }
  }
  if(filter.kind==='corporate')clauses.push("b.source='corporate-direct'");
  if(filter.kind==='standard')clauses.push("b.source<>'corporate-direct'");
  if(filter.zone){
    clauses.push(`(b.zone=? OR EXISTS (
      SELECT 1 FROM json_each(b.entitlements) part WHERE json_extract(part.value,'$.zoneId')=?
    ))`);
    parameters.push(filter.zone,filter.zone);
  }
  for(const [key,value] of [['s.venue',filter.venue],['b.payment',filter.payment],['b.show_id',filter.show],
    ['b.status',filter.status],[salesSource,filter.source]]){
    if(value){clauses.push(key+'=?');parameters.push(value)}
  }
  for(const [key,value] of [['s.date>=',filter.performanceFrom],['s.date<=',filter.performanceTo],
    ["date(b.created,'+2 hours')>=",filter.createdFrom],["date(b.created,'+2 hours')<=",filter.createdTo]]){
    if(value){
      if(!validDate(value)){clauses.push('0');continue}
      clauses.push(key+'?');parameters.push(value);
    }
  }
  const where=' WHERE '+clauses.join(' AND ');
  const source=join+searching+where;
  // Only join a table in the count when a filter uses it.
  const textSearch=q&&!reference;
  const counting=' FROM bookings b'+(filter.venue||filter.performanceFrom||filter.performanceTo||textSearch?' JOIN shows s ON b.show_id=s.id':'')+
    (textSearch?' JOIN customers c ON b.customer_id=c.id':'')+searching+where;
  return {parameters,source,counting,fields:columns(promotion)};
}

export function register(filter:Filters){
  const {parameters,source,counting,fields}=registerQuery(filter);
  const total=Number(db().prepare('SELECT count(*) n'+counting).get(...parameters)?.n);
  const pages=Math.max(1,Math.ceil(total/20));
  const page=Math.max(1,Math.min(pages,Math.trunc(Number(filter.page)||1)));
  const rows=db().prepare('SELECT '+fields+source+' ORDER BY b.id DESC LIMIT 20 OFFSET ?')
    .all(...parameters,(page-1)*20) as unknown as Result[];
  return {total,rows,page,pages};
}

// Reuse the prepared read only. The SQL changes when optional local tables
// appear, and every call still loads current values and authorises the actor.
let detailQuery:import('node:sqlite').StatementSync|undefined;
export function lookup(reference:string,actor?:Actor){
  const sql=`SELECT ${columns()},${promoAmounts},b.entitlements,b.imported,
    (b.discount=0 AND b.gratuity=0 AND json_extract(b.details,'$.paymentPolicy')='standard'
      AND b.paid<=b.total AND ((json_extract(b.details,'$.valueAllocation') IS NULL AND
        json_extract(b.details,'$.operationalFinancialAgreement') IS NULL) OR
        json_extract(b.details,'$.guestAmendment') IS NOT NULL AND ?=1)) amendable,
    ${attendanceSql} attendance,${allocationCandidate} allocationCandidate${join} WHERE b.ref=?`;
  if(detailQuery?.sourceSQL!==sql)detailQuery=db().prepare(sql);
  const named=!!actor&&!!operationalProfile(actor);
  const row=detailQuery.get(Number(named),reference) as unknown as (Result & PromoEvidence & {
    entitlements:string;imported:number;amendable:number;attendance:'confirmed'|'declined'|null;allocationCandidate:number;
  })|undefined;
  if(!row||actor&&!canStaff(actor,'bookings:manage',row.venue))return;
  const {entitlements:stored,allocationCandidate:verifyAllocation,...booking}=row;
  if(booking.amendable&&hasOverrides()&&db().prepare('SELECT 1 FROM checkout_reinstatements WHERE booking_id=?').get(booking.id))
    booking.amendable=0;
  const entitlements:CorporateZoneEntitlement[]=JSON.parse(stored);
  const receipts=db().prepare('SELECT status,amount,fee FROM receipts WHERE booking_id=? ORDER BY id').all(booking.id);
  const overlay=booking.imported&&db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='admissions'").get();
  const tickets=overlay?db().prepare(`SELECT CASE WHEN t.status='valid' AND EXISTS (
    SELECT 1 FROM admissions a WHERE a.ticket=t.id AND a.booking_id=t.booking_id AND a.show_id=?
    ) THEN 'checked_in' ELSE t.status END AS status,count(*) n FROM tickets t WHERE t.booking_id=? GROUP BY 1`).all(booking.show_id,booking.id)
    :db().prepare('SELECT status,count(*) n FROM tickets WHERE booking_id=? GROUP BY status').all(booking.id);
  const tables=db().prepare('SELECT code FROM tables WHERE show_id=? AND booking_id=? ORDER BY code').all(booking.show_id,booking.id);
  let distribution:ReturnType<typeof bookingDistribution>|null=null;
  let needsAllocationReview=false;
  if(verifyAllocation){
    try{distribution=bookingDistribution(booking.id);}
    catch(error){if(!(error instanceof RequestError))throw error;needsAllocationReview=true;}
  }
  return {booking,entitlements,receipts,tickets,tables,distribution,needsAllocationReview};
}

type Entry = {
  id:number;actor:string;action:'checkout.expired'|'checkout.failed'|'checkout.cancelled'|'booking.created'|'comp.created'|'comp.amended'|'comp.cancelled'|'booking.tickets-restored'|'booking.reinstated'|'booking.addons-updated'|'booking.guests-amended'|`booking.corporate-${string}`|'booking.gratuity-recorded'|'booking.restricted-show-transfer-approved'|'booking.two-seater-limit-override'|'booking.zone-change'|'booking.buyout-agreed-price'|'balance.create-manual'|'balance.create-guest-deposit'|'balance.create-deposit'|'balance.create'|'balance.send'|'balance.revoke'|'booking.cancel'|'booking.refund-reviewed'|'booking.show-transfer'|'ticket.admitted'|'ticket.name-edited'|'ticket.contact-edited'|'attendance.confirmed'|'attendance.declined'|'floor.saved'|'booking.customer-reassigned'|'booking.metadata-edit'|'booking.settled'|'booking.manual-payment-corrected';
  created:string;paid:number|null;fee:number|null;tableCode:string|null;fromCode:string|null;released:number|null;
  effect:string|null;moved:string|null;previous:string|null;current:string|null;beforeBalance:number|null;afterBalance:number|null;
};
type Service = {attending:string;requests:string;meals:{name:string;quantity:number}[]};

// Keep customer notes out of the event stream. Never use a name or a show alone
// to infer whose activity belongs to the open booking.
export function bookingActivity(user:Actor,ref:string,older?:string){
  assertStaff(user,'bookings:manage');
  const store=db();
  const edits=hasBookingEdits();
  const booking=store.prepare(`SELECT id,show_id,imported,
      json_extract(details,'$.attendingGuestName') attending,
      json_extract(details,'$.requests') requests,
      json_extract(details,'$.addons') meals
    FROM bookings WHERE ref=?`).get(ref);
  if(!booking)return;
  assertShow(user,'bookings:manage',Number(booking.show_id));
  const latest=edits&&booking.imported?store.prepare(`SELECT json_extract(current,'$.attending') attending,json_extract(current,'$.requests') requests
    FROM booking_edits WHERE booking_id=? ORDER BY event_id DESC LIMIT 1`).get(booking.id):undefined;
  const service:Service={
    attending:String(latest?.attending??booking.attending??''),requests:String(latest?.requests??booking.requests??''),
    meals:JSON.parse(String(booking.meals??'[]')).map(({name,quantity}:Service['meals'][number])=>({name,quantity})),
  };
  const cutoff=Number.isSafeInteger(Number(older)) && Number(older)>0 ? Number(older) : Number.MAX_SAFE_INTEGER;
  // The next transfer identifies where each earlier booking event took place.
  // Apply venue filtering before the page limit and redact each leg independently.
  const scope=JSON.stringify(staffVenues(user,'bookings:manage'));
  const rows=store.prepare(`
    WITH allowed AS (SELECT id,venue FROM shows WHERE venue IN (SELECT value FROM json_each(?))),
    moves AS (
      SELECT tr.id,src.id AS origin,dst.id AS destination
      FROM events tr
      LEFT JOIN allowed src ON src.id=json_extract(tr.data,'$.before.show') AND src.venue=json_extract(tr.data,'$.before.venue')
      LEFT JOIN allowed dst ON dst.id=json_extract(tr.data,'$.after.show') AND dst.venue=json_extract(tr.data,'$.after.venue')
      WHERE tr.target=? AND tr.action='booking.show-transfer'
    )
    SELECT e.id AS id,e.actor,e.action,e.created,
      CASE
        WHEN e.action='booking.zone-change' THEN json_object('from',json_extract(e.data,'$.from'),'to',json_extract(e.data,'$.to'),
          'decision',json_extract(e.data,'$.decision'),'fromTotal',json_extract(e.data,'$.before.total'),'toTotal',json_extract(e.data,'$.after.total'))
        WHEN e.action='booking.gratuity-recorded' THEN json_object('agreed',json_extract(e.data,'$.accepted'),'amount',json_extract(e.data,'$.gratuity'))
        WHEN e.action IN ('balance.create-manual','balance.create-guest-deposit','balance.create-deposit','balance.create','balance.send','balance.revoke')
          THEN json_object('amount',json_extract(e.data,'$.amount'),'guests',json_extract(e.data,'$.guests'))
        WHEN e.action='booking.buyout-agreed-price' THEN json_object('fromTotal',json_extract(e.data,'$.before'),'toTotal',json_extract(e.data,'$.after'))
        WHEN e.action IN ('booking.guests-amended','booking.addons-updated') OR e.action LIKE 'booking.corporate-%' THEN
          json_object('fromGuests',json_extract(e.data,'$.before.guests'),'guests',json_extract(e.data,'$.after.guests'),
          'fromTotal',json_extract(e.data,'$.before.total'),'toTotal',json_extract(e.data,'$.after.total'))
      END effect,
      CASE WHEN e.action IN ('booking.created','booking.settled') THEN json_extract(e.data,'$.paid') END paid,
      CASE WHEN e.action IN ('booking.created','booking.settled') THEN json_extract(e.data,'$.fee') END fee,
      NULL tableCode, NULL fromCode, NULL released,
      ${edits?'d.previous,d.current':'NULL previous,NULL current'},
      CASE WHEN e.action IN ('booking.settled','booking.guests-amended','booking.addons-updated','booking.manual-payment-corrected','booking.zone-change','booking.corporate-amend') THEN json_extract(e.data,'$.before.balance') END beforeBalance,
      CASE WHEN e.action IN ('booking.settled','booking.guests-amended','booking.addons-updated','booking.manual-payment-corrected','booking.zone-change','booking.corporate-amend') THEN json_extract(e.data,'$.after.balance') END afterBalance,
      CASE WHEN e.action='booking.show-transfer' THEN json_object(
        'before',json(CASE WHEN m.origin IS NOT NULL THEN json_extract(e.data,'$.before') END),
        'after',json(CASE WHEN m.destination IS NOT NULL THEN json_extract(e.data,'$.after') END)) END moved
    FROM events e LEFT JOIN moves m ON m.id=e.id ${edits?"LEFT JOIN booking_edits d ON d.event_id=e.id AND d.booking_id=? AND e.action='booking.metadata-edit'":''}
    WHERE e.target=? AND (e.action LIKE 'booking.corporate-%' OR e.action IN ('booking.tickets-restored','booking.reinstated','booking.addons-updated','booking.guests-amended','balance.create-manual','balance.create-guest-deposit','booking.two-seater-limit-override','booking.restricted-show-transfer-approved','booking.buyout-agreed-price','booking.gratuity-recorded','booking.zone-change','balance.create-deposit','checkout.expired','checkout.failed','checkout.cancelled','booking.created','comp.created','comp.amended','comp.cancelled','balance.create','balance.send','balance.revoke','booking.cancel','booking.refund-reviewed','booking.show-transfer','ticket.admitted','ticket.name-edited','ticket.contact-edited','attendance.confirmed','attendance.declined','booking.settled','booking.manual-payment-corrected','booking.customer-reassigned','booking.metadata-edit')) AND e.id<?
      AND CASE WHEN e.action='booking.show-transfer' THEN m.origin IS NOT NULL OR m.destination IS NOT NULL
          WHEN EXISTS(SELECT 1 FROM moves n WHERE n.id>e.id)
          THEN (SELECT n.origin FROM moves n WHERE n.id>e.id ORDER BY n.id LIMIT 1) IS NOT NULL
          ELSE 1 END
    UNION ALL
    SELECT e.id,e.actor,e.action,e.created,NULL,NULL,NULL,coalesce(json_extract(a.value,'$.code'),t.code),coalesce(json_extract(a.value,'$.fromCode'),p.code),json_extract(a.value,'$.released'),NULL,NULL,NULL,NULL,NULL
    FROM events e JOIN json_each(e.data,'$.bookings') a
      JOIN tables t ON t.id=json_extract(a.value,'$.table') AND cast(t.show_id AS text)=e.target
      JOIN allowed ON allowed.id=t.show_id
      LEFT JOIN tables p ON p.id=json_extract(a.value,'$.from') AND p.show_id=t.show_id
    WHERE e.target IN (SELECT ? UNION ALL
        SELECT CAST(json_extract(data,'$.before.show') AS text) FROM events WHERE target=? AND action='booking.show-transfer')
      AND e.action='floor.saved' AND e.id<? AND json_extract(a.value,'$.id')=?
    ORDER BY id DESC LIMIT 26
  `).all(scope,ref,...(edits?[booking.id]:[]),ref,cutoff,String(booking.show_id),ref,cutoff,booking.id) as unknown as Entry[];
  type Stop={venue:Venue;date:string;time:string;table:string|null};
  const activity=rows.slice(0,25).map(({previous,current,moved,effect,...entry})=>({
    financial:effect?JSON.parse(effect) as {from?:Zone;to?:Zone;decision?:string;amount?:number;agreed?:number;fromGuests?:number;guests?:number;fromTotal?:number;toTotal?:number}:null,
    transfer:moved?JSON.parse(moved) as {before:Stop|null;after:Stop|null}:null,
    ...entry,changes:previous&&current?changesBetween(JSON.parse(previous),JSON.parse(current)):[],
  }));
  return {service,activity,next:rows.length>25?String(rows[24].id):undefined};
}
