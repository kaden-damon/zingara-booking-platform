import {createHash} from 'node:crypto';
import {physicalTableDefinitions} from '@/lib/physicalTables';
import {isSupportedCustomPricingZone,normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {getConfiguredZonePrice,getZoneById} from '@/lib/zingaraDemo';
import {expectInput,validDate,RequestError,type Access} from './access';
import {settings} from './availability';
import {assertShowEditor} from './calendar-locks';
import {calendarRevisionSql,effectivePricingSql} from './calendar-public';
import {venues,zones,type Venue,type Zone,type Show} from './common';
import {atomic,audit,db} from './db';
import {assertStaff,staffVenues} from './staff';
import {canBulkChangeShow,parseShowAvailabilityRequest,type ShowAvailabilityRequest} from '@/lib/showBulkAvailability';

type Performance=Show & {pricing:string;native:number;revision:number};
const select=`SELECT id,venue,date,time,status,buyout,${effectivePricingSql()} AS pricing,
  ${calendarRevisionSql} AS revision,EXISTS(SELECT 1 FROM events WHERE action='show.create' AND target=cast(shows.id AS text)) AS native
  FROM shows WHERE id=?`;
function current(id:number){
  const row=db().prepare(select).get(id) as unknown as Performance;
  expectInput(row,'Show unavailable.',404);
  return row;
}
function upcoming(row:Pick<Show,'date'|'time'>){
  return Date.parse(row.date+'T'+row.time+':00+02:00')>Date.now();
}
function protectedTerms(show:number){
  return !!db().prepare(`SELECT 1 FROM bookings WHERE show_id=? AND archived=0
    AND status IN ('new','pending','pending_payment','confirmed','checked_in') LIMIT 1`).get(show);
}
const statuses=['active','inactive','sold_out','blackout','special_event','venue_closure'];
function reschedulable(s:Performance){
  if(!s.native || s.buyout || !upcoming(s) || !statuses.includes(s.status))return false;
  const store=db();
  if(store.prepare('SELECT 1 FROM bookings WHERE show_id=? LIMIT 1').get(s.id) ||
    store.prepare('SELECT 1 FROM tables WHERE show_id=? AND booking_id IS NOT NULL LIMIT 1').get(s.id))return false;
  return !store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='guest_orders'").get() ||
    !store.prepare("SELECT 1 FROM guest_orders WHERE json_extract(summary,'$.showId')=? LIMIT 1").get(s.id);
}
function terms(s:Performance){
  const saved=normalizeShowCustomPricing(JSON.parse(s.pricing));
  if(s.date.endsWith('-12-31'))saved.paymentPolicy='full-payment-only';
  return saved;
}
export function fullPaymentOnly(show:number){return terms(current(show)).paymentPolicy==='full-payment-only'}
export function configuration(show:number){
  const currentRow=current(show);
  const prices=terms(currentRow);
  const config=settings();
  const defaults=Object.fromEntries((Object.keys(zones) as Zone[]).map(zone=>
    [zone,Math.round(getConfiguredZonePrice(config,getZoneById(zone)!)*100)])) as Record<Zone,number>;
  const series=db().prepare("SELECT json_extract(data,'$.details') info FROM events WHERE action='show.create' AND target=?").get(String(show));
  const details=series?.info?JSON.parse(String(series.info)) as {title:string;address:string;tagline:string;description:string}:null;
  return {prices,defaults,details,editablePolicy:!currentRow.date.endsWith('-12-31')&&!protectedTerms(show),
    editableSchedule:reschedulable(currentRow),canCloseVenue:!protectedTerms(show)};
}

const stale='This show changed. Refresh and check it before saving.';
function price(s:Performance,body:Record<string,unknown>){
  const {zonePrices,enabled,paymentPolicy}=body;
  expectInput(typeof enabled==='boolean' && (paymentPolicy==='standard'||paymentPolicy==='full-payment-only') &&
    zonePrices && typeof zonePrices==='object' && !Array.isArray(zonePrices) && (!enabled||Object.keys(zonePrices).length>0),
    'Enter at least one price when using custom pricing.');
  const checked:Partial<Record<Zone,number>>={};
  for(const [zone,amount] of Object.entries(zonePrices)){
    expectInput(isSupportedCustomPricingZone(zone)&&typeof amount==='number'&&Number.isFinite(amount)&&amount>0&&
      amount<=1_000_000&&Math.round(amount*100)/100===amount,'Use a positive Rand price with up to two decimal places.');
    checked[zone as Zone]=amount;
  }
  const before=terms(s);
  expectInput(before.paymentPolicy===paymentPolicy || !protectedTerms(s.id)&&!s.date.endsWith('-12-31'),
    'Keep the payment policy for existing agreements, checkout holds and New Year’s Eve.',409);
  const current=normalizeShowCustomPricing({enabled,paymentPolicy,zonePrices:checked});
  return {before,current};
}

function schedule(input:Record<string,unknown>,venue:Venue,source?:Performance){
  const {date,time,status}=input;
  expectInput(typeof date==='string'&&validDate(date)&&typeof time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time)&&
    typeof status==='string'&&statuses.includes(status)&&upcoming({date,time}),
    'Choose a future show date, local time and status.');
  const store=db();
  const conflict=store.prepare("SELECT 1 FROM shows WHERE venue=? AND date=? AND time=? AND status<>'archived' AND id<>?")
    .get(venue,date,time,source?.id??-1);
  expectInput(!conflict,'A show already exists at this venue, date and time.',409);
  if(source){
    const sameTime=date===source.date&&time===source.time;
    expectInput(statuses.includes(source.status)&&!source.buyout&&upcoming(source)&&
      (sameTime||reschedulable(source)),'Only new, empty local shows can be rescheduled.',409);
    expectInput(status!=='venue_closure'||!protectedTerms(source.id),'Review existing bookings and holds before closing the venue.',409);
    const before={date:source.date,time:source.time,status:source.status,venue};
    const updated=sameTime?store.prepare('UPDATE shows SET status=? WHERE id=? AND status=?').run(status,source.id,source.status):
      store.prepare('UPDATE shows SET date=?,time=?,status=? WHERE id=? AND status=?').run(date,time,status,source.id,source.status);
    expectInput(updated.changes===1,stale,409);
    return {show:source.id,before,current:{date,time,status,venue}};
  }
  // Keep new dates closed until their schedule and terms have been reviewed.
  expectInput(status==='inactive','Create the show closed before opening sales.');
  const show=Number(store.prepare(`INSERT INTO shows(venue,date,time,status,buyout,pricing,controls,allocation)
    VALUES(?,?,?,?,0,'{}','{}','{}')`).run(venue,date,time,status).lastInsertRowid);
  const stock=store.prepare(`INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override)
    VALUES(?,?,?,?,?,1,?,0)`);
  for(const t of physicalTableDefinitions)stock.run(show,t.code,t.zoneId,t.defaultCapacity,
    t.defaultCapacity?'available':'disabled',t.defaultCapacity?1:0);
  return {show,before:null,current:{date,time,status,venue}};
}

export function configurePerformance(access:Access,input:Record<string,unknown>,holder?:{editor:unknown;id:unknown}){
  const {action,request,revision}=input;
  const creating=action==='create';
  const fields=action==='pricing'?['enabled','paymentPolicy','zonePrices']:['date','time','status'];
  const expected=['action','request',...fields,...(creating?['venue']:['show','revision'])];
  expectInput((creating||action==='pricing'||action==='schedule') && typeof request==='string' &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(request)&&
    Object.keys(input).length===expected.length&&expected.every(k=>Object.hasOwn(input,k))&&
    (creating?typeof input.venue==='string'&&Object.hasOwn(venues,input.venue):
      typeof input.show==='number'&&Number.isSafeInteger(input.show)&&Number.isSafeInteger(revision)),
    'Check the show details.');
  const fingerprint=createHash('sha256').update(JSON.stringify([access.user.id,input])).digest('hex');
  return atomic(()=>{
    const row=creating?undefined:current(Number(input.show));
    const venue=row?.venue??input.venue as Venue;
    assertStaff(access.user,'settings:manage',venue);
    const previous=db().prepare(`SELECT id,target,json_extract(data,'$.fingerprint') fingerprint FROM events
      WHERE action IN ('show.pricing-changed','show.edit','show.create') AND json_extract(data,'$.request')=?`).get(request);
    if(previous){
      const saved=current(Number(previous.target));
      expectInput(previous.fingerprint===fingerprint && previous.id===saved.revision && venue===saved.venue,stale,409);
      return {show:saved.id,date:saved.date,revision:saved.revision,replay:true};
    }
    if(row)expectInput(row.revision===revision && !row.buyout && upcoming(row) &&
      row.status!=='archived'&&(row.status!=='venue_closure'||action==='schedule'),stale,409);
    if(row)assertShowEditor(row.id,holder&&{...holder,actor:access.user.id});
    const result=action==='pricing'?{show:row!.id,...price(row!,input)}:schedule(input,venue,row);
    audit(access.user.id,creating?'show.create':action==='pricing'?'show.pricing-changed':'show.edit',
      String(result.show),{...result,venue,request,fingerprint,previous:revision});
    if(holder&&row){
      db().prepare('DELETE FROM show_edit_locks WHERE show=?').run(row.id);
      audit(access.user.id,'show.lock-released',String(row.id),{saved:true});
    }
    const latest=current(result.show);
    return {show:latest.id,date:latest.date,revision:latest.revision,replay:false};
  },access.checkFresh);
}

// One SQLite writer serialises the reviewed month. A failed row and its audit
// roll back together. Losing authentication rolls back the entire submission.
export function changeShowAvailability(access:Access,input:Record<string,unknown>){
  assertStaff(access.user,'settings:manage');
  let body:ShowAvailabilityRequest;
  try{body=parseShowAvailabilityRequest(input)}catch{throw new RequestError('Select 1–100 distinct open or closed shows for one month.')}
  const {month,venue,shows,action}=body;
  expectInput(Object.keys(input).length===4&&shows.every(row=>Object.keys(row).length===3&&/^[1-9]\d*$/.test(row.id)&&
    Number.isSafeInteger(Number(row.id))&&'revision' in row&&Number.isSafeInteger(row.revision)),'Review the selected shows.');
  const target=action==='open'?'active':'inactive';
  const guard=()=>{
    access.checkFresh();
    assertStaff(access.user,'settings:manage',venue==='all'?undefined:venue);
  };
  return atomic(()=>{
    const store=db(),scope=staffVenues(access.user,'settings:manage');
    const rows=store.prepare(`SELECT id,venue,date,time,status,buyout,${calendarRevisionSql} revision FROM shows
      WHERE venue IN (SELECT value FROM json_each(?)) AND date BETWEEN ? AND ? LIMIT 1001`)
      .all(JSON.stringify(venue==='all'?scope:[venue]),month+'-01',month+'-31') as unknown as Performance[];
    expectInput(rows.length<=1000,'Choose a single venue before continuing.');
    const visible=new Map(rows.map(s=>[String(s.id),s]));
    return {results:shows.map(selected=>{
      const {id}=selected,row=visible.get(id);
      if(!row||!upcoming(row))return {id,error:'Outside the available month or venue.'};
      if(!canBulkChangeShow({operationalStatus:row.status,fullShowBuyout:row.buyout}))
        return {id,error:'Review this show individually.'};
      if(row.status!==selected.status||!('revision' in selected)||row.revision!==selected.revision)
        return {id,error:stale};
      if(row.status===target)return {id,status:target,unchanged:true};
      store.exec('SAVEPOINT availability');
      try{
        assertShowEditor(row.id);
        const result=schedule({date:row.date,time:row.time,status:target},row.venue,row);
        audit(access.user.id,'show.edit',id,{...result,previous:row.revision,venue:row.venue,bulk:true});
        store.exec('RELEASE availability');
        return {id,status:target,unchanged:false};
      }catch(error){
        store.exec('ROLLBACK TO availability; RELEASE availability');
        return {id,error:error instanceof RequestError?error.message:'Could not save this show. Review it individually.'};
      }
    })};
  },guard);
}

type Candidate={date:string;status:'active'|'inactive';existing:boolean};

// A reviewed series only adds missing slots. Existing, closed and archived
// slots are never revived or replaced by a recurring schedule.
export function configureSeries(access:Access,input:Record<string,unknown>){
  const {action,request,version,venue,start,end,time,days,open,closedTuesday,title,address,tagline,description}=input;
  const creating=action==='create-series';
  expectInput((creating||action==='review-series')&&Object.keys(input).length===(creating?14:12)&&
    typeof venue==='string'&&Object.hasOwn(venues,venue)&&typeof start==='string'&&validDate(start)&&
    typeof end==='string'&&validDate(end)&&end>=start&&Date.parse(end)-Date.parse(start)<=370*86400000&&
    typeof time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time)&&upcoming({date:start,time})&&
    Array.isArray(days)&&days.length>0&&days.length<=7&&new Set(days).size===days.length&&
    days.every(n=>Number.isInteger(n)&&n>=0&&n<=6)&&typeof open==='boolean'&&typeof closedTuesday==='boolean',
    'Choose a venue, future dates within one year, a time and at least one weekday.');
  expectInput(typeof title==='string'&&title.trim()&&[title,address,tagline,description].every((text,i)=>
    typeof text==='string'&&text.length<=(i===3?2000:250)&&!/\p{Cc}/u.test(text.replace(/[\r\n\t]/g,''))),
    'Enter a show title and check the schedule details.');
  if(creating)expectInput(typeof request==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(request)&&
    typeof version==='string'&&/^[0-9a-f]{64}$/.test(version),'Review the schedule first.');
  const location=venue as Venue;
  const details={title,address,tagline,description};
  const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const fingerprint=digest([access.user.id,location,start,end,time,days,open,closedTuesday,details]);
  return atomic(()=>{
    const store=db();
    if(creating){
      const previous=store.prepare("SELECT data FROM events WHERE action='show.series-created' AND json_extract(data,'$.request')=?").get(String(request));
      if(previous){
        const record=JSON.parse(String(previous.data));
        expectInput(record.fingerprint===fingerprint&&record.version===version,stale,409);
        return {show:record.first as number,date:record.date as string,count:record.count as number,replay:true};
      }
    }
    const slots=store.prepare('SELECT date FROM shows WHERE venue=? AND date BETWEEN ? AND ? AND time=?')
      .all(location,start,end,time);
    const dates=new Set(slots.map(row=>row.date));
    const candidates:Candidate[]=[];
    for(let cursor=Date.parse(start);cursor<=Date.parse(end);cursor+=86400000){
      const day=new Date(cursor),weekday=day.getUTCDay(),date=day.toISOString().slice(0,10);
      if(days.includes(weekday))candidates.push({date,existing:dates.has(date),status:open&&!(weekday===2&&closedTuesday)?'active':'inactive'});
    }
    expectInput(candidates.length,'Select a weekday in this date range.');
    const revision=digest([fingerprint,candidates]);
    if(!creating)return {version:revision,candidates};
    const missing=candidates.filter(c=>!c.existing);
    expectInput(missing.length&&revision===version,'The schedule changed. Review the missing dates again.',409);
    let first=0;
    for(const candidate of missing){
      const {date,status}=candidate;
      const created=schedule({date,time,status:'inactive'},location);
      if(!first)first=created.show;
      audit(access.user.id,'show.create',String(created.show),{...created,venue,details,series:request});
      if(status==='active'){
        const source=current(created.show);
        const opened=schedule({date,time,status},location,source);
        audit(access.user.id,'show.edit',String(created.show),{...opened,venue,previous:source.revision,series:request});
      }
    }
    const count=missing.length,date=missing[0].date;
    audit(access.user.id,'show.series-created',String(first),{request,version,fingerprint,first,date,count,venue,start,end,time,days,open,closedTuesday});
    return {show:first,date,count,replay:false};
  },()=>{access.checkFresh();assertStaff(access.user,'settings:manage',location)});
}
