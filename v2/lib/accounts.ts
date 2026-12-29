import {createHash} from 'node:crypto';
import {canCreateXeroInvoice} from '@/lib/xero/access';
import {rolePermissions} from '@/lib/zingaraAccess';
import {buildAuthoritativeBookingInvoiceDraft,directBookingInvoiceRevenueCategory} from '@/lib/xero/bookingInvoice';
import {verifyFloorExcess} from './floor-pricing';
import {bulkInvoiceEligibleBookingStatuses,paymentPosition} from '@/lib/xero/bulkInvoicing';
import {calculateXeroDocumentTotals} from '@/lib/xero/documentMath';
import {getPersistedBookingFeeAmount} from '@/lib/bookingFees';
import {documentDraft} from './quotes';
import {verifyStaffSale} from './staff-sale-proof';
import {verifyCorporateBooking} from './corporate-proof';
import {verifyAmendment} from './amend-proof';
import {readPayments} from './calendar-financial';
import {expectInput,RequestError,type Access} from './access';
import {atomic,audit,db} from './db';
import {staffAuthority} from './staff';
import type {Actor,Venue} from './common';

const changed='This document changed. Refresh and review the current version.';
const invalid='Check the invoice draft.';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reference=(id:number)=>'ZI-'+String(id).padStart(6,'0');
export function accountVenues(actor:Actor){
  const role=staffAuthority(actor);
  return role&&canCreateXeroInvoice({permissions:rolePermissions[role.role],roleName:role.role})?
    role.venues as Venue[]:[];
}
type Draft=Omit<ReturnType<typeof documentDraft>,'guestCount'>&{venue:Venue;guestCount:number|null};
export type Invoice=Draft&{ref:string;version:number;creator:string;created:string};
function install(){
  db().exec(`CREATE TABLE IF NOT EXISTS invoice_drafts(
    document INTEGER NOT NULL CHECK(document>0),version INTEGER NOT NULL CHECK(version>0),
    venue TEXT NOT NULL,actor TEXT NOT NULL,request TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL,
    snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),proof TEXT NOT NULL,
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(document,version));
    CREATE INDEX IF NOT EXISTS invoice_scope ON invoice_drafts(venue,document,version);
    CREATE TRIGGER IF NOT EXISTS invoice_fixed BEFORE UPDATE ON invoice_drafts BEGIN SELECT RAISE(ABORT,'Immutable invoice'); END;
    CREATE TRIGGER IF NOT EXISTS invoice_keep BEFORE DELETE ON invoice_drafts BEGIN SELECT RAISE(ABORT,'Invoice retained'); END;`);
}
function scope(access:Access){
  access.checkFresh();
  const venues=accountVenues(access.user);
  expectInput(venues.length,'Accounts approval is required for invoice drafts.',403);
  return venues;
}
function current(document:number,allowed:Venue[],version?:number){
  const row=db().prepare(`SELECT * FROM invoice_drafts WHERE document=? AND venue IN (SELECT value FROM json_each(?))
    AND (? IS NULL OR version=?) ORDER BY version DESC LIMIT 1`).get(document,JSON.stringify(allowed),version??null,version??null);
  expectInput(row,'This invoice is unavailable.',404);
  const ref=reference(document);
  const saved:Draft=JSON.parse(String(row.snapshot));
  const proof=hash([document,row.version,row.actor,row.venue,row.snapshot]);
  expectInput(row.proof===proof&&row.venue===saved.venue&&db().prepare(`SELECT 1 FROM events
    WHERE target=? AND actor=? AND action='accounts.draft' AND json_extract(data,'$.proof')=?`).get(ref,row.actor,proof),changed,409);
  return {...saved,ref,version:Number(row.version),creator:String(row.actor),created:String(row.created)} satisfies Invoice;
}
function numberOf(ref:unknown){
  expectInput(typeof ref==='string'&&/^ZI-\d{6,12}$/.test(ref)&&reference(Number(ref.slice(3)))===ref,invalid);
  return Number(ref.slice(3));
}

// Standalone invoice drafts have no authority to convert a quotation, link a
// booking, mark a payment or enter the external queue. Reject extra keys.
export function saveInvoice(access:Access,input:Record<string,unknown>){
  const {action,ref,version,request,venue,guests}=input;
  expectInput(action==='draft'&&typeof version==='number'&&Number.isSafeInteger(version)&&version>=0&&
    typeof request==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(request)&&
    typeof venue==='string'&&typeof guests==='string'&&/^\d{0,9}$/.test(guests)&&
    Object.keys(input).every(k=>['action','ref','version','request','venue','guests','customerName','customerEmail',
      'billingAddress','documentDate','customerNotes','paymentTerms','lines','amountType'].includes(k)),invalid);
  const id=version?numberOf(ref):0;
  expectInput(version||ref==='',invalid);
  return atomic(()=>{
    const allowed=scope(access);
    expectInput(allowed.some(v=>v===venue),'This venue is outside your access.',403);
    install();
    const draft=documentDraft(input,Number(guests));
    const snapshot=JSON.stringify({...draft,guestCount:guests===''?null:Number(guests),venue});
    const actor=access.user.id,fingerprint=hash([actor,ref,version,venue,snapshot]);
    const previous=db().prepare('SELECT document,version,fingerprint FROM invoice_drafts WHERE request=?').get(request);
    if(previous){
      expectInput(previous.fingerprint===fingerprint,changed,409);
      const saved=current(Number(previous.document),allowed,Number(previous.version));
      return {ref:saved.ref,version:saved.version,replay:true};
    }
    if(id){
      const old=current(id,allowed);
      expectInput(old.version===version&&old.venue===venue,changed,409);
    }
    const document=id||Number(db().prepare('SELECT coalesce(max(document),0)+1 n FROM invoice_drafts').get()?.n);
    const next=version+1,proof=hash([document,next,actor,venue,snapshot]);
    db().prepare(`INSERT INTO invoice_drafts(document,version,venue,actor,request,fingerprint,snapshot,proof)
      VALUES(?,?,?,?,?,?,?,?)`).run(document,next,venue,actor,request,fingerprint,snapshot,proof);
    audit(actor,'accounts.draft',reference(document),{version:next,atVenue:venue,total:draft.totalCents,proof});
    return {ref:reference(document),version:next,replay:false};
  },access.checkFresh);
}

// The release restricts writes for a booking or accepted quote to named
// Accounts staff. A local login is never a hosted staff-profile binding.
function bookingEvidence(ref:string,allowed:Venue[]){
  const b=db().prepare(`SELECT b.*,s.venue FROM bookings b JOIN shows s ON s.id=b.show_id
    WHERE ref=? AND imported=0 AND archived=0 AND (b.source IN ('online','corporate-direct') OR (b.source='admin' AND b.payment IN ('deposit_paid','fully_paid')))
    AND s.venue IN (SELECT value FROM json_each(?))`).get(ref,JSON.stringify(allowed));
  expectInput(b&&bulkInvoiceEligibleBookingStatuses.some(s=>s===b.status),'This booking is unavailable.',404);
  const d=JSON.parse(String(b.details));
  const notes='__zingara_booking_meta__:'+b.details;
  const paid=Number(b.paid),total=Number(b.total),outstanding=Number(b.balance),id=Number(b.id);
  if(b.source==='corporate-direct'){
    expectInput(!verifyCorporateBooking(id).reduced,'Review retained value before preparing invoice lines.',409);
    expectInput(total>0,'This booking has no charge to invoice.',409);
  }
  else if(b.source==='admin'){
    expectInput(total>0,'This booking has no charge to invoice.',409);
    verifyStaffSale(id);
  }
  else{
    if(paid>total)verifyFloorExcess(id);
    const amendment=verifyAmendment(id);
    expectInput(paid>0&&!d.valueAllocation&&!amendment?.retired.length&&!!d.guestAmendment===!!amendment,
      'Review retained value and the saved agreement before preparing invoice lines.',409);
  }
  const position=paymentPosition({amountPaid:paid/100,total:total/100,outstanding:outstanding/100});
  // This is a read-only review. An excess does not make the booking eligible
  // for bulk invoicing or turn the extra receipt into an invoice line.
  const unallocated=Math.max(0,paid-total);
  expectInput((position!=='unreconciled'||unallocated>0&&total>0&&outstanding===0)&&[b.total,b.paid,b.balance,b.subtotal,b.discount,b.addons,b.gratuity]
    .every(v=>Number.isSafeInteger(v)&&Number(v)>=0),'Booking financials do not reconcile.',409);
  if(paid)readPayments([{id:String(id),amountPaid:paid/100}]);
  const category=directBookingInvoiceRevenueCategory({bookingNotes:notes,bookingOrigin:d.bookingOrigin,
    bookingSource:String(b.source),corporateRequestId:d.corporateRequestId});
  const ticketGross=Number(b.subtotal)-Number(b.addons);
  try{
    const input=buildAuthoritativeBookingInvoiceDraft({bookingReference:ref,bookingNotes:notes,
      bookingFeeAmount:getPersistedBookingFeeAmount(notes,ticketGross/100),revenueCategory:category,
      addonsTotal:Number(b.addons)/100,subtotalAmount:Number(b.subtotal)/100,serviceFee:Number(b.gratuity)/100,
      discountAmount:Number(b.discount)/100,totalAmount:total/100});
    const totals=calculateXeroDocumentTotals(input.lines,input.lineAmountType);
    expectInput(totals.totalCents===total,changed,409);
    return {ref,venue:String(b.venue),position,category,paid,outstanding,unallocated,...totals};
  }catch{throw new RequestError('Accounts must reconcile the original components before preparing this document.',409)}
}

export function accountsDesk(access:Access,params:Record<string,string|undefined>){
  return atomic(()=>{
    const allowed=scope(access);
    install();
    const {ref,version,booking}=params;
    const venue=allowed.find(v=>v===(params.venue??allowed[0]));
    const page=Number(params.page??'1');
    expectInput(venue&&Number.isSafeInteger(page)&&page>0&&page<=100000&&
      (!version||ref&&/^[1-9]\d{0,8}$/.test(version))&&!(ref&&booking),invalid);
    const number=ref?numberOf(ref):0;
    const latest=number?current(number,allowed):null;
    const selected=version&&latest?current(number,allowed,Number(version)):latest;
    const source=booking?bookingEvidence(booking,allowed):null;
    const invoices=db().prepare(`SELECT i.document,i.version,i.created,json_extract(snapshot,'$.customerName') name,
      json_extract(snapshot,'$.totalCents') total FROM invoice_drafts i WHERE i.venue=?
      AND NOT EXISTS(SELECT 1 FROM invoice_drafts n WHERE n.document=i.document AND n.version>i.version)
      ORDER BY i.document DESC LIMIT 21 OFFSET ?`).all(venue,(page-1)*20);
    return {allowed,venue,selected,latest:latest?.version,source,page,more:invoices.length>20,
      invoices:invoices.slice(0,20).map(r=>({ref:reference(Number(r.document)),version:Number(r.version),
        name:String(r.name),total:Number(r.total),created:String(r.created)}))};
  },access.checkFresh);
}
