import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,mkdirSync,mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {formatZar} from '@/lib/xero/quoteAcceptance';
import {installAuth} from '../lib/auth-store';
import {blankCorporate} from '../lib/corporate-request';
import {db} from '../lib/db';
import {updateEnquiry} from '../lib/enquiry-actions';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {changeStaff} from '../lib/staff';
import {assertPublicAvailable,maintenanceState,saveMaintenance} from '../lib/maintenance';
import {changeQuote,guestQuotes,quoteDesk,quotePdf,requestedQuoteBatch} from '../lib/quotes';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const access=(id:string)=>({user:{id,name:id==='sales'?'Taylor Test':id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const admin=access('owner'),sales=access('sales'),other=access('other');
const add=store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')");
for(const {user} of [admin,sales,other])add.run(user.id,user.name,user.role);
changeStaff(admin,{target:'sales',version:1,revision:0,role:'box-office',venues:['cape-town']});
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)
  config.operationalSettings.publicBookings[venue]={...config.operationalSettings.publicBookings[venue],enabled:true,opensAt:null};
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
store.exec(`INSERT INTO shows VALUES(1,'cape-town','2099-02-01','19:30','active',0,'{}','{}','{}'),
  (2,'johannesburg','2099-02-02','19:30','active',0,'{}','{}','{}');`);

let customer=0;
function enquiry(venue:'cape-town'|'johannesburg'='cape-town'){
  const id='buyer-'+ ++customer;
  add.run(id,id,'reviewer');
  const source:GuestDraft={kind:'corporate',venue,showId:venue==='cape-town'?1:2,zone:'golden-circle',guests:22,
    first:'Fictional',last:'Guest',company:'Frost',phone:'+27 82 123 4567',email:id+'@example.invalid',
    callback:false,attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version,corporate:blankCorporate(venue,'2099-02-15')};
  const {ref}=placeGuest(id,source,randomUUID(),reviewGuest(source).version,true);
  const draft={action:'draft',ref,version:0,request:randomUUID(),customerName:source.company,customerEmail:source.email,
    billingAddress:'1 Example Street',documentDate:'2026-12-26',validUntil:'2099-01-30',amountType:'exclusive',
    paymentTerms:'Full payment is required upfront to confirm the booking.',customerNotes:'Fictional group.',
    lines:[{description:'Fictional ticket',quantity:'22',unitPrice:'100.1234',taxRatePercent:'15',taxCode:null}]};
  return {ref,draft,buyer:access(id),command:(action:string,version=1)=>({action,version,ref,request:randomUUID()})};
}

test('empty reads do not create tables, and only booking managers see their venue’s native Corporate enquiries',()=>{
  assert.throws(()=>quoteDesk(other),{status:403});
  assert.equal(quoteDesk(admin).current,null);
  assert.deepEqual(guestQuotes(admin),[]);
  assert.equal(store.prepare("SELECT 1 FROM sqlite_schema WHERE name LIKE 'quote_%'").get(),undefined);
  const {ref,draft}=enquiry('johannesburg');
  assert.equal(quoteDesk(sales,ref).current,null);
  assert.throws(()=>changeQuote(sales,draft),{status:404});
  assert.throws(()=>changeQuote(other,draft),{status:403});
  assert.equal(quoteDesk(admin,ref).current?.company,'Frost');
  const {ref:local}=enquiry();
  store.exec('PRAGMA query_only=ON');
  try{
    assert.equal(quoteDesk(sales,local).current?.open,true);
    assert.deepEqual(quoteDesk(sales).enquiries.map(x=>x.ref),[local]);
    assert.equal(quoteDesk(admin,'invalid').current,null);
    assert.deepEqual(guestQuotes(admin,local),[]);
  }finally{store.exec('PRAGMA query_only=OFF')}
});

test('release VAT, PDF and immutable revisions, authenticated guest preview, atomic acceptance, creator notification and single invoice request',()=>{
  const {ref,draft,buyer,command}=enquiry();
  const outbox=store.prepare('SELECT count(*) n FROM outbox').get()?.n;
  const issued=command('issue'),accept=command('accept',2);
  assert.deepEqual(changeQuote(sales,draft),{ref,version:1,replay:false});
  assert.equal(changeQuote(sales,draft).replay,true);
  assert.throws(()=>changeQuote(sales,{...draft,billingAddress:'Different'}),{status:409});
  assert.throws(()=>changeQuote(sales,{...draft,request:randomUUID()}),{status:409});
  assert.equal(quoteDesk(admin,ref).current?.version,1);
  const initial=quoteDesk(sales,ref).quotes[0];
  assert.deepEqual([initial.reference,initial.status,initial.subtotalCents,initial.taxCents,initial.totalCents],
    ['ZQ-001000','draft',220271,33041,253312]);
  assert.deepEqual(guestQuotes(buyer),[]);
  assert.throws(()=>quotePdf(buyer,ref,1),{status:404});
  assert.throws(()=>changeQuote(buyer,command('accept')),{status:404});
  assert.throws(()=>changeQuote(buyer,issued),{status:403});
  assert.throws(()=>changeQuote(admin,command('request-invoice')),{status:409});
  changeQuote(admin,issued);
  assert.equal(changeQuote(admin,issued).replay,true);
  assert.throws(()=>changeQuote(admin,command('issue')),{status:409});
  const [preview]=guestQuotes(buyer,ref);
  assert.equal(preview.status,'issued');
  assert.equal(preview.expiresAt,'2099-01-30T21:59:59.999Z');
  assert.deepEqual(preview.lines,initial.lines);
  assert.doesNotMatch(JSON.stringify(preview),/fingerprint|source_hash|binding|staff_name|"request"|token|proof|actor/i);
  assert.deepEqual(guestQuotes(admin,ref),[]);
  assert.throws(()=>changeQuote(admin,command('accept')),{status:404});
  assert.throws(()=>quotePdf(admin,ref,1),{status:404});
  assert.throws(()=>quotePdf(other,ref,1,true),{status:403});
  const pdf=quotePdf(buyer,ref,1);
  const raw=Buffer.from(pdf.bytes).toString('latin1');
  assert.match(raw,/^%PDF/);
  assert.match(raw,/ZQ-001000/);
  assert.match(raw,/Fictional ticket/);
  assert.match(raw,/Full payment is required upfront/);
  assert.doesNotMatch(raw,/Bank Details|Confirmation of Banking Details|TAX INVOICE/);
  assert.deepEqual(pdf,quotePdf(admin,ref,1,true));
  const revision={...draft,request:randomUUID(),version:1,amountType:'inclusive',
    lines:[{...draft.lines[0],unitPrice:'115'}]};
  changeQuote(admin,revision);
  assert.equal(quoteDesk(sales,ref).quotes[1].status,'replaced');
  assert.deepEqual(quotePdf(sales,ref,1,true),pdf);
  assert.deepEqual(guestQuotes(buyer),[]);
  assert.throws(()=>quotePdf(buyer,ref,1),{status:404});
  changeQuote(admin,command('issue',2));
  assert.throws(()=>changeQuote(buyer,command('accept')),{status:409});
  const [second]=guestQuotes(buyer);
  assert.deepEqual([second.reference,second.version,second.subtotalCents,second.taxCents,second.totalCents],
    ['ZQ-001000',2,220000,33000,253000]);
  const savedPdf=quotePdf(buyer,ref,2);
  assert.equal(changeQuote(buyer,accept).replay,false);
  assert.equal(changeQuote(buyer,accept).replay,true);
  assert.equal(changeQuote(buyer,command('accept',2)).replay,true);
  assert.equal(guestQuotes(buyer)[0].status,'accepted');
  assert.deepEqual(quotePdf(buyer,ref,2),savedPdf);
  assert.throws(()=>changeQuote(sales,{...revision,version:2,request:randomUUID()}),{status:409});
  assert.throws(()=>changeQuote(sales,command('issue',2)),{status:409});
  assert.throws(()=>changeQuote(buyer,command('request-invoice',2)),{status:403});
  const request=command('request-invoice',2);
  assert.equal(changeQuote(sales,request).replay,false);
  assert.equal(changeQuote(sales,request).replay,true);
  assert.throws(()=>changeQuote(admin,command('request-invoice',2)),{status:409});
  const {notifications,quotes}=quoteDesk(sales,ref);
  assert.equal(quotes[0].invoiceRequested,true);
  assert.equal(notifications.length,1);
  assert.equal(notifications[0].subject,'Zingara | Quotation Accepted');
  assert.ok(notifications[0].message.startsWith('Hi Taylor,\n\nYour quotation ZQ-001000 for Frost has been accepted.'));
  assert.ok(notifications[0].message.includes(formatZar(253000)));
  assert.deepEqual(quoteDesk(admin,ref).notifications,[]);
  assert.equal(store.prepare('SELECT count(*) n FROM outbox').get()?.n,outbox);
  for(const table of ['bookings','receipts','tickets'])assert.equal(store.prepare('SELECT count(*) n FROM '+table).get()?.n,0);
  for(const table of ['quote_versions','quote_actions','quote_notifications']){
    assert.throws(()=>store.exec('DELETE FROM '+table),/Immutable/);
    assert.throws(()=>store.exec('UPDATE '+table+' SET version=9'),/Immutable/);
  }
  const events=store.prepare("SELECT action,data FROM events WHERE target=? AND action LIKE 'quote.%' ORDER BY id").all(ref);
  assert.deepEqual(events.map(e=>e.action),['quote.draft','quote.issue','quote.draft','quote.issue','quote.accept','quote.request-invoice']);
  assert.doesNotMatch(JSON.stringify(events),/Frost|example.invalid|Street|token|binding/);
});

test('server validates the native recipient, tax basis, amounts and dates, with no provider or conversion controls',()=>{
  const {ref,draft,command,buyer}=enquiry();
  const line=draft.lines[0];
  for(const change of [
    {customerName:'Unexpected Recipient'},{customerEmail:'alias@example.invalid'},{billingAddress:'  '},{documentDate:'2026-02-29'},
    {validUntil:'2026-01-01'},{amountType:'unspecified'},{amountType:'no-tax'},{lines:[]},{lines:Array(101).fill(line)},
    {lines:[{...line,quantity:'0'}]},{lines:[{...line,unitPrice:'1.00001'}]},{lines:[{...line,unitPrice:'-1'}]},
    {lines:[{...line,taxRatePercent:'101'}]},{lines:[{...line,taxRatePercent:null}]},{lines:[{...line,taxCode:'unmapped'}]},
    {lines:[{...line,totalCents:0}]},{guestCount:1},{totalCents:1},{venue:'johannesburg'},{bankingDocumentId:'unexpected'},
    {action:'send'},{action:'convert'},{action:'invoice'},{action:'queue'},{action:'retry'},{action:'approve'},
  ])assert.throws(()=>changeQuote(sales,{...draft,...change}),{status:400});
  assert.deepEqual(quoteDesk(admin,ref).quotes,[]);
  changeQuote(sales,{...draft,customerName:'Fictional Guest',customerEmail:draft.customerEmail.toUpperCase(),
    amountType:'no-tax',validUntil:'',lines:[{...line,taxRatePercent:null},{...line,quantity:'1',unitPrice:'-2.50',taxRatePercent:null}]});
  changeQuote(sales,command('issue'));
  const [preview]=guestQuotes(buyer,ref);
  assert.deepEqual([preview.customerName,preview.customerEmail,preview.billingAddress,preview.taxCents,preview.totalCents],
    ['Fictional Guest','','',0,220021]);
  assert.equal(quoteDesk(sales,ref).quotes[0].customerEmail,draft.customerEmail);
  assert.equal(quoteDesk(sales,ref).quotes[0].validUntil,null);
  assert.ok(Date.parse(preview.expiresAt!)>=Date.parse(preview.issuedAt!)+30*86400000);
  assert.throws(()=>changeQuote(buyer,{...command('accept'),totalCents:0}),{status:400});
  assert.throws(()=>changeQuote(buyer,{...command('accept'),actor:'sales'}),{status:400});
});

test('expiry uses the South African boundary, blocks stale acceptance, and never revokes previously accepted terms',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-26T12:00:00Z')});
  const a=enquiry(),b=enquiry(),c=enquiry();
  for(const item of [a,b,c])
    changeQuote(admin,{...item.draft,validUntil:'2026-12-26'});
  for(const item of [a,b])changeQuote(admin,item.command('issue'));
  t.mock.timers.setTime(Date.parse('2026-12-26T21:59:59.998Z'));
  assert.equal(guestQuotes(a.buyer)[0].status,'issued');
  changeQuote(b.buyer,b.command('accept'));
  t.mock.timers.tick(1);
  assert.equal(quoteDesk(admin,a.ref).quotes[0].status,'expired');
  assert.deepEqual(guestQuotes(a.buyer),[]);
  assert.throws(()=>quotePdf(a.buyer,a.ref,1),{status:404});
  assert.throws(()=>changeQuote(a.buyer,a.command('accept')),{status:409});
  assert.throws(()=>changeQuote(admin,c.command('issue')),{status:409});
  assert.equal(guestQuotes(b.buyer)[0].status,'accepted');
  assert.ok(quotePdf(b.buyer,b.ref,1).bytes.length);
  assert.equal(changeQuote(b.buyer,b.command('accept')).replay,true);
  changeQuote(admin,b.command('request-invoice'));
  assert.equal(quoteDesk(admin,b.ref).quotes[0].invoiceRequested,true);
  assert.equal(guestQuotes(b.buyer,b.ref)[0].invoiceRequested,false);
});

test('confirmed and past performances preserve one scoped invoice request for an accepted version only',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-26T12:00:00Z')});
  const confirmed=enquiry(),past=enquiry(),unsigned=enquiry(),foreign=enquiry('johannesburg');
  for(const item of [confirmed,past,unsigned,foreign]){
    changeQuote(admin,item.draft);
    changeQuote(admin,item.command('issue'));
    if(item!==unsigned)changeQuote(item.buyer,item.command('accept'));
  }
  for(const item of [confirmed,unsigned]){
    updateEnquiry(admin,{ref:item.ref,revision:0,action:'status',status:'confirmed',note:'Case confirmed',request:randomUUID()});
  }
  const {ref,command}=confirmed;
  const initial=quoteDesk(sales,ref);
  assert.equal(initial.current?.open,false);
  assert.equal(initial.canRequestInvoice,true);
  assert.equal(quoteDesk(sales,unsigned.ref).canRequestInvoice,false);
  assert.throws(()=>changeQuote(sales,unsigned.command('request-invoice')),{status:409});
  assert.throws(()=>changeQuote(unsigned.buyer,unsigned.command('accept')),{status:409});
  assert.throws(()=>changeQuote(sales,{...confirmed.draft,version:1,request:randomUUID()}),{status:409});
  assert.throws(()=>changeQuote(sales,command('request-invoice',0)),{status:409});
  assert.throws(()=>changeQuote(confirmed.buyer,command('request-invoice')),{status:403});
  assert.throws(()=>changeQuote(sales,foreign.command('request-invoice')),{status:404});
  const ask=command('request-invoice');
  assert.equal(changeQuote(sales,ask).replay,false);
  assert.equal(changeQuote(sales,ask).replay,true);
  assert.throws(()=>changeQuote(admin,command('request-invoice')),{status:409});
  const saved=quoteDesk(sales,ref);
  assert.equal(saved.canRequestInvoice,false);
  assert.deepEqual(saved.quotes,[{...initial.quotes[0],invoiceRequested:true}]);

  t.mock.timers.setTime(Date.parse('2099-02-03T10:00:00Z'));
  const later=quoteDesk(sales,past.ref);
  assert.equal(later.current?.open,false);
  assert.equal(later.canRequestInvoice,true);
  const worker=access('invoice-sales');
  add.run(worker.user.id,worker.user.name,'reviewer');
  const grant=changeStaff(admin,{target:worker.user.id,version:1,revision:0,role:'box-office',venues:['cape-town']});
  assert.equal(quoteDesk(worker,past.ref).canRequestInvoice,true);
  changeStaff(admin,{target:worker.user.id,version:1,revision:grant.revision,role:'',venues:[]});
  assert.throws(()=>changeQuote(worker,past.command('request-invoice')),{status:403});
  assert.throws(()=>changeQuote({...sales,checkFresh(){throw Error('expired')}},past.command('request-invoice')),/expired/);
  assert.equal(changeQuote(sales,past.command('request-invoice')).replay,false);
  assert.deepEqual(quoteDesk(admin,past.ref).quotes,[{...later.quotes[0],invoiceRequested:true}]);
  assert.equal(guestQuotes(past.buyer,past.ref)[0].invoiceRequested,false);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='quote.request-invoice'").get(past.ref)?.n,1);
});

test('closed, protected, mismatched or cancelled sources still block invoicing an accepted version',()=>{
  const {draft,command,ref,buyer}=enquiry();
  changeQuote(sales,draft);
  changeQuote(sales,command('issue'));
  changeQuote(buyer,command('accept'));
  const blocked=()=>{
    assert.equal(quoteDesk(sales,ref).canRequestInvoice,false);
    assert.throws(()=>changeQuote(sales,command('request-invoice')),{status:409});
  };
  try{
    for(const status of ['archived','cancelled','venue_closure','special_event','invalid']){
      store.prepare('UPDATE shows SET status=? WHERE id=1').run(status);
      blocked();
    }
    store.exec("UPDATE shows SET status='active',buyout=1 WHERE id=1");
    blocked();
    store.exec("UPDATE shows SET buyout=0,time='18:00' WHERE id=1");
    blocked();
  }finally{store.exec("UPDATE shows SET status='active',buyout=0,time='19:30' WHERE id=1")}
  updateEnquiry(admin,{ref,revision:0,action:'archive',note:'Closed',request:randomUUID()});
  blocked();
  updateEnquiry(admin,{ref,revision:1,action:'restore',note:'Review',request:randomUUID()});
  updateEnquiry(admin,{ref,revision:2,action:'status',status:'cancelled',note:'Cancelled',request:randomUUID()});
  blocked();
  assert.equal(quoteDesk(admin,ref).quotes[0].invoiceRequested,false);
});

test('stale staff sessions, lost guest access and an interrupted notice roll back the entire operation, then recover once',()=>{
  const {ref,draft,buyer,command}=enquiry();
  const interrupted=()=>{let n=0;return ()=>{if(++n===2)throw Error('revoked')}};
  assert.throws(()=>changeQuote({...sales,checkFresh:interrupted()},draft),/revoked/);
  assert.deepEqual(quoteDesk(sales,ref).quotes,[]);
  changeQuote(sales,draft);
  const issue=command('issue');
  assert.throws(()=>changeQuote({...sales,checkFresh:interrupted()},issue),/revoked/);
  assert.deepEqual(guestQuotes(buyer),[]);
  changeQuote(sales,issue);
  const accept=command('accept');
  assert.throws(()=>changeQuote({...buyer,check:interrupted()},accept),/revoked/);
  assert.equal(guestQuotes(buyer)[0].status,'issued');
  assert.throws(()=>quotePdf({...buyer,check:interrupted()},ref,1),/revoked/);
  store.exec("CREATE TRIGGER interrupted_notice BEFORE INSERT ON quote_notifications BEGIN SELECT RAISE(ABORT,'notice interrupted'); END");
  try{assert.throws(()=>changeQuote(buyer,accept),/notice interrupted/)}
  finally{store.exec('DROP TRIGGER interrupted_notice')}
  assert.equal(quoteDesk(sales,ref).quotes[0].acceptedAt,null);
  assert.equal(store.prepare("SELECT 1 FROM events WHERE target=? AND action='quote.accept'").get(ref),undefined);
  assert.equal(quoteDesk(sales,ref).notifications.some(n=>n.ref===ref),false);
  changeQuote({...buyer,checkFresh(){throw Error('staff check')}},accept);
  assert.equal(quoteDesk(sales,ref).notifications.filter(n=>n.ref===ref).length,1);
  const request=command('request-invoice');
  assert.throws(()=>changeQuote({...sales,checkFresh:interrupted()},request),/revoked/);
  assert.equal(quoteDesk(sales,ref).quotes[0].invoiceRequested,false);
  changeQuote(sales,request);
  assert.equal(quoteDesk(sales,ref).quotes[0].invoiceRequested,true);
});

test('disabled or repaired accounts cannot inherit a prior guest preview, creator inbox or private PDF',()=>{
  const {ref,draft,buyer,command}=enquiry();
  changeQuote(sales,draft);
  const issue=command('issue');
  store.prepare('UPDATE auth_accounts SET enabled=0 WHERE id=?').run(buyer.user.id);
  assert.throws(()=>changeQuote(sales,issue),{status:409});
  store.prepare('UPDATE auth_accounts SET enabled=1 WHERE id=?').run(buyer.user.id);
  changeQuote(sales,issue);
  assert.equal(guestQuotes(buyer,ref).length,1);
  assert.deepEqual(guestQuotes(other,ref),[]);
  assert.throws(()=>changeQuote(other,command('accept')),{status:404});
  store.prepare('UPDATE auth_accounts SET version=version+1 WHERE id=?').run(buyer.user.id);
  assert.deepEqual(guestQuotes(buyer,ref),[]);
  assert.throws(()=>quotePdf(buyer,ref,1),{status:404});
  assert.throws(()=>changeQuote(buyer,command('accept')),{status:404});
  assert.throws(()=>changeQuote(sales,issue),{status:409});
  changeQuote(sales,{...draft,version:1,request:randomUUID()});
  changeQuote(admin,command('issue',2));
  changeQuote(buyer,command('accept',2));
  assert.ok(quoteDesk(sales,ref).notifications.some(n=>n.ref===ref));
  store.exec("UPDATE auth_accounts SET version=version+1 WHERE id='sales'");
  assert.throws(()=>quoteDesk(sales,ref),{status:403});
  changeStaff(admin,{target:'sales',version:2,revision:1,role:'box-office',venues:['cape-town']});
  assert.deepEqual(quoteDesk(sales,ref).notifications,[]);
  assert.equal(quoteDesk(sales,ref).quotes[0].status,'accepted');
});

test('changed source, archived or cancelled cases, closed performances and venue changes fail closed without modifying the agreement',()=>{
  const {ref,draft,buyer,command}=enquiry();
  changeQuote(admin,draft);
  changeQuote(admin,command('issue'));
  const before=store.prepare('SELECT enquiry FROM guest_orders WHERE ref=?').get(ref)!;
  store.prepare("UPDATE guest_orders SET enquiry=json_set(enquiry,'$.customer.email','other@example.invalid') WHERE ref=?").run(ref);
  assert.throws(()=>changeQuote(buyer,command('accept')),{status:409});
  assert.throws(()=>quotePdf(buyer,ref,1),{status:409});
  store.prepare('UPDATE guest_orders SET enquiry=? WHERE ref=?').run(before.enquiry,ref);
  store.exec("UPDATE shows SET venue='johannesburg' WHERE id=1");
  assert.deepEqual(guestQuotes(buyer),[]);
  assert.throws(()=>changeQuote(buyer,command('accept')),{status:404});
  store.exec("UPDATE shows SET venue='cape-town',status='cancelled' WHERE id=1");
  assert.equal(quoteDesk(admin,ref).current?.open,false);
  assert.throws(()=>changeQuote(buyer,command('accept')),{status:409});
  store.exec("UPDATE shows SET status='active' WHERE id=1");
  updateEnquiry(admin,{ref,revision:0,action:'archive',note:'Archived for test',request:randomUUID()});
  assert.deepEqual(guestQuotes(buyer),[]);
  assert.throws(()=>changeQuote(buyer,command('accept')),{status:409});
  updateEnquiry(admin,{ref,revision:1,action:'restore',note:'Restored',request:randomUUID()});
  updateEnquiry(admin,{ref,revision:2,action:'status',status:'cancelled',note:'Customer cancelled',request:randomUUID()});
  assert.throws(()=>changeQuote(buyer,command('accept')),{status:409});
  assert.throws(()=>changeQuote(sales,{...draft,version:1,request:randomUUID()}),{status:409});
  assert.equal(quoteDesk(sales,ref).quotes[0].acceptedAt,null);
});

test('staff pagination and bounded customer list keep the selected record and immutable versions independent',()=>{
  const {ref,draft,buyer,command}=enquiry();
  const create=(input:typeof draft)=>{
    changeQuote(admin,input);
    changeQuote(admin,{...command('issue'),ref:input.ref});
  };
  create(draft);
  for(let i=0;i<50;i++){
    const email='bounded-'+i+'@example.invalid';
    const source:GuestDraft={kind:'corporate',venue:'cape-town',showId:1,zone:'golden-circle',guests:22,
      first:'Fictional',last:'Guest',company:'Frost',phone:'+27 82 123 4567',email,callback:false,attending:'',
      requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version,corporate:blankCorporate('cape-town','2099-02-15')};
    // Distinct submissions outside the per-account throttle window.
    store.prepare("UPDATE guest_orders SET created=datetime('now','-2 hours') WHERE actor=?").run(buyer.user.id);
    const additional=placeGuest(buyer.user.id,source,randomUUID(),reviewGuest(source).version,true);
    create({...draft,customerEmail:email,ref:additional.ref,request:randomUUID()});
  }
  store.exec('PRAGMA query_only=ON');
  try{
    const list=quoteDesk(sales,undefined,2);
    assert.equal(list.current,null);
    assert.equal(list.enquiries.length,20);
    assert.equal(list.page,2);
    assert.ok(list.pages>=3);
    assert.equal(quoteDesk(sales,undefined,100000).page,list.pages);
    assert.ok(list.enquiries.every(item=>item.venue==='cape-town'&&item.ref!==ref));
    const result=quoteDesk(sales,ref,2);
    assert.equal(result.current?.ref,ref);
    assert.deepEqual(result.enquiries,[]);
    assert.deepEqual(result.quotes.map(q=>q.ref),[ref]);
    const batch=guestQuotes(buyer);
    assert.equal(batch.length,50);
    assert.ok(batch.every(q=>q.ref!==ref));
    assert.equal(guestQuotes(buyer,ref)[0].ref,ref);
  }finally{store.exec('PRAGMA query_only=OFF')}
});

test('detail links use one scoped enquiry read and invalid links never fall back to the list',t=>{
  const local=enquiry(),away=enquiry('johannesburg');
  const queries=t.mock.method(store,'prepare');
  const reads=()=>queries.mock.calls.map(call=>call.arguments[0]).filter(sql=>/FROM guest_orders o/i.test(sql));
  for(const ref of ['','invalid',local.ref+' ']){
    const result=quoteDesk(sales,ref);
    assert.equal(result.current,null);
    assert.deepEqual(result.enquiries,[]);
    assert.deepEqual(result.quotes,[]);
  }
  assert.deepEqual(reads(),[]);
  assert.equal(quoteDesk(sales,local.ref).current?.ref,local.ref);
  assert.equal(reads().length,1);
  assert.match(reads()[0],/AND o\.ref=\?/);
  const excluded=quoteDesk(sales,away.ref);
  assert.equal(excluded.current,null);
  assert.deepEqual(excluded.enquiries,[]);
  assert.equal(reads().length,2);
  assert.throws(()=>quoteDesk(other,''),{status:403});
});

test('historical staff PDF reads one revision, verifies its binding and never restores stale guest access',t=>{
  const {ref,draft,command,buyer}=enquiry();
  changeQuote(sales,draft);
  changeQuote(sales,command('issue'));
  const first=quotePdf(buyer,ref,1);
  changeQuote(sales,{...draft,request:randomUUID(),version:1,customerNotes:'Second version'});
  changeQuote(sales,command('issue',2));
  const queries=t.mock.method(store,'prepare');
  assert.deepEqual(quotePdf(sales,ref,1,true),first);
  const revisions=queries.mock.calls.map(call=>call.arguments[0]).filter(sql=>/FROM quote_versions v/i.test(sql));
  assert.equal(revisions.length,1);
  assert.match(revisions[0],/WHERE v\.ref=\? AND v\.version=\?/);
  for(const version of [0,1.5,3])assert.throws(()=>quotePdf(sales,ref,version,true),{status:404});
  assert.throws(()=>quotePdf(buyer,ref,1),{status:404});
  assert.throws(()=>changeQuote(buyer,command('accept')),{status:409});
  assert.deepEqual(quotePdf(sales,ref,2,true),quotePdf(buyer,ref,2));
  store.exec('SAVEPOINT changed_source');
  try{
    store.prepare("UPDATE guest_orders SET enquiry=json_set(enquiry,'$.company','Changed') WHERE ref=?").run(ref);
    assert.throws(()=>quotePdf(sales,ref,1,true),{status:409});
  }finally{store.exec('ROLLBACK TO changed_source; RELEASE changed_source')}
  assert.deepEqual(quotePdf(sales,ref,1,true),first);
});

test('independent processes race acceptance, supersession and duplicate invoice requests against the same private database',async()=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'z2-quotes-'));
  const children:ReturnType<typeof spawn>[]=[];
  const first=enquiry(),second=enquiry();
  for(const source of [first,second]){
    changeQuote(admin,source.draft);
    changeQuote(admin,source.command('issue'));
  }
  try{
    const path=join(tmp.path,'.state');
    mkdirSync(path,{mode:0o700});
    const file=join(path,'qa.sqlite');
    store.prepare('VACUUM INTO ?').run(file);
    chmodSync(file,0o600);
    const setup=new DatabaseSync(file);
    setup.exec('PRAGMA journal_mode=WAL');
    setup.close();
    async function race(entries:[typeof admin,Record<string,unknown>][]){
      // Finish each independent connection's journal setup before releasing
      // both processes at the same time with their original saved version.
      const attempts=[];
      for(const [account,command] of entries){
        const child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',`
          import {changeQuote,guestQuotes,quoteDesk} from './lib/quotes.ts';
          process.chdir(process.argv[1]);
          const access={user:JSON.parse(process.argv[2]),check(){},checkFresh(){}};
          const command=JSON.parse(process.argv[3]);
          const [q]=command.action==='accept'?guestQuotes(access,command.ref):quoteDesk(access,command.ref).quotes;
          if(q.version!==1||q.status!==(command.action==='request-invoice'?'accepted':'issued'))process.exit(7);
          process.stdout.write('ready');
          process.stdin.once('data',()=>{
            try{process.exitCode=changeQuote(access,command).replay?1:0}
            catch(error){process.exitCode=[404,409].includes(error.status)?2:3}
          });
        `,tmp.path,JSON.stringify(account.user),JSON.stringify(command)],{
          stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH,NODE_ENV:'test',Z2_QA:'1',Z2_MEMORY:'0'}});
        children.push(child);
        const done=once(child,'exit').then(([status])=>status);
        const ready=Promise.race([once(child.stdout,'data').then(([data])=>String(data)),done.then(()=>'closed')]);
        assert.equal(await ready,'ready');
        attempts.push({child,done});
      }
      for(const {child} of attempts)child.stdin.end('go');
      return (await Promise.all(attempts.map(a=>a.done))).sort();
    }
    assert.deepEqual(await race([[first.buyer,first.command('accept')],[first.buyer,first.command('accept')]]),[0,1]);
    assert.deepEqual(await race([[sales,first.command('request-invoice')],[admin,first.command('request-invoice')]]),[0,2]);
    assert.deepEqual(await race([[second.buyer,second.command('accept')],
      [admin,{...second.draft,version:1,request:randomUUID()}]]),[0,2]);
    const copy=new DatabaseSync(file,{readOnly:true});
    try{
      assert.equal(copy.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok');
      assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(),[]);
      const count=(ref:string,action:string)=>Number(copy.prepare('SELECT count(*) n FROM quote_actions WHERE ref=? AND action=?').get(ref,action)?.n);
      const notices=(ref:string)=>Number(copy.prepare('SELECT count(*) n FROM quote_notifications WHERE ref=?').get(ref)?.n);
      assert.deepEqual([count(first.ref,'accept'),count(first.ref,'request-invoice'),notices(first.ref)],[1,1,1]);
      assert.equal(count(second.ref,'draft')+count(second.ref,'accept'),2);
      assert.equal(notices(second.ref),count(second.ref,'accept'));
      assert.equal(copy.prepare('SELECT count(*) n FROM receipts').get()?.n,0);
    }finally{copy.close()}
  }finally{
    for(const child of children)if(child.exitCode===null&&!child.killed)child.kill();
    tmp.remove();
  }
});

test('existing quotation consent remains available under a public pause without booking, allocation, payment or conversion',()=>{
  const {ref,draft,buyer,command}=enquiry();
  changeQuote(admin,draft);
  changeQuote(admin,command('issue'));
  const pause=(enabled:boolean)=>{
    const {revision,config}=maintenanceState();
    config.public.scope='full';
    config.public.enabled=enabled;
    saveMaintenance(admin,{revision,config,confirmed:true});
  };
  const activity=()=>['bookings','tables','tickets','receipts','outbox','guest_orders'].map(table=>
    store.prepare('SELECT count(*) n FROM '+table).get()?.n);
  pause(true);
  try{
    assert.throws(()=>assertPublicAvailable('booking'),{status:503});
    assert.throws(()=>assertPublicAvailable('payment'),{status:503});
    const before=activity();
    assert.equal(guestQuotes(buyer,ref)[0].status,'issued');
    changeQuote(buyer,command('accept'));
    assert.equal(guestQuotes(buyer,ref)[0].status,'accepted');
    assert.equal(quoteDesk(admin,ref).quotes[0].invoiceRequested,false);
    assert.equal(store.prepare('SELECT booking_id FROM guest_orders WHERE ref=?').get(ref)?.booking_id,null);
    assert.throws(()=>changeQuote(admin,command('convert')),{status:400});
    assert.throws(()=>changeQuote(buyer,command('request-invoice')),{status:403});
    assert.deepEqual(activity(),before);
  }finally{pause(false)}
});

test('recorded acceptance remains staff-only, fixes the accepted revision and never manufactures guest consent or issuance',()=>{
  for(const issued of [false,true]){
    const {ref,draft,buyer,command}=enquiry();
    changeQuote(admin,draft);
    if(issued)changeQuote(admin,command('issue'));
    const accept={...command('record-acceptance'),acceptedBy:'Fictional Coordinator',evidence:'Signed fictional email, revision 1'};
    assert.throws(()=>changeQuote(buyer,accept),{status:403});
    assert.throws(()=>changeQuote(admin,{...accept,evidence:' '}),{status:400});
    assert.throws(()=>changeQuote(admin,{...accept,acceptedBy:'X'.repeat(201)}),{status:400});
    assert.throws(()=>changeQuote(admin,{...accept,version:2}),{status:409});
    let n=0;
    assert.throws(()=>changeQuote({...admin,checkFresh(){if(++n===2)throw Error('expired')}},accept),/expired/);
    assert.equal(quoteDesk(admin,ref).acceptance,undefined);
    assert.equal(changeQuote(admin,accept).replay,false);
    assert.equal(changeQuote(admin,accept).replay,true);
    assert.throws(()=>changeQuote(admin,{...accept,evidence:'Changed'}),{status:409});
    assert.throws(()=>changeQuote(admin,{...draft,...command('draft')}),{status:409});
    assert.throws(()=>changeQuote(admin,{...accept,request:randomUUID()}),{status:409});
    const saved=quoteDesk(admin,ref);
    assert.deepEqual({...saved.acceptance},{acceptedBy:accept.acceptedBy,evidence:accept.evidence,recorder:admin.user.name});
    assert.equal(saved.quotes[0].status,'accepted');
    assert.equal(saved.notifications.some(n=>n.ref===ref),false);
    assert.equal(guestQuotes(buyer,ref).length,issued?1:0);
    assert.equal(JSON.stringify(guestQuotes(buyer,ref)).includes(accept.evidence),false);
    assert.throws(()=>store.prepare('DELETE FROM quote_acceptance_evidence WHERE request=?').run(accept.request),/Immutable/);
    changeQuote(admin,command('request-invoice'));
    assert.ok(requestedQuoteBatch('cape-town',1,0,Date.now()).rows.some(r=>r.ref===ref));
    assert.equal(store.prepare('SELECT booking_id FROM guest_orders WHERE ref=?').get(ref)?.booking_id,null);
  }
});
