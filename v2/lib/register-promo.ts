import {getPersistedBookingPromoCode,getPersistedPromoDiscountLabel} from '@/lib/bookingPromoUsage';
import type {DemoBooking} from '@/lib/zingaraDemo';
import {db} from './db';
import {promotionsInstalled} from './promotions';
import {canStaff,staffVenues} from './staff';
import {expectInput} from './access';
import type {Actor} from './common';

const invalid=':INVALID:';
export function promoFilter(value?:string|string[]){
  if(value===undefined||typeof value==='string'&&!value.trim())return '';
  if(typeof value!=='string'||value.trim().length>90||/[\x00-\x1f\x7f]/.test(value.trim()))return invalid;
  const raw=value.trim();
  return ['all','none','unknown'].includes(raw)?raw:raw.toUpperCase();
}
let installed=false;
export function promoCodeSql(){
  if(!installed){
    db().function('booking_promo_key',{deterministic:true},code=>{
      if(typeof code!=='string'||!code.trim()||code.trim().length>90||/[\x00-\x1f\x7f]/.test(code.trim()))return null;
      return getPersistedBookingPromoCode({promoRedemption:{code}} as DemoBooking);
    });
    installed=true;
  }
  // NULL means evidence unavailable. In particular, snapshot discounts alone cannot identify a code.
  return `CASE WHEN b.imported=1 THEN NULL
    WHEN coalesce(json_type(b.details,'$.promoRedemption'),'null')='null' THEN ''
    WHEN json_type(b.details,'$.promoRedemption.code')='text' THEN booking_promo_key(json_extract(b.details,'$.promoRedemption.code'))
    END`;
}
export function promoClause(value:string){
  const filter=promoFilter(value);
  if(!filter||filter==='all')return null;
  if(filter===invalid)return {sql:'0',values:[]};
  const code=promoCodeSql();
  return filter==='unknown'?{sql:code+' IS NULL',values:[]}:{sql:code+'=?',values:[filter==='none'?'':filter]};
}
function cents(field:'discountAmount'|'subtotalAmount'){
  const path="'$.promoRedemption."+field+"'";
  const amount='json_extract(b.details,'+path+')*100';
  return `CASE WHEN b.imported=0 AND json_type(b.details,${path}) IN ('integer','real')
    AND ${amount} BETWEEN 0 AND 9007199254740991 AND abs(${amount}-round(${amount}))<0.00001
    THEN cast(round(${amount}) AS INTEGER) END`;
}
const states={confirmed:'Confirmed',reserved:'Reserved',expired:'Expired',historical:'Historical record',unverified:'Unverified'};
type PromoState=keyof typeof states;
export function promoStateLabel(state:PromoState|null){
  return state?states[state]:'';
}
// A saved quote survives checkout expiry. Only an immutable matching claim
// proves redemption. Later show changes and price edits cannot rewrite it.
export function promoStateSql(){
  const legacy=`CASE WHEN json_type(b.details,'$.promoRedemption.revision') IS NULL
    AND json_type(b.details,'$.promoRedemption.promoCodeId') IS NULL THEN 'historical' ELSE 'unverified' END`;
  const state=promotionsInstalled()?`coalesce((SELECT CASE WHEN r.booking_reference=b.ref
      AND r.promo_code_id=json_extract(b.details,'$.promoRedemption.promoCodeId')
      AND r.code=json_extract(b.details,'$.promoRedemption.code')
      AND json_type(b.details,'$.promoRedemption.revision')='integer'
      AND r.revision=json_extract(b.details,'$.promoRedemption.revision')
      AND r.subtotal=b.subtotal AND r.discount=b.discount
      AND r.subtotal=${cents('subtotalAmount')} AND r.discount=${cents('discountAmount')}
      THEN r.state ELSE 'unverified' END FROM promo_redemptions r WHERE r.booking_id=b.id),${legacy})`:legacy;
  return `CASE WHEN b.imported=0 AND json_type(b.details,'$.promoRedemption.code')='text' THEN ${state} END`;
}
export const promoAmounts=cents('subtotalAmount')+' promoSubtotal,'+cents('discountAmount')+' promoDiscount';
export type PromoEvidence={promoCode:string|null;promoState:PromoState|null;promoSubtotal:number|null;promoDiscount:number|null};
export function promoDiscountLabel(row:PromoEvidence){
  if(!row.promoCode||row.promoSubtotal===null||row.promoDiscount===null)return '';
  return getPersistedPromoDiscountLabel({promoRedemption:{
    code:row.promoCode,subtotalAmount:row.promoSubtotal/100,discountAmount:row.promoDiscount/100,
  }} as DemoBooking);
}
export function registerPromoOptions(user:Actor){
  const allowed=staffVenues(user,canStaff(user,'bookings:manage')?'bookings:manage':'analytics:read');
  expectInput(allowed.length,'Booking report access required.',403);
  const rows=db().prepare(`SELECT DISTINCT ${promoCodeSql()} code FROM bookings b JOIN shows s ON s.id=b.show_id
    WHERE b.imported=0 AND s.venue IN (SELECT value FROM json_each(?)) AND json_type(b.details,'$.promoRedemption.code')='text'`)
    .all(JSON.stringify(allowed));
  return rows.flatMap(r=>r.code?[String(r.code)]:[]).sort((a,b)=>a.localeCompare(b,'en-ZA'));
}
export function promoReport(source:string,parameters:(string|number)[]){
  return db().prepare(`SELECT code,state,count(*) records,
      CASE WHEN state='confirmed' THEN count(*) ELSE 0 END uses,
      count(discount) documented,CASE WHEN state IN ('confirmed','historical') THEN sum(discount) END discount FROM (
    SELECT ${promoCodeSql()} code,${promoStateSql()} state,${cents('discountAmount')} discount ${source}
      AND b.imported=0 AND json_type(b.details,'$.promoRedemption.code')='text'
    ) WHERE code IS NOT NULL AND code<>'' GROUP BY code,state ORDER BY uses DESC,code,state`)
    .all(...parameters) as unknown as {code:string;state:PromoState;records:number;uses:number;documented:number;discount:number|null}[];
}
