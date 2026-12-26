import {createHash} from 'node:crypto';
import {physicalTableDefinitions} from '@/lib/physicalTables';
import {isSupportedCustomPricingZone,normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {getConfiguredZonePrice,getZoneById} from '@/lib/zingaraDemo';
import {expectInput,validDate,type Access} from './access';
import {settings} from './availability';
import {calendarRevisionSql,effectivePricingSql} from './calendar-public';
import {venues,zones,type Venue,type Zone,type Show} from './common';
import {atomic,audit,db} from './db';
import {assertStaff} from './staff';

type Performance=Show & {pricing:string;native:number;revision:number};
const select=`SELECT id,venue,date,time,status,buyout,${effectivePricingSql()} AS pricing,
  ${calendarRevisionSql} AS revision,EXISTS(SELECT 1 FROM events WHERE action='show.create' AND target=cast(shows.id AS text)) AS native
  FROM shows WHERE id=?`;
function current(id:number){
  const row=db().prepare(select).get(id) as unknown as Performance;
  expectInput(row,'Performance unavailable.',404);
  return row;
}
function upcoming(row:Pick<Show,'date'|'time'>){
  return Date.parse(row.date+'T'+row.time+':00+02:00')>Date.now();
}
function protectedTerms(show:number){
  return !!db().prepare(`SELECT 1 FROM bookings WHERE show_id=? AND archived=0
    AND status IN ('new','pending','pending_payment','confirmed','checked_in') LIMIT 1`).get(show);
}
function reschedulable(s:Performance){
  if(!s.native || s.buyout || !upcoming(s) || !['active','inactive','sold_out','blackout'].includes(s.status))return false;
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
export function configuration(show:number){
  const currentRow=current(show);
  const prices=terms(currentRow);
  const config=settings();
  const defaults=Object.fromEntries((Object.keys(zones) as Zone[]).map(zone=>
    [zone,Math.round(getConfiguredZonePrice(config,getZoneById(zone)!)*100)])) as Record<Zone,number>;
  return {prices,defaults,editablePolicy:!currentRow.date.endsWith('-12-31')&&!protectedTerms(show),
    editableSchedule:reschedulable(currentRow)};
}

const stale='This performance changed. Refresh and check it before saving.';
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
    typeof status==='string'&&['active','inactive','sold_out','blackout'].includes(status)&&upcoming({date,time}),
    'Choose a future performance date, local time and status.');
  const store=db();
  const conflict=store.prepare("SELECT 1 FROM shows WHERE venue=? AND date=? AND time=? AND status<>'archived' AND id<>?")
    .get(venue,date,time,source?.id??-1);
  expectInput(!conflict,'A performance already exists at this venue, date and time.',409);
  if(source){
    expectInput(reschedulable(source),'Only new, empty local performances can be rescheduled.',409);
    const before={date:source.date,time:source.time,status:source.status,venue};
    store.prepare('UPDATE shows SET date=?,time=?,status=? WHERE id=?').run(date,time,status,source.id);
    return {show:source.id,before,current:{date,time,status,venue}};
  }
  // Keep new dates closed until their schedule and terms have been reviewed.
  expectInput(status==='inactive','Create the performance closed before opening sales.');
  const show=Number(store.prepare(`INSERT INTO shows(venue,date,time,status,buyout,pricing,controls,allocation)
    VALUES(?,?,?,?,0,'{}','{}','{}')`).run(venue,date,time,status).lastInsertRowid);
  const stock=store.prepare(`INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override)
    VALUES(?,?,?,?,?,1,?,0)`);
  for(const t of physicalTableDefinitions)stock.run(show,t.code,t.zoneId,t.defaultCapacity,
    t.defaultCapacity?'available':'disabled',t.defaultCapacity?1:0);
  return {show,before:null,current:{date,time,status,venue}};
}

export function configurePerformance(access:Access,input:Record<string,unknown>){
  const {action,request,revision}=input;
  const creating=action==='create';
  const fields=action==='pricing'?['enabled','paymentPolicy','zonePrices']:['date','time','status'];
  const expected=['action','request',...fields,...(creating?['venue']:['show','revision'])];
  expectInput((creating||action==='pricing'||action==='schedule') && typeof request==='string' &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(request)&&
    Object.keys(input).length===expected.length&&expected.every(k=>Object.hasOwn(input,k))&&
    (creating?typeof input.venue==='string'&&Object.hasOwn(venues,input.venue):
      typeof input.show==='number'&&Number.isSafeInteger(input.show)&&Number.isSafeInteger(revision)),
    'Check the performance details.');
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
      !['archived','venue_closure'].includes(row.status),stale,409);
    const result=action==='pricing'?{show:row!.id,...price(row!,input)}:schedule(input,venue,row);
    audit(access.user.id,creating?'show.create':action==='pricing'?'show.pricing-changed':'show.edit',
      String(result.show),{...result,venue,request,fingerprint,previous:revision});
    const latest=current(result.show);
    return {show:latest.id,date:latest.date,revision:latest.revision,replay:false};
  },access.checkFresh);
}
