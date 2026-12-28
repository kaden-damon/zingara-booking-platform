import {promoReport,promoAmounts,promoDiscountLabel,promoStateLabel,type PromoEvidence} from './register-promo';
import {formatBookingExportFloorState,formatBookingExportPaymentStatus,formatBookingExportSeating,formatBookingExportSource,formatBookingExportStatus} from '@/lib/bookingsExport';
import {db} from './db';
import {formalVenues as venues,zones,type Actor,type Zone,type Venue} from './common';
import {canStaff,scopedFilters} from './staff';
import {expectInput} from './access';
import {allocationCandidate,bookingDistribution} from './booking-distribution';
import {registerQuery,type Filters,type Result,filtersFromParams} from './register';

export function reportFilters(params:Record<string,string|undefined|string[]>){
  const filters=filtersFromParams(params);
  delete filters.selected;
  delete filters.page;
  return filters;
}
export const headings=['Booking reference','Customer name','Created date','Show date','Show time','Venue','Guests','Seating section','Table / floor state','Booking status','Payment status','Booking value','Amount paid','Outstanding','Archive state','Booking source'];
const withPromotion=(filter:Filters)=>!!filter.promo&&filter.promo!=='all';
export function exportHeadings(rows:ReportRows){
  return (rows[0]?.length??0)>headings.length?[...headings,'Promo Code','Promo subtotal','Discount Value','Discount','Redemption status']:headings;
}
export type Basis='performance'|'created';
export type Totals={count:number;guests:number;total:number;paid:number;balance:number};
type Group=Totals&{day:string;venue:Venue;id:number;time:string;status:string};
const totals=():Totals=>({count:0,guests:0,total:0,paid:0,balance:0});
export function report(actor:Actor,filter:Filters,basis:Basis){
  const {source,parameters}=registerQuery(scopedFilters(actor,canStaff(actor,'analytics:read')?'analytics:read':'bookings:manage',filter),false);
  const dates=basis==='created'?"date(b.created,'+2 hours') day,0 id,'' time":'s.date day,s.id id,s.time time';
  const records=db().prepare(`SELECT ${dates},s.venue,b.status,count(*) count,sum(b.guests) guests,
    sum(b.total) total,sum(b.paid) paid,sum(b.balance) balance ${source}
    GROUP BY 1,2,3,4,5 ORDER BY 1 DESC,4,3,2,5`).all(...parameters) as unknown as Group[];
  const byStatus=new Map<string,Totals>();
  const sum=totals();
  for(const row of records){
    const entry=byStatus.get(row.status)??totals();
    for(const k of Object.keys(sum) as (keyof Totals)[]){
      entry[k]+=row[k];sum[k]+=row[k];
    }
    byStatus.set(row.status,entry);
  }
  return {records,byStatus:[...byStatus.entries()],sum,promotions:promoReport(source,parameters)};
}
export function exportRows(actor:Actor,filter:Filters){
  // Keep one row per matching booking even with multiple seats, tickets and receipts.
  // Keep the inherited ticket-validation export at its original 16 fields.
  // Booking managers can additionally request saved promo evidence.
  const manage=canStaff(actor,'bookings:manage');
  const promoted=manage&&withPromotion(filter);
  const {source,parameters,fields}=registerQuery(scopedFilters(actor,manage?'bookings:manage':'tickets:validate',filter),promoted);
  const rows=db().prepare(`SELECT ${fields},${promoted?promoAmounts+',':''}date(b.created,'+2 hours') created,b.entitlements,s.time,
    ${manage?allocationCandidate:'0'} AS distributed,
    (SELECT json_group_array(t.code) FROM tables t WHERE t.show_id=b.show_id AND t.booking_id=b.id) codes
    ${source} ORDER BY b.id DESC`).all(...parameters) as unknown as (Result&PromoEvidence&{created:string;time:string;entitlements:string;codes:string;distributed:number})[];
  return rows.map(r=>[r.ref,r.name,r.created,r.date,r.time,venues[r.venue],r.guests,
    r.distributed?bookingDistribution(r.id).summary:formatBookingExportSeating(zones[r.zone as Zone]??r.zone,JSON.parse(r.entitlements)),
    formatBookingExportFloorState({bookingStatus:r.status,hasStoredTable:false,tableCodes:JSON.parse(r.codes)}),
    formatBookingExportStatus(r.status),formatBookingExportPaymentStatus(r.payment),
    r.total/100,r.paid/100,r.balance/100,r.archived?'Archived':'Active',formatBookingExportSource(r.source),
    ...(promoted?[r.promoCode===null?'Unavailable':r.promoCode||'No Promo Code',
      r.promoCode&&r.promoSubtotal!==null?r.promoSubtotal/100:'',
      r.promoCode&&r.promoDiscount!==null?r.promoDiscount/100:'',promoDiscountLabel(r),r.promoCode?promoStateLabel(r.promoState):'']:[])]);
}
export type ReportRows=ReturnType<typeof exportRows>;
export function csv(rows:ReportRows){
  const format=(cell:string|number,i:number)=>{
    if(typeof cell==='number')return (i>=11&&i<=13)||i===17||i===18?cell.toFixed(2):String(cell);
    const safe=/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(cell)?"'"+cell:cell;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  return '\uFEFF'+[exportHeadings(rows),...rows].map(row=>row.map(format).join(',')).join('\r\n')+'\r\n';
}

export function exportParameters(body:unknown){
  expectInput(body&&typeof body==='object'&&!Array.isArray(body),'Choose a report.');
  const {filters,format}=body as Record<string,unknown>;
  expectInput(format==='xlsx'||format==='csv','Choose a format.');
  expectInput(filters&&typeof filters==='object'&&!Array.isArray(filters)&&
    Object.entries(filters).every(([k,v])=>typeof v==='string'&&v.length<=(k==='addons'?22000:90)),'Check your filters.');
  const parsed=reportFilters(filters as Record<string,string>);
  expectInput(Object.keys(filters).length===Object.keys(parsed).length,'Check your filters.');
  return {filters:parsed,format};
}
