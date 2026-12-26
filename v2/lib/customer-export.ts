import {canExportCustomerFields,customerExportColumns,CustomerExportError,customerExportVenues,parseCustomerExportOptions,
  type CustomerExportColumn,type CustomerExportOptions} from '@/lib/customerExport';
import {escapeCsvValue} from '@/lib/exports/csv';
import {successfulPaymentStatuses} from '@/lib/bookingManagementPolicy';
import {resolveBookingOutstandingBalance} from '@/lib/paymentControls';
import {normalizePhoneForComparison} from '@/lib/phone';
import {expectInput,RequestError,type Access} from './access';
import {atomic,audit,db} from './db';
import {canStaff,staffVenues} from './staff';
import {exportCustomers} from './customers';
import {projectionKey} from './customer-fields';

type Sale={
  id:number;customer:number;date:string;venue:string;status:string;origin:string;source:string;guests:number;total:number;paid:number;
  balance:number;payments:number;payment:string;kind:'comp'|'buyout'|'corporate'|'standard';corporate:number;
};
type Entry={id:string;name:string;email:string;mobile:string;company:string;jobTitle:string;createdAt:string;vip:string;
  notes:string;dietary:string;archived:string;bookings:Sale[]};
const active=(b:Sale)=>!['cancelled','refunded','waitlisted'].includes(b.status);
const exists=(name:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(name);
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');

function sales(ids:number[],venues:string[],options:CustomerExportOptions){
  const groups=new Map<number,Sale[]>();
  if(!ids.length)return groups;
  const corporate=`(coalesce(json_extract(b.details,'$.bookingOrigin'),json_extract(b.details,'$.origin'),'')='corporate'
    OR b.source='corporate-direct' OR json_extract(b.details,'$.corporateRequestId') IS NOT NULL
    OR coalesce(json_extract(b.details,'$.corporate'),0)=1 OR b.zone='buyout')`;
  const rows=db().prepare(`SELECT b.id,l.customer_id customer,s.date,s.venue,b.status,b.source,b.payment,b.guests,b.total,b.balance,b.paid,
    coalesce(json_extract(b.details,'$.bookingOrigin'),json_extract(b.details,'$.origin')) origin,${corporate} corporate,
    CASE WHEN b.zone='buyout' THEN 'buyout' WHEN b.payment='comp_vip' THEN 'comp' WHEN ${corporate} THEN 'corporate' ELSE 'standard' END kind,
    coalesce((SELECT sum(r.amount) FROM receipts r WHERE r.booking_id=b.id AND r.status IN (SELECT value FROM json_each(?))),0) payments
    FROM crm_booking_owner l JOIN bookings b ON b.id=l.booking_id JOIN shows s ON s.id=b.show_id WHERE l.customer_id IN (SELECT value FROM json_each(?))
      AND s.venue IN (SELECT value FROM json_each(?)) AND s.date BETWEEN ? AND ? ORDER BY b.id LIMIT 100001`)
    .iterate(JSON.stringify([...successfulPaymentStatuses]),JSON.stringify(ids),JSON.stringify(venues),options.from||'0000-01-01',options.to||'9999-12-31');
  const scopes=options.scopes!;
  let count=0;
  for(const raw of rows){
    expectInput(++count<=100000,'Too many bookings. Narrow the performance dates.',413);
    const b=raw as unknown as Sale;
    if(options.kind!=='all'&&!(options.kind==='corporate'?b.corporate:b.kind===options.kind))continue;
    if(!scopes.includes('all')&&!(scopes.includes('booked')&&active(b))&&
      !(scopes.includes('pending')&&['new','pending_payment','pending'].includes(b.status))&&
      !(scopes.includes('cancelled')&&['cancelled','refunded'].includes(b.status)))continue;
    const list=groups.get(b.customer)??[];
    list.push(b);groups.set(b.customer,list);
  }
  return groups;
}
function enquiries(options:CustomerExportOptions){
  if(!exists('guest_orders'))return [];
  const cases=exists('enquiry_cases');
  const archive=cases?'coalesce(c.archived,0)':'0';
  const rows=db().prepare(`SELECT o.ref,o.created,json_extract(o.enquiry,'$.customer.name') name,
    json_extract(o.enquiry,'$.customer.email') email,json_extract(o.enquiry,'$.customer.phone') mobile,
    json_extract(o.enquiry,'$.company') company,${archive} archived FROM guest_orders o
    JOIN shows s ON s.id=json_extract(o.summary,'$.showId') ${cases?'LEFT JOIN enquiry_cases c ON c.ref=o.ref':''}
    WHERE o.booking_id IS NULL AND json_extract(o.summary,'$.kind')='corporate'
      AND s.date BETWEEN ? AND ? ${cases?"AND coalesce(c.status,'')<>'converted'":''}
      AND (?='all' OR ${archive}=?) ORDER BY o.rowid`)
    .all(options.from||'0000-01-01',options.to||'9999-12-31',options.archived,Number(options.archived==='archived'));
  return rows.filter(r=>norm([r.name,r.email,r.mobile,r.company].join(' ')).includes(norm(options.search))).map(r=>({
    id:'enquiry:'+r.ref,createdAt:String(r.created),name:String(r.name??''),email:String(r.email??''),mobile:String(r.mobile??''),
    company:String(r.company??''),archived:r.archived?'Yes':'No',notes:'',jobTitle:'',dietary:'',vip:'',bookings:[],
  } as Entry));
}
function grouped(entries:Entry[]){
  // Same-company and same-name contact matches only. A shared mailbox does not merge distinct people.
  const rows:Entry[]=[],seen=new Map<string,Entry>();
  for(const entry of entries){
    const key=JSON.stringify([norm(entry.company),norm(entry.name)]),phone=normalizePhoneForComparison(entry.mobile);
    const keys=[entry.email&&key+'|email:'+norm(entry.email),phone&&key+'|phone:'+phone].filter(Boolean);
    const matches=new Set(keys.map(k=>seen.get(k)).filter(r=>r!==undefined));
    const prior=matches.size===1?[...matches][0]:undefined;
    const current=prior&&(!prior.email||!entry.email||norm(prior.email)===norm(entry.email))?prior:entry;
    if(current===entry)rows.push(current);
    else{
      current.bookings.push(...entry.bookings);
      current.email||=entry.email;current.mobile||=entry.mobile;
    }
    for(const k of keys)if(!seen.has(k))seen.set(k,current);
  }
  return rows;
}
function project(entry:Entry,columns:CustomerExportColumn[]){
  const bookings=entry.bookings,dates=bookings.map(b=>b.date).sort();
  const sum=(fn:(b:Sale)=>number)=>bookings.reduce((n,b)=>n+fn(b),0);
  const data:Partial<Record<CustomerExportColumn,string|number>>={
    ...entry,bookings:bookings.length,marketing:'Unknown',guests:sum(b=>active(b)?b.guests:0),firstShow:dates[0]??'',lastShow:dates.at(-1)??'',
    venues:[...new Set(bookings.map(b=>b.venue))].sort().join('; '),kinds:[...new Set(bookings.map(b=>b.kind))].sort().join('; '),
    value:sum(b=>active(b)?b.total:0)/100,recordedPaid:sum(b=>b.paid)/100,payments:sum(b=>b.payments)/100,
    unitemised:sum(b=>Math.max(0,b.paid-b.payments))/100,
    outstanding:sum(b=>!active(b)?0:Math.round(100*resolveBookingOutstandingBalance({bookingOrigin:b.origin,bookingSource:b.source,
      bookingStatus:b.status,paymentStatus:b.payment,totalAmount:b.total/100,confirmedPaidAmount:b.paid/100,recordedOutstanding:b.balance/100})))/100,
  };
  return columns.map(c=>data[c]??'');
}
function requireFields({user}:Access,fields:Pick<CustomerExportOptions,'columns'|'marketing'>){
  const permissions=(['bookings:manage','crm:read','communications:manage'] as const).filter(p=>canStaff(user,p));
  expectInput(canExportCustomerFields(permissions,fields),'Customer export access required for these fields.',403);
}
export function customerExtract(access:Access,input:unknown){
  try{
    const options=parseCustomerExportOptions(input);
    return atomic(()=>{
      const {user}=access;
      requireFields(access,options);
      expectInput(!options.columns.some(c=>c==='refunds'||c==='netPayments'),'Accepted refund evidence is unavailable.',409);
      expectInput(!options.marketing,'No verified marketing consent is available.',409);
      const scope=customerExportVenues(staffVenues(user,'bookings:manage'),options.venue);
      const selected=options.selectedIds?new Set(options.selectedIds):null;
      const customers=exportCustomers(user,options).filter(c=>!selected||selected.has(projectionKey(c.id)));
      const groups=sales(customers.map(c=>c.id),scope,options);
      const all=options.scopes!.includes('all'),global=scope.length===2&&options.venue==='all';
      const entries:Entry[]=[];
      for(const c of customers){
        const bookings=groups.get(c.id)??[];
        if(!bookings.length&&!(all&&global&&!options.from&&!options.to&&
          (options.kind==='all'||(options.kind==='corporate'&&(c.companies||c.importedCompany)))))continue;
        entries.push({id:projectionKey(c.id),name:c.name,email:c.email,mobile:c.mobile,company:c.companies,
          createdAt:c.created??'',vip:c.vip,jobTitle:c.jobTitle,notes:c.notes,dietary:c.dietary,archived:c.archived?'Yes':'No',bookings});
      }
      if(!selected&&global&&['all','corporate'].includes(options.kind)&&(all||options.scopes!.includes('enquiries')))
        entries.push(...enquiries(options));
      const result=grouped(entries);
      expectInput(result.length,'No customers match these export filters.',404);
      expectInput(result.length<=20000,'More than 20,000 contacts match. Narrow the filters.',413);
      const rows=result.map(row=>project(row,options.columns));
      const evidence={count:rows.length,columns:options.columns,venue:options.venue,venues:scope,marketing:options.marketing,
        scopes:options.scopes,format:options.format,kind:options.kind,selected:selected?.size??null};
      return {format:options.format,headers:options.columns.map(c=>customerExportColumns[c]),rows,evidence};
    },access.checkFresh);
  }catch(e){
    if(e instanceof CustomerExportError)throw new RequestError(e.message,e.status);
    throw e;
  }
}
async function encodeFile(data:ReturnType<typeof customerExtract>){
  if(data.format==='csv')return new TextEncoder().encode('\uFEFF'+[data.headers,...data.rows]
    .map(row=>row.map(escapeCsvValue).join(',')).join('\r\n'));
  const ExcelJS=(await import('exceljs')).default;
  const book=new ExcelJS.Workbook();
  const sheet=book.addWorksheet('Customers',{views:[{state:'frozen',ySplit:1}]});
  sheet.columns=data.headers.map(header=>({header,width:Math.max(20,header.length+3)}));
  sheet.addRows(data.rows);
  sheet.getRow(1).font={bold:true};
  sheet.autoFilter={from:{row:1,column:1},to:{row:data.rows.length+1,column:data.headers.length}};
  return new Uint8Array(await book.xlsx.writeBuffer());
}

export async function customerFile(access:Access,input:unknown){
  const data=customerExtract(access,input);
  const bytes=await encodeFile(data);
  // Rendering may outlast a grant or recent proof. Only record a completed,
  // authorised file after rendering, with the original effective venue scope.
  return atomic(()=>{
    requireFields(access,data.evidence);
    const allowed=staffVenues(access.user,'bookings:manage');
    expectInput(data.evidence.venues.every(v=>allowed.includes(v)),'Customer export access changed.',403);
    audit(access.user.id,'customers.exported','customers',data.evidence);
    return {bytes,format:data.format};
  },access.checkFresh);
}
