import {buildWaitlistPrintHtml,formatWaitlistTimestamp} from '@/lib/waitlistView';
import type {WaitlistStatus} from '@/lib/zingaraDemo';
import {assertStaff,staffVenues} from './staff';
import {db} from './db';
import {showDate,venues,type Actor,type Venue} from './common';
import {performances} from './availability';
import {fits} from './guest-types';

export type EnquiryFilters=Partial<Record<'q'|'kind'|'source'|'venue'|'show'|'page'|'status'|'size'|'follow'|'view'|'owner'|'archive',string>>;
type Performance={id:number;date:string;time:string;venue:Venue};
export type Enquiry=Performance&{
  ref:string;created:string;kind:'corporate'|'waitlist';secret:number;guests:number;
  corporate:string|null;section:string;name:string;company:string;callback:number;
  email:string;phone:string;requests:string;revision:number;status:string;archived:number;
  assigned:string|null;assignee:string|null;due:number|null;linked:string|null;availability:string;
  history:{action:string;staff:string;note:string;after_status:string;at:number;due:number|null}[];
};
export const hasEnquiryTable=(name:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const pageSize=20;
const showFields='s.id,s.venue,s.date,s.time';
export function enquiryScope(actor:Actor){
  assertStaff(actor,'waitlist:manage');
  assertStaff(actor,'bookings:manage');
  const bookingVenues=staffVenues(actor,'bookings:manage');
  return staffVenues(actor,'waitlist:manage').filter(v=>bookingVenues.includes(v));
}

// Keep first access read-only, including when the inbox or action ledger has never been used.
function list(actor:Actor,filter:EnquiryFilters,print:boolean){
  const scope=enquiryScope(actor),store=db();
  if(!hasEnquiryTable('guest_orders'))return {rows:[] as Enquiry[],performances:[] as Performance[],page:1,pages:1,total:0};
  const cases=hasEnquiryTable('enquiry_cases');
  const source=` FROM guest_orders o JOIN shows s ON s.id=json_extract(o.summary,'$.showId') `+
    (cases?'LEFT JOIN enquiry_cases c ON c.ref=o.ref LEFT JOIN bookings b ON b.id=c.booking AND b.show_id IN (SELECT id FROM shows WHERE venue IN (SELECT value FROM json_each(?))) ':'')+
    `WHERE o.booking_id IS NULL AND o.enquiry IS NOT NULL AND json_extract(o.summary,'$.kind') IN ('corporate','waitlist')
      AND s.venue IN (SELECT value FROM json_each(?))`;
  const scopes=cases?[JSON.stringify(scope),JSON.stringify(scope)]:[JSON.stringify(scope)];
  const shows=store.prepare('SELECT DISTINCT '+showFields+source+' ORDER BY s.date DESC,s.time DESC,s.id DESC')
    .all(...scopes) as unknown as Performance[];
  const args:(string|number)[]=[...scopes];
  let where=source;
  const initial="CASE json_extract(o.summary,'$.kind') WHEN 'waitlist' THEN 'waiting' ELSE 'corporate-tentative' END";
  const status=cases?'coalesce(c.status,'+initial+')':initial;
  const guests="json_extract(o.summary,'$.guests')";
  const search=filter.q?.trim().slice(0,90);
  if(search){
    where+=` AND (instr(lower(o.ref||' '||coalesce(json_extract(o.enquiry,'$.customer.name'),'')||' '||
      coalesce(json_extract(o.enquiry,'$.customer.email'),'')||' '||coalesce(json_extract(o.enquiry,'$.customer.phone'),'')||' '||
      coalesce(json_extract(o.enquiry,'$.company'),'')||' '||coalesce(json_extract(o.enquiry,'$.requests'),'')||' '||
      coalesce(json_extract(o.summary,'$.section'),'')||' '||s.date||' '||`+status+
      (cases?"||' '||coalesce(c.assignee,'')||' '||coalesce(b.ref,'')":"")+
      '),lower(?))>0'+(cases?' OR EXISTS(SELECT 1 FROM enquiry_actions h WHERE h.ref=o.ref AND instr(lower(h.note),lower(?))>0)':'')+')';
    args.push(search);
    if(cases)args.push(search);
  }
  for(const [column,value] of [["json_extract(o.summary,'$.kind')",filter.kind],['s.venue',filter.venue],['s.id',filter.show],[status,filter.status]] as const){
    if(value){where+=' AND '+column+'=?';args.push(value)}
  }
  if(filter.source){
    where+=" AND json_extract(o.summary,'$.kind')='waitlist' AND coalesce(json_extract(o.summary,'$.secret'),0)=?";
    args.push(filter.source==='secret-guest-list'?1:filter.source==='waitlist'?0:-1);
  }
  if(filter.archive!=='all'){
    where+=' AND '+(cases?'coalesce(c.archived,0)':'0')+'=?';
    args.push(Number(filter.archive==='archived'));
  }
  if(filter.size){
    const size={'1-2':'BETWEEN 1 AND 2','3-4':'BETWEEN 3 AND 4','5-6':'BETWEEN 5 AND 6','7-plus':'>=7'};
    where+=Object.hasOwn(size,filter.size)?' AND '+guests+' '+size[filter.size as keyof typeof size]:' AND 0';
  }
  if(filter.owner==='mine'){where+=cases?' AND c.assigned=?':' AND 0';if(cases)args.push(actor.id)}
  if(filter.owner==='free'&&cases)where+=' AND c.assigned IS NULL';
  if(filter.follow==='due'||filter.follow==='scheduled'){
    where+=cases?' AND c.due IS NOT NULL AND c.due'+(filter.follow==='due'?'<=?':'>?'):' AND 0';
    if(cases)args.push(Date.now());
  }
  if(filter.follow==='callback')where+=" AND json_extract(o.enquiry,'$.callback')=1";
  const total=Number(store.prepare('SELECT count(*) n'+where).get(...args)?.n);
  const pages=Math.max(1,Math.ceil(total/pageSize)),page=Math.max(1,Math.min(pages,Math.trunc(Number(filter.page)||1)));
  const fields=cases?'coalesce(c.revision,0) revision,coalesce(c.archived,0) archived,c.assigned,c.assignee,c.due,b.ref linked':
    '0 revision,0 archived,NULL assigned,NULL assignee,NULL due,NULL linked';
  const rows=store.prepare(`SELECT ${showFields},o.ref,o.created,${status} status,${fields},
    json_extract(o.summary,'$.kind') kind,coalesce(json_extract(o.summary,'$.secret'),0) secret,${guests} guests,
    json_extract(o.summary,'$.section') section,json_extract(o.enquiry,'$.customer.name') name,
    json_extract(o.enquiry,'$.customer.email') email,json_extract(o.enquiry,'$.customer.phone') phone,
    json_extract(o.enquiry,'$.company') company,json_extract(o.enquiry,'$.callback') callback,
    json_extract(o.enquiry,'$.requests') requests,json_extract(o.enquiry,'$.corporate') corporate
    ${where} ORDER BY `+(filter.follow==='due'&&cases?'c.due ASC,':'')+'o.created DESC,o.rowid DESC LIMIT ? OFFSET ?')
    .all(...args,print?-1:pageSize,print?0:(page-1)*pageSize) as unknown as Enquiry[];
  const refs=new Map(rows.map(row=>[row.ref,row]));
  const inventory=new Map([...new Set(rows.filter(r=>r.kind==='waitlist').map(r=>r.venue))].flatMap(v=>performances(v).map(show=>[show.id,show] as const)));
  for(const row of rows){
    row.history=[];
    const show=inventory.get(row.id);
    row.availability=show?.offers.filter(o=>fits(show,o.zone,row.guests)).map(o=>o.name).join(', ')||'No public seating available';
  }
  if(cases&&!print&&refs.size){
    const entries=store.prepare(`SELECT ref,action,staff,note,at,due,after_status FROM enquiry_actions
      WHERE ref IN (SELECT value FROM json_each(?)) ORDER BY id DESC`)
      .all(JSON.stringify([...refs.keys()])) as unknown as (Enquiry['history'][number]&{ref:string})[];
    for(const entry of entries)refs.get(entry.ref)?.history.push(entry);
  }
  return {rows,performances:shows,total,page,pages};
}
export function enquiries(actor:Actor,filter:EnquiryFilters){return list(actor,filter,false)}

export function printWaitlist(actor:Actor,filter:EnquiryFilters){
  const {rows}=list(actor,{...filter,kind:'waitlist'},true);
  const summary=[filter.q,filter.source,filter.status,filter.venue,filter.size,filter.follow,filter.owner,filter.archive].filter(Boolean).join(' · ');
  return buildWaitlistPrintHtml({
    entries:rows.map(row=>({
      availabilityLabel:row.availability,bookingReference:row.linked??undefined,contactLabel:row.email+' · '+row.phone,
      guestName:row.name,id:row.ref,partySize:row.guests,performanceLabel:showDate(row.date)+' · '+row.time+' · '+venues[row.venue],
      sourceLabel:row.secret?'Secret Guest List':'Waitlist',status:row.status as WaitlistStatus,
    })),
    performanceLabel:filter.show&&rows[0]?showDate(rows[0].date)+' · '+venues[rows[0].venue]:'All performances',
    printedAt:formatWaitlistTimestamp(new Date().toISOString()),filterSummary:summary,
  });
}
