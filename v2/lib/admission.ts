import {createHash,randomBytes} from 'node:crypto';
import {Secret} from 'otpauth';
import {closeSync,constants,fstatSync,openSync,readFileSync,writeFileSync} from 'node:fs';
import {corporatePartySizeThreshold,isAuthoritativeCorporateBooking} from '@/lib/bookingClassification';
import {getPublicStandardDepositDue,publicStandardPaymentPolicy} from '@/lib/standardPaymentPolicy';
import {effectivePricingSql} from './calendar-public';
import {requiresFullPayment} from './availability';
import {normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {atomic,audit,db} from './db';
import {sealLocal,openLocal} from './auth-store';
import {verifyZeroPromo} from './promotions';
import {verifyComplimentary} from './comp-proof';
import {verifyAmendment} from './amend-proof';
import {verifyStaffSale} from './staff-sale-proof';
import {verifyFloorExcess} from './floor-pricing';
import {verifyCorporateBooking} from './corporate-proof';
import {activeReceiptSql} from './receipt-evidence';
import {assertShow,assertStaff} from './staff';
import {expectInput,type Access} from './access';
import {issuedTicketCode as issued,importedTicketCode,zones,type Zone} from './common';
import {importedInspection,installImportedAdmissions} from './imported-admission';
import {bookingGuestSql} from './register-edits';

const hash=(s:string)=>createHash('sha256').update(s).digest('hex');

const refFormat=/^ZNG-[A-Z0-9]{6}$/;
const buyoutRef=/^ZNG-[A-F0-9]{8}$/;
const missing='This ticket is unavailable for the selected show.';
const denied='Review the booking and payment evidence before admitting guests.';
const stale='The ticket or booking changed. Check it again.';
const has=(table:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);

export function installAdmissions(){
  db().exec(`CREATE TABLE IF NOT EXISTS admission_tickets (
    ticket INTEGER PRIMARY KEY REFERENCES tickets, show_id INTEGER NOT NULL REFERENCES shows,
    digest TEXT UNIQUE NOT NULL, sealed TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admissions (
    ticket INTEGER PRIMARY KEY REFERENCES admission_tickets, show_id INTEGER NOT NULL REFERENCES shows,
    booking_id INTEGER NOT NULL REFERENCES bookings, actor TEXT NOT NULL, request TEXT NOT NULL,
    fingerprint TEXT NOT NULL, event_id INTEGER NOT NULL UNIQUE REFERENCES events
  );
  CREATE INDEX IF NOT EXISTS admission_retry ON admissions(request);
  CREATE INDEX IF NOT EXISTS admission_show ON admissions(show_id,booking_id);
  CREATE TRIGGER IF NOT EXISTS admission_keep BEFORE DELETE ON admissions BEGIN SELECT RAISE(ABORT,'Arrival history is retained'); END;
  CREATE TRIGGER IF NOT EXISTS admission_final BEFORE UPDATE ON admissions BEGIN SELECT RAISE(ABORT,'Arrival history is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS admission_identity BEFORE UPDATE ON admission_tickets
    WHEN NEW.ticket<>OLD.ticket OR NEW.sealed<>OLD.sealed OR NEW.digest<>OLD.digest
      OR EXISTS (SELECT 1 FROM admissions WHERE ticket=OLD.ticket)
    BEGIN SELECT RAISE(ABORT,'Issued ticket identities are retained'); END;`);
  installImportedAdmissions();
}

// The scanner requires only a digest. The separate local key is used solely to
// re-display an existing pass to the authenticated order owner. Never back it up with the DB.
let memoryKey:Buffer|undefined;
function displayKey(provision:boolean) {
  if(process.env.Z2_MEMORY==='1')return memoryKey??=randomBytes(32);
  const path='.state/'+(process.env.Z2_QA==='1'?'qa-':'')+'admission-key';
  let fd:number;
  try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);}
  catch(error){
    if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
    if(!provision || db().prepare("SELECT 1 FROM admission_tickets WHERE sealed<>'' LIMIT 1").get())return;
    writeFileSync(path,randomBytes(32),{flag:'wx',mode:0o600});
    fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  }
  try{
    const info=fstatSync(fd);
    if(!info.isFile() || info.size!==32 || info.mode&0o077 || info.uid!==process.getuid?.())return;
    const key=readFileSync(fd);
    // Never start issuing with another key against an existing ticket population.
    if(provision){
      const sample=db().prepare("SELECT ticket,sealed,digest FROM admission_tickets WHERE sealed<>'' ORDER BY ticket LIMIT 1").get();
      if(sample){
        try{
          const payload=openLocal(key,'ticket:'+sample.ticket,String(sample.sealed));
          if(!issued.test(payload)||hash(payload)!==sample.digest)return;
        }catch{return;}
      }
    }
    return key;
  }finally{closeSync(fd);}
}

function issuanceKey(){
  if(!has('admission_tickets'))installAdmissions();
  const key=displayKey(true);
  expectInput(key,'Private ticket storage is unavailable.',503);
  return key;
}

export function requireTicketStorage(){issuanceKey();}

export function issueAdmissionTicket(ticket:number,show:number){
  const store=db();
  expectInput(store.isTransaction,'Issue tickets with the booking transaction.',409);
  const booking=store.prepare('SELECT b.id,b.source,b.payment FROM tickets t JOIN bookings b ON b.id=t.booking_id WHERE t.id=? AND b.show_id=?').get(ticket,show);
  expectInput(booking,missing,409);
  if(booking.source==='admin'){
    if(booking.payment==='comp_vip')verifyComplimentary(Number(booking.id));
    else expectInput(verifyStaffSale(Number(booking.id)).tickets.includes(ticket),missing,409);
  }
  const key=issuanceKey();
  // Uppercase base32 survives the inherited ticket PDF's print casing unchanged.
  const pass='Z2-'+new Secret({size:20}).base32;
  const result=store.prepare(`INSERT INTO admission_tickets(ticket,show_id,digest,sealed)
    SELECT t.id,b.show_id,?,? FROM tickets t JOIN bookings b ON b.id=t.booking_id
    WHERE t.id=? AND b.show_id=? AND t.status='valid' AND (b.source='online' OR (b.source='admin' AND b.payment IN ('comp_vip','deposit_paid','fully_paid'))
      OR (b.source='corporate-direct' AND b.payment='fully_paid' AND b.balance=0)) AND b.imported=0
      AND b.archived=0 AND b.status='confirmed'`).run(hash(pass),sealLocal(key,'ticket:'+ticket,pass),ticket,show);
  expectInput(result.changes===1,missing,409);
}

// The caller verifies authenticated ownership before requesting codes.
// Never issue missing passes, change a ticket or count an arrival on a read.
export function admissionCode(ticket:number,show:number):string|null {
  if(!has('admission_tickets'))return null;
  const row=db().prepare(`SELECT t.id,b.id booking,b.source,b.payment,a.sealed,a.digest FROM tickets t JOIN admission_tickets a ON a.ticket=t.id
    JOIN bookings b ON b.id=t.booking_id AND b.show_id=a.show_id
    WHERE t.id=? AND a.show_id=? AND t.status='valid' AND b.status='confirmed'
      AND b.archived=0 AND b.imported=0 AND ((b.source='online' AND b.payment IN ('deposit_paid','fully_paid'))
        OR (b.source='admin' AND b.payment IN ('comp_vip','deposit_paid','fully_paid')) OR (b.source='corporate-direct' AND b.payment='fully_paid' AND b.balance=0))
      AND NOT EXISTS (SELECT 1 FROM admissions WHERE ticket=t.id)`).get(ticket,show);
  if(!row)return null;
  try{
    if(row.source==='admin'){
      if(row.payment==='comp_vip')verifyComplimentary(Number(row.booking));
      else verifyStaffSale(Number(row.booking));
    }
    if(row.source==='corporate-direct')verifyCorporateBooking(Number(row.booking));
    if(row.source==='online'&&verifyAmendment(Number(row.booking))?.depositDue)return null;
    const key=displayKey(false);
    if(!key)return null;
    const pass=openLocal(key,'ticket:'+ticket,String(row.sealed));
    return issued.test(pass)&&hash(pass)===row.digest?pass:null;
  }catch{ return null; }
}

// Keep the existing QR and ticket id on a legitimate transfer. Current show binding
// changes under the same lock as the booking, seats and transfer event.
export function replaceAdmissionTickets(booking:number,show:number){
  const store=db();
  expectInput(store.isTransaction,'Move tickets with the booking transaction.',409);
  if(!has('admission_tickets'))return;
  const retired=JSON.stringify(verifyAmendment(booking)?.retired??[]);
  const state=store.prepare(`SELECT count(*) n,count(a.ticket) issued,count(c.ticket) used,
    count(*) FILTER(WHERE t.status<>'valid') invalid FROM tickets t
    JOIN bookings b ON b.id=t.booking_id AND b.show_id=? AND b.archived=0 AND b.status='confirmed'
    LEFT JOIN admission_tickets a ON a.ticket=t.id LEFT JOIN admissions c ON c.ticket=t.id
    WHERE t.booking_id=? AND t.id NOT IN (SELECT value FROM json_each(?))`).get(show,booking,retired)!;
  expectInput(state.n && !state.invalid && !state.used && (!state.issued||state.n===state.issued),stale,409);
  if(state.issued){
    const moved=store.prepare("UPDATE admission_tickets SET show_id=? WHERE ticket IN (SELECT id FROM tickets WHERE booking_id=? AND status='valid')")
      .run(show,booking);
    expectInput(moved.changes===state.issued,stale,409);
  }
}

type Booking={
  id:number; ref:string; name:string; show_id:number; source:string; date:string; pricing:string; status:string; payment:string;
  guests:number; total:number; paid:number; balance:number; details:string; summary:string; entitlements:string; zone:Zone;buyout:number;
};
type Receipt={id:number;amount:number;status:string;fee:number|null};
type Ticket={id:number;name:string;status:string;at:string|null;issued:number;checked:number};
type Inspection={ref:string;name:string;show:number;zone:string;tables:string[];guests:number;imported?:boolean;
  entered:number;balance:number;version:string;matched:number|null;
  tickets:{id:number;name:string;status:string;at:string|null}[]};
export type AdmissionResult={record:Inspection;admitted:number;replay:boolean};

function verifyPayment(b:Booking,receipts:Receipt[],amendment:ReturnType<typeof verifyAmendment>,allowPending:boolean){
  if(b.source==='admin'){
    if(b.payment==='comp_vip')verifyComplimentary(b.id);
    else{
      verifyStaffSale(b.id);
      expectInput(!b.balance||!requiresFullPayment(b.date,normalizeShowCustomPricing(JSON.parse(b.pricing))),
        'Full payment is required before check-in.',409);
    }
    return;
  }
  const detail=JSON.parse(b.details),summary=JSON.parse(b.summary);
  expectInput(!!detail?.guestAmendment===!!amendment,denied,409);
  const standard=detail?.paymentPolicy==='standard' && detail.publicPaymentPolicy===publicStandardPaymentPolicy;
  const full=detail?.paymentPolicy==='full-payment-only';
  if(b.total===0){
    const [receipt]=receipts;
    expectInput((standard||full)&&detail.bookingOrigin==='customer_public'&&!isAuthoritativeCorporateBooking(detail)&&
      b.guests>0&&b.guests<corporatePartySizeThreshold&&Object.hasOwn(zones,b.zone)&&b.payment==='fully_paid'&&
      b.paid===0&&b.balance===0&&summary?.kind==='booking'&&summary.guests===b.guests&&summary.showId===b.show_id&&
      summary.total===0&&summary.payment===0&&summary.fee===0&&summary.balance===0&&
      summary.promoCode===detail.promoRedemption?.code&&summary.discount>0&&
      summary.discount===summary.price*b.guests+summary.addons&&receipts.length===1&&receipt.amount===0&&
      receipt.fee===0&&receipt.status==='fully_paid',denied,409);
    verifyZeroPromo(b.id);
    const events=db().prepare(`SELECT e.data FROM events e JOIN guest_orders o ON o.ref=e.target AND o.actor=e.actor
      WHERE e.target=? AND e.action='booking.created' AND o.booking_id=?`).all(b.ref,b.id);
    const event=events.length===1?JSON.parse(String(events[0].data)):null;
    expectInput(event?.receipt===receipt.id&&event.show===b.show_id&&event.guests===b.guests&&
      event.paid===0&&event.fee===0&&event.discount===summary.discount,denied,409);
    return;
  }
  const mustSettle=full || summary?.fullOnly===true || requiresFullPayment(b.date,normalizeShowCustomPricing(JSON.parse(b.pricing)));
  expectInput((standard||full) && detail.bookingOrigin==='customer_public' && !isAuthoritativeCorporateBooking(detail) &&
    summary?.kind==='booking' && summary.guests===b.guests && summary.showId===b.show_id &&
    summary.total===b.total && typeof summary.fullOnly==='boolean' &&
    b.guests>0 && b.guests<corporatePartySizeThreshold && Object.hasOwn(zones,b.zone) &&
    [b.guests,b.total,b.paid,b.balance].every(Number.isSafeInteger) && b.total>0 && b.paid>0 && b.balance>=0 &&
    (b.total===b.paid+b.balance||b.paid>b.total&&verifyFloorExcess(b.id)) && b.payment===(b.balance===0?'fully_paid':'deposit_paid') &&
    receipts.every(r=>Number.isSafeInteger(r.amount)&&r.amount>0&&['deposit_paid','fully_paid'].includes(r.status)) &&
    receipts.reduce((sum,r)=>sum+r.amount,0)===b.paid,denied,409);
  if(b.balance){
    expectInput(!mustSettle,'Full payment is required before check-in.',409);
    const due=getPublicStandardDepositDue({publicPaymentPolicy:detail.publicPaymentPolicy,paymentPolicy:detail.paymentPolicy,
      partySize:b.guests,totalPrice:b.total/100,amountPaid:b.paid/100});
    expectInput(amendment?amendment.depositDue===0||allowPending:due===0,'The required deposit has not been received.',409);
  }
}

function inspect(show:number,entry:string,staffLookup=false,allowPending=false) {
  const store=db();
  if(staffLookup && importedTicketCode.test(entry)){
    expectInput(has('admission_tickets'),missing,404);
    const ticket=store.prepare(`SELECT t.id,t.booking_id FROM admission_tickets a JOIN tickets t ON t.id=a.ticket
      JOIN bookings b ON b.id=t.booking_id AND b.show_id=a.show_id
      WHERE a.digest=? AND a.show_id=? AND a.sealed='' AND b.imported=1`).get(hash(entry),show);
    expectInput(ticket,missing,404);
    const id=Number(ticket.booking_id);
    return {record:importedInspection(id,show,Number(ticket.id)),id,imported:true};
  }
  // An anonymous booking reference and valid-looking projected ticket rows cannot
  // identify an issued imported pass. Imported admission is always individual.
  if(staffLookup && refFormat.test(entry)){
    const imported=store.prepare('SELECT id FROM bookings WHERE ref=? AND show_id=? AND imported=1 AND archived=0').get(entry,show);
    if(imported){
      importedInspection(Number(imported.id),show,null);
      expectInput(false,'Scan or enter the original individual ticket code for this imported booking.',409);
    }
  }
  expectInput(has('guest_orders') && has('admission_tickets'),missing,404);
  const byTicket=issued.test(entry);
  const match=byTicket?store.prepare(`SELECT t.booking_id,t.id FROM admission_tickets a JOIN tickets t ON t.id=a.ticket
    WHERE a.digest=? AND a.show_id=?`).get(hash(entry),show):null;
  expectInput(!byTicket||match,missing,404);
  const booking=store.prepare(`SELECT b.id,b.ref,b.show_id,b.guests,b.source,b.status,b.payment,b.total,b.paid,b.balance,
    b.details,b.zone,b.entitlements,s.date,s.buyout,${effectivePricingSql('s')} AS pricing,o.summary,${bookingGuestSql()} AS name
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN customers c ON c.id=b.customer_id
    LEFT JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    WHERE ${byTicket?'b.id':'b.ref'}=? AND b.show_id=? AND b.imported=0 AND b.archived=0
      AND b.status IN ('confirmed','checked_in') AND s.status IN ('active','sold_out','sold-out','inactive','blackout','special_event')
      AND (b.source='corporate-direct' OR (b.source IN ('online','admin') AND o.ref IS NOT NULL AND s.buyout=0 AND (b.entitlements='[]' OR (b.source='admin' AND (b.payment IN ('deposit_paid','fully_paid') OR
        (b.payment='comp_vip' AND json_type(b.details,'$.guestAllocations')='array'))))))`)
    .get(match?.booking_id??entry,show) as unknown as Booking|undefined;
  expectInput(booking,missing,404);
  const b=booking;
  const receipts=store.prepare('SELECT id,amount,status,fee FROM receipts WHERE booking_id=?'+activeReceiptSql()+' ORDER BY id')
    .all(b.id) as unknown as Receipt[];
  const amendment=b.source==='online'?verifyAmendment(b.id):null;
  const corporate=b.source==='corporate-direct'?verifyCorporateBooking(b.id):null;
  expectInput(refFormat.test(b.ref)||corporate?.buyout&&buyoutRef.test(b.ref),missing,404);
  if(corporate){
    expectInput(b.payment==='fully_paid'&&b.balance===0&&b.paid>=b.total&&(b.total>0||corporate.zeroPromo)&&
      !!b.buyout===corporate.buyout&&corporate.ticketCount>0&&
      (corporate.buyout?corporate.ticketCount<=b.guests:corporate.ticketCount===b.guests),denied,409);
  }else verifyPayment(b,receipts,amendment,allowPending);
  const count=corporate?.ticketCount??b.guests;
  const tickets=store.prepare(`SELECT t.id,n.name,t.status,e.created AS at,a.ticket IS NOT NULL AS issued,c.ticket IS NOT NULL AS checked
    FROM tickets t LEFT JOIN guest_ticket_names n ON n.id=t.id
    LEFT JOIN admission_tickets a ON a.ticket=t.id AND a.show_id=?
    LEFT JOIN admissions c ON c.ticket=t.id AND c.show_id=? AND c.booking_id=t.booking_id
    LEFT JOIN events e ON e.id=c.event_id
    WHERE t.booking_id=? AND (?=0 OR t.status<>'cancelled') ORDER BY t.id`)
    .all(show,show,b.id,Number(b.source==='admin'||!!amendment||!!corporate?.reduced||!!corporate?.attendanceRetired.length)) as unknown as Ticket[];
  expectInput(!match||tickets.some(t=>t.id===match.id),missing,404);
  expectInput(tickets.length===count && tickets.every(t=>t.issued && typeof t.name==='string' &&
    (t.checked?t.status==='checked_in' && !!t.at:t.status==='valid')),missing,409);
  const entered=tickets.filter(t=>t.checked).length;
  expectInput((entered===count)===(b.status==='checked_in'),denied,409);
  const tables=store.prepare('SELECT code FROM tables WHERE show_id=? AND booking_id=? ORDER BY code')
    .all(show,b.id).map(t=>String(t.code));
  const matched=match?Number(match.id):null;
  // The verified agreement describes the party by section. No individual
  // ticket-to-section assignment can be inferred from the first table.
  const sections=JSON.parse(b.entitlements) as {zoneId:Zone}[];
  const zone=corporate?.buyout?'Full Show Buyout':sections.length>1?
    sections.map(s=>zones[s.zoneId]).join(' + '):zones[b.zone];
  const record:Inspection={ref:b.ref,name:corporate?.customer??b.name,show,zone,tables,guests:count,entered,balance:b.balance,
    version:hash(JSON.stringify([b,receipts,tickets,matched])),matched,
    tickets:tickets.map(({id,name,status,at})=>({id,name,status,at}))};
  return {record,id:b.id,imported:false};
}

// Printable tickets must pass the same checks after independent order-ownership proof.
// Return no booking or pass data and never create an admission while validating a document.
export function verifyTicketBooking(ref:string,show:number,options?:{allowPendingAmendment:boolean}){
  expectInput((refFormat.test(ref)||buyoutRef.test(ref)) && Number.isSafeInteger(show),missing,404);
  inspect(show,ref,false,options?.allowPendingAmendment===true);
}

export function processAdmission(access:Access,body:Record<string,unknown>):AdmissionResult {
  assertStaff(access.user,'tickets:validate');
  const {action,show,version,request,selection}=body;
  const raw=typeof body.entry==='string'?body.entry.trim():'';
  const entry=issued.test(raw)?raw:raw.toUpperCase();
  expectInput((action==='inspect'||action==='admit')&&typeof show==='number'&&Number.isSafeInteger(show)&&show>0 &&
    (issued.test(raw)||importedTicketCode.test(entry)||refFormat.test(entry)||buyoutRef.test(entry)),'Choose a show and enter the exact booking reference or ticket code.');
  access.check();
  if(action==='inspect'){
    const store=db();
    store.exec('BEGIN');
    try{
      if(access.user.role!=='owner')assertShow(access.user,'tickets:validate',show);
      const {record}=inspect(show,entry,true);
      access.check();
      store.exec('COMMIT');
      return {record,admitted:0,replay:false};
    }catch(error){
      if(store.isTransaction)store.exec('ROLLBACK');
      throw error;
    }
  }
  expectInput(typeof request==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(request) &&
    typeof version==='string' && /^[0-9a-f]{64}$/.test(version) &&
    (selection==='remaining'||(typeof selection==='number'&&Number.isSafeInteger(selection)&&selection>0)),
    'Choose a ticket to check in.');
  const actor=access.user.id;
  const fingerprint=hash(JSON.stringify([actor,show,entry,version,selection]));
  return atomic(()=>{
    const store=db();
    if(access.user.role!=='owner')assertShow(access.user,'tickets:validate',show);
    const {record,id,imported}=inspect(show,entry,true);
    const previous=store.prepare('SELECT fingerprint FROM admissions WHERE request=?').all(request);
    if(previous.length){
      expectInput(previous.every(p=>p.fingerprint===fingerprint),'This check-in reference was already used.',409);
      return {record,admitted:previous.length,replay:true};
    }
    expectInput(!record.matched||selection===record.matched,'Scan the selected ticket before checking in.',409);
    const chosen=record.tickets.filter(t=>t.status==='valid'&&(selection==='remaining'||selection===t.id));
    expectInput(chosen.length>0,'Already checked in or invalid ticket. Check the booking again.',409);
    expectInput(record.version===version,stale,409);
    const mark=store.prepare("UPDATE tickets SET status='checked_in' WHERE id=? AND booking_id=? AND status='valid'");
    const append=store.prepare(`INSERT INTO admissions(ticket,show_id,booking_id,actor,request,fingerprint,event_id)
      VALUES(?,?,?,?,?,?,last_insert_rowid())`);
    for(const ticket of chosen){
      // Imported booking/ticket rows are immutable. The same unique admission
      // ledger supplies their consumed state on every later lookup.
      if(!imported)expectInput(mark.run(ticket.id,id).changes===1,stale,409);
      audit(actor,'ticket.admitted',record.ref,{ticket:ticket.id,show});
      append.run(ticket.id,show,id,actor,request,fingerprint);
    }
    if(!imported && record.entered+chosen.length===record.guests){
      expectInput(store.prepare("UPDATE bookings SET status='checked_in' WHERE id=? AND status='confirmed' AND archived=0")
        .run(id).changes===1,stale,409);
    }
    return {record:inspect(show,entry,true).record,admitted:chosen.length,replay:false};
  },access.check);
}
