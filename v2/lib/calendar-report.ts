import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {reportGenerationLockTimeoutSeconds} from '@/lib/reportGenerationLock';
import {getConfiguredZonePrice,getZoneById} from '@/lib/zingaraDemo';
import {buildTablePlanWorkbook,type TablePlanExportInput,type TablePlanBooking,type TablePlanCustomer,
  type TablePlanTable,type TablePlanPayment} from '@/lib/exports/tablePlan';
import type {TablePlanValueAllocation} from '@/lib/exports/tablePlanFinance';
import {audit,atomic,db} from './db';
import {readPayments} from './calendar-financial';
import {settings} from './availability';
import {assertShow,assertStaff} from './staff';
import {assertManifest,chairAnnotations,exclusiveBooking,type ManifestKind} from './manifest-scope';
import {contractClaims,staffSaleClaims} from './floor-contract';
import {expectInput,type Access} from './access';
import {installFloor} from './floor-store';
import {bookingNameSql,hasBookingEdits} from './register-edits';
import {formalVenues as venues,zones,type Zone,type Venue} from './common';

const lock='analytics-heavy-report';
function lastReport(){
  return db().prepare(`SELECT id,action,json_extract(data,'$.expires') expires FROM events
    WHERE target=? AND action IN ('report.started','report.failed','report.finished') ORDER BY id DESC LIMIT 1`).get(lock);
}

// The event ID is a process-independent lease. Never hold a write transaction
// across workbook rendering. An expired worker cannot release its successor.
type ReportScope={show:number;manifest?:ManifestKind}|{venues:Venue[]};
function authorize(access:Access,scope:ReportScope){
  if('show' in scope&&scope.manifest)return assertManifest(access.user,scope.manifest,scope.show);
  if('show' in scope)return assertShow(access.user,'analytics:read',scope.show);
  expectInput(scope.venues.length>0,'Select an authorised venue.',403);
  for(const venue of scope.venues)assertStaff(access.user,'analytics:read',venue);
}
export async function generateReport<I,T>(access:Access,kind:string,scope:ReportScope,read:()=>I,
  render:(input:I)=>Promise<T>,now=Date.now){
  const actor=access.user.id;
  if('show' in scope&&scope.manifest)
    expectInput(kind===scope.manifest+'-manifest','Invalid manifest type.',403);
  const acquired=atomic(()=>{
    authorize(access,scope);
    const active=lastReport();
    const busy=active?.action==='report.started';
    if(busy && Number(active.expires)>now()){
      audit(actor,'report.blocked',lock,{kind,scope});
      return null;
    }
    audit(actor,'report.started',lock,{kind,scope,expires:now()+reportGenerationLockTimeoutSeconds*1000,recovered:busy});
    return Number(lastReport()!.id);
  },access.checkFresh);
  expectInput(acquired,'A report is being generated. Try again when it finishes.',409);
  try{
    const snapshot=atomic(()=>{
      authorize(access,scope);
      return read();
    },access.checkFresh);
    const result=await render(snapshot);
    atomic(()=>{
      authorize(access,scope);
      const active=lastReport();
      expectInput(active?.id===acquired&&Number(active.expires)>now(),'The report expired. Generate it again.',409);
      audit(actor,'report.finished',lock,{kind,scope,acquired});
    },access.checkFresh);
    return result;
  }catch(error){
    atomic(()=>audit(actor,lastReport()?.id===acquired?'report.failed':'report.expired',lock,{kind,scope,acquired}));
    throw error;
  }
}

function tablePlanInput(show:number,actor:Access['user']):TablePlanExportInput{
  const store=db();
  installFloor();
  const row=store.prepare('SELECT date,time,venue,buyout FROM shows WHERE id=?').get(show);
  expectInput(row&&Object.hasOwn(venues,String(row.venue)),'Show unavailable.',404);
  const exclusive=row.buyout?exclusiveBooking(show):null;
  expectInput(!row.buyout||exclusive,'Verify the active Buyout agreement before export.',409);
  const config=settings();
  const annotations=chairAnnotations(actor,show,String(row.venue));
  const configured=(zone:Zone)=>getConfiguredZonePrice(config,getZoneById(zone)!);
  const raw=store.prepare(`SELECT t.*,p.note,u.members FROM tables t
    LEFT JOIN floor_positions p ON p.table_id=t.id LEFT JOIN floor_operational_units u ON u.table_id=t.id
    WHERE t.show_id=? AND coalesce(u.retired,0)=0 ORDER BY t.id`).all(show);
  const tables:TablePlanTable[]=[];
  const claims=new Map<string,TablePlanTable[]>();
  for(const t of raw){
    if(exclusive&&t.booking_id!==null&&t.booking_id!==exclusive)continue;
    if(!Object.hasOwn(zones,String(t.zone))){
      expectInput(t.booking_id===null,'Some claims need zone review before export.',409);
      continue;
    }
    const table={id:String(t.id),availability_scope:t.scope===null?null:String(t.scope),booking_id:t.booking_id===null?null:String(t.booking_id),
      capacity:t.capacity===null?null:Number(t.capacity),capacity_configured:!!t.configured,is_override:!!t.override,is_physical:!!t.physical,
      merged_from:t.members?(JSON.parse(String(t.members)) as number[]).map(String):null,
      merged_parent_id:t.parent_id===null?null:String(t.parent_id),override_notes:t.note?String(t.note):null,
      section:String(t.zone),status:String(t.status),table_code:String(t.code)};
    tables.push(table);
    if(table.booking_id){
      const held=claims.get(table.booking_id)??[];
      held.push(table);
      claims.set(table.booking_id,held);
    }
  }
  const overlay=hasBookingEdits()?`(SELECT x.current FROM booking_edits x WHERE x.booking_id=b.id ORDER BY x.event_id DESC LIMIT 1)`:'NULL';
  const records=store.prepare(`SELECT b.*, ${bookingNameSql()} AS name, ${overlay} AS edited
    FROM bookings b JOIN customers c ON c.id=b.customer_id WHERE b.show_id=? AND b.archived=0
    AND b.status IN ('confirmed','checked_in','pending_payment','new') ORDER BY b.id`).all(show);
  const customers:TablePlanCustomer[]=[],bookings:TablePlanBooking[]=[];
  const publicZeros:{id:string;amountPaid:number}[]=[];
  // The released workbook falls back to list price when a stored obligation
  // is zero. Supply an explicit zero allocation only in the export snapshot
  // for proven promotions. Never mark this as a reduction or a COMP.
  const settled:TablePlanValueAllocation={paymentMethod:'unknown',ticketAmount:0,ticketGratuityAmount:0,barTabAmount:0};
  for(const record of records){
    if(exclusive&&record.id!==exclusive)continue;
    if(!record.imported&&record.source==='corporate-direct')contractClaims(show,Number(record.id),!!exclusive);
    const staffSale=!record.imported&&record.source==='admin'&&['deposit_paid','fully_paid'].includes(String(record.payment));
    const details=JSON.parse(String(record.details));
    if(staffSale||!record.imported&&record.source==='admin'&&record.payment==='comp_vip'&&
      (record.entitlements!=='[]'||details.guestAllocations))staffSaleClaims(show,Number(record.id));
    const edited=record.edited?JSON.parse(String(record.edited)):null;
    const id=String(record.id),held=claims.get(id)??[];
    const publicSale=!record.imported&&record.source==='online'&&
      (details.bookingOrigin==='customer_public'||!!details.promoRedemption||Number(record.discount)>0);
    const zero=(staffSale||publicSale||!record.imported&&record.source==='corporate-direct')&&record.total===0;
    if(zero){
      expectInput(record.payment==='fully_paid'&&record.paid===0&&record.balance===0&&
        Number(record.discount)>0&&record.discount===record.subtotal&&details.complimentaryCategory==null&&
        details.valueAllocation==null&&details.operationalFinancialAgreement==null,'Review the zero-value promotion before export.',409);
      if(publicSale)publicZeros.push({id,amountPaid:0});
    }
    const name=String(edited?.name??details.customer?.name??record.name);
    const customer='booking-'+id;
    customers.push({id:customer,first_name:name,surname:null,dietary_requirements:null,email:null,
      mobile:edited?.phone??details.customer?.phone??null,relationship_notes:null});
    const notes={...details,...(zero?{valueAllocation:settled}:{}),customer:{name},attendingGuestName:edited?.attending??details.attendingGuestName,
      operationalNotes:edited?.notes??details.operationalNotes,guestNotes:edited?.requests??details.requests,
      paymentOption:details.paymentOption??(details.paymentPolicy==='standard'?'deposit':
        details.paymentPolicy==='full-payment-only'?'full':undefined)};
    const parts=JSON.parse(String(record.entitlements));
    const section=exclusive||record.zone==='buyout'?'Full Show Buyout':String(record.zone??'');
    expectInput(Object.hasOwn(zones,section)||section==='Full Show Buyout'||parts.length>0,
      'Review missing booking sections before generating a table plan.',409);
    bookings.push({id,customer_id:customer,guest_count:Number(record.guests),section,archived_at:null,
      booking_origin:details.bookingOrigin??details.origin??null,booking_reference:String(record.ref),
      company_name:details.companyName??null,corporate_request_id:details.corporateRequestId??null,
      booking_status:String(record.status),payment_status:String(record.payment),amount_paid:Number(record.paid)/100,
      total_amount:Number(record.total)/100,balance_outstanding:Number(record.balance)/100,zone_entitlements:parts,
      original_price_per_person:details.pricingProvenance?.agreedPricePerPerson??null,
      service_fee:record.gratuity===null?undefined:Number(record.gratuity)/100,
      subtotal_amount:record.subtotal===null?undefined:Number(record.subtotal)/100,table_id:held.length===1?held[0].id:null,
      dietary_requirements:details.dietaryRequirements??null,notes:'__zingara_booking_meta__:'+JSON.stringify(notes),
      supplemental_operational_notes:held.flatMap(t=>[t.override_notes,...annotations.get(Number(t.id))??[]]
        .filter(Boolean).map(note=>'Table '+t.table_code+' · '+note))});
  }
  // staffSaleClaims already checks each staff receipt. Verify public orders
  // against issuance, redemption and receipt history in the same transaction.
  if(publicZeros.length){
    const evidence=readPayments(publicZeros);
    expectInput(evidence.length===publicZeros.length&&evidence.every(p=>p.method==='platform'&&p.amount===0),
      'Review the zero-value promotion before export.',409);
  }
  const eft=store.prepare("SELECT 1 FROM sqlite_schema WHERE name='eft_evidence' AND type='table'").get()?
    'EXISTS(SELECT 1 FROM eft_evidence e WHERE e.receipt=r.id)':'0';
  const payments:TablePlanPayment[]=store.prepare(`SELECT r.*,${eft} AS eft FROM receipts r JOIN bookings b ON b.id=r.booking_id
    WHERE b.show_id=? AND b.archived=0 AND (? IS NULL OR b.id=?) AND r.status IN ('fully_paid','deposit_paid')
    ORDER BY r.id`).all(show,exclusive,exclusive).map(p=>({
      booking_id:String(p.booking_id),amount:Number(p.amount)/100,payment_status:String(p.status),notes:null,
      // Never map an isolated checkout or anonymous imported amount to card.
      method:p.eft?'eft':null,payment_type:p.eft?'balance':'unknown',
      transaction_fee_amount:p.fee===null?null:Number(p.fee)/100
    }));
  return {show:{id:String(show),name:venues[row.venue as Venue],venue:String(row.venue),date:String(row.date),time:String(row.time)},
    configuredZonePrices:{'golden-circle':configured('golden-circle'),'middle-ring':configured('middle-ring'),
      'private-booths':configured('royal-booths'),'royal-balcony':configured('royal-balcony')},
    bookings,customers,tables,payments};
}

export function tablePlan(access:Access,show:number){
  expectInput(Number.isSafeInteger(show)&&show>0,'Select a show.');
  return generateReport(access,'table-plan',{show},()=>tablePlanInput(show,access.user),async input=>{
    const templateBuffer=await readFile(resolve('..','src','templates','Zingara_Table_Plan_Master_Template.xlsx'));
    const workbook=await buildTablePlanWorkbook({...input,templateBuffer});
    return {bytes:new Uint8Array(workbook),name:'Zingara_Table_Plan_'+input.show.venue+'_'+input.show.date+'.xlsx'};
  });
}
