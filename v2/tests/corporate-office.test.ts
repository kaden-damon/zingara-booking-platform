import {heldDietary} from '../lib/communications-dietary';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,mkdirSync,mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {createEmptyCorporateBookingOperations} from '@/lib/corporateBookingOperations';
import {atomic,db} from '../lib/db';
import {dispatchScheduled} from '../lib/communications';
import {dailyReviews,updateDaily} from '../lib/communications-daily';
import {operationalDesk,saveOperationalSettings} from '../lib/communications-operational';
import {financialReport,readPayments} from '../lib/calendar-financial';
import {accountsDesk} from '../lib/accounts';
import {todaySA} from '../lib/access';
import {ticketSales} from '../lib/ticket-sales';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {reassignCustomer,type CustomerChoices} from '../lib/reassign-customer';
import {customerDetail,changeCustomer} from '../lib/customers';
import {personFields,companyFields} from '../lib/customer-fields';
import {activeBuyouts,corporateCreate,corporateRecord} from '../lib/corporate-desk';
import {changeCorporate,reviewAllocation} from '../lib/corporate-office';
import {changeBookingLock} from '../lib/booking-locks';
import {readFloor} from '../lib/floor-store';
import {manageFloor} from '../lib/floor-operations';
import {verifyCorporateBooking} from '../lib/corporate-proof';
import {corporateBrief,briefFile,corporateCode} from '../lib/corporate-brief';
import {historicalAgreement} from './corporate-history.mjs';
import {paymentRecord,collectionRecord,recordEft} from '../lib/payments';
import {issueAdmissionTicket,processAdmission,requireTicketStorage} from '../lib/admission';
import {updateEnquiry} from '../lib/enquiry-actions';
import {changeQuote,guestQuotes} from '../lib/quotes';
import {blankCorporate} from '../lib/corporate-request';
import {placeGuest,reviewGuest} from '../lib/guest';
import {performanceById} from '../lib/availability';
import type {GuestDraft} from '../lib/guest-types';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const who=(id:string)=>({user:{id,name:'Local '+id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=who('owner'),staff=who('staff'),other=who('other'),buyer=who('buyer'),manager=who('manager');
for(const {user} of [owner,staff,other,buyer,manager])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(user.id,user.name,user.role);
for(const {user} of [staff,other,manager])changeStaff(owner,{target:user.id,version:1,revision:0,
  role:user===manager.user?'venue-manager':'box-office',venues:[user===other.user?'johannesburg':'cape-town']});
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
for(let i=1;i<=10;i++)store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30',?,0,'{}','{}','{}')")
  .run(i,'2099-06-'+String(i).padStart(2,'0'),i===4?'blackout':'active');
const blank=(fields:Record<string,string>)=>Object.fromEntries(Object.keys(fields).map(k=>[k,'']));
const base={action:'create',id:null,revision:0,venue:'cape-town'};
const email='lia@example.invalid',company='Fictional Office';
const firm=changeCustomer(owner,{...base,tab:'companies',request:randomUUID(),values:{...blank(companyFields),legalName:company}});
const person=changeCustomer(owner,{...base,tab:'customers',request:randomUUID(),
  values:{...blank(personFields),name:'Lia Snow',email,mobile:'+27821234567'}});
changeCustomer(owner,{tab:'customers',id:person.id,action:'link',request:randomUUID(),revision:1,companyRevision:1,company:firm.id});

const seating=[{zoneId:'golden-circle',pax:2},{zoneId:'middle-ring',pax:3}];
const ticket=100000,gratuity=12500,discount=100,bar={id:'corporate-bar-tab',name:'Bar Tab',quantity:1,unitPrice:50};
const meal={id:'dietary-kosher',name:'Kosher',quantity:1,unitPrice:500};
const total=ticket+gratuity-discount+55000;
function direct(show:number){
  const d=corporateCreate(owner,show);
  return {action:'create',show,version:d.version,request:randomUUID(),contact:d.contacts[0].key,search:'',
    attending:'Ella Snow',requests:'Wheelchair access',ageVersion:ageRestrictionPolicy.version,consent:true,guests:5,
    ticket,gratuity,discount,total,basis:'invoice-outstanding',seating,extras:[bar,meal]};
}
function buyout(show:number){
  const d=corporateCreate(owner,show);
  return {action:'buyout',show,version:d.version,request:randomUUID(),contact:d.contacts[0].key,search:'',
    attending:'',requests:'',expected:22,final:21,package:d.packages[0].id,agreed:71000001};
}
function lock(ref:string,access=owner){
  const editor=randomUUID();
  const lockId=changeBookingLock(access,{action:'acquire',ref,editor}).lock!.id;
  const identity={ref,editor,lockId};
  return {update:(action:string,data:Record<string,unknown>)=>({...identity,action,request:randomUUID(),
    version:corporateRecord(access,ref).version,...data}),release:()=>changeBookingLock(access,{action:'release',...identity})};
}
function receive(ref:string,cents:number){
  const input={ref,confirmed:true,note:'Checked test receipt',version:paymentRecord(owner.user,ref).version,bank:'Fiction '+randomUUID(),request:randomUUID(),
    received:'2026-01-01',amount:(cents/100).toFixed(2)};
  const actual=recordEft(owner,input);
  assert.deepEqual(recordEft(owner,input),{receipt:actual.receipt,replay:true});
}
const denied={status:409};

test('linked Direct saves the full component agreement once, then verifies partial and full settlement, individual admission and duplicate protection',()=>{
  const request=direct(1);
  assert.throws(()=>changeCorporate(staff,request));
  assert.throws(()=>changeCorporate(other,request));
  assert.throws(()=>changeCorporate(owner,{...request,total:11}));
  assert.throws(()=>changeCorporate(owner,{...request,paid:10}));
  assert.throws(()=>changeCorporate(owner,{...request,basis:'invoice-paid'}));
  assert.throws(()=>changeCorporate(owner,{...request,consent:false}));
  assert.throws(()=>changeCorporate(owner,{...request,seating:seating.slice(1)}));
  assert.throws(()=>changeCorporate(owner,{...request,seating:[seating[0],{zoneId:'golden-circle',pax:3}]}));
  const {ref}=changeCorporate(owner,request);
  assert.ok(ref);
  assert.equal(changeCorporate(owner,request).replay,true);
  assert.throws(()=>changeCorporate(owner,{...request,request:randomUUID()}),denied);
  assert.throws(()=>changeCorporate(owner,{...request,total:10}),denied);
  const pending=corporateRecord(staff,ref);
  assert.throws(()=>corporateRecord(other,ref));
  assert.equal(pending.company,company);
  assert.deepEqual(pending.state.seating,seating);
  assert.equal(pending.attending,'Ella Snow');
  assert.equal(pending.balance,total);
  assert.equal(pending.tickets.length,0);
  assert.equal(verifyCorporateBooking(pending.id).ticketCount,5);
  assert.equal(corporateBrief(owner,ref).snapshot.barTabAmount,0);
  assert.equal(store.prepare("SELECT 1 FROM guest_orders WHERE booking_id=?").get(pending.id),undefined);
  assert.equal(heldDietary(owner.user).length,0);
  receive(ref,110000);
  assert.equal(heldDietary(owner.user).length,0);
  assert.equal(corporateRecord(owner,ref).status,'pending_payment');
  assert.equal(corporateRecord(owner,ref).tickets.length,0);
  assert.throws(()=>processAdmission(owner,{action:'inspect',show:1,entry:ref}));
  receive(ref,total-110000);
  const alerts=heldDietary(owner.user,pending.id+':booking-confirmed');
  assert.equal(alerts.length,1);
  assert.ok(alerts[0].body?.message.includes('Company: '+company));
  assert.ok(alerts[0].body?.message.includes('Confirmed change: Kosher +1'));
  const record=corporateRecord(staff,ref);
  assert.equal(record.payment,'fully_paid');
  assert.equal(record.tickets.length,5);
  const payments=readPayments([{id:String(record.id),amountPaid:total/100}]);
  assert.deepEqual(payments.map(p=>[p.method,p.amount]),[['eft',1100],['eft',(total-110000)/100]]);
  const sales=ticketSales(owner,{from:todaySA(),to:todaySA(),bookingType:'corporate'}).report;
  assert.equal(sales.rows.find(row=>row.bookingReference===ref)?.ticketEntitlements,5);
  assert.equal(sales.summary.amountPaid,total/100);
  assert.equal(corporateBrief(owner,ref).snapshot.barTabAmount,50);
  const id=record.tickets[0].id;
  assert.throws(()=>corporateCode(other,ref,id));
  const entry=corporateCode(owner,ref,id);
  const inspection=processAdmission(owner,{action:'inspect',show:1,entry});
  assert.equal(inspection.record.balance,0);
  const admit={action:'admit',show:1,entry,version:inspection.record.version,request:randomUUID(),selection:id};
  assert.equal(processAdmission(staff,admit).admitted,1);
  assert.throws(()=>corporateCode(owner,ref,id));
  assert.throws(()=>processAdmission(staff,{...admit,request:randomUUID()}));
  store.prepare('UPDATE receipts SET amount=amount+1 WHERE booking_id=?').run(record.id);
  assert.throws(()=>verifyCorporateBooking(record.id));
  assert.throws(()=>readPayments([{id:String(record.id),amountPaid:total/100}]));
  assert.throws(()=>processAdmission(owner,{action:'inspect',show:1,entry:ref}));
  store.prepare('UPDATE receipts SET amount=amount-1 WHERE booking_id=?').run(record.id);
});

test('operations, strict release brief, checked price and party edits require the live editor and current version',()=>{
  const {ref}=changeCorporate(owner,direct(2));assert.ok(ref);
  const edit=lock(ref);
  const operations={...createEmptyCorporateBookingOperations(),eventRequirements:'Fictional event',barServicePlan:'limited',
    operationalBarLimit:300,wristbandDetails:'Gold',runningOrder:'Welcome'};
  const form=edit.update('operations',{operations});
  const changed=edit.update('amend',{guests:6,seating:[{zoneId:'golden-circle',pax:6}],ticket,discount,gratuity,total,extras:[bar,meal]});
  assert.throws(()=>changeCorporate(owner,{...form,editor:randomUUID()}));
  assert.throws(()=>changeCorporate(owner,{...form,lockId:undefined}));
  changeCorporate(owner,form);
  assert.throws(()=>changeCorporate(owner,changed),denied);
  changeCorporate(owner,{...changed,version:corporateRecord(owner,ref).version});
  const saved=corporateRecord(owner,ref);
  assert.equal(saved.state.guests,6);
  assert.equal(saved.state.operations.operationalBarLimit,300);
  assert.equal(saved.state.operations.updatedByName,owner.user.name);
  assert.equal(corporateBrief(owner,ref).snapshot.barTabAmount,0);
  for(const document of ['function-brief','bar-brief','checklist']){
    assert.throws(()=>briefFile(other,ref,document));
    assert.equal(Buffer.from(briefFile(staff,ref,document)).toString('ascii',0,5),'%PDF-');
  }
  edit.release();
  assert.equal(changeCorporate(owner,form).replay,true);
  assert.throws(()=>store.prepare('DELETE FROM corporate_actions WHERE booking=?').run(saved.id),/retained/);
  const nonAdmin=lock(ref,staff);
  assert.throws(()=>changeCorporate(staff,nonAdmin.update('amend',{})),{status:403});
  nonAdmin.release();
});

test('released package versions and blackout Buyout preserve custom price, actor, zone plan, pre-existing parties and public sales protection',()=>{
  const old=direct(3);
  const oldRef=changeCorporate(owner,old).ref!;
  const before=corporateRecord(owner,oldRef);
  const snapshot=store.prepare('SELECT * FROM bookings WHERE ref=?').get(oldRef);
  const draft=buyout(3);
  assert.throws(()=>changeCorporate(staff,draft));
  assert.throws(()=>changeCorporate(owner,{...draft,expected:401,final:null}),/extra-guest/);
  assert.throws(()=>changeCorporate(owner,{...draft,agreed:0}));
  const ref=changeCorporate(owner,draft).ref!;
  const row=corporateRecord(owner,ref);
  assert.match(ref,/^ZNG-[A-F0-9]{8}$/);
  assert.equal(row.state.total,draft.agreed);
  assert.deepEqual(row.review,[{ref:oldRef,guests:before.state.guests}]);
  assert.equal(performanceById(3)?.bookable,false);
  assert.equal(corporateRecord(owner,oldRef).canReseat,false);
  assert.equal(row.canReseat,false);
  assert.deepEqual(store.prepare('SELECT * FROM bookings WHERE ref=?').get(oldRef),snapshot);
  const packageChange={action:'package',request:randomUUID(),package:draft.package,venue:'cape-town',total:85000000,
    displayName:'Fictional package',description:'Private event'};
  const staged=buyout(4);
  assert.throws(()=>changeCorporate(staff,packageChange),{status:403});
  changeCorporate(owner,packageChange);
  assert.throws(()=>changeCorporate(owner,{...packageChange,request:randomUUID()}),denied);
  assert.throws(()=>changeCorporate(owner,staged),denied);
  assert.equal(corporateRecord(owner,ref).state.buyout?.package.displayName,'The Private Salon');
  assert.equal(corporateBrief(owner,ref).snapshot.packageName,'The Private Salon');
  const managerLock=lock(ref,manager);
  changeCorporate(manager,managerLock.update('allocation',{seating}));
  assert.equal(corporateRecord(manager,ref).state.seating.length,2);
  assert.throws(()=>changeCorporate(manager,managerLock.update('release',{reason:'Test'})),{status:403});
  managerLock.release();
  const edit=lock(ref);
  assert.throws(()=>changeCorporate(owner,edit.update('release',{reason:''})));
  changeCorporate(owner,edit.update('release',{reason:'Alternative date selected'}));
  assert.equal(corporateRecord(owner,ref).state.released,true);
  assert.equal(performanceById(3)?.bookable,true);
  assert.deepEqual(store.prepare('SELECT * FROM bookings WHERE ref=?').get(oldRef),snapshot);
  assert.equal(corporateRecord(owner,oldRef).state.total,before.state.total);
  edit.release();
  const exclusive=changeCorporate(owner,buyout(4)).ref!;
  assert.equal(corporateRecord(owner,exclusive).state.buyout?.package.displayName,'Fictional package');
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.buyout-agreed-price' AND actor='owner'").get(exclusive)?.n,1);
});

test('Buyout explicit ticket entitlement and full settlement are both required, and deferred issue is monotone',()=>{
  const ref=changeCorporate(owner,buyout(5)).ref!;
  const edit=lock(ref);
  changeCorporate(owner,edit.update('entitlement',{count:3}));
  assert.equal(corporateRecord(owner,ref).tickets.length,0);
  receive(ref,71000001);
  assert.equal(corporateRecord(owner,ref).tickets.length,3);
  assert.throws(()=>changeCorporate(owner,edit.update('entitlement',{count:2})));
  assert.throws(()=>changeCorporate(owner,edit.update('release',{reason:'Test'})));
  changeCorporate(owner,edit.update('entitlement',{count:4}));
  const tickets=corporateRecord(owner,ref).tickets;
  assert.equal(tickets.length,4);
  const {rows,summary}=ticketSales(owner,{from:todaySA(),to:todaySA(),bookingType:'buyout'}).report;
  assert.equal(rows.find(row=>row.bookingReference===ref)?.ticketEntitlements,4);
  assert.equal(summary.amountPaid,710000.01);
  const retained=ticketSales(owner,{from:todaySA(),to:todaySA(),bookingType:'corporate'}).report;
  assert.equal(retained.summary.ticketsSold,5);
  const entry=corporateCode(owner,ref,tickets[3].id);
  assert.equal(processAdmission(owner,{action:'inspect',show:5,entry}).record.zone,'Full Show Buyout');
  assert.throws(()=>processAdmission(owner,{action:'inspect',show:3,entry}));
  edit.release();
});

test('guest quotation must agree with the immutable corporate enquiry and the final conversion',()=>{
  const input:GuestDraft={kind:'corporate',venue:'cape-town',showId:6,zone:'golden-circle',guests:22,first:'Lia',last:'Snow',
    phone:'+27821234567',email,company,attending:'',callback:false,requests:'Access',meals:{},
    consent:true,ageVersion:ageRestrictionPolicy.version,corporate:{...blankCorporate('cape-town','2099-06-12'),dietary:{Kosher:1}}};
  const {ref}=placeGuest(buyer.user.id,input,randomUUID(),reviewGuest(input).version,true);
  assert.throws(()=>corporateCreate(owner,6,ref));
  const draft={action:'draft',ref,version:0,request:randomUUID(),customerName:company,customerEmail:email,billingAddress:'1 Example Street',
    documentDate:'2026-12-26',validUntil:'2099-01-30',amountType:'no-tax',paymentTerms:'Full payment is required upfront to confirm the booking.',
    customerNotes:'Fictional group.',lines:[{description:'Fictional order',quantity:'1',unitPrice:'1500',taxRatePercent:'',taxCode:null}]};
  changeQuote(staff,draft);
  changeQuote(staff,{action:'issue',ref,version:1,request:randomUUID()});
  changeQuote(buyer,{action:'accept',ref,version:1,request:randomUUID()});
  updateEnquiry(staff,{ref,revision:0,request:randomUUID(),action:'status',status:'confirmed',note:'Fictional enquiry confirmed'});
  const d=corporateCreate(staff,6,ref);
  const cmd={...direct(6),version:d.version,enquiry:ref,search:d.search,extras:[meal],guests:22,discount:0,gratuity:0,
    total:150000,seating:[{zoneId:'golden-circle',pax:22}]};
  assert.throws(()=>changeCorporate(owner,{...cmd,extras:[],ticket:150000}));
  assert.throws(()=>changeCorporate(owner,{...cmd,total:150010,ticket:100010}),denied);
  const booking=changeCorporate(staff,cmd).ref!;
  assert.equal(changeCorporate(staff,cmd).replay,true);
  assert.throws(()=>changeCorporate(staff,{...cmd,request:randomUUID()}));
  assert.equal(store.prepare("SELECT count(*) n FROM corporate_contracts WHERE enquiry=?").get(ref)?.n,1);
  assert.equal(corporateRecord(staff,booking).quote?.totalCents,150000);
  assert.equal(guestQuotes(buyer,ref)[0].status,'accepted');
  assert.equal(store.prepare("SELECT status FROM enquiry_cases WHERE ref=?").get(ref)?.status,'converted');
  assert.equal(store.prepare("SELECT count(*) n FROM outbox WHERE booking_id IS NOT NULL").get()?.n,0);
});


test('72 hours includes the boundary, preserves existing orders, rejects later increases, and rolls back interrupted saves',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2099-06-04T17:30:00.000Z')});
  const cmd=direct(7);
  let checks=0;
  assert.throws(()=>changeCorporate({...owner,checkFresh(){if(++checks===2)throw Error('lost access')}},cmd),/lost access/);
  assert.equal(store.prepare('SELECT 1 FROM bookings WHERE show_id=7').get(),undefined);
  const ref=changeCorporate(owner,cmd).ref!;
  t.mock.timers.tick(1);
  const editor=lock(ref);
  const changed={seating,guests:5,ticket:ticket+100,gratuity,discount,total:total+100,extras:[meal,bar]};
  changeCorporate(owner,editor.update('amend',changed));
  assert.throws(()=>changeCorporate(owner,editor.update('amend',{...changed,total:total+50100,
    extras:[{...meal,quantity:2},bar]})),/72 hours/);
  assert.throws(()=>changeCorporate(owner,editor.update('amend',{...changed,
    extras:[{id:'custom-meal',name:'KOSHER',quantity:1,unitPrice:500},bar]})),/existing add-ons/);
  assert.equal(corporateRecord(owner,ref).state.total,total+100);
  editor.release();
});

test('concurrent enquiry conversion and package version edits admit a single winner on independent private connections',async()=>{
  const source:GuestDraft={kind:'corporate',venue:'cape-town',showId:8,zone:'golden-circle',guests:22,first:'Lia',last:'Snow',
    phone:'+27821234567',email,company,attending:'',callback:false,requests:'',meals:{},consent:true,
    ageVersion:ageRestrictionPolicy.version,corporate:blankCorporate('cape-town','2099-06-19')};
  const {ref}=placeGuest(buyer.user.id,source,randomUUID(),reviewGuest(source).version,true);
  updateEnquiry(owner,{ref,revision:0,request:randomUUID(),action:'status',status:'quote-sent',note:'Fictional conversion'});
  const d=corporateCreate(owner,8,ref);
  const conversion={...direct(8),enquiry:ref,search:d.search,version:d.version,extras:[bar],total:total-50000};
  const price={action:'package',package:d.packages[0].id,venue:'cape-town',total:77000009,
    displayName:'Fictional price',description:'Private event'};
  const tmp=mkdtempDisposableSync(join(tmpdir(),'z2-corporate-'));
  const children:ReturnType<typeof spawn>[]=[];
  try{
    const path=join(tmp.path,'.state');
    mkdirSync(path,{mode:0o700});
    const file=join(path,'qa.sqlite');
    store.prepare('VACUUM INTO ?').run(file);
    chmodSync(file,0o600);
    const setup=new DatabaseSync(file);
    setup.exec('PRAGMA journal_mode=WAL');
    setup.close();
    async function race(command:Record<string,unknown>){
      const attempts=[];
      for(let i=0;i<2;i++){
        const child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',`
          import {changeCorporate} from './lib/corporate-office.ts';
          import {db} from './lib/db.ts';
          process.chdir(process.argv[1]);
          const access={user:JSON.parse(process.argv[2]),check(){},checkFresh(){}};
          const command=JSON.parse(process.argv[3]);
          db();
          process.stdout.write('ready');
          process.stdin.once('data',()=>{
            try{process.exitCode=changeCorporate(access,command).replay?1:0}
            catch(error){process.exitCode=error.status===409?2:3}
          });
        `,tmp.path,JSON.stringify(owner.user),JSON.stringify({...command,request:randomUUID()})],{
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
    assert.deepEqual(await race(conversion),[0,2]);
    assert.deepEqual(await race(price),[0,2]);
    const copy=new DatabaseSync(file,{readOnly:true});
    try{
      assert.equal(copy.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok');
      assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(),[]);
      assert.equal(copy.prepare(`SELECT count(*) n FROM corporate_contracts k JOIN enquiry_cases c ON c.ref=k.enquiry
        WHERE k.enquiry=? AND c.status='converted' AND c.booking=k.booking`).get(ref)?.n,1);
      assert.equal(copy.prepare("SELECT count(*) n FROM corporate_packages WHERE json_extract(terms,'$.displayName')='Fictional price'").get()?.n,1);
      assert.equal(copy.prepare('SELECT count(*) n FROM bookings WHERE show_id=8').get()?.n,1);
    }finally{copy.close()}
  }finally{
    for(const child of children)if(child.exitCode===null&&!child.killed)child.kill();
    tmp.remove();
  }
});


test('prospective Corporate dates, automatic follow-up, partial-payment exclusion and daily review preserve contracts without expiry',t=>{
  const venue='cape-town',day=86400000;
  const current=()=>operationalDesk(owner.user).configurations.find(c=>c.venue===venue)!.corporate;
  const initial=current();
  const changed={action:'corporate-reminder',revision:initial.revision,venue,enabled:true,durationDays:4,reminderDaysBefore:2};
  assert.throws(()=>saveOperationalSettings(manager,changed),{status:403});
  assert.throws(()=>saveOperationalSettings(owner,{...changed,durationDays:2}),{status:400});
  saveOperationalSettings(owner,changed);
  assert.throws(()=>saveOperationalSettings(owner,changed),{status:409});
  const start=Date.now();
  const {ref}=changeCorporate(owner,direct(9));
  const scheduled=corporateRecord(owner,ref!).followup!;
  assert.ok(scheduled.deadline>=start+4*day&&scheduled.deadline<=Date.now()+4*day);
  assert.equal(scheduled.deadline-scheduled.reminder,2*day);
  const paid=changeCorporate(owner,direct(10)).ref!;
  receive(paid,10000);
  saveOperationalSettings(owner,{...changed,enabled:false,revision:current().revision});
  const disabled=changeCorporate(owner,direct(10)).ref!;
  assert.equal(corporateRecord(owner,disabled).followup,null);
  assert.deepEqual(corporateRecord(owner,ref!).followup,scheduled);
  const list=()=>operationalDesk(owner.user).history.filter(n=>n.topic==='corporate-payment-reminder');
  dispatchScheduled(scheduled.reminder-1);
  assert.equal(list().length,0);
  store.exec(`CREATE TRIGGER reject_followup BEFORE INSERT ON staff_operational_notices
    WHEN new.topic='corporate-payment-reminder' BEGIN SELECT RAISE(ABORT,'unavailable'); END`);
  dispatchScheduled(scheduled.reminder);
  assert.equal(list().length,0);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='notification.operational-pending'").get()?.n,1);
  store.exec('DROP TRIGGER reject_followup');
  dispatchScheduled(scheduled.reminder+10000);
  dispatchScheduled(scheduled.reminder+20000);
  assert.deepEqual(list().map(n=>n.event),[ref]);
  assert.match(list()[0].detail,/1 Corporate booking requires payment follow-up/);
  assert.match(list()[0].detail,/record it in Zingara/);
  assert.equal(operationalDesk(manager.user).history.length,0);
  assert.equal(operationalDesk(other.user).history.length,0);
  const report=Date.parse(new Date(scheduled.deadline+day).toISOString().slice(0,10)+'T08:00:00+02:00');
  updateDaily(owner,{action:'daily',enabled:true,revision:0,time:'08:00',subject:'Your Zingara bookings - {{reportDate}}'},start);
  dispatchScheduled(report);
  const saved=dailyReviews(owner.user,report).history[0].items;
  const item=saved.find(n=>n.ref===ref)!;
  assert.equal(item.payment,'Unpaid');
  assert.equal(item.state,'Awaiting payment');
  assert.ok(item.attention.includes('Payment follow-up due'));
  assert.equal(saved.find(n=>n.ref===paid)?.payment,'Deposit paid');
  assert.equal(saved.find(n=>n.ref===disabled)?.attention.includes('Payment follow-up due'),false);
  assert.equal(corporateRecord(owner,ref!).status,'pending_payment');
  assert.equal(corporateRecord(owner,ref!).reminderFiled,scheduled.reminder+10000);
  assert.equal(corporateRecord(owner,paid).paymentStatus,'payment-received');
  assert.equal(list().length,1);
  t.mock.timers.enable({apis:['Date'],now:scheduled.deadline-1});
  assert.equal(corporateRecord(owner,ref!).paymentStatus,'awaiting-payment-follow-up');
  t.mock.timers.tick(1);
  const due=corporateRecord(owner,ref!);
  assert.equal(due.paymentStatus,'payment-follow-up-due');
  assert.equal(due.status,'pending_payment');
  assert.equal(due.recovery,null);
  assert.deepEqual(due.state.seating,seating);
  receive(ref!,total);
  const settled=corporateRecord(owner,ref!);
  assert.equal(settled.status,'confirmed');
  assert.equal(settled.tickets.length,5);
  assert.equal(settled.paymentStatus,'payment-received');
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='corporate.payment_deadline.expired' AND target=?").get(ref!)?.n,0);
});

test('staff Paid + COMP allocation charges the paid seats alone and binds the reviewed quantities to the original agreement',()=>{
  const show=77;
  const current=operationalDesk(owner.user).configurations.find(c=>c.venue==='cape-town')!.corporate;
  saveOperationalSettings(owner,{action:'corporate-reminder',revision:current.revision,venue:'cape-town',enabled:true,
    durationDays:4,reminderDaysBefore:2});
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-09-01','19:30','active',0,?,'{}','{}')").run(show,
    JSON.stringify({enabled:true,zonePrices:{'golden-circle':1400,'middle-ring':1100}}));
  const initial=direct(show);
  const allocations=[{zoneId:'golden-circle',paidPax:1,complimentaryPax:1,complimentaryCategory:'media'},
    {zoneId:'middle-ring',paidPax:2,complimentaryPax:1,complimentaryCategory:'tradex'}];
  const preview={show,action:'review-allocation',version:initial.version,guests:5,allocations,extras:[]};
  assert.throws(()=>reviewAllocation(other,preview),{status:403});
  for(const patch of [{guests:6},{allocations:[allocations[0],allocations[0]]},{allocations:allocations.map(a=>({...a,complimentaryCategory:'fake'}))},
    {allocations:allocations.map(a=>({...a,paidPax:0,complimentaryPax:a.paidPax+1}))},
    {allocations:allocations.map(a=>({...a,paidPax:1.5}))},{ticket:1}])assert.throws(()=>reviewAllocation(owner,{...preview,...patch}));
  const quote=reviewAllocation(owner,preview);
  assert.equal(quote.ticket,360000);
  const save={...initial,allocations,allocationProof:quote.proof,discount:0,extras:[],total:quote.total,ticket:quote.ticket,gratuity:quote.gratuity};
  for(const patch of [{total:1},{allocationProof:'invented'},{discount:100},{seating:[{zoneId:'golden-circle',pax:5}]},
    {allocations:allocations.map(a=>({...a,complimentaryCategory:'standard'}))}])assert.throws(()=>changeCorporate(owner,{...save,...patch}));
  const {ref}=changeCorporate(owner,save);
  assert.ok(ref);
  assert.equal(changeCorporate(owner,save).replay,true);
  const first=corporateRecord(owner,ref);
  assert.equal(first.tables.length,0);
  assert.equal(first.tickets.length,0);
  assert.deepEqual(first.state.distribution?.allocations,allocations);
  assert.equal(first.balance,quote.total);
  assert.equal(first.state.gratuity,quote.gratuity);
  const saved=store.prepare('SELECT details FROM bookings WHERE ref=?').get(ref)!;
  assert.equal(JSON.parse(String(saved.details)).bookingOrigin,'admin_staff');
  assert.equal(first.followup,null);
  assert.equal(first.canReseat,false);
  const mixedEditor=lock(ref);
  assert.throws(()=>changeCorporate(owner,mixedEditor.update('zone-entitlements-updated',{seating:[...seating].reverse()})),denied);
  mixedEditor.release();
  assert.ok(store.prepare(`SELECT 1 FROM corporate_contracts c JOIN auth_accounts a
    ON a.id=json_extract(c.origin,'$.creator') AND a.version=json_extract(c.origin,'$.creatorVersion')
    WHERE c.booking=?`).get(first.id));
  dispatchScheduled(Date.now()+3*86400000);
  assert.equal(store.prepare("SELECT count(*) n FROM staff_operational_notices WHERE topic='corporate-payment-reminder' AND event=?").get(ref)?.n,0);
  assert.equal(verifyCorporateBooking(first.id).ticketCount,5);
  receive(ref,quote.total);
  const complete=corporateRecord(owner,ref);
  assert.equal(complete.tickets.length,5);
  assert.equal(complete.balance,0);
  assert.equal(complete.paid,quote.total);
  assert.deepEqual(complete.state.distribution,first.state.distribution);
  store.prepare("UPDATE bookings SET details=json_remove(details,'$.guestAllocations') WHERE ref=?").run(ref);
  assert.throws(()=>verifyCorporateBooking(first.id),{status:409});
  store.prepare('UPDATE bookings SET details=? WHERE ref=?').run(saved.details,ref);
});

function historicalSeed(show:number){
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-10-01','19:30','active',0,'{}','{}','{}')").run(show);
  return changeCorporate(owner,direct(show)).ref!;
}

test('only proven historical Corporate expiry can receive a late EFT, never a manual cancellation or untrusted field',()=>{
  const seed=historicalSeed(110);
  assert.throws(()=>changeCorporate(owner,{...direct(110),corporatePaymentExpiredAt:'2026-09-29T10:00:00.000Z'}));
  assert.throws(()=>changeCorporate(owner,{...direct(110),action:'history'}));
  const active=corporateRecord(owner,seed);
  const first=lock(seed);
  assert.throws(()=>changeCorporate(owner,first.update('reinstate',{})),denied);
  first.release();
  const missing=historicalAgreement(store,seed,{audit:false}),failed=historicalAgreement(store,seed,{outcome:'failed'});
  const manual=historicalAgreement(store,seed);
  store.prepare("INSERT INTO events(actor,action,target,data) VALUES('staff','booking.cancel',?,'{}')").run(manual.ref);
  const archived=historicalAgreement(store,seed);
  store.prepare('UPDATE bookings SET archived=1 WHERE id=?').run(archived.id);
  const imported=historicalAgreement(store,seed);
  store.prepare('UPDATE bookings SET imported=1 WHERE id=?').run(imported.id);
  const refunded=historicalAgreement(store,seed);
  store.prepare("UPDATE bookings SET payment='refunded' WHERE id=?").run(refunded.id);
  const modified=historicalAgreement(store,seed);
  store.prepare('UPDATE bookings SET total=total+1,balance=balance+1 WHERE id=?').run(modified.id);
  store.prepare("UPDATE bookings SET status='cancelled',details=json_set(details,'$.corporatePaymentExpiredAt',?) WHERE id=?").run(failed.expiredAt,active.id);
  for(const {ref,id} of [missing,failed,manual,archived,imported,refunded,modified,active]){
    assert.throws(()=>paymentRecord(owner.user,ref));
    assert.throws(()=>corporateRecord(owner,ref));
    assert.throws(()=>verifyCorporateBooking(id));
    assert.equal(store.prepare('SELECT count(*) n FROM receipts WHERE booking_id=?').get(id)?.n,0);
  }
});

test('late Corporate EFT preserves cancellation until separate role-scoped locked reinstatement with full receipt evidence, no auto seating',()=>{
  const seed=historicalSeed(111);
  const {id,ref}=historicalAgreement(store,seed);
  const current=()=>corporateRecord(staff,ref);
  const start=current();
  assert.equal(start.active,false);
  assert.equal(start.recovery?.code,'PAYMENT_REQUIRED');
  assert.throws(()=>corporateRecord(other,ref));
  assert.throws(()=>collectionRecord(staff.user,ref),{status:403});
  const payment=paymentRecord(owner.user,ref);
  const first={ref,version:payment.version,request:randomUUID(),confirmed:true,received:todaySA(),
    note:'Fictional bank statement checked',bank:'Fictional '+randomUUID(),amount:'100.01'};
  assert.throws(()=>recordEft(staff,first),{status:403});
  assert.throws(()=>recordEft(owner,{...first,confirmed:false}));
  assert.throws(()=>recordEft(owner,{...first,note:''}));
  assert.throws(()=>recordEft(owner,{...first,amount:'2000'}),denied);
  const collected=recordEft(owner,first);
  assert.equal(recordEft(owner,first).receipt,collected.receipt);
  assert.throws(()=>recordEft(owner,{...first,request:randomUUID()}),denied);
  const after=current();
  assert.equal(after.payment,'deposit_paid');
  assert.equal(after.status,'cancelled');
  assert.equal(after.recovery?.code,'PAYMENT_REQUIRED');
  assert.equal(after.tickets.length,0);
  const edit=lock(ref,staff);
  assert.throws(()=>changeCorporate(staff,edit.update('reinstate',{})),denied);
  const partial=edit.update('reinstate',{});
  receive(ref,total-10001);
  assert.throws(()=>changeCorporate(staff,partial),denied);
  const settled=current();
  assert.equal(settled.status,'cancelled');
  assert.equal(settled.recovery?.code,'READY');
  assert.equal(settled.tickets.length,0);
  assert.equal(settled.paid,total);
  assert.equal(paymentRecord(owner.user,ref).eligible,false);
  const bank=()=>readPayments([{id:String(id),amountPaid:total/100}]);
  const receipts=bank();
  assert.deepEqual(receipts.map(row=>row.amount),[100.01,(total-10001)/100]);
  assert.throws(()=>processAdmission(owner,{action:'inspect',show:111,entry:ref}));
  assert.throws(()=>corporateBrief(staff,ref));
  assert.throws(()=>verifyCorporateBooking(id));
  const request=edit.update('reinstate',{});
  assert.throws(()=>changeCorporate(owner,request));
  assert.throws(()=>changeCorporate(other,request));
  assert.throws(()=>changeCorporate(staff,{...request,paid:total}));
  assert.throws(()=>changeCorporate(staff,{...request,editor:randomUUID()}));
  store.prepare('UPDATE receipts SET amount=amount+1 WHERE id=?').run(collected.receipt);
  assert.throws(()=>changeCorporate(staff,request),denied);
  store.prepare('UPDATE receipts SET amount=amount-1 WHERE id=?').run(collected.receipt);
  store.exec(`CREATE TRIGGER interrupt_restoration BEFORE INSERT ON tickets WHEN NEW.booking_id=${id}
      BEGIN SELECT RAISE(ABORT,'restore interrupted'); END`);
  assert.throws(()=>changeCorporate(staff,request),/restore interrupted/);
  store.exec('DROP TRIGGER interrupt_restoration');
  assert.equal(current().status,'cancelled');
  assert.equal(current().tickets.length,0);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='corporate.booking.reinstated'").get(ref)?.n,0);
  assert.deepEqual(changeCorporate(staff,request),{ref,replay:false});
  edit.release();
  assert.deepEqual(changeCorporate(staff,request),{ref,replay:true});
  assert.throws(()=>changeCorporate(other,request));
  assert.throws(()=>changeCorporate(staff,{...request,request:randomUUID()}));
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='corporate.booking.reinstated'").get(ref)?.n,1);
  const live=current();
  assert.equal(live.recovery,null);
  assert.equal(live.status,'confirmed');
  assert.equal(live.tables.length,0);
  assert.equal(live.tickets.length,5);
  assert.deepEqual(live.state,start.state);
  assert.deepEqual(bank(),receipts);
  assert.equal(recordEft(owner,first).replay,true);
  const ticket=live.tickets[0].id,entry=corporateCode(staff,ref,ticket);
  const inspection=processAdmission(staff,{action:'inspect',show:111,entry});
  const input={action:'admit',show:111,entry,version:inspection.record.version,request:randomUUID(),selection:ticket};
  assert.equal(processAdmission(staff,input).admitted,1);
  assert.throws(()=>processAdmission(staff,{...input,request:randomUUID()}));
});


test('reinstatement rechecks every zone, honours only evidenced temporary capacity and leaves active tables untouched',()=>{
  const show=112,seed=historicalSeed(show);
  const {ref,id}=historicalAgreement(store,seed);
  receive(ref,total);
  const current=()=>corporateRecord(owner,ref);
  const [gold,middle]=current().recovery!.seats;
  assert.equal(gold.zoneId,'golden-circle');
  assert.equal(middle.zoneId,'middle-ring');
  assert.ok(middle.available>3);
  const editor=lock(ref);
  const ready=editor.update('reinstate',{});
  const count=middle.available-2;
  store.prepare(`INSERT INTO bookings
    (ref,show_id,customer_id,source,guests,status,payment,zone,entitlements,total,paid,balance)
    SELECT 'ZNG-CAP112',show_id,customer_id,source,?,'pending_payment',payment,zone,?,total,paid,balance FROM bookings WHERE ref=?`)
    .run(count,JSON.stringify([{zoneId:'middle-ring',pax:count}]),seed);
  assert.throws(()=>changeCorporate(owner,ready),denied);
  assert.equal(current().recovery?.code,'CAPACITY_BLOCKED');
  assert.equal(current().recovery?.seats[1].deficit,1);
  const tryNow=()=>changeCorporate(owner,editor.update('reinstate',{}));
  assert.throws(tryNow,denied);
  const addUnit=store.prepare(`INSERT INTO tables
    (show_id,code,zone,capacity,status,booking_id,physical,configured,override,scope)
    VALUES(? ,?,'middle-ring',?, ?,?,0,?,1,'operational')`);
  addUnit.run(show,'A+B',10,'available',null,1);
  addUnit.run(show,'D',10,'disabled',null,1);
  addUnit.run(show,'E',10,'available',null,0);
  assert.equal(current().recovery?.code,'CAPACITY_BLOCKED');
  const unit=Number(addUnit.run(show,'TEMP',1,'available',null,1).lastInsertRowid);
  assert.equal(current().recovery?.code,'READY');
  assert.equal(current().recovery?.seats[1].available,3);
  assert.equal(corporateCreate(owner,show).show.sections.find(z=>z.zone==='middle-ring')?.remaining,2);
  const free=editor.update('reinstate',{});
  store.prepare("UPDATE tables SET status='booked',booking_id=? WHERE id=?").run(id,unit);
  assert.equal(current().recovery?.code,'NOT_ELIGIBLE');
  assert.throws(()=>changeCorporate(owner,free),denied);
  assert.throws(tryNow,denied);
  assert.equal(store.prepare('SELECT booking_id FROM tables WHERE id=?').get(unit)?.booking_id,id);
  store.prepare("UPDATE tables SET status='available',booking_id=NULL WHERE id=?").run(unit);
  store.prepare('UPDATE shows SET buyout=1 WHERE id=?').run(show);
  assert.equal(current().recovery?.code,'NOT_ELIGIBLE');
  assert.throws(tryNow,denied);
  store.prepare('UPDATE shows SET buyout=0 WHERE id=?').run(show);
  assert.equal(tryNow().ref,ref);
  editor.release();
  assert.equal(current().tables.length,0);
  assert.equal(current().tickets.length,5);
  assert.equal(store.prepare('SELECT booking_id FROM tables WHERE id=?').get(unit)?.booking_id,null);
  assert.equal(corporateCreate(owner,show).show.sections.find(z=>z.zone==='middle-ring')?.remaining,0);
});


test('a complete prior set retains individual ticket identities, while missing or refunded tickets prevent recovery',()=>{
  const show=113;
  const {id,ref}=historicalAgreement(store,historicalSeed(show));
  receive(ref,total);
  // Reproduce an already-issued individual set on the in-memory history fixture.
  // Use the original issuance service so the final admission check must open
  // each actual saved QR. No earlier guest or booking lends its identity.
  const codes=()=>store.prepare(`SELECT t.id,a.digest FROM tickets t JOIN admission_tickets a ON a.ticket=t.id
    WHERE t.booking_id=? ORDER BY t.id`).all(id);
  const prior=atomic(()=>{
    requireTicketStorage();
    store.prepare("UPDATE bookings SET status='confirmed' WHERE id=?").run(id);
    for(let i=0;i<5;i++){
      const t=Number(store.prepare("INSERT INTO tickets(booking_id,status) VALUES(?,'valid')").run(id).lastInsertRowid);
      store.prepare("INSERT INTO guest_ticket_names(id,name) VALUES(?,?)").run(t,'Fictional guest '+i);
      issueAdmissionTicket(t,show);
    }
    store.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(id);
    store.prepare("UPDATE tickets SET status='cancelled' WHERE booking_id=?").run(id);
    return codes();
  });
  const editor=lock(ref);
  const update=()=>changeCorporate(owner,editor.update('reinstate',{}));
  for(const status of ['refunded','void','checked_in','valid']){
    store.prepare("UPDATE tickets SET status=? WHERE id=?").run(status,prior[0].id);
    assert.equal(corporateRecord(owner,ref).recovery?.code,'NOT_ELIGIBLE');
    assert.throws(update,denied);
  }
  store.prepare("UPDATE tickets SET status='cancelled' WHERE id=?").run(prior[0].id);
  store.prepare('DELETE FROM guest_ticket_names WHERE id=?').run(prior[0].id);
  assert.throws(update,denied);
  store.prepare('INSERT INTO guest_ticket_names(id,name) VALUES(?,?)').run(prior[0].id,'Fictional guest 0');
  update();
  editor.release();
  assert.equal(corporateRecord(owner,ref).tickets.length,5);
  assert.deepEqual(codes(),prior);
  const inspection=processAdmission(owner,{action:'inspect',entry:corporateCode(owner,ref,Number(prior[0].id)),show});
  assert.equal(inspection.record.matched,prior[0].id);
});

const componentDocument={
  sourceDocument:'Fictional event budget.txt',sourceSha256:createHash('sha256').update('Fictional private event budget').digest('hex'),
  packageName:'Fictional private dinner',originalBase:540000,discount:40000,vat:75000,gratuity:67500,
  addons:[
    {id:'custom-dinner',name:'Kosher charge',description:'Catering allowance',amount:4230.73},
    {id:'custom-delivery',name:'Equipment delivery',description:'Quoted delivery',amount:101.52},
  ],
  requirements:{strictlyHalaal:0,kosher:0,sourceQuantity:'4+1',allocationUnconfirmed:true},
};
const componentTotal=64683225;

test('active Buyouts and documented reconciliation preserve original agreement, table plan, invoice and service distinctions',()=>{
  const seed=historicalSeed(114);
  const {ref}=changeCorporate(owner,buyout(114));
  assert.ok(ref);
  const edit=lock(ref);
  changeCorporate(owner,edit.update('allocation',{seating}));
  changeCorporate(owner,edit.update('entitlement',{count:3}));
  edit.release();
  const original=corporateRecord(owner,ref);
  assert.equal(original.canReconcile,true);
  assert.equal(corporateRecord(staff,ref).canReconcile,false);
  assert.equal(activeBuyouts(staff).find(b=>b.ref===ref)?.review,1);
  assert.ok(!activeBuyouts(other).some(b=>b.ref===ref));
  assert.throws(()=>activeBuyouts(buyer));
  const finance=who('finance-manager');
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')")
    .run(finance.user.id,finance.user.name,finance.user.role);
  changeStaff(owner,{target:finance.user.id,version:1,revision:0,role:'box-office-manager',venues:['cape-town']});
  const entry=lock(ref,finance);
  const change=entry.update('components',{components:componentDocument,total:componentTotal});
  const previousPayment=paymentRecord(owner.user,ref).version;
  for(const access of [other,manager,staff])assert.throws(()=>changeCorporate(access,change));
  assert.throws(()=>changeCorporate(finance,{...change,paid:1}));
  assert.throws(()=>changeCorporate(finance,{...change,version:'stale'}),denied);
  assert.throws(()=>changeCorporate(finance,{...change,total:componentTotal-1}));
  assert.throws(()=>changeCorporate(finance,{...change,editor:randomUUID()}),denied);
  const {requirements,addons}=componentDocument;
  for(const patch of [
    {requirements:{...requirements,kosher:3}},{requirements:{...requirements,sourceQuantity:''}},
    {requirements:{...requirements,strictlyHalaal:22,allocationUnconfirmed:false}},
    {sourceDocument:''},{sourceSha256:'incorrect'},{sourceSha256:[]},{originalBase:540000.001},
    {discount:40001},{vat:81000},{gratuity:62500},{addons:null},
    {addons:[{...addons[0],name:'Kosher'},addons[1]]},{addons:[{...addons[0],id:'dietary-kosher'},addons[1]]},
    {addons:[{...addons[0],id:addons[1].id},addons[1]]},{addons:[null,addons[1]]},
  ])assert.throws(()=>changeCorporate(finance,{...change,components:{...componentDocument,...patch}}),{status:400});
  store.exec(`CREATE TRIGGER interrupt_reconciliation BEFORE INSERT ON corporate_actions WHEN NEW.action='components'
      BEGIN SELECT RAISE(ABORT,'reconciliation interrupted'); END`);
  assert.throws(()=>changeCorporate(finance,change),/reconciliation interrupted/);
  store.exec('DROP TRIGGER interrupt_reconciliation');
  assert.deepEqual(corporateRecord(owner,ref).state,original.state);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='corporate.buyout.component-reconciliation'").get(ref)?.n,0);
  assert.deepEqual(changeCorporate(finance,change),{ref,replay:false});
  entry.release();
  assert.deepEqual(changeCorporate(finance,change),{ref,replay:true});
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='corporate.buyout.component-reconciliation'").get(ref)?.n,1);
  const saved=corporateRecord(owner,ref);
  assert.equal(saved.agreement?.sourceSha256,componentDocument.sourceSha256);
  assert.equal(corporateRecord(staff,ref).agreement,null);
  assert.equal(saved.paid,0);
  assert.equal(saved.balance,componentTotal);
  assert.equal(saved.canReconcile,false);
  assert.equal(saved.state.buyout?.base,50000000);
  assert.equal(saved.state.buyout?.agreed,original.state.buyout?.agreed);
  assert.deepEqual(saved.state.buyout?.package,original.state.buyout?.package);
  assert.deepEqual(saved.state.seating,original.state.seating);
  assert.deepEqual(saved.state.operations,original.state.operations);
  assert.deepEqual(saved.review,[{ref:seed,guests:5}]);
  assert.equal(saved.tickets.length,0);
  assert.equal(activeBuyouts(staff).find(b=>b.ref===ref)?.name,componentDocument.packageName);
  const brief=corporateBrief(staff,ref).snapshot;
  assert.deepEqual([brief.packageName,brief.packageBaseAmount,brief.vatAmount,brief.totalAmount],
    [componentDocument.packageName,500000,75000,646832.25]);
  assert.match(brief.dietaryRequirements.join(' '),/allocation unconfirmed.*supplier orders not created or confirmed/);
  assert.equal(brief.barTabAmount,0);
  assert.equal(brief.ticketGratuityAmount,0);
  assert.equal(brief.chargedGratuityAmount,67500);
  const invoice=accountsDesk(owner,{booking:ref}).source!;
  assert.equal(invoice.totalCents,componentTotal);
  assert.deepEqual(invoice.lines.map(line=>line.totalCents),[62100000,-4600000,423073,10152,6750000]);
  assert.equal(invoice.category,'buyouts');
  assert.throws(()=>recordEft(owner,{ref,version:previousPayment,received:todaySA(),note:'Fictional evidence',confirmed:true,
    request:randomUUID(),bank:'Fictional '+randomUUID(),amount:'710000.01'}),denied);
  const again=lock(ref);
  assert.throws(()=>changeCorporate(owner,again.update('components',{components:componentDocument,total:componentTotal})),denied);
  again.release();
  receive(ref,componentTotal);
  const after=corporateRecord(owner,ref);
  assert.equal(after.tickets.length,3);
  assert.equal(after.balance,0);
  assert.equal(corporateBrief(staff,ref).snapshot.ticketGratuityAmount,67500);
  assert.ok(!heldDietary(owner.user).some(alert=>alert.event===after.id+':booking-confirmed'));
  assert.equal(accountsDesk(owner,{booking:ref}).source?.outstanding,0);
  const day=todaySA();
  const report=financialReport(owner,{from:day,to:day,search:ref}).report;
  assert.equal(report.reconciliation.warning,false);
  assert.equal(report.sales.bookings,1);
  assert.equal(ticketSales(owner,{from:day,to:day,bookingType:'buyout'}).report.rows.find(r=>r.bookingReference===ref)?.ticketEntitlements,3);
  const details=store.prepare('SELECT details FROM bookings WHERE id=?').get(after.id)!.details;
  store.prepare("UPDATE bookings SET details=json_set(details,'$.buyoutComponentAgreement.discount',1) WHERE id=?").run(after.id);
  assert.throws(()=>verifyCorporateBooking(after.id),denied);
  assert.throws(()=>accountsDesk(owner,{booking:ref}),denied);
  store.prepare('UPDATE bookings SET details=? WHERE id=?').run(details,after.id);
});

test('a competing EFT or issued document prevents Buyout reconciliation and no unrelated payment is ever rewritten',()=>{
  historicalSeed(115);
  const ref=changeCorporate(owner,buyout(115)).ref!;
  const edit=lock(ref);
  const command=()=>edit.update('components',{components:componentDocument,total:componentTotal});
  const first=command();
  store.exec('CREATE TABLE xero_documents(source_booking_id INTEGER,source_booking_reference TEXT)');
  store.prepare('INSERT INTO xero_documents VALUES(NULL,?)').run(ref);
  assert.equal(corporateRecord(owner,ref).canReconcile,false);
  assert.throws(()=>changeCorporate(owner,first),denied);
  store.exec('DROP TABLE xero_documents');
  receive(ref,10000);
  assert.throws(()=>changeCorporate(owner,first),denied);
  assert.throws(()=>changeCorporate(owner,command()),denied);
  const kept=corporateRecord(owner,ref);
  assert.equal(kept.agreement,null);
  assert.equal(kept.paid,10000);
  assert.equal(kept.balance,70990001);
  assert.equal(paymentRecord(owner.user,ref).receipts.length,1);
  edit.release();
});

test('the Corporate agreement stays with its original company when a manager links a new customer and later unlinks that contact',()=>{
  store.exec("INSERT INTO shows VALUES(1900,'cape-town','2099-11-29','19:30','active',0,'{}','{}','{}')");
  const {ref}=changeCorporate(owner,direct(1900));
  const initial=store.prepare('SELECT * FROM bookings WHERE ref=?').get(ref)!;
  const firmId=JSON.parse(String(initial.details)).companyId;
  const second=changeCustomer(owner,{...base,tab:'companies',request:randomUUID(),values:{...blank(companyFields),legalName:'Other Fictional Studio'}});
  const contact=changeCustomer(owner,{...base,tab:'customers',request:randomUUID(),
    values:{...blank(personFields),name:'Replacement Contact',email:'replacement@example.invalid',mobile:'+27824445678'}});
  const association={tab:'customers',id:contact.id,companyRevision:1,company:second.id};
  changeCustomer(owner,{...association,action:'link',request:randomUUID(),revision:1});
  const editor=randomUUID();
  const identity={ref,editor,lockId:changeBookingLock(owner,{action:'acquire',ref,editor}).lock!.id};
  const {revision,matches}=reassignCustomer(owner,{...identity,action:'search',query:'Replacement Contact'}) as CustomerChoices;
  reassignCustomer(owner,{...identity,action:'save',request:randomUUID(),revision,customer:contact.id,
    stamp:matches.find(m=>m.id===contact.id)!.stamp,reason:'Replace contact only'});
  const companyHas=(id:number)=>customerDetail(owner.user,'companies',id).history.some(row=>row.ref===ref);
  assert.ok(companyHas(firmId));
  assert.equal(companyHas(second.id),false);
  assert.ok(customerDetail(owner.user,'customers',contact.id).history.some(row=>row.ref===ref));
  changeCustomer(owner,{...association,action:'unlink',request:randomUUID(),revision:2});
  assert.ok(companyHas(firmId));
  assert.equal(companyHas(second.id),false);
  assert.deepEqual(store.prepare('SELECT * FROM bookings WHERE ref=?').get(ref),initial);
  assert.equal(corporateRecord(owner,ref).company,JSON.parse(String(initial.details)).companyName);
});

const splitAction='zone-entitlements-updated';
const nextSplit=[{zoneId:'middle-ring',pax:4},{zoneId:'golden-circle',pax:1}];
test('a scoped Box Office editor can reseat a confirmed Corporate party without changing the financial agreement or admission identities',()=>{
  const show=2001,ref=historicalSeed(show);
  receive(ref,total);
  const record=()=>corporateRecord(staff,ref),current=record();
  assert.ok(current.canReseat&&!current.show.plan&&!current.show.prices);
  const {id}=current,ticketId=current.tickets[0].id;
  const financials=()=>[
    store.prepare(`SELECT total,paid,balance,subtotal,discount,gratuity,addons,guests,payment,details FROM bookings WHERE id=?`).get(id),
    store.prepare('SELECT * FROM receipts WHERE booking_id=? ORDER BY id').all(id),
    store.prepare(`SELECT t.id,t.status,a.digest,a.show_id,n.name FROM tickets t JOIN admission_tickets a ON a.ticket=t.id
      JOIN guest_ticket_names n ON n.id=t.id WHERE t.booking_id=? ORDER BY t.id`).all(id),
    store.prepare('SELECT * FROM admissions WHERE booking_id=? ORDER BY ticket').all(id),
  ];
  const entry=corporateCode(owner,ref,ticketId);
  const inspect=()=>processAdmission(staff,{action:'inspect',show,entry}).record;
  const old=inspect(),snapshot=financials(),edit=lock(ref,staff);
  const save=edit.update(splitAction,{seating:nextSplit});
  for(const patch of [{guests:5},{total:1},{lockId:undefined},{editor:randomUUID()},{action:'allocation'},
    {seating:[]},{seating:seating.slice(0,1)},{seating:[{zoneId:'golden-circle',pax:6}]},
    {seating:[{zoneId:'golden-circle',pax:2},{zoneId:'golden-circle',pax:3}]},
    {seating:[{zoneId:'invalid',pax:5}]}])assert.throws(()=>changeCorporate(staff,{...save,...patch}));
  assert.throws(()=>changeCorporate(other,save));
  assert.throws(()=>changeCorporate(buyer,save),{status:403});
  assert.throws(()=>changeCorporate({...staff,checkFresh(){throw Error('reauthenticate')}},save),/reauthenticate/);
  const auditCount=()=>store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.corporate-zone-entitlements-updated'").get(ref)?.n;
  changeCorporate(staff,edit.update(splitAction,{seating}));
  assert.equal(auditCount(),0);
  assert.equal(record().version,current.version);
  store.exec("CREATE TRIGGER stop_split BEFORE INSERT ON events WHEN NEW.action='booking.corporate-zone-entitlements-updated' BEGIN SELECT RAISE(ABORT,'split interrupted'); END");
  assert.throws(()=>changeCorporate(staff,save),/split interrupted/);
  store.exec('DROP TRIGGER stop_split');
  assert.deepEqual(record(),current);
  assert.deepEqual(changeCorporate(staff,save),{ref,replay:false});
  assert.equal(auditCount(),1);
  assert.deepEqual(record().state.seating,nextSplit);
  assert.equal(corporateBrief(staff,ref).snapshot.seating,'Middle Ring 4 / Golden Circle 1');
  const logged=store.prepare("SELECT actor,data FROM events WHERE target=? AND action='booking.corporate-zone-entitlements-updated'").get(ref)!;
  const data=JSON.parse(String(logged.data));
  assert.equal(logged.actor,'staff');
  assert.deepEqual(data.before.seating,seating);
  assert.deepEqual(data.after.seating,nextSplit);
  assert.equal(data.before.total,data.after.total);
  assert.deepEqual(financials(),snapshot);
  assert.equal(corporateCode(owner,ref,ticketId),entry);
  assert.equal(inspect().zone,'Middle Ring');
  assert.throws(()=>changeCorporate(staff,{...save,request:randomUUID()}),denied);
  edit.release();
  assert.deepEqual(changeCorporate(staff,save),{ref,replay:true});
  assert.equal(auditCount(),1);
  const admit={action:'admit',entry,show,version:old.version,selection:ticketId,request:randomUUID()};
  assert.throws(()=>processAdmission(staff,admit),denied);
  const version=processAdmission(staff,{action:'inspect',entry:ref,show}).record.version;
  assert.equal(processAdmission(staff,{...admit,entry:ref,selection:'remaining',version}).admitted,5);
  const checked=financials(),again=lock(ref,staff);
  assert.ok(!record().active&&record().canReseat);
  changeCorporate(staff,again.update(splitAction,{seating}));
  assert.deepEqual(financials(),checked);
  assert.equal(inspect().entered,5);
  assert.throws(()=>processAdmission(staff,{...admit,version:inspect().version,request:randomUUID()}),denied);
  again.release();
});

test('Corporate seating keeps an assigned zone intact, rejects an unproven claim and updates the remaining Floor plan',()=>{
  const show=2002,ref=historicalSeed(show);
  const table=Number(store.prepare(`INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override)
    VALUES(?,'401','golden-circle',6,'available',1,1,0)`).run(show).lastInsertRowid);
  const plan=()=>readFloor(manager.user,show);
  const first=plan(),party=first.parties.find(p=>p.ref===ref)!;
  manageFloor(manager.user,{key:randomUUID(),action:'zone-tables',show,revision:first.revision,party:party.id,
    version:party.contract!.version,zone:'golden-circle',sources:[],tables:[table]});
  const edit=lock(ref,staff);
  const act=(target:typeof seating)=>changeCorporate(staff,edit.update(splitAction,{seating:target}));
  const claims=()=>store.prepare('SELECT * FROM floor_contract_claims WHERE booking_id=?').all(party.id);
  const original=claims();
  assert.equal(original.length,1);
  assert.throws(()=>act(nextSplit),/assigned zone/);
  assert.throws(()=>act([{zoneId:'middle-ring',pax:5}]),/assigned zone/);
  const retained=[seating[0],{zoneId:'middle-ring',pax:1},{zoneId:'royal-booths',pax:2}];
  act(retained);
  assert.deepEqual(claims(),original);
  const result=plan().parties.find(p=>p.ref===ref)!;
  assert.deepEqual(result.contract?.zones.map(s=>({zoneId:s.zone,pax:s.guests})),retained);
  assert.equal(result.contract?.zones[0].tables[0],table);
  store.prepare("UPDATE tables SET code='402' WHERE id=?").run(table);
  assert.throws(()=>act(seating),denied);
  assert.deepEqual(corporateRecord(staff,ref).state.seating,retained);
  store.prepare("UPDATE tables SET code='401' WHERE id=?").run(table);
  edit.release();
});

test('Direct seating rechecks other claims and temporary capacity without opening those places for sale',()=>{
  const show=2003,ref=historicalSeed(show);
  const original=corporateRecord(owner,ref);
  const middle=original.show.sections.find(s=>s.zone==='middle-ring')!;
  const edit=lock(ref);
  const command=()=>edit.update(splitAction,{seating:nextSplit});
  const before=command();
  const count=middle.remaining-3;
  assert.ok(count>0);
  store.prepare(`INSERT INTO bookings
    (ref,show_id,customer_id,source,guests,status,payment,zone,entitlements,total,paid,balance)
    SELECT 'ZNG-CAP203',show_id,customer_id,source,?,'pending_payment',payment,'middle-ring',?,total,paid,balance FROM bookings WHERE ref=?`)
    .run(count,JSON.stringify([{zoneId:'middle-ring',pax:count}]),ref);
  assert.throws(()=>changeCorporate(owner,before),denied);
  assert.throws(()=>changeCorporate(owner,command()),/capacity/);
  const add=store.prepare(`INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override,scope)
    VALUES(?,?,'middle-ring',1,?,0,1,1,'operational')`);
  add.run(show,'A+B','available');
  add.run(show,'DIS','disabled');
  assert.throws(()=>changeCorporate(owner,command()),denied);
  const id=Number(add.run(show,'TEMP','available').lastInsertRowid);
  const planned=command();
  store.prepare("UPDATE tables SET status='disabled' WHERE id=?").run(id);
  assert.throws(()=>changeCorporate(owner,planned),denied);
  store.prepare("UPDATE tables SET status='available' WHERE id=?").run(id);
  const current=corporateRecord(owner,ref);
  assert.equal(current.show.allocationSections.find(s=>s.zone==='middle-ring')?.remaining,4);
  assert.equal(current.show.sections.find(s=>s.zone==='middle-ring')?.remaining,3);
  changeCorporate(owner,command());
  assert.equal(corporateCreate(owner,show).show.sections.find(s=>s.zone==='middle-ring')?.remaining,0);
  assert.deepEqual(corporateRecord(owner,ref).state.seating,nextSplit);
  assert.equal(store.prepare('SELECT booking_id FROM tables WHERE id=?').get(id)?.booking_id,null);
  edit.release();
});

test('a disabled zone can be retained or released on Direct but cannot be added again',()=>{
  const show=2004,ref=historicalSeed(show),edit=lock(ref,staff);
  const before=store.prepare('SELECT settings FROM environment').get()!;
  const config=JSON.parse(String(before.settings));
  config.zonePricing['middle-ring'].enabled=false;
  const apply=(target:typeof seating)=>changeCorporate(staff,edit.update(splitAction,{seating:target}));
  try{
    store.prepare('UPDATE environment SET settings=?').run(JSON.stringify(config));
    const record=corporateRecord(staff,ref);
    assert.ok(record.show.allocationSections.some(s=>s.zone==='middle-ring'));
    assert.ok(!record.show.sections.some(s=>s.zone==='middle-ring'));
    apply([...seating].reverse());
    apply([{zoneId:'golden-circle',pax:5}]);
    assert.ok(!corporateRecord(staff,ref).show.allocationSections.some(s=>s.zone==='middle-ring'));
    assert.throws(()=>apply(seating),denied);
    assert.deepEqual(corporateRecord(staff,ref).state.seating,[{zoneId:'golden-circle',pax:5}]);
  }finally{
    store.prepare('UPDATE environment SET settings=?').run(before.settings);
    edit.release();
  }
});
