import {calculateXeroDocumentTotals,type XeroDocumentLineInput,type XeroLineAmountType} from '@/lib/xero/documentMath';
import {createXeroDocumentPdf} from '@/lib/xero/documentPdf';
import {validateXeroDraftFields} from '@/lib/xero/draftValidation';
import {formatZar,hashQuoteAcceptanceToken,quoteAcceptanceExpiry} from '@/lib/xero/quoteAcceptance';
import {getInternalShowBookingDecision} from '@/lib/internalShowBookingPolicy';
import {expectInput,validDate,type Access} from './access';
import type {Venue} from './common';
import {atomic,audit,db} from './db';
import {hasEnquiryTable} from './enquiries';
import {assertStaff,staffVenues} from './staff';

type Input=Record<string,unknown>;
export type QuoteEnquiry={
  ref:string;name:string;email:string;phone:string;company:string;guests:number;venue:Venue;
  date:string;time:string;section:string;assigned:string|null;version:number;open:boolean;
};
type Source=QuoteEnquiry & {actor:string;binding:string;invoiceEligible:boolean};
type Snapshot=ReturnType<typeof calculateXeroDocumentTotals> & {
  customerName:string;customerEmail:string;billingAddress:string;documentDate:string;validUntil:string|null;
  guestCount:number;amountType:XeroLineAmountType;paymentTerms:string|null;customerNotes:string|null;
  venue:Venue;date:string;time:string;section:string;
};
export type Quote=Snapshot & {
  ref:string;reference:string;version:number;status:'draft'|'issued'|'expired'|'accepted'|'replaced';
  issuedAt:string|null;expiresAt:string|null;acceptedAt:string|null;invoiceRequested:boolean;
};
export type QuoteNotice={ref:string;version:number;subject:string;message:string;createdAt:string};
const changed='This quotation changed or is unavailable. Refresh and try again.';
const unavailable='Quotation unavailable.';
const digest=(value:unknown)=>hashQuoteAcceptanceToken(JSON.stringify(value));
const pageSize=20;

// The only issue operation is a private local preview. A guest must have a
// current authenticated session for the order owner. There is no bearer URL.
// Each version and every transition survive unchanged, including supersession.
function install(){
  const store=db();
  store.exec(`CREATE TABLE IF NOT EXISTS quote_versions(
    ref TEXT NOT NULL REFERENCES guest_orders(ref), version INTEGER NOT NULL CHECK(version>0),
    number INTEGER NOT NULL CHECK(number>=1000), source_hash TEXT NOT NULL,
    snapshot TEXT NOT NULL CHECK(json_valid(snapshot)), proof TEXT NOT NULL,
    PRIMARY KEY(ref,version), UNIQUE(number,version));
  CREATE TABLE IF NOT EXISTS quote_actions(
    request TEXT PRIMARY KEY NOT NULL, fingerprint TEXT NOT NULL, ref TEXT NOT NULL, version INTEGER NOT NULL,
    action TEXT NOT NULL CHECK(action IN ('draft','issue','accept','request-invoice')),
    actor TEXT NOT NULL, audience TEXT NOT NULL, staff_name TEXT, created TEXT NOT NULL, expires TEXT,
    proof TEXT NOT NULL, UNIQUE(ref,version,action), FOREIGN KEY(ref,version) REFERENCES quote_versions(ref,version),
    CHECK((action='issue')=(expires IS NOT NULL)));
  CREATE TABLE IF NOT EXISTS quote_acceptance_evidence(
    request TEXT PRIMARY KEY REFERENCES quote_actions(request), accepted_by TEXT NOT NULL CHECK(length(accepted_by) BETWEEN 1 AND 200),
    evidence TEXT NOT NULL CHECK(length(evidence) BETWEEN 1 AND 2000), proof TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS quote_notifications(
    ref TEXT NOT NULL, version INTEGER NOT NULL, recipient TEXT NOT NULL, venue TEXT NOT NULL,
    subject TEXT NOT NULL, message TEXT NOT NULL, created TEXT NOT NULL,
    PRIMARY KEY(ref,version), FOREIGN KEY(ref,version) REFERENCES quote_versions(ref,version));
  CREATE INDEX IF NOT EXISTS quote_inbox ON quote_notifications(recipient,created DESC);`);
  for(const table of ['quote_versions','quote_actions','quote_acceptance_evidence','quote_notifications']){
    store.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_update BEFORE UPDATE ON ${table}
      BEGIN SELECT RAISE(ABORT,'Immutable quotation record'); END;
    CREATE TRIGGER IF NOT EXISTS ${table}_delete BEFORE DELETE ON ${table}
      BEGIN SELECT RAISE(ABORT,'Immutable quotation record'); END;`);
  }
}

// Same generation as the local staff undertaking. Persist only the digest.
// Repaired/reprovisioned accounts must receive a newly reviewed preview.
function generation(actor:string){
  if(!hasEnquiryTable('auth_accounts'))return null;
  const row=db().prepare('SELECT version,salt FROM auth_accounts WHERE id=? AND enabled=1 AND factor IS NOT NULL').get(actor);
  return row?digest([actor,row.version,row.salt]):null;
}

// Match the originating Corporate submission and the exact saved performance.
// Neither a common email address nor a staff grant transfers guest authority.
function sources(access:Access,guest:boolean,ref?:string,page=1){
  const scope=guest?[]:staffVenues(access.user,'bookings:manage');
  if(!guest)assertStaff(access.user,'bookings:manage');
  const empty={rows:[] as Source[],page:1,pages:1,total:0};
  if(!hasEnquiryTable('guest_orders')||(ref!==undefined&&!/^ZNG-[A-Z0-9]{6}$/.test(ref)))return empty;
  const cases=hasEnquiryTable('enquiry_cases'),versions=hasEnquiryTable('quote_versions');
  const audience=guest?generation(access.user.id):null;
  if(guest&&(!versions||!audience))return empty;
  const query=`FROM guest_orders o JOIN shows s ON s.id=json_extract(o.summary,'$.showId')
    ${cases?'LEFT JOIN enquiry_cases c ON c.ref=o.ref':''}
    WHERE o.booking_id IS NULL AND o.enquiry IS NOT NULL AND json_extract(o.summary,'$.kind')='corporate'
    AND s.venue=json_extract(o.summary,'$.venue')
    AND ${guest?`o.actor=? AND EXISTS(SELECT 1 FROM quote_actions i WHERE i.ref=o.ref AND i.action='issue' AND i.audience=? AND i.version=(SELECT max(q.version) FROM quote_versions q WHERE q.ref=o.ref))`:'s.venue IN (SELECT value FROM json_each(?))'}
    ${ref===undefined?'':'AND o.ref=?'}
    AND EXISTS(SELECT 1 FROM events e WHERE e.target=o.ref AND e.action='corporate.created' AND e.actor=o.actor
      AND json_extract(e.data,'$.show')=s.id AND json_extract(e.data,'$.guests')=json_extract(o.summary,'$.guests'))`;
  const args=guest?[access.user.id,audience]:[JSON.stringify(scope)];
  if(ref!==undefined)args.push(ref);
  const list=ref===undefined&&!guest;
  const count=list?Number(db().prepare('SELECT count(*) n '+query).get(...args)?.n):1;
  const pages=Math.max(1,Math.ceil(count/pageSize));
  page=Number.isSafeInteger(page)?Math.max(1,Math.min(page,pages)):1;
  const rows=db().prepare(`SELECT o.ref,o.actor,o.request,o.fingerprint,o.summary,o.enquiry,s.venue,s.date,s.time,s.status,s.buyout,
    ${cases?"c.assignee assigned,coalesce(c.archived,0) archived,coalesce(c.status,'corporate-tentative') state":"NULL assigned,0 archived,'corporate-tentative' state"},
    ${versions?'coalesce((SELECT max(q.version) FROM quote_versions q WHERE q.ref=o.ref),0)':0} version
    ${query} ORDER BY o.rowid DESC ${list?'LIMIT ? OFFSET ?':'LIMIT 50'}`).all(...args,...(list?[pageSize,(page-1)*pageSize]:[]));
  return {page,pages,total:count,rows:rows.map((row):Source=>{
    const summary=JSON.parse(String(row.summary)),{customer,company}=JSON.parse(String(row.enquiry));
    const start=Date.parse(row.date+'T'+row.time+'+02:00');
    const decision=getInternalShowBookingDecision({status:String(row.status),hasActiveBuyout:!!row.buyout});
    // Confirming the enquiry or passing show time ends negotiation. Sales can
    // still request invoicing for the exact terms already accepted.
    const invoiceEligible=!row.archived&&!row.buyout&&decision.allowed&&!decision.requiresManagementApproval&&
      ['corporate-tentative','quote-sent','awaiting-acceptance','awaiting-payment','confirmed'].includes(String(row.state))&&
      row.date===summary.date&&row.time===summary.time&&Number.isFinite(start);
    return {ref:String(row.ref),name:customer.name,email:customer.email,phone:customer.phone,company,
      venue:row.venue as Venue,date:summary.date,time:summary.time,section:summary.section,guests:summary.guests,
      assigned:row.assigned as string|null,version:Number(row.version),actor:String(row.actor),
      binding:digest([row.ref,row.actor,row.request,row.fingerprint,row.summary,row.enquiry]),
      invoiceEligible,open:invoiceEligible&&row.state!=='confirmed'&&start>Date.now()};
  })};
}
function displayed({ref,name,email,phone,company,guests,venue,date,time,section,assigned,version,open}:Source):QuoteEnquiry{
  return {ref,name,email,phone,company,guests,venue,date,time,section,assigned,version,open};
}

function text(value:unknown,limit:number){
  if(value==null)return '';
  expectInput(typeof value==='string'&&value.length<=limit&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value),
    'Check the quotation fields.');
  return value.trim();
}
export function documentDraft(input:Input,guests:number){
  expectInput(Number.isSafeInteger(guests)&&guests>=0,'Check the guest count.');
  const {amountType}=input;
  expectInput(amountType==='no-tax'||amountType==='exclusive'||amountType==='inclusive','Check the tax basis.');
  expectInput(Array.isArray(input.lines)&&input.lines.length>0&&input.lines.length<=100,'Add between 1 and 100 lines.');
  const lines=input.lines.map((line):XeroDocumentLineInput=>{
    expectInput(line&&typeof line==='object'&&!Array.isArray(line)&&
      Object.keys(line).every(k=>['description','quantity','unitPrice','taxRatePercent','taxCode','mappingCategory'].includes(k))
      &&line.taxCode==null&&line.mappingCategory==null,'Check the quotation lines.');
    const taxRatePercent=text(line.taxRatePercent,16)||null;
    expectInput(amountType==='no-tax'?!taxRatePercent:taxRatePercent,'Check the line tax rate.');
    return {description:text(line.description,2000),quantity:text(line.quantity,32),unitPrice:text(line.unitPrice,32),
      taxRatePercent,taxCode:null,mappingCategory:null};
  });
  const customerName=text(input.customerName,200),customerEmail=text(input.customerEmail,320),
    billingAddress=text(input.billingAddress,2000),documentDate=text(input.documentDate,10),validUntil=text(input.validUntil,10)||null;
  const errors=validateXeroDraftFields({amountType,billingAddress,customerName,customerEmail,documentDate,guestCount:String(guests),lines});
  const issue=Object.values(errors)[0];
  expectInput(!issue,issue||'Check the quotation fields.');
  expectInput(validDate(documentDate)&&(!validUntil||validDate(validUntil)&&validUntil>=documentDate),'Check the document dates.');
  return {customerName,customerEmail,billingAddress,documentDate,validUntil,amountType:amountType as XeroLineAmountType,guestCount:guests,
    paymentTerms:text(input.paymentTerms,2000)||null,customerNotes:text(input.customerNotes,4000)||null,
    ...calculateXeroDocumentTotals(lines,amountType)};
}
function draft(row:Source,input:Input):Snapshot{
  const draft=documentDraft(input,row.guests);
  expectInput([row.name,row.company].includes(draft.customerName)&&draft.customerEmail.toLowerCase()===row.email.toLowerCase(),
    'Use the saved Corporate contact or company and the original email.');
  return {...draft,customerEmail:row.email,venue:row.venue,date:row.date,time:row.time,section:row.section};
}

function proof(row:Pick<Source,'binding'>,number:number,version:number,snapshot:string){
  return digest(['ZAR',row.binding,number,version,snapshot]);
}
function versions(where:string,...args:(string|number)[]){
  const manual=hasEnquiryTable('quote_acceptance_evidence');
  return db().prepare(`SELECT v.*,d.proof drafted,i.created issuedAt,i.expires expiresAt,i.proof issued,
    a.created acceptedAt,a.proof accepted,a.request acceptanceRequest,a.actor acceptedActor,a.staff_name recorder,r.proof requested
    ${manual?',m.accepted_by acceptedBy,m.evidence,m.proof evidenceProof':''}
    FROM quote_versions v
    LEFT JOIN quote_actions d ON d.ref=v.ref AND d.version=v.version AND d.action='draft'
    LEFT JOIN quote_actions i ON i.ref=v.ref AND i.version=v.version AND i.action='issue'
    LEFT JOIN quote_actions a ON a.ref=v.ref AND a.version=v.version AND a.action='accept'
    ${manual?'LEFT JOIN quote_acceptance_evidence m ON m.request=a.request':''}
    LEFT JOIN quote_actions r ON r.ref=v.ref AND r.version=v.version AND r.action='request-invoice'
    WHERE ${where} ORDER BY v.version DESC`).all(...args);
}
function history(row:Source,version?:number){
  if(!row.version)return [];
  const rows=version===undefined?versions('v.ref=?',row.ref):
    versions(`v.ref=? AND v.version=? AND NOT EXISTS(
      SELECT 1 FROM quote_versions later WHERE later.ref=v.ref AND later.version>?)`,row.ref,version,row.version);
  expectInput(rows.length===(version===undefined?row.version:1),changed,409);
  return rows.map(v=>readVersion(row,v));
}
function readVersion(row:Pick<Source,'binding'|'version'|'ref'>,v:ReturnType<typeof versions>[number]):Quote{
    const version=Number(v.version),number=Number(v.number),saved=String(v.snapshot);
    const expected=proof(row,number,version,saved);
    const issuedAt=v.issuedAt as string|null,expiresAt=v.expiresAt as string|null,acceptedAt=v.acceptedAt as string|null;
    const recorded=!!v.recorder&&!!v.acceptedBy&&!!v.evidence&&
      v.evidenceProof===digest([expected,v.acceptanceRequest,v.acceptedActor,v.acceptedBy,v.evidence]);
    expectInput(v.source_hash===row.binding&&v.proof===expected&&v.drafted===expected&&
      (!issuedAt||(v.issued===expected&&expiresAt&&Date.parse(expiresAt)>Date.parse(issuedAt)))&&
      (!acceptedAt||v.accepted===expected&&(v.recorder?recorded:
        !v.evidenceProof&&issuedAt&&expiresAt&&Date.parse(expiresAt)>Date.parse(acceptedAt)))&&
      (!v.requested||(acceptedAt&&v.requested===expected)),changed,409);
    const data:Snapshot=JSON.parse(saved);
    const status=version!==row.version?'replaced':acceptedAt?'accepted':!issuedAt?'draft':
      expiresAt&&Date.parse(expiresAt)>Date.now()?'issued':'expired';
    return {...data,ref:row.ref,reference:'ZQ-'+String(number).padStart(6,'0'),version,status,expiresAt,issuedAt,acceptedAt,
      invoiceRequested:!!v.requested};
}

export function quoteDesk(access:Access,ref?:string,page=1){
  access.check();
  // Detail links, including unavailable references, never need a list or count.
  const list=sources(access,false,ref,page);
  const selected=ref===undefined?undefined:list.rows[0];
  const notifications=hasEnquiryTable('quote_notifications')?db().prepare(`SELECT n.ref,n.version,n.subject,n.message,n.created createdAt
    FROM quote_notifications n JOIN quote_actions d ON d.ref=n.ref AND d.action='draft' AND d.version=1
    WHERE n.recipient=? AND d.audience=? AND n.venue IN (SELECT value FROM json_each(?))
    ORDER BY n.created DESC,n.ref LIMIT ?`).all(access.user.id,generation(access.user.id),JSON.stringify(staffVenues(access.user,'bookings:manage')),pageSize) as unknown as QuoteNotice[]:[];
  const quotes=selected?history(selected):[];
  const canRequestInvoice=!!selected?.invoiceEligible&&quotes[0]?.status==='accepted'&&!quotes[0].invoiceRequested;
  const acceptance=selected&&quotes[0]?.status==='accepted'&&hasEnquiryTable('quote_acceptance_evidence')?
    db().prepare(`SELECT m.accepted_by acceptedBy,m.evidence,a.staff_name recorder FROM quote_acceptance_evidence m
      JOIN quote_actions a ON a.request=m.request AND a.action='accept' WHERE a.ref=? AND a.version=?`).get(selected.ref,selected.version) as {acceptedBy:string;evidence:string;recorder:string}|undefined:undefined;
  const result={acceptance,total:list.total,page:list.page,pages:list.pages,enquiries:ref===undefined?list.rows.map(displayed):[],current:selected?displayed(selected):null,
    quotes,canRequestInvoice,notifications};
  access.check();
  return result;
}

function privateQuotes(access:Access,ref?:string):Quote[]{
  const {rows}=sources(access,true,ref);
  if(!rows.length)return [];
  // One indexed lookup for the entire bounded customer list. Re-check that
  // every version remains current, including on a simultaneous revision.
  const wanted=Object.fromEntries(rows.map(r=>[r.ref,r.version]));
  const batch=versions(`(v.ref,v.version) IN (SELECT key,value FROM json_each(?))
    AND NOT EXISTS(SELECT 1 FROM quote_versions later WHERE later.ref=v.ref AND later.version>v.version)`,JSON.stringify(wanted));
  const byRef=new Map(batch.map(v=>[v.ref,v]));
  return rows.flatMap(row=>{
    const v=byRef.get(row.ref);
    if(!v)return [];
    const q=readVersion(row,v);
    return q.status==='accepted'||row.open&&q.status==='issued'?[q]:[];
  });
}
export function guestQuotes(access:Access,ref?:string):Quote[]{
  access.check();
  const result=privateQuotes(access,ref).map(q=>({...q,customerEmail:'',billingAddress:'',invoiceRequested:false}));
  access.check();
  return result;
}

export function quotePdf(access:Access,ref:string,version:number,staff=false){
  access.check();
  let q:Quote|undefined;
  if(staff){
    const source=sources(access,false,ref).rows[0];
    expectInput(source&&source.ref===ref&&Number.isSafeInteger(version)&&version>0&&version<=source.version,unavailable,404);
    [q]=history(source,version);
  }else q=privateQuotes(access,ref).find(item=>item.ref===ref&&item.version===version);
  expectInput(q,unavailable,404);
  const bytes=createXeroDocumentPdf({accountNumber:null,billingAddress:q.billingAddress,customerEmail:q.customerEmail,
    customerName:q.customerName,customerNotes:q.customerNotes,documentDate:q.documentDate,guestCount:q.guestCount,
    kind:'quote',lineAmountType:q.amountType,lines:q.lines,localReference:q.reference,paymentTerms:q.paymentTerms,
    performanceDate:q.date,performanceTime:q.time,seatingSummary:q.section,sourceBookingReference:null,status:q.status,
    subtotalCents:q.subtotalCents,taxCents:q.taxCents,totalCents:q.totalCents,validUntil:q.validUntil,venue:q.venue,xeroDocumentNumber:null});
  access.check();
  return {bytes,name:q.reference+'-v'+q.version+'.pdf'};
}

// The release assigns sales to created_by_staff_profile_id. Later revisions,
// issuance by a colleague and enquiry handovers do not redirect the notice.
function notifyCreator(quote:Quote,at:string){
  const origin=db().prepare("SELECT actor,staff_name FROM quote_actions WHERE ref=? AND version=1 AND action='draft'").get(quote.ref);
  expectInput(origin&&origin.staff_name,changed,409);
  const accepted=new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Johannesburg'}).format(new Date(at));
  const message=`Hi ${String(origin.staff_name).split(/\s+/)[0]},\n\nYour quotation ${quote.reference} for ${quote.customerName} has been accepted.\n\nAmount: ${formatZar(quote.totalCents)}\nAccepted: ${accepted}\n\nThe quotation is now ready for invoicing.`;
  db().prepare('INSERT INTO quote_notifications(ref,version,recipient,venue,subject,message,created) VALUES(?,?,?,?,?,?,?)')
    .run(quote.ref,quote.version,origin.actor,quote.venue,'Zingara | Quotation Accepted',message,at);
}

export function changeQuote(access:Access,input:Input){
  const {action,ref,request,version}=input;
  const manual=action==='record-acceptance';
  const fields=['action','ref','request','version'];
  if(manual)fields.push('acceptedBy','evidence');
  if(action==='draft')fields.push('customerName','customerEmail','billingAddress','documentDate','validUntil','amountType','lines','paymentTerms','customerNotes');
  expectInput((manual||action==='draft'||action==='issue'||action==='accept'||action==='request-invoice')
    &&typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)&&typeof version==='number'&&Number.isSafeInteger(version)&&version>=0
    &&typeof request==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(request)
    &&Object.keys(input).every(k=>fields.includes(k)),'Check the quotation and try again.');
  const {user}=access;
  const guest=action==='accept';
  return atomic(()=>{
    const row=sources(access,guest,ref).rows[0];
    expectInput(row,unavailable,404);
    install();
    const store=db();
    const audience=generation(action==='issue'?row.actor:user.id);
    expectInput(audience,'The original account is unavailable.',409);
    const fingerprint=digest([user.id,audience,row.binding,fields.map(k=>input[k])]);
    const prior=store.prepare('SELECT fingerprint,version FROM quote_actions WHERE request=?').get(request);
    if(prior){
      expectInput(prior.fingerprint===fingerprint,changed,409);
      return {ref,version:Number(prior.version),replay:true};
    }
    expectInput(version===row.version,changed,409);
    const [current]=history(row,row.version);
    if(guest&&current?.status==='accepted')return {ref,version,replay:true};
    expectInput(action==='request-invoice'?row.invoiceEligible:row.open,changed,409);
    let next=version,expires:string|null=null;
    const at=new Date(Date.now()).toISOString();
    if(action==='draft'){
      expectInput(!current?.acceptedAt,changed,409);
      const snapshot=JSON.stringify(draft(row,input));
      const number=current?Number(current.reference.slice(3)):Number(store.prepare('SELECT coalesce(max(number),999)+1 n FROM quote_versions').get()?.n);
      next++;
      store.prepare('INSERT INTO quote_versions(ref,version,number,source_hash,snapshot,proof) VALUES(?,?,?,?,?,?)')
        .run(ref,next,number,row.binding,snapshot,proof(row,number,next,snapshot));
    }else if(action==='issue'){
      expectInput(current?.status==='draft',changed,409);
      expires=quoteAcceptanceExpiry(current.validUntil);
      expectInput(Date.parse(expires)>Date.now(),'This quotation has expired. Revise it before issuing.',409);
    }else if(manual){
      expectInput(current&&!current.acceptedAt&&['draft','issued','expired'].includes(current.status),changed,409);
      expectInput(text(input.acceptedBy,200)&&text(input.evidence,2000),'Record who accepted and the acceptance evidence.');
    }else if(action==='accept'){
      expectInput(current?.status==='issued'&&current.expiresAt&&Date.parse(current.expiresAt)>Date.now(),changed,409);
      // Existing quote acceptance does not book, allocate, charge or convert.
    }else{
      expectInput(current?.status==='accepted'&&!current.invoiceRequested,
        'This quotation is not eligible for a new invoice request.',409);
    }
    store.prepare(`INSERT INTO quote_actions(request,fingerprint,ref,version,action,actor,audience,staff_name,created,expires,proof)
      SELECT ?,?,ref,version,?,?,?,?,?,?,proof FROM quote_versions WHERE ref=? AND version=?`)
      .run(request,fingerprint,manual?'accept':action,user.id,audience,guest?null:user.name,at,expires,ref,next);
    if(manual){
      const acceptedBy=text(input.acceptedBy,200),evidence=text(input.evidence,2000);
      const saved=store.prepare('SELECT proof FROM quote_actions WHERE request=?').get(request);
      expectInput(saved,changed,409);
      store.prepare('INSERT INTO quote_acceptance_evidence VALUES(?,?,?,?)').run(request,acceptedBy,evidence,
        digest([saved.proof,request,user.id,acceptedBy,evidence]));
    }
    const [after]=history({...row,version:next},next);
    if(guest)notifyCreator(after,at);
    audit(user.id,'quote.'+action,ref,{atVenue:row.venue,reference:after.reference,version:next,previousVersion:version,
      before:current?.status??null,after:after.status,invoiceRequested:after.invoiceRequested,
      currency:'ZAR',subtotalCents:after.subtotalCents,taxCents:after.taxCents,totalCents:after.totalCents});
    return {ref,version:next,replay:false};
  },guest?access.check:access.checkFresh);
}

// Internal scheduler projection, never a grant to edit a quotation or create
// an invoice. The Accounts entry point checks the requested venue separately.
type InvoiceRow={ref:string;reference:string;venue:Venue;version:number;totalCents:number;
  acceptedAt:string;requestedAt:string;customerName:string};
export function requestedQuoteBatch(venue:Venue,page:number,after:number,now:number){
  const size=25;
  if(!hasEnquiryTable('quote_actions'))return {rows:[] as InvoiceRow[],page:1,pages:1,total:0};
  const cases=hasEnquiryTable('enquiry_cases');
  const query=`FROM quote_actions r JOIN quote_versions v ON v.ref=r.ref AND v.version=r.version AND v.proof=r.proof
    JOIN quote_actions a ON a.ref=v.ref AND a.version=v.version AND a.action='accept' AND a.proof=v.proof
    JOIN guest_orders o ON o.ref=v.ref AND o.booking_id IS NULL AND
      ((o.actor=a.actor AND a.staff_name IS NULL) ${hasEnquiryTable('quote_acceptance_evidence')?
        'OR (a.staff_name IS NOT NULL AND EXISTS(SELECT 1 FROM quote_acceptance_evidence m WHERE m.request=a.request))':''})
    JOIN shows s ON s.id=json_extract(o.summary,'$.showId') AND s.venue=json_extract(o.summary,'$.venue')
    ${cases?'LEFT JOIN enquiry_cases c ON c.ref=o.ref':''}
    WHERE r.action='request-invoice' AND s.venue=? AND r.created>=a.created AND r.created<=?
      AND json_extract(v.snapshot,'$.venue')=s.venue AND json_extract(o.summary,'$.kind')='corporate'
      AND o.enquiry IS NOT NULL AND s.date=json_extract(o.summary,'$.date') AND s.time=json_extract(o.summary,'$.time')
      ${cases?`AND coalesce(c.archived,0)=0 AND coalesce(c.status,'corporate-tentative') IN
        ('corporate-tentative','quote-sent','awaiting-acceptance','awaiting-payment','confirmed','converted')`:''}
      AND NOT EXISTS(SELECT 1 FROM quote_versions l WHERE l.ref=v.ref AND l.version>v.version)
      AND EXISTS(SELECT 1 FROM events e WHERE e.action='corporate.created' AND e.target=o.ref AND e.actor=o.actor
        AND json_extract(e.data,'$.show')=s.id AND json_extract(e.data,'$.guests')=json_extract(o.summary,'$.guests'))
      AND EXISTS(SELECT 1 FROM events e WHERE e.action='quote.request-invoice' AND e.target=r.ref AND e.actor=r.actor
        AND e.id>? AND json_extract(e.data,'$.version')=r.version AND json_extract(e.data,'$.atVenue')=s.venue
        AND json_extract(e.data,'$.totalCents')=json_extract(v.snapshot,'$.totalCents'))`;
  const args=[venue,new Date(now).toISOString(),after];
  const total=Number(db().prepare('SELECT count(*) total '+query).get(...args)?.total);
  const pages=Math.max(1,Math.ceil(total/size));
  page=Number.isSafeInteger(page)?Math.max(1,Math.min(page,pages)):1;
  const found=db().prepare(`SELECT r.created,r.version,o.ref,o.actor,o.request,o.fingerprint,o.summary,o.enquiry ${query}
    ORDER BY r.created,v.number LIMIT ? OFFSET ?`).all(...args,size,(page-1)*size);
  if(!found.length)return {rows:[] as InvoiceRow[],page,pages,total};
  const prepared=versions(`(v.ref,v.version) IN (SELECT key,value FROM json_each(?))`,
    JSON.stringify(Object.fromEntries(found.map(row=>[row.ref,row.version]))));
  const byRef=new Map(prepared.map(version=>[version.ref,version]));
  const rows=found.map((row):InvoiceRow=>{
    const ref=String(row.ref),version=Number(row.version),requestedAt=String(row.created);
    const binding=digest([ref,row.actor,row.request,row.fingerprint,row.summary,row.enquiry]);
    const saved=byRef.get(row.ref);
    expectInput(saved,changed,409);
    const q=readVersion({ref,version,binding},saved);
    expectInput(q.status==='accepted'&&q.acceptedAt&&q.invoiceRequested&&q.venue===venue&&
      Date.parse(requestedAt)>=Date.parse(q.acceptedAt)&&Date.parse(requestedAt)<=now,changed,409);
    return {ref,version,venue,requestedAt,acceptedAt:q.acceptedAt,reference:q.reference,
      customerName:q.customerName,totalCents:q.totalCents};
  });
  return {rows,page,pages,total};
}
