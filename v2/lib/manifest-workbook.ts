import {workbookColour} from './palette';
import ExcelJS from 'exceljs';
import {expectInput,type Access} from './access';
import {generateReport} from './calendar-report';
import {zones,formalVenues as venues,type Zone} from './common';
import {db} from './db';
import {dailyManifest} from './manifest';
import {arrivalLabel,manifestFloor,manifestView} from './manifest-filter';
import {hasBookingEdits} from './register-edits';
import type {ManifestKind} from './manifest-scope';

type Filters={show:number;kind:ManifestKind;query:string;status:string;section:string;reply:string;sort:string};
const daily=['Booking Reference','Company','Booker','Contact Number','Email','Guests','Section','Table Number',
  'Booking Status','Check-In Status','Payment Status','Deposit Paid','Balance Due','Guest Notes'];
const floor=['Table Number','Section','Status','Company','Booker','Guests','Booking Reference','Booking Status',
  'Check-In Status','Payment Status','Deposit Paid','Balance Due','Bar Credit','Gratuity Paid','Guest Notes'];
const missing='Not recorded';
const currency='"R"#,##0.00';
const paid=(cents:number|null)=>cents===null?missing:cents/100;
type Data=(string|number|null)[][];

function checked(input:unknown):Filters{
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&
    Object.keys(input).every(k=>['show','kind','query','status','section','reply','sort'].includes(k)),'Check the manifest filters.');
  const {show,kind,query='',status='active',section='',reply='',sort='table'}=input as Filters;
  expectInput(Number.isSafeInteger(show)&&show>0&&(kind==='daily'||kind==='floor')&&
    typeof query==='string'&&query.length<=180&&typeof section==='string'&&(!section||Object.hasOwn(zones,section))&&
    ['active','all','arrived','partial','review','unassigned','pending_payment','cancelled','refunded','no_show'].includes(status)&&
    ['','Confirmed','Declined','Awaiting','Unknown'].includes(reply)&&['table','name','section','status','balance'].includes(sort),
    'Check the manifest filters.');
  return {show,kind,query,status,section,reply,sort};
}

function snapshot(access:Access,{show,kind,query,status,section,reply,sort}:Filters){
  const data=dailyManifest(access.user,show,kind);
  expectInput(data,'Show unavailable.',404);
  const {selected,totals}=manifestView(data.rows,query,status,section,reply,sort);
  const pages:{name:string;rows:Data;summary:Data}[]=[];
  if(kind==='daily'){
    // Keep phone and email server-side until a fresh, Daily-authorised export.
    const edited=hasBookingEdits()?`(SELECT x.current FROM booking_edits x WHERE x.booking_id=b.id
      ORDER BY x.event_id DESC LIMIT 1)`:'NULL';
    const contacts=new Map(db().prepare(`SELECT b.ref,
      coalesce(CASE WHEN b.imported=1 THEN ${edited} END,json_extract(b.details,'$.customer')) contact
      FROM bookings b WHERE b.show_id=? AND b.archived=0 AND b.ref IN (SELECT value FROM json_each(?))`)
      .all(show,JSON.stringify(selected.map(r=>r.ref))).map(r=>[String(r.ref),JSON.parse(String(r.contact??'{}'))]));
    const rows:Data=selected.map(r=>{
      const contact=contacts.get(r.ref);
      return [r.ref,r.company,r.name,String(contact?.phone||missing),String(contact?.email||missing),r.guests,r.distribution?.summary??r.area,
        r.tables.join(' + ')||'Requires floor assignment',r.label,arrivalLabel(r),r.payment,paid(r.paid),paid(r.balance),r.notes||missing];
    });
    pages.push({name:'Daily Manifest',rows,summary:[['Total Bookings',selected.length],['Total Guests',totals.guests],
      ['Outstanding Balance',paid(totals.balance)]]});
  }else{
    const lines=manifestFloor(data.tables,selected,section,query);
    const keys:(Zone|null)[]=Object.keys(zones) as Zone[];
    if(lines.some(l=>!l.zone))keys.push(null);
    for(const zone of keys){
      if(section&&zone!==section)continue;
      const name=zone?zones[zone]:'Unallocated';
      const group=lines.filter(l=>l.zone===zone);
      const rows:Data=group.map(({party:r,code,status,notes,guests,primary})=>[
        code,name,status,r?.company??'',r?.name??'Vacant',guests,r?.ref??'Vacant',r?.label??'Vacant',
        r?arrivalLabel(r):'Not arrived',r?.payment??missing,
        r&&primary?paid(r.paid):null,r&&primary?paid(r.balance):null,r&&primary?paid(r.barCredit):null,
        missing,notes||missing]);
      pages.push({name,rows,summary:[['Section',name],['Occupied Tables',group.filter(l=>l.party&&l.status!=='Requires floor assignment').length],
        ['Total Guests',group.reduce((sum,r)=>sum+r.guests,0)]]});
    }
  }
  return {show:data.show,kind,pages};
}

async function render({show,kind,pages}:ReturnType<typeof snapshot>){
  const book=new ExcelJS.Workbook();
  book.creator='Zingara';
  const headings=kind==='daily'?daily:floor;
  for(const page of pages){
    const sheet=book.addWorksheet(page.name,{views:[{state:'frozen',xSplit:1,ySplit:1}]});
    sheet.columns=headings.map(header=>({header,width:header==='Guests'?10:['Guest Notes','Email','Status'].includes(header)?32:22}));
    sheet.addRows(page.rows);
    const header=sheet.getRow(1);
    header.height=26;
    header.font={bold:true,color:{argb:workbookColour('black')}};
    header.fill={type:'pattern',pattern:'solid',fgColor:{argb:workbookColour('yellow')}};
    if(page.rows.length)sheet.autoFilter={from:'A1',to:sheet.getCell(page.rows.length+1,headings.length).address};
    else sheet.addRow(['No matching records']);
    for(const heading of ['Deposit Paid','Balance Due','Bar Credit']){
      const index=headings.indexOf(heading);
      if(index>=0)sheet.getColumn(index+1).numFmt=currency;
    }
    sheet.addRow([]);
    for(const [key,value] of [['Location',venues[show.venue]],['Show',show.time],['Show Date',show.date],...page.summary]){
      const row=sheet.addRow([key,value]);
      row.getCell(1).font={bold:true};
      if(key==='Outstanding Balance')row.getCell(2).numFmt=currency;
    }
    const line=sheet.addRow(['Deposit Paid includes all recorded booking payments. Each agreement is counted once across the selected sections.']);
    sheet.mergeCells(line.number,1,line.number,headings.length);
    sheet.pageSetup={paperSize:9,orientation:kind==='daily'?'portrait':'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'1:1'};
  }
  const name='Zingara_'+(kind==='daily'?'Daily':'Floor')+'_Manifest_'+show.venue+'_'+show.date+'_'+show.id+'.xlsx';
  return {name,bytes:new Uint8Array(await book.xlsx.writeBuffer())};
}

export function manifestWorkbook(access:Access,input:unknown){
  const filters=checked(input);
  return generateReport(access,filters.kind+'-manifest',{show:filters.show,manifest:filters.kind},()=>snapshot(access,filters),render);
}
