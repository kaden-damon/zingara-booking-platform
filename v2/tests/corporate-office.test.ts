import {dailyManifest} from '../lib/manifest';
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
import {TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {createEmptyCorporateBookingOperations} from '@/lib/corporateBookingOperations';
import {atomic,db} from '../lib/db';
import {dispatchScheduled} from '../lib/communications';
import {dailyReviews,updateDaily} from '../lib/communications-daily';
import {operationalDesk,saveOperationalSettings} from '../lib/communications-operational';
import ExcelJS from 'exceljs';
import {financialReport,readPayments,successfulPayments} from '../lib/calendar-financial';
import {accountsDesk} from '../lib/accounts';
import {todaySA} from '../lib/access';
import {ticketSales} from '../lib/ticket-sales';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {reassignCustomer,type CustomerChoices} from '../lib/reassign-customer';
import {customerDetail,changeCustomer} from '../lib/customers';
import {personFields,companyFields} from '../lib/customer-fields';
import {activeBuyouts,corporateCreate,corporateRecord} from '../lib/corporate-desk';
import {CorporateDuplicate,changeCorporate,reviewAllocation} from '../lib/corporate-office';
import {changePromotion,promotionsDesk} from '../lib/promotions-settings';
import {lookup} from '../lib/register';
import {report,exportRows} from '../lib/reports';
import {decideLocalCheckout} from '../lib/checkout';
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
import {placeGuest,reserveGuest,reviewGuest} from '../lib/guest';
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
  assert.deepEqual(payments.map(p=>[p.method,p.amount,p.paymentType]),
    [['eft',1100,'deposit'],['eft',(total-110000)/100,'balance']]);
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
  assert.equal(corporateRecord(owner,ref).increase,null);
  assert.throws(()=>changeCorporate(owner,edit.update('increase',{count:23,reason:'Buyout package'})));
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

test('guest quotation must agree with the immutable corporate enquiry and the final conversion',async()=>{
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
  const editor=lock(booking);
  assert.equal(corporateRecord(owner,booking).increase,null);
  assert.throws(()=>changeCorporate(owner,editor.update('increase',{count:23,reason:'Quoted party'})));
  editor.release();
  const {bookingOperationalStaffIds}=await import('@/lib/bookingOperationalAuthority');
  const agent=who('quote-attendance');
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','local','unused','paired')")
    .run(agent.user.id,agent.user.name);
  changeStaff(owner,{target:agent.user.id,version:1,revision:0,role:'box-office-staff',venues:['cape-town']});
  store.prepare('INSERT INTO staff_profile_bindings VALUES(?,?,1,1,1)').run(agent.user.id,bookingOperationalStaffIds[8]);
  const quote=guestQuotes(buyer,ref)[0],prior=corporateRecord(agent,booking);
  const held=lock(booking,agent);
  assert.equal(prior.eligibleAttendance,true);
  const resize=held.update('attendance',{count:20,seating:[{zoneId:'golden-circle',pax:20}]});
  assert.throws(()=>changeCorporate(agent,{...resize,ticket:90000}));
  changeCorporate(agent,resize);
  held.release();
  const current=corporateRecord(agent,booking);
  assert.equal(current.state.guests,20);
  assert.equal(current.balance,150000);
  assert.deepEqual(current.state.extras,prior.state.extras);
  assert.deepEqual(current.quote,prior.quote);
  assert.deepEqual(guestQuotes(buyer,ref)[0],quote);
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


function duplicateNotice(input:Record<string,unknown>,existing:string){
  try{changeCorporate(owner,input)}catch(error){
    assert.ok(error instanceof CorporateDuplicate);
    assert.deepEqual(error.references,[existing]);
    return error;
  }
  assert.fail('Expected a duplicate review.');
}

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
  const attempt=direct(10);
  const duplicate=duplicateNotice(attempt,paid);
  const disabled=changeCorporate(owner,{...attempt,duplicateReview:duplicate.review}).ref!;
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
  assert.equal(first.increase,null);
  assert.throws(()=>changeCorporate(owner,mixedEditor.update('increase',{count:6,reason:'Original allocation'})));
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
  assert.ok(ref);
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
  assert.equal(inspect().zone,'Middle Ring + Golden Circle');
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

const extraReason='The organiser confirmed extra guests under the existing agreement.';
const oneZone=(pax:number)=>[{zoneId:'golden-circle',pax}];
function fixedAgreement(show:number,guests=5){
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-11-10','19:30','active',0,'{}','{}','{}')").run(show);
  return changeCorporate(owner,{...direct(show),guests,seating:oneZone(guests)}).ref!;
}
function fixedEvidence(id:number){
  return [
    store.prepare(`SELECT b.zone,b.total,b.subtotal,b.paid,b.balance,b.discount,b.gratuity,b.addons,b.payment,b.status,
      b.customer_id,b.source,c.origin FROM bookings b JOIN corporate_contracts c ON c.booking=b.id WHERE b.id=?`).get(id),
    store.prepare(`SELECT r.*,e.* FROM receipts r JOIN eft_evidence e ON e.receipt=r.id WHERE r.booking_id=? ORDER BY r.id`).all(id),
    store.prepare('SELECT * FROM corporate_actions WHERE booking=? AND revision=1').get(id),
  ];
}

test('fixed-total Direct increase preserves unpaid and partially settled obligations until the final evidenced receipt',()=>{
  const show=2101,ref=fixedAgreement(show);
  const reconcile=who('local-reconciliation');
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','local','unused','paired')")
    .run(reconcile.user.id,reconcile.user.name);
  const assign=(revision:number,role:string)=>changeStaff(owner,{target:reconcile.user.id,version:1,revision,role,venues:['cape-town']});
  assign(0,'box-office-manager');
  const current=()=>corporateRecord(reconcile,ref);
  const initial=current(),{id}=initial;
  assert.ok(initial.increase&&initial.increase.limit>=7);
  assert.equal(paymentRecord(owner.user,ref).eligible,true);
  const editor=lock(ref,reconcile);
  const first=editor.update('increase',{count:6,reason:extraReason});
  const unchanged=fixedEvidence(id);
  assert.deepEqual(changeCorporate(reconcile,first),{ref,replay:false});
  assert.deepEqual(current().state,{...initial.state,seating:oneZone(6),guests:6});
  assert.deepEqual(fixedEvidence(id),unchanged);
  assert.equal(current().tickets.length,0);
  const stale=editor.update('increase',{count:7,reason:extraReason});
  receive(ref,10001);
  assert.throws(()=>changeCorporate(reconcile,stale),denied);
  const partial=fixedEvidence(id);
  const request=editor.update('increase',{count:7,reason:extraReason});
  changeCorporate(reconcile,request);
  editor.release();
  assert.deepEqual(changeCorporate(reconcile,request),{ref,replay:true});
  assert.throws(()=>changeCorporate(reconcile,{...request,count:8}),denied);
  assert.deepEqual(fixedEvidence(id),partial);
  const pending=current();
  assert.deepEqual(pending.state,{...initial.state,seating:oneZone(7),guests:7});
  assert.deepEqual([pending.status,pending.payment,pending.paid,pending.balance,pending.tickets.length],
    ['pending_payment','deposit_paid',10001,total-10001,0]);
  assert.equal(verifyCorporateBooking(id).ticketCount,7);
  assert.throws(()=>processAdmission(owner,{action:'inspect',show,entry:ref}));
  const saved=store.prepare(`SELECT a.proof,a.actor,a.revision,e.data FROM corporate_actions a JOIN events e ON e.actor=a.actor
    AND e.action='booking.corporate-increase' AND e.target=? AND json_extract(e.data,'$.proof')=a.proof
    WHERE a.booking=? AND a.action='increase' ORDER BY a.revision`).all(ref,id);
  assert.equal(saved.length,2);
  for(const [i,row] of saved.entries()){
    const data=JSON.parse(String(row.data));
    assert.equal(row.actor,reconcile.user.id);
    assert.equal(row.revision,initial.revision+i+1);
    assert.equal(data.reason,extraReason);
    assert.deepEqual([data.before.guests,data.after.guests,data.before.total,data.after.total],[5+i,6+i,total,total]);
    assert.deepEqual(data.after.seating,oneZone(6+i));
  }
  assign(1,'box-office');
  assert.throws(()=>changeCorporate(reconcile,request),{status:403});
  receive(ref,total-10001);
  const paid=current();
  assert.deepEqual([paid.status,paid.payment,paid.balance,paid.tickets.length],['confirmed','fully_paid',0,7]);
  assert.deepEqual(readPayments([{id:String(id),amountPaid:total/100}]).map(r=>r.amount),[100.01,(total-10001)/100]);
  const brief=corporateBrief(owner,ref).snapshot;
  assert.deepEqual([brief.guestCount,brief.seating,brief.totalAmount,brief.amountPaid],[7,'Golden Circle 7',total/100,total/100]);
});

test('fixed-total Direct increase adds only the missing passes atomically and stops once any guest has entered',()=>{
  const show=2102,ref=fixedAgreement(show);
  receive(ref,total);
  const current=()=>corporateRecord(owner,ref),start=current(),{id}=start;
  const evidence=fixedEvidence(id);
  const codes=start.tickets.map(ticket=>corporateCode(owner,ref,ticket.id));
  assert.equal(codes.length,5);
  const inspect=(entry:string)=>processAdmission(staff,{action:'inspect',show,entry}).record;
  const old=inspect(codes[0]);
  const editor=lock(ref);
  const request=editor.update('increase',{count:7,reason:extraReason});
  store.exec(`CREATE TRIGGER stop_extra_pass BEFORE INSERT ON tickets WHEN NEW.booking_id=${id}
    AND (SELECT count(*) FROM tickets WHERE booking_id=NEW.booking_id)=6 BEGIN SELECT RAISE(ABORT,'pass interrupted'); END`);
  try{assert.throws(()=>changeCorporate(owner,request),/pass interrupted/)}
  finally{store.exec('DROP TRIGGER stop_extra_pass')}
  assert.deepEqual(current(),start);
  assert.equal(store.prepare('SELECT 1 FROM corporate_actions WHERE request=?').get(request.request),undefined);
  assert.equal(store.prepare("SELECT 1 FROM events WHERE action='booking.corporate-increase' AND target=?").get(ref),undefined);
  changeCorporate(owner,request);
  editor.release();
  assert.equal(changeCorporate(owner,request).replay,true);
  const result=current();
  assert.equal(result.tickets.length,7);
  assert.deepEqual(result.tickets.slice(0,5),start.tickets);
  const entries=result.tickets.map(ticket=>corporateCode(owner,ref,ticket.id));
  assert.equal(new Set(entries).size,7);
  assert.ok(codes.every((code,i)=>entries[i]===code));
  assert.deepEqual(fixedEvidence(id),evidence);
  assert.equal(verifyCorporateBooking(id).ticketCount,7);
  const admit={action:'admit',show,entry:codes[0],selection:start.tickets[0].id,version:old.version,request:randomUUID()};
  assert.throws(()=>processAdmission(staff,admit),denied);
  assert.equal(processAdmission(staff,{...admit,version:inspect(entries[0]).version}).admitted,1);
  assert.equal(current().increase,null);
  const afterEntry=lock(ref);
  assert.throws(()=>changeCorporate(owner,afterEntry.update('increase',{count:8,reason:extraReason})));
  afterEntry.release();
  assert.equal(inspect(entries[6]).entered,1);
  assert.equal(current().tickets.length,7);
});

test('fixed-total Direct increase requires a fresh authorised editor, positive reason and remaining current capacity',()=>{
  const show=2103,ref=fixedAgreement(show);
  assert.equal(corporateRecord(staff,ref).increase,null);
  const unprivileged=lock(ref,staff);
  assert.throws(()=>changeCorporate(staff,unprivileged.update('increase',{count:6,reason:extraReason})),{status:403});
  unprivileged.release();
  const editor=lock(ref),current=()=>corporateRecord(owner,ref),before=current();
  const request=editor.update('increase',{count:6,reason:extraReason});
  const limit=before.increase!.limit;
  for(const patch of [{count:5},{count:4},{count:6.1},{count:'6'},{count:limit+1},{reason:'   '},{reason:undefined},
    {editor:randomUUID()},{lockId:undefined},{paid:0},{total:total+1},{seating:oneZone(6)},{extras:[]},{limit:100000}])
    assert.throws(()=>changeCorporate(owner,{...request,...patch}));
  assert.throws(()=>changeCorporate(other,request));
  assert.throws(()=>changeCorporate(buyer,request),{status:403});
  let calls=0;
  assert.throws(()=>changeCorporate({...owner,checkFresh(){if(++calls===2)throw Error('session revoked')}},request),/session revoked/);
  assert.deepEqual(current(),before);
  for(const [status,date] of [['archived','2099-11-10'],['venue_closure','2099-11-10'],['active','2020-01-01']]){
    store.prepare('UPDATE shows SET status=?,date=? WHERE id=?').run(status,date,show);
    assert.equal(current().increase,null);
    assert.throws(()=>changeCorporate(owner,editor.update('increase',{count:6,reason:extraReason})),denied);
  }
  store.prepare("UPDATE shows SET status='active',date='2099-11-10' WHERE id=?").run(show);
  const competing=limit-6;
  store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,entitlements,total,paid,balance)
    SELECT 'ZNG-CAP213',show_id,customer_id,source,?,'pending_payment',payment,zone,?,total,paid,balance FROM bookings WHERE ref=?`)
    .run(competing,JSON.stringify(oneZone(competing)),ref);
  assert.throws(()=>changeCorporate(owner,request),denied);
  assert.equal(current().increase?.limit,6);
  assert.throws(()=>changeCorporate(owner,editor.update('increase',{count:7,reason:extraReason})),denied);
  changeCorporate(owner,editor.update('increase',{count:6,reason:extraReason}));
  assert.equal(current().increase,null);
  assert.equal(current().state.guests,6);
  editor.release();
});

test('fixed-total Direct increase respects internal capacity on closed public sales and the Special Event approval reason',()=>{
  const show=2108,ref=fixedAgreement(show),editor=lock(ref);
  let count=5;
  for(const status of ['inactive','sold_out','blackout','special_event']){
    store.prepare('UPDATE shows SET status=? WHERE id=?').run(status,show);
    const saved=corporateRecord(owner,ref);
    assert.ok(saved.increase);
    const request=editor.update('increase',{count:++count,reason:extraReason});
    if(status==='special_event'){
      assert.equal(saved.show.restricted,true);
      assert.throws(()=>changeCorporate(owner,{...request,reason:'x'}));
    }
    changeCorporate(owner,request);
    assert.equal(corporateRecord(owner,ref).state.guests,count);
    assert.equal(store.prepare('SELECT status FROM shows WHERE id=?').get(show)?.status,status);
  }
  editor.release();
});

test('fixed-total Direct increase retains the verified occupied set when it fits, otherwise releases all claims in the same transaction',()=>{
  const show=2104,ref=fixedAgreement(show),current=()=>corporateRecord(owner,ref);
  const unit=store.prepare(`INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override)
    VALUES(?,?,'golden-circle',3,'available',1,1,0)`);
  const tables=['501','502'].map(code=>Number(unit.run(show,code).lastInsertRowid));
  const plan=()=>readFloor(manager.user,show),first=plan(),party=first.parties.find(p=>p.ref===ref)!;
  manageFloor(manager.user,{key:randomUUID(),action:'zone-tables',show,revision:first.revision,party:party.id,
    version:party.contract!.version,zone:'golden-circle',sources:[],tables});
  const claims=()=>store.prepare('SELECT table_id,pax,revision FROM floor_contract_claims WHERE booking_id=? ORDER BY table_id').all(party.id);
  const original=claims(),held=current();
  assert.equal(original.length,2);
  assert.equal(held.increase?.fit?.maximum,6);
  const editor=lock(ref);
  const six=editor.update('increase',{count:6,reason:extraReason});
  store.prepare("UPDATE tables SET code='503' WHERE id=?").run(tables[0]);
  assert.throws(()=>changeCorporate(owner,six),denied);
  assert.deepEqual(claims(),original);
  store.prepare("UPDATE tables SET code='501' WHERE id=?").run(tables[0]);
  changeCorporate(owner,six);
  assert.deepEqual(current().tables,held.tables);
  const retained=plan(),then=claims();
  assert.deepEqual(then.map(row=>[row.table_id,row.pax,row.revision]),tables.map(id=>[id,6,retained.revision]));
  assert.deepEqual(retained.parties.find(p=>p.ref===ref)?.contract?.zones[0].tables,tables);
  const seven=editor.update('increase',{count:7,reason:extraReason});
  store.exec(`CREATE TRIGGER stop_release BEFORE UPDATE OF booking_id ON tables WHEN OLD.id=${tables[1]} AND NEW.booking_id IS NULL
    BEGIN SELECT RAISE(ABORT,'table release interrupted'); END`);
  try{assert.throws(()=>changeCorporate(owner,seven),/table release interrupted/)}
  finally{store.exec('DROP TRIGGER stop_release')}
  assert.deepEqual(claims(),then);
  assert.equal(plan().revision,retained.revision);
  assert.equal(current().state.guests,6);
  changeCorporate(owner,seven);
  assert.deepEqual(claims(),[]);
  assert.equal(current().tables.length,0);
  assert.equal(current().state.guests,7);
  const released=plan(),zone=released.parties.find(p=>p.ref===ref)?.contract?.zones[0];
  assert.equal(released.revision,retained.revision+1);
  assert.deepEqual(zone?.tables,[]);
  assert.equal(zone?.guests,7);
  assert.equal(store.prepare("SELECT count(*) n FROM tables WHERE show_id=? AND status='available' AND booking_id IS NULL").get(show)?.n,2);
  editor.release();
  assert.equal(changeCorporate(owner,seven).replay,true);
  assert.equal(plan().revision,released.revision);
});

test('fixed-total Direct increase excludes multiple zones and a reinstated historical single-zone agreement',()=>{
  const multi=historicalSeed(2105),seed=fixedAgreement(2106);
  const {ref}=historicalAgreement(store,seed);
  receive(ref,total);
  const recovery=lock(ref);
  changeCorporate(owner,recovery.update('reinstate',{}));
  recovery.release();
  assert.equal(corporateRecord(owner,ref).tickets.length,5);
  for(const target of [multi,ref]){
    const before=corporateRecord(owner,target),editor=lock(target);
    assert.equal(before.increase,null);
    assert.throws(()=>changeCorporate(owner,editor.update('increase',{count:6,reason:extraReason})),denied);
    assert.deepEqual(corporateRecord(owner,target),before);
    editor.release();
  }
});

function fillDirectPairs(show:number){
  const add=store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,imported)
    VALUES(?,?,?,'online',2,'pending_payment','pending_payment','middle-ring',100,0,100,1)`);
  for(let i=0;i<TWO_SEATER_BOOKING_LIMIT;i++)add.run('PAIR-'+show+'-'+i,show,person.id);
  assert.equal(corporateCreate(owner,show).show.pairLimit,true);
}

for(const [index,basis] of ['unpaid','invoice-outstanding','invoice-paid'].entries()){
  test('Corporate Direct '+basis+' protects the twenty-first pair across zones and records one authorised exception',()=>{
    const show=6501+index;
    store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-12-17','19:30','active',0,'{}','{}','{}')").run(show);
    const access=basis==='invoice-paid'?owner:staff;
    const terms={guests:2,extras:[],allocations:[{zoneId:'golden-circle',paidPax:2,complimentaryPax:0}]};
    const reason='Fictional pair authorised by Box Office';
    const request=()=>{
      const draft=direct(show);
      const prices=reviewAllocation(access,{action:'review-allocation',show,version:draft.version,...terms});
      const {ticket,gratuity,discount,total,proof}=prices;
      return {...draft,...terms,basis,seating:oneZone(2),ticket,gratuity,discount,total,allocationProof:proof,
        ...(basis==='invoice-paid'?{eft:{confirmed:true,amount:(total/100).toFixed(2),
          received:todaySA(),bank:'Fiction '+randomUUID(),note:'Checked fictional invoice'}}:{})};
    };
    const first=request();
    assert.throws(()=>changeCorporate(access,{...first,twoSeaterOverrideReason:reason}),{status:400});
    fillDirectPairs(show);
    assert.throws(()=>changeCorporate(access,first),denied);
    const current=request(),approved={...current,twoSeaterOverrideReason:'  '+reason+'  '};
    assert.equal(corporateCreate(manager,show).show.pairOverride,false);
    assert.throws(()=>changeCorporate(manager,approved),{status:403});
    assert.throws(()=>changeCorporate(other,approved),denied);
    assert.throws(()=>changeCorporate(access,current),{status:400});
    for(const twoSeaterOverrideReason of ['  ',' ab ','incorrect\nreason','x'.repeat(501),true])
      assert.throws(()=>changeCorporate(access,{...current,twoSeaterOverrideReason}),{status:400});
    assert.equal(store.prepare('SELECT count(*) n FROM bookings WHERE show_id=?').get(show)?.n,TWO_SEATER_BOOKING_LIMIT);
    const ref=changeCorporate(access,approved).ref!;
    assert.deepEqual(changeCorporate(access,approved),{ref,replay:true});
    assert.throws(()=>changeCorporate(access,{...approved,twoSeaterOverrideReason:'Another reason'}),denied);
    const reopened=corporateRecord(access,ref);
    assert.deepEqual([reopened.state.guests,reopened.state.basis,reopened.paid,reopened.tickets.length],
      [2,basis,basis==='invoice-paid'?approved.total:0,basis==='invoice-paid'?2:0]);
    const evidence=store.prepare(`SELECT actor,target,data FROM events WHERE action='booking.two-seater-limit-override'
      AND json_extract(data,'$.show')=?`).all(show);
    assert.equal(evidence.length,1);
    assert.deepEqual([evidence[0].actor,evidence[0].target,JSON.parse(String(evidence[0].data)).reason],[access.user.id,ref,reason]);
  });
}

test('Corporate Direct amendment cannot create another pair at the limit but can retain an existing pair',()=>{
  for(const [show,guests] of [[6504,3],[6505,2]]){
    const ref=fixedAgreement(show,guests),editor=lock(ref);
    fillDirectPairs(show);
    const before=corporateRecord(owner,ref);
    const edit=editor.update('amend',{guests:2,seating:oneZone(2),ticket:ticket+100,gratuity,discount,total:total+100,extras:[bar,meal]});
    assert.throws(()=>changeCorporate(owner,{...edit,twoSeaterOverrideReason:'Fictional override'}),{status:400});
    if(guests===3){
      assert.throws(()=>changeCorporate(owner,edit),denied);
      assert.deepEqual(corporateRecord(owner,ref).state,before.state);
    }else{
      assert.equal(changeCorporate(owner,edit).ref,ref);
      const updated=corporateRecord(owner,ref);
      assert.deepEqual([updated.state.guests,updated.state.total],[2,total+100]);
    }
    assert.equal(store.prepare("SELECT 1 FROM events WHERE action='booking.two-seater-limit-override' AND target=?").get(ref),undefined);
    editor.release();
  }
});

test('fixed-total Direct increase rechecks two-seater limits across zones and cannot override them through a reason',()=>{
  const show=2107,ref=fixedAgreement(show,1),editor=lock(ref);
  const pending=editor.update('increase',{count:2,reason:extraReason});
  assert.equal(corporateRecord(owner,ref).increase?.minimum,2);
  const add=store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,entitlements,total,paid,balance)
    SELECT ?,show_id,customer_id,source,2,'pending_payment',payment,'middle-ring','[]',total,paid,balance FROM bookings WHERE ref=?`);
  for(let i=0;i<TWO_SEATER_BOOKING_LIMIT;i++)add.run('ZNG-PAIR'+String(i).padStart(2,'0'),ref);
  assert.equal(corporateRecord(owner,ref).increase?.minimum,3);
  assert.throws(()=>changeCorporate(owner,pending),denied);
  assert.throws(()=>changeCorporate(owner,editor.update('increase',{count:2,reason:extraReason})),denied);
  changeCorporate(owner,editor.update('increase',{count:3,reason:extraReason}));
  assert.deepEqual(corporateRecord(owner,ref).state.seating,oneZone(3));
  editor.release();
});

function mixedInvoice(show:number,discountValue=10){
  const venue='cape-town',code='CORPQA'+show;
  store.prepare("INSERT INTO shows VALUES(?,?,'2099-09-07','19:30','active',0,?,'{}','{}')").run(show,venue,
    JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1400,'middle-ring':1100}}));
  const terms={name:'Fictional corporate promotion',code,discountType:'percentage',discountValue,usageLimit:1,
    location:venue,showId:show,validFrom:'',validUntil:''};
  const created=changePromotion(owner,{action:'create',...terms});
  const allocations=[{zoneId:'golden-circle',paidPax:2,complimentaryPax:1,complimentaryCategory:'media'},
    {zoneId:'middle-ring',paidPax:2,complimentaryPax:1,complimentaryCategory:'tradex'}];
  const preview=()=>({action:'review-allocation',show,version:direct(show).version,guests:6,allocations,extras:[bar,meal],
    promoCode:code.toLowerCase()});
  assert.throws(()=>reviewAllocation(owner,preview()));
  const active=changePromotion(owner,{action:'activate',...created});
  const usage=()=>promotionsDesk(owner.user).promotions.find(row=>row.id===active.id)!;
  const quote=()=>{
    const input=preview();
    const {ticket,discount,gratuity,total,proof}=reviewAllocation(owner,input);
    return {...direct(show),...input,action:'create',ticket,discount,gratuity,total,allocationProof:proof,
      seating:allocations.map(a=>({zoneId:a.zoneId,pax:a.paidPax+a.complimentaryPax}))};
  };
  return {code,active,terms,usage,preview,quote};
}

test('mixed Corporate invoice takes one promo use on agreement without a payment and preserves its original price through EFT',()=>{
  const show=2201,{code,terms,active,usage,preview,quote}=mixedInvoice(show);
  const request=quote();
  const guard=()=>String(store.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name='redemption_final'").get()?.sql);
  const previous=guard();
  assert.ok(previous.includes("status='confirmed'")&&!previous.includes('corporate-direct'));
  // Four paid guests, two COMP, R550 in extras. The six-guest gratuity threshold
  // uses the entire party and the percentage applies only after the discount.
  assert.deepEqual([request.ticket,request.discount,request.gratuity,request.total],[500000,55500,62438,561938]);
  assert.deepEqual([usage().reserved,usage().redemptionCount],[0,0]);
  assert.throws(()=>reviewAllocation(other,preview()),{status:403});
  assert.throws(()=>changeCorporate(owner,{...direct(show),promoCode:code}));
  for(const patch of [{discount:0},{discount:55499,total:561939},{ticket:499999},{total:561937},{gratuity:69375},
    {promoCode:''},{promoCode:'NOTTHIS'},{promoCodeId:active.id},{promoRedemption:terms},{allocationProof:'changed'},
    {extras:[meal]},{allocations:request.allocations.map(a=>({...a,complimentaryCategory:'standard'}))}])
    assert.throws(()=>changeCorporate(owner,{...request,...patch}));
  let checks=0;
  assert.throws(()=>changeCorporate({...owner,checkFresh(){if(++checks===2)throw Error('revoked')}},request),/revoked/);
  assert.equal(guard(),previous);
  assert.equal(store.prepare('SELECT 1 FROM bookings WHERE show_id=?').get(show),undefined);
  assert.equal(usage().redemptionCount,0);
  const {ref}=changeCorporate(owner,request);
  assert.ok(ref);
  assert.ok(guard().includes('corporate-direct'));
  const current=()=>corporateRecord(owner,ref),first=current(),{id}=first;
  assert.deepEqual([first.status,first.payment,first.state.basis,first.paid,first.balance,first.tickets.length],
    ['pending_payment','pending_payment','invoice-outstanding',0,561938,0]);
  assert.equal(first.state.distribution?.pricing.discountAmount,555);
  assert.equal(verifyCorporateBooking(id).ticketCount,6);
  assert.deepEqual(lookup(ref,staff.user)?.receipts,[]);
  assert.equal(store.prepare('SELECT 1 FROM guest_orders WHERE booking_id=?').get(id),undefined);
  const claim=store.prepare('SELECT * FROM promo_redemptions WHERE booking_id=?').get(id)!;
  assert.deepEqual([claim.promo_code_id,claim.code,claim.revision,claim.subtotal,claim.discount,claim.state,
    claim.booking_reference,claim.location,claim.show_id,claim.zone],
  [active.id,code,active.revision,555000,55500,'confirmed',ref,'cape-town',show,'golden-circle']);
  const registerEvidence=(paid:number)=>{
    const item=lookup(ref,staff.user)!;
    assert.deepEqual([item.booking.promoCode,item.booking.promoState,item.booking.promoSubtotal,item.booking.promoDiscount,
      item.distribution?.paidPax,item.distribution?.complimentaryPax],[code,'confirmed',555000,55500,4,2]);
    const filter={promo:code};
    const summary=report(staff.user,filter,'performance');
    assert.deepEqual(summary.sum,{count:1,guests:6,total:561938,paid,balance:561938-paid});
    assert.deepEqual(summary.promotions.map(p=>[p.state,p.records,p.uses,p.discount]),[['confirmed',1,1,55500]]);
    assert.deepEqual(exportRows(staff.user,filter)[0].slice(16),[code,5550,555,'10% effective','Confirmed']);
    assert.deepEqual(report(other.user,filter,'performance').promotions,[]);
    assert.deepEqual([usage().redemptionCount,usage().reserved,usage().totalDiscountGiven],[1,0,55500]);
    assert.deepEqual(changeCorporate(owner,request),{ref,replay:true});
    assert.deepEqual(store.prepare('SELECT * FROM promo_redemptions WHERE booking_id=?').get(id),claim);
  };
  registerEvidence(0);
  const renamed=changePromotion(owner,{action:'edit',...active,...terms,discountValue:15,code:'CORPCHANGED'});
  changePromotion(owner,{action:'disable',...renamed});
  assert.deepEqual(usage().redeemedAs,[code]);
  receive(ref,100001);
  registerEvidence(100001);
  assert.deepEqual([current().payment,current().status,current().tickets.length],['deposit_paid','pending_payment',0]);
  assert.throws(()=>processAdmission(owner,{action:'inspect',show,entry:ref}));
  receive(ref,461937);
  registerEvidence(561938);
  const settled=current();
  assert.deepEqual(settled.state,first.state);
  assert.deepEqual([settled.payment,settled.status,settled.tickets.length],['fully_paid','confirmed',6]);
  const invoice=accountsDesk(owner,{booking:ref}).source!;
  assert.deepEqual([invoice.totalCents,invoice.paid,invoice.outstanding],[561938,561938,0]);
  assert.ok(invoice.lines.some(line=>line.mappingCategory==='discounts'));
  const {cash,revenue}=financialReport(owner,{from:'2026-01-01',to:todaySA(),search:ref,bookingType:'corporate'}).report;
  assert.deepEqual([cash.bookingAppliedReceipts,cash.transactionFees,revenue.ticketSubtotal,revenue.addons,
    revenue.discounts,revenue.serviceCharge],[5619.38,0,5000,550,555,624.38]);
  assert.equal(processAdmission(owner,{action:'inspect',show,entry:ref}).record.balance,0);
});

test('mixed Corporate invoice shares the last use with guest holds and never confirms a pending public checkout',()=>{
  const show=2202,{code,preview,quote,usage}=mixedInvoice(show);
  const guest:GuestDraft={kind:'booking',showId:show,venue:'cape-town',zone:'golden-circle',guests:3,
    first:'Dale',last:'Example',email:'dale@example.invalid',phone:'+27821234569',company:'',callback:false,attending:'',
    requests:'',meals:{},promoCode:code,consent:true,ageVersion:ageRestrictionPolicy.version};
  const stale=quote(),key=randomUUID();
  const hold=reserveGuest(buyer.user.id,guest,key,reviewGuest(guest).version,true);
  assert.deepEqual([usage().reserved,usage().redemptionCount],[1,0]);
  assert.throws(()=>changeCorporate(owner,stale),denied);
  assert.throws(()=>reviewAllocation(owner,preview()),denied);
  decideLocalCheckout(buyer.user.id,key,'failed');
  const a=quote(),b=quote();
  const {ref}=changeCorporate(owner,a);
  assert.ok(ref);
  assert.throws(()=>changeCorporate(owner,b),denied);
  assert.throws(()=>reviewAllocation(owner,preview()),denied);
  assert.throws(()=>reviewGuest(guest));
  assert.deepEqual([usage().reserved,usage().redemptionCount],[0,1]);
  assert.deepEqual(store.prepare('SELECT booking_reference,state FROM promo_redemptions WHERE code=? ORDER BY booking_id')
    .all(code).map(row=>[row.booking_reference,row.state]),[[hold,'expired'],[ref,'confirmed']]);
  const guard=mixedInvoice(2203);
  const next={...guest,showId:2203,promoCode:guard.code};
  const pending=randomUUID(),prior=reserveGuest(buyer.user.id,next,pending,reviewGuest(next).version,true);
  assert.throws(()=>store.prepare("UPDATE promo_redemptions SET state='confirmed' WHERE booking_reference=?").run(prior));
  assert.deepEqual([guard.usage().reserved,guard.usage().redemptionCount],[1,0]);
  decideLocalCheckout(buyer.user.id,pending,'failed');
  assert.deepEqual([guard.usage().reserved,guard.usage().redemptionCount],[0,0]);
});

test('mixed Corporate invoice rejects a zero obligation, stale terms and failed claim without partial writes',()=>{
  const free=mixedInvoice(2204,100);
  assert.throws(()=>reviewAllocation(owner,free.preview()),denied);
  assert.deepEqual([free.usage().reserved,free.usage().redemptionCount],[0,0]);
  const show=2205,{quote,terms,active,usage}=mixedInvoice(show);
  const old=quote();
  changePromotion(owner,{action:'edit',...active,...terms,name:'Updated internal name'});
  assert.throws(()=>changeCorporate(owner,old),denied);
  const next=quote();
  assert.notEqual(old.allocationProof,next.allocationProof);
  store.exec(`CREATE TRIGGER stop_invoice_use BEFORE UPDATE OF state ON promo_redemptions
    WHEN NEW.state='confirmed' BEGIN SELECT RAISE(ABORT,'claim interrupted'); END`);
  try{assert.throws(()=>changeCorporate(owner,next),/claim interrupted/)}
  finally{store.exec('DROP TRIGGER stop_invoice_use')}
  assert.equal(store.prepare('SELECT 1 FROM corporate_actions WHERE request=?').get(next.request),undefined);
  assert.equal(store.prepare('SELECT 1 FROM bookings WHERE show_id=?').get(show),undefined);
  assert.deepEqual([usage().reserved,usage().redemptionCount],[0,0]);
  assert.ok(changeCorporate(owner,next).ref);
  assert.equal(usage().redemptionCount,1);
});

test('mixed Corporate invoice settlement and admission require the original redemption and matching saved terms',()=>{
  const show=2206,{quote}=mixedInvoice(show),request=quote();
  const {ref}=changeCorporate(owner,request);
  assert.ok(ref);
  const {id}=corporateRecord(owner,ref);
  const original=store.prepare('SELECT details FROM bookings WHERE id=?').get(id)!;
  const replace=store.prepare('UPDATE bookings SET details=? WHERE id=?');
  for(const patch of [{code:'OTHER'},{revision:-1},{promoCodeId:randomUUID()},{discountAmount:0},{subtotalAmount:1},null]){
    const details=JSON.parse(String(original.details));
    if(patch)Object.assign(details.promoRedemption,patch);
    else delete details.promoRedemption;
    replace.run(JSON.stringify(details),id);
    try{
      assert.throws(()=>verifyCorporateBooking(id),denied);
      assert.throws(()=>paymentRecord(owner.user,ref),denied);
      assert.throws(()=>corporateRecord(owner,ref),denied);
    }finally{replace.run(original.details,id)}
  }
  assert.throws(()=>store.prepare('UPDATE promo_redemptions SET discount=1 WHERE booking_id=?').run(id),/immutable/i);
  assert.throws(()=>store.prepare('DELETE FROM promo_redemptions WHERE booking_id=?').run(id),/retained/i);
  receive(ref,request.total);
  store.prepare("UPDATE bookings SET details=json_set(details,'$.promoRedemption.discountAmount',1) WHERE id=?").run(id);
  try{
    assert.throws(()=>processAdmission(owner,{action:'inspect',show,entry:ref}));
    assert.throws(()=>accountsDesk(owner,{booking:ref}),denied);
    assert.throws(()=>readPayments([{id:String(id),amountPaid:request.total/100}]),denied);
    assert.equal(lookup(ref,staff.user)?.booking.promoState,'unverified');
  }finally{replace.run(original.details,id)}
  assert.equal(verifyCorporateBooking(id).ticketCount,6);
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('Corporate invoiced and paid in full requires a single verified EFT in the creation transaction',()=>{
  const show=6377;
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-12-09','19:30','active',0,'{}','{}','{}')").run(show);
  const eft={confirmed:true,amount:(total/100).toFixed(2),received:todaySA(),bank:'Fiction '+randomUUID(),note:'Checked test deposit statement'};
  const request={...direct(show),basis:'invoice-paid',eft};
  const counts=()=>['bookings','receipts','eft_evidence','corporate_actions','corporate_contracts','tickets','events']
    .map(t=>store.prepare('SELECT count(*) n FROM '+t).get()!.n);
  const before=counts();
  for(const overlay of [{confirmed:false},{bank:''},{received:'2099-12-31'},{amount:'1'},{amount:'1674.01'},
    {amount:'1674.001'},{note:''},{actor:'owner'},{ref:'replacement'}]){
    assert.throws(()=>changeCorporate(owner,{...request,eft:{...eft,...overlay}}));
  }
  for(const basis of ['unpaid','invoice-outstanding'])assert.throws(()=>changeCorporate(owner,{...request,basis}));
  assert.throws(()=>changeCorporate(staff,request));
  assert.throws(()=>changeCorporate(other,request));
  let checks=0;
  assert.throws(()=>changeCorporate({...owner,checkFresh(){if(++checks===2)throw new Error('expired');}},request),/expired/);
  assert.equal(checks,2);
  assert.deepEqual(counts(),before);
  store.exec("CREATE TRIGGER paid_invoice_failure BEFORE INSERT ON tickets BEGIN SELECT RAISE(ABORT,'ticket failure'); END");
  try{assert.throws(()=>changeCorporate(owner,request),/ticket failure/)}
  finally{store.exec('DROP TRIGGER paid_invoice_failure')}
  assert.deepEqual(counts(),before);
  const ref=changeCorporate(owner,request).ref!;
  const once=counts();
  assert.deepEqual(changeCorporate(owner,request),{ref,replay:true});
  assert.throws(()=>changeCorporate(owner,{...request,eft:{...eft,note:'Changed evidence'}}),denied);
  const duplicate={...direct(show),basis:'invoice-paid',eft:{...eft,bank:eft.bank.toUpperCase()}};
  const warning=duplicateNotice(duplicate,ref);
  assert.throws(()=>changeCorporate(owner,{...duplicate,duplicateReview:warning.review}),/bank reference has already been recorded/);
  const withWarning=[...once];
  withWarning[withWarning.length-1]=Number(once.at(-1))+1;
  assert.deepEqual(counts(),withWarning);
  const record=corporateRecord(owner,ref);
  assert.deepEqual([record.state.basis,record.status,record.payment,record.balance,record.paid],
    ['invoice-paid','confirmed','fully_paid',0,total]);
  const ledger=paymentRecord(owner.user,ref),id=Number(ledger.booking.id);
  assert.equal(ledger.eligible,false);
  assert.equal(ledger.receipts.length,1);
  const r=ledger.receipts[0];
  assert.deepEqual([r.amount,r.fee,r.bank,r.actor,r.received,r.note],[total,0,eft.bank,owner.user.id,eft.received,eft.note]);
  const report=financialReport(owner,{from:eft.received,to:eft.received,search:ref,bookingType:'corporate'}).report;
  assert.deepEqual(report.receipts.map(p=>[p.classification,p.method,p.grossCash,p.transactionFee]),
    [['Full Payment','EFT / Manual',total/100,0]]);
  assert.deepEqual(report.successfulPayments.rows.map(p=>[p.paymentType,p.amountPaid]),[['Full Payment',total/100]]);
  assert.equal(store.prepare("SELECT count(*) n FROM tickets WHERE booking_id=? AND status='valid'").get(id)!.n,5);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.settled'").get(ref)!.n,1);
  assert.equal(store.prepare("SELECT count(*) n FROM outbox WHERE booking_id=? AND topic='payment-received'").get(id)!.n,0);
  assert.ok(!JSON.stringify(record).includes(eft.bank));
  assert.throws(()=>receive(ref,1));
  assert.equal(verifyCorporateBooking(id).ticketCount,5);
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('a negotiated agreement changes the obligation and can close the balance without rewriting a single EFT',()=>{
  const show=6378;
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-12-10','19:30','active',0,'{}','{}','{}')").run(show);
  const ref=changeCorporate(owner,direct(show)).ref!;
  receive(ref,110000);
  const edit=lock(ref),id=corporateRecord(owner,ref).id;
  const receipts=()=>paymentRecord(owner.user,ref).receipts;
  const original=receipts();
  const amend=(newTicket:number,service=gratuity)=>edit.update('amend',{seating,guests:5,ticket:newTicket,discount,
    gratuity:service,total:newTicket+service-discount+55000,extras:[bar,meal]});
  const prior=amend(ticket+300);
  const increase=amend(ticket+10000);
  changeCorporate(owner,increase);
  assert.ok(changeCorporate(owner,increase).replay);
  assert.throws(()=>changeCorporate(owner,prior),denied);
  assert.deepEqual(receipts(),original);
  const raised=corporateRecord(owner,ref);
  assert.deepEqual([raised.balance,raised.state.total,raised.payment,raised.tickets.length],[67400,177400,'deposit_paid',0]);
  assert.equal(accountsDesk(owner,{booking:ref}).source?.totalCents,177400);
  assert.equal(corporateBrief(owner,ref).snapshot.outstandingAmount,674);
  assert.throws(()=>changeCorporate(owner,{...amend(42599),total:110000}),denied);
  assert.throws(()=>changeCorporate(owner,{...amend(42600),paid:110000}));
  assert.throws(()=>changeCorporate(owner,{...amend(42600),seating:[{zoneId:'golden-circle',pax:5}]}),denied);
  const close=amend(42600);
  store.exec("CREATE TRIGGER revised_invoice_failure BEFORE INSERT ON tickets BEGIN SELECT RAISE(ABORT,'ticket failure'); END");
  try{assert.throws(()=>changeCorporate(owner,close),/ticket failure/)}
  finally{store.exec('DROP TRIGGER revised_invoice_failure')}
  assert.equal(corporateRecord(owner,ref).balance,67400);
  changeCorporate(owner,close);
  assert.equal(changeCorporate(owner,close).replay,true);
  const closed=corporateRecord(owner,ref);
  assert.deepEqual([closed.payment,closed.status,closed.balance,closed.paid,closed.tickets.length],['fully_paid','confirmed',0,110000,5]);
  assert.deepEqual(receipts(),original);
  assert.equal(receipts()[0].status,'deposit_paid');
  const cash=readPayments([{id:String(id),amountPaid:1100}]);
  assert.equal(cash.length,1);
  assert.equal(cash[0].amount,1100);
  assert.deepEqual([cash[0].paymentStatus,cash[0].paymentType],['deposit_paid','deposit']);
  const report=financialReport(owner,{search:ref,from:'2026-01-01',to:'2026-01-01',paymentStatus:'fully_paid'}).report;
  assert.deepEqual(report.successfulPayments.rows.map(p=>[p.paymentType,p.amountPaid]),[['Deposit',1100]]);
  assert.equal(accountsDesk(owner,{booking:ref}).source?.outstanding,0);
  assert.equal(corporateBrief(owner,ref).snapshot.totalAmount,1100);
  assert.equal(heldDietary(owner.user,id+':booking-confirmed').filter(n=>n.event===id+':booking-confirmed'&&n.body).length,1);
  const codes=closed.tickets.map(t=>admissionFingerprint(t.id));
  function admissionFingerprint(ticket:number){return createHash('sha256').update(corporateCode(owner,ref,ticket)).digest('hex')}
  changeCorporate(owner,amend(42500,12600));
  assert.deepEqual(corporateRecord(owner,ref).tickets.map(t=>admissionFingerprint(t.id)),codes);
  const held=amend(ticket);
  changeCorporate(owner,held);
  assert.equal(changeCorporate(owner,held).replay,true);
  const pending=corporateRecord(owner,ref);
  assert.deepEqual([pending.balance,pending.paid,pending.status,pending.payment],[57400,110000,'confirmed','deposit_paid']);
  assert.deepEqual(pending.tickets,closed.tickets);
  assert.throws(()=>processAdmission(owner,{action:'inspect',show,entry:ref}));
  assert.throws(()=>corporateCode(owner,ref,closed.tickets[0].id));
  assert.equal(accountsDesk(owner,{booking:ref}).source?.outstanding,57400);
  assert.deepEqual(receipts(),original);
  changeCorporate(owner,amend(42500,12600));
  assert.deepEqual(corporateRecord(owner,ref).tickets.map(t=>admissionFingerprint(t.id)),codes);
  assert.equal(processAdmission(owner,{action:'inspect',show,entry:ref}).record.balance,0);
  assert.deepEqual(receipts(),original);
  edit.release();
  const saved=String(store.prepare('SELECT details FROM bookings WHERE id=?').get(id)!.details);
  store.prepare("UPDATE bookings SET details=json_set(details,'$.operationalFinancialAgreement.ticketAmount',1) WHERE id=?").run(id);
  try{
    assert.throws(()=>corporateRecord(owner,ref),denied);
    assert.throws(()=>accountsDesk(owner,{booking:ref}),denied);
    assert.throws(()=>processAdmission(owner,{action:'inspect',show,entry:ref}));
  }finally{store.prepare('UPDATE bookings SET details=? WHERE id=?').run(saved,id)}
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('Corporate receipt classification follows filing order even for a later partial EFT with an earlier bank date',async()=>{
  const show=6379;
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-12-11','19:30','active',0,'{}','{}','{}')").run(show);
  const ref=changeCorporate(owner,direct(show)).ref!;
  receive(ref,10001);
  recordEft(owner,{ref,confirmed:true,note:'Checked prior statement',version:paymentRecord(owner.user,ref).version,
    bank:'Fiction '+randomUUID(),request:randomUUID(),received:'2025-12-31',amount:'200.02'});
  receive(ref,total-30003);
  const id=String(corporateRecord(owner,ref).id);
  const receipts=readPayments([{id,amountPaid:total/100}]);
  assert.deepEqual(receipts.map(p=>[p.paymentType,p.paymentStatus,p.amount]),[
    ['deposit','deposit_paid',100.01],['balance','deposit_paid',200.02],['balance','fully_paid',(total-30003)/100],
  ]);
  const filters={from:'2025-12-31',to:'2025-12-31',search:ref,bookingType:'corporate'};
  const {report}=financialReport(owner,filters);
  assert.deepEqual(report.paymentClassifications,[{label:'Balance Payment',count:1,amount:200.02}]);
  assert.equal(report.reconciliation.warning,false);
  const {bytes}=await successfulPayments(owner,filters);
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer);
  const sheet=workbook.getWorksheet('SUCCESSFUL PAYMENTS')!;
  assert.equal(sheet.rowCount,7);
  assert.deepEqual(['C7','H7','I7','J7'].map(cell=>sheet.getCell(cell).value),[ref,0,'Balance Payment',200.02]);
});

test('Direct paid invoice retains the original receipt and every ticket when an agreed increase is settled by another EFT',()=>{
  const show=6401;
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-12-14','19:30','active',0,'{}','{}','{}')").run(show);
  const eft={confirmed:true,amount:(total/100).toFixed(2),received:todaySA(),bank:'Fiction '+randomUUID(),note:'Original invoice bank proof'};
  const ref=changeCorporate(owner,{...direct(show),basis:'invoice-paid',eft}).ref!;
  const before=corporateRecord(owner,ref);
  const original=paymentRecord(owner.user,ref).receipts;
  const code=corporateCode(owner,ref,before.tickets[0].id);
  const edit=lock(ref);
  const command=edit.update('amend',{guests:5,seating,ticket:ticket+21111,gratuity,discount,extras:[bar,meal],total:total+21111});
  assert.throws(()=>changeCorporate(other,command));
  changeCorporate(owner,command);
  edit.release();
  assert.deepEqual(paymentRecord(owner.user,ref).receipts,original);
  const due=corporateRecord(owner,ref);
  assert.deepEqual([due.paid,due.balance,due.status],[total,21111,'confirmed']);
  const manifest=()=>dailyManifest(owner.user,show)!.rows.find(row=>row.ref===ref)!;
  const held=manifest();
  assert.deepEqual([held.valid,held.balance,held.collect,held.active],[null,21111,false,true]);
  assert.equal(due.cancellable,true);
  assert.throws(()=>processAdmission(owner,{action:'inspect',entry:code,show}));
  assert.throws(()=>corporateCode(owner,ref,before.tickets[0].id));
  receive(ref,10000);
  assert.throws(()=>processAdmission(owner,{action:'inspect',entry:code,show}));
  const id=before.tickets[0].id;
  store.prepare("UPDATE tickets SET status='cancelled' WHERE id=?").run(id);
  try{
    assert.throws(()=>corporateRecord(owner,ref),denied);
    assert.throws(()=>receive(ref,11111),denied);
  }finally{store.prepare("UPDATE tickets SET status='valid' WHERE id=?").run(id)}
  receive(ref,11111);
  const after=corporateRecord(owner,ref);
  assert.deepEqual([after.paid,after.balance,after.status],[total+21111,0,'confirmed']);
  assert.equal(manifest().valid,5);
  assert.deepEqual(after.tickets,before.tickets);
  assert.equal(corporateCode(owner,ref,id),code);
  assert.equal(processAdmission(owner,{action:'inspect',entry:code,show}).record.balance,0);
  const payments=readPayments([{id:String(after.id),amountPaid:after.paid/100}]);
  assert.deepEqual(payments.map(p=>[p.paymentType,p.amount]),[['full_payment',total/100],['balance',100],['balance',111.11]]);
  assert.deepEqual(paymentRecord(owner.user,ref).receipts.slice(0,1),original);
});

test('a second Direct reservation requires the current duplicate review and cannot silently reuse an override',()=>{
  const show=6402;
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-12-15','19:30','active',0,'{}','{}','{}')").run(show);
  const original=changeCorporate(owner,direct(show)).ref!;
  const request=direct(show);
  assert.throws(()=>changeCorporate(owner,{...request,duplicateReview:'invented'}),denied);
  const warning=duplicateNotice(request,original);
  const override={...request,duplicateReview:warning.review};
  assert.throws(()=>changeCorporate(owner,{...override,attending:'Other Guest'}),denied);
  assert.throws(()=>changeCorporate(owner,{...override,request:randomUUID()}),denied);
  assert.throws(()=>changeCorporate(other,override));
  assert.equal(store.prepare('SELECT count(*) n FROM bookings WHERE show_id=?').get(show)!.n,1);
  const second=changeCorporate(owner,override).ref!;
  assert.notEqual(second,original);
  assert.deepEqual(changeCorporate(owner,override),{ref:second,replay:true});
  const changes=store.prepare("SELECT target,action FROM events WHERE action LIKE 'booking.%duplicate%' AND target IN (?,?) ORDER BY id").all(original,second);
  assert.deepEqual(changes.map(c=>[c.target,c.action]),[[original,'booking.potential-duplicate-prevented'],[second,'booking.duplicate-warning-overridden']]);
  assert.equal(store.prepare('SELECT count(*) n FROM bookings WHERE show_id=?').get(show)!.n,2);
});

test('priced Corporate checkout redeems one promotion on the discounted subtotal and settles only applied amounts',()=>{
  const {preview,quote,usage}=mixedInvoice(6403);
  const priced=reviewAllocation(owner,{...preview(),option:'deposit'});
  const command={...quote(),option:'deposit',basis:'online',allocationProof:priced.proof};
  const ref=changeCorporate(owner,command).ref!;
  assert.equal(changeCorporate(owner,command).replay,true);
  const before=corporateRecord(owner,ref);
  assert.deepEqual([before.state.total,before.paid,before.balance,before.state.discount,usage().redemptionCount],
    [561938,220000,341938,55500,1]);
  assert.equal(readPayments([{id:String(before.id),amountPaid:2200}])[0].amount,2200);
  receive(ref,before.balance);
  assert.equal(corporateRecord(owner,ref).tickets.length,6);
  assert.equal(usage().redemptionCount,1);
});

test('a fully discounted unsplit Corporate staff order with priced add-ons records platform completion only',()=>{
  const show=6404,{preview,usage}=mixedInvoice(show,100);
  const input={...preview(),guests:4,allocations:[{zoneId:'golden-circle',paidPax:4,complimentaryPax:0}],
    option:'full',extras:[meal]};
  assert.throws(()=>reviewAllocation(owner,{...preview(),option:'full',allocations:input.allocations}));
  assert.throws(()=>reviewAllocation(owner,{...input,option:undefined}),denied);
  const priced=reviewAllocation(owner,input);
  assert.equal(priced.total,0);
  assert.deepEqual(priced.checkout,{option:'full',payment:0,fee:0,fullOnly:false});
  const command={...direct(show),...input,action:'create',basis:'online',seating:[{zoneId:'golden-circle',pax:4}],
    total:0,gratuity:0,ticket:priced.ticket,discount:priced.discount,allocationProof:priced.proof};
  assert.throws(()=>changeCorporate(owner,{...command,basis:'invoice-outstanding'}));
  assert.throws(()=>changeCorporate(owner,{...command,basis:'invoice-paid'}));
  assert.throws(()=>changeCorporate(owner,{...command,discount:priced.discount-1}));
  assert.equal(usage().redemptionCount,0);
  const ref=changeCorporate(owner,command).ref!;
  assert.equal(changeCorporate(owner,command).replay,true);
  const b=corporateRecord(owner,ref);
  assert.equal(usage().redemptionCount,1);
  assert.deepEqual([b.state.total,b.balance,b.paid,b.tickets.length],[0,0,0,4]);
  assert.equal(store.prepare('SELECT 1 FROM checkout_holds WHERE booking_id=?').get(b.id),undefined);
  assert.equal(store.prepare('SELECT 1 FROM checkout_decisions WHERE booking_id=?').get(b.id),undefined);
  const receipt=readPayments([{id:String(b.id),amountPaid:0}]);
  assert.deepEqual(receipt.map(r=>[r.method,r.amount,r.providerGrossAmount,r.transactionFeeAmount]),[['platform',0,0,0]]);
  assert.equal(paymentRecord(owner.user,ref).eligible,false);
  assert.throws(()=>accountsDesk(owner,{booking:ref}),denied);
  assert.equal(corporateBrief(owner,ref).snapshot.totalAmount,0);
  assert.equal(corporateBrief(owner,ref).snapshot.barTabAmount,0);
  const entry=corporateCode(owner,ref,b.tickets[0].id);
  const inspection=processAdmission(owner,{action:'inspect',entry,show});
  assert.equal(inspection.record.balance,0);
  store.prepare("UPDATE receipts SET fee=1 WHERE booking_id=?").run(b.id);
  try{
    assert.throws(()=>processAdmission(owner,{action:'inspect',entry,show}));
    assert.throws(()=>corporateRecord(owner,ref),denied);
  }finally{store.prepare("UPDATE receipts SET fee=0 WHERE booking_id=?").run(b.id)}
  assert.equal(heldDietary(owner.user).filter(r=>r.event===b.id+':booking-confirmed').length,1);
});

test('mixed Corporate R0 keeps Paid and COMP, historical prices and a single platform redemption',()=>{
  for(const show of [6405,6406]){
    const {code,preview,usage}=mixedInvoice(show,100);
    const input={...preview(),option:show===6405?'full':'deposit',extras:show===6405?[bar,meal]:[]};
    assert.throws(()=>reviewAllocation(other,input),{status:403});
    assert.throws(()=>reviewAllocation(owner,{...input,option:undefined}),denied);
    const {ticket,discount,total,gratuity,proof,checkout}=reviewAllocation(owner,input);
    const gross=show===6405?555000:500000;
    assert.deepEqual([ticket,discount,total,gratuity,checkout?.fee,checkout?.payment],[500000,gross,0,0,0,0]);
    const save={...direct(show),...input,action:'create',basis:'online',ticket,discount,total,gratuity,
      seating:input.allocations.map(a=>({zoneId:a.zoneId,pax:a.paidPax+a.complimentaryPax})),allocationProof:proof};
    for(const patch of [{ticket:1},{discount:gross-1},{allocationProof:'changed'},{basis:'invoice-paid'},{basis:'invoice-outstanding'},
      {allocations:input.allocations.map(a=>({...a,complimentaryCategory:'standard'}))}])
      assert.throws(()=>changeCorporate(owner,{...save,...patch}));
    store.exec("CREATE TRIGGER fail_free_split BEFORE INSERT ON tickets BEGIN SELECT RAISE(ABORT,'ticket failure'); END");
    try{assert.throws(()=>changeCorporate(owner,save),/ticket failure/)}
    finally{store.exec('DROP TRIGGER fail_free_split')}
    assert.equal(store.prepare('SELECT 1 FROM bookings WHERE show_id=?').get(show),undefined);
    assert.equal(usage().redemptionCount,0);
    const ref=changeCorporate(owner,save).ref!;
    assert.deepEqual(changeCorporate(owner,save),{ref,replay:true});
    assert.equal(usage().redemptionCount,1);
    const b=corporateRecord(owner,ref);
    assert.deepEqual([b.state.total,b.paid,b.balance,b.tickets.length],[0,0,0,6]);
    assert.deepEqual(lookup(ref,staff.user)?.distribution?.counts,{standard:0,media:1,tradex:1});
    assert.deepEqual(exportRows(staff.user,{promo:code})[0].slice(16),[code,gross/100,gross/100,'100% effective','Confirmed']);
    assert.equal(store.prepare('SELECT 1 FROM checkout_holds WHERE booking_id=? UNION ALL SELECT 1 FROM checkout_decisions WHERE booking_id=?').get(b.id,b.id),undefined);
    assert.deepEqual(readPayments([{id:String(b.id),amountPaid:0}]).map(r=>[r.method,r.amount,r.transactionFeeAmount]),[['platform',0,0]]);
    const {cash,revenue}=financialReport(owner,{from:todaySA(),to:todaySA(),search:ref,bookingType:'corporate'}).report;
    assert.deepEqual([cash.bookingAppliedReceipts,cash.transactionFees,revenue.ticketSubtotal,revenue.addons,
      revenue.discounts,revenue.serviceCharge],[0,0,5000,gross/100-5000,gross/100,0]);
    assert.equal(processAdmission(owner,{action:'inspect',entry:ref,show}).record.balance,0);
    const original=store.prepare('SELECT details FROM bookings WHERE id=?').get(b.id)!.details;
    store.prepare("UPDATE bookings SET details=json_set(details,'$.bookingOrigin','corporate') WHERE id=?").run(b.id);
    try{assert.throws(()=>processAdmission(owner,{action:'inspect',entry:ref,show}))}
    finally{store.prepare('UPDATE bookings SET details=? WHERE id=?').run(original,b.id)}
  }
});

test('agreed reductions keep excess cents outside receipts, charges, bar credit and ticket obligations',()=>{
  for(const invoice of [false,true]){
    const show=invoice?6603:6602;
    store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-12-10','19:30','active',0,'{}','{}','{}')").run(show);
    const paid=invoice?total:110000;
    const ref=changeCorporate(owner,invoice?{...direct(show),basis:'invoice-paid',eft:{
      confirmed:true,amount:(paid/100).toFixed(2),received:'2026-01-01',bank:'Test '+randomUUID(),note:'Original invoice evidence'
    }}:direct(show)).ref!;
    if(!invoice)receive(ref,paid);
    const before=corporateRecord(owner,ref),original=paymentRecord(owner.user,ref).receipts;
    const edit=lock(ref);
    const amend=(value:number)=>edit.update('amend',{seating,guests:5,ticket:value-gratuity+discount-55000,
      gratuity,discount,total:value,extras:[bar,meal]});
    const saved=amend(paid-1);
    assert.throws(()=>changeCorporate(owner,{...saved,paid:paid-1}));
    if(!invoice){
      store.exec("CREATE TRIGGER excess_rollback BEFORE INSERT ON tickets BEGIN SELECT RAISE(ABORT,'rollback'); END");
      try{assert.throws(()=>changeCorporate(owner,saved),/rollback/)}
      finally{store.exec('DROP TRIGGER excess_rollback')}
      assert.equal(corporateRecord(owner,ref).version,before.version);
    }
    changeCorporate(owner,saved);
    assert.ok(changeCorporate(owner,saved).replay);
    const after=corporateRecord(owner,ref);
    assert.deepEqual([after.paid,after.state.total,after.balance,after.payment,after.tickets.length],[paid,paid-1,0,'fully_paid',5]);
    if(invoice)assert.deepEqual(after.tickets,before.tickets);
    assert.equal(processAdmission(owner,{action:'inspect',show,entry:ref}).record.balance,0);
    assert.equal(paymentRecord(owner.user,ref).eligible,false);
    assert.deepEqual(paymentRecord(owner.user,ref).receipts,original);
    const review=accountsDesk(owner,{booking:ref}).source!;
    assert.deepEqual([review.totalCents,review.unallocated,review.paid,review.outstanding,review.position],[paid-1,1,paid,0,'unreconciled']);
    const brief=corporateBrief(owner,ref).snapshot;
    assert.deepEqual([brief.totalAmount,brief.amountPaid,brief.outstandingAmount,brief.barTabAmount],[(paid-1)/100,paid/100,0,50]);
    const report=financialReport(owner,{search:ref,from:'2026-01-01',to:'2026-01-01'}).report;
    assert.deepEqual(report.successfulPayments.rows.map(p=>p.amountPaid),[paid/100]);
    assert.deepEqual(report.receipts.map(p=>[p.bookingTotal,p.balanceDue]),[[(paid-1)/100,0]]);
    assert.equal(report.cash.refunds,0);
    assert.equal(store.prepare("SELECT json_extract(data,'$.after.unallocated') n FROM events WHERE target=? AND action='booking.corporate-amend'").get(ref)?.n,1);
    store.prepare('UPDATE bookings SET paid=paid+1 WHERE id=?').run(after.id);
    assert.throws(()=>corporateRecord(owner,ref),denied);
    store.prepare('UPDATE bookings SET paid=paid-1 WHERE id=?').run(after.id);
    changeCorporate(owner,amend(paid+75));
    assert.throws(()=>processAdmission(owner,{action:'inspect',show,entry:ref}));
    changeCorporate(owner,amend(paid-100));
    assert.deepEqual(corporateRecord(owner,ref).tickets,after.tickets);
    assert.deepEqual(paymentRecord(owner.user,ref).receipts,original);
    edit.release();
  }
});

test('verified direct save rechecks the binding on a Corporate edit and cancellation without broadening document authority',async()=>{
  const {bookingOperationalStaffIds}=await import('@/lib/bookingOperationalAuthority');
  const {manageBooking}=await import('../lib/management');
  const {changeStaffSale}=await import('../lib/staff-sale');
  const id='direct-save-fixture',agent=who(id),ref=fixedAgreement(40001);
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','local','unused','paired')").run(id,id);
  changeStaff(owner,{target:id,version:1,revision:0,role:'box-office-staff',venues:['cape-town']});
  const record=()=>corporateRecord(agent,ref);
  assert.equal(record().increase,null);
  const show=40002;
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-12-19','19:30','special_event',0,'{}','{}','{}')").run(show);
  const order={action:'review',show,allocations:[{zoneId:'golden-circle',paidPax:3,complimentaryPax:0}],
    guests:3,option:'deposit',first:'Amira',last:'Example',email:'amira@example.invalid',phone:'+27821234567',
    consent:true,ageVersion:ageRestrictionPolicy.version};
  assert.throws(()=>changeStaffSale(agent,order),{status:409});
  store.prepare('INSERT INTO staff_profile_bindings VALUES(?,?,1,1,1)').run(id,bookingOperationalStaffIds[2]);
  const review=changeStaffSale(agent,order);
  const sale=changeStaffSale(agent,{...order,action:'pay',request:randomUUID(),revision:review.revision});
  assert.ok(sale.ref);
  assert.equal(store.prepare("SELECT actor FROM events WHERE target=? AND action='booking.restricted-show-creation-approved'").get(sale.ref)?.actor,id);
  assert.ok(record().show.directSave&&record().increase&&!record().show.reconcile&&!record().show.manage);
  const editor=lock(ref,agent);
  const request=editor.update('increase',{count:6});
  assert.equal(changeCorporate(agent,request).replay,false);
  assert.equal(record().state.guests,6);
  assert.equal(record().balance,total);
  const revised=editor.update('amend',{guests:6,seating:oneZone(6),ticket:ticket+100,gratuity,discount,total:total+100,extras:[bar,meal]});
  assert.equal(changeCorporate(agent,revised).replay,false);
  assert.equal(record().balance,total+100);
  editor.release();
  const p=manageBooking(agent,{ref,action:'cancellation-preview'},true);
  assert.ok('directSave' in p&&p.directSave&&'revision' in p);
  const cancel={action:'cancel',ref,revision:p.revision,request:randomUUID()};
  store.prepare('UPDATE staff_profile_bindings SET active=0 WHERE actor=?').run(id);
  assert.throws(()=>changeCorporate(agent,revised),{status:403});
  assert.throws(()=>manageBooking(agent,cancel,true),{status:400});
  assert.equal(record().status,'pending_payment');
  store.prepare('UPDATE staff_profile_bindings SET active=1 WHERE actor=?').run(id);
  assert.deepEqual(manageBooking(agent,cancel,true),{ref,replay:false});
  assert.deepEqual(manageBooking(agent,cancel,true),{ref,replay:true});
  assert.equal(record().status,'cancelled');
  assert.equal(store.prepare('SELECT reason FROM cancellations WHERE booking_id=?').get(record().id)?.reason,'Authorised Box Office booking cancellation.');
});

test('Direct policy reductions bind the exact allocation, settlement, original ticket set and Accounts review',async()=>{
  const {directPreview}=await import('../lib/direct-reduction');
  const {verifyTicketBooking}=await import('../lib/admission');
  const {refundEvidence,reductionReviews}=await import('../lib/refund-review');
  const show=40003;
  store.prepare("INSERT INTO shows VALUES(?,'cape-town','2099-11-18','19:30','active',0,'{}','{}','{}')").run(show);
  const ref=changeCorporate(owner,{...direct(show),seating:oneZone(5),extras:[],total:total-55000}).ref!;
  const current=()=>corporateRecord(owner,ref);
  receive(ref,total-55000);
  const original=current().tickets;
  const editor=lock(ref),basis=current().reduction!.basis;
  const preview=directPreview(basis,3,'review-refund')!;
  assert.equal(preview.refundReviewAmount,449.6);
  const input=editor.update('reduce',{count:3,disposition:'review-refund',preview,reason:'Two guests withdrew'});
  assert.throws(()=>changeCorporate(owner,{...input,waive:true}),{status:400});
  assert.throws(()=>changeCorporate(owner,{...input,preview:{...preview,refundReviewAmount:0}}),denied);
  assert.throws(()=>changeCorporate({...owner,checkFresh(){throw new Error('revoked')}},input),/revoked/);
  assert.deepEqual(current().tickets,original);
  assert.equal(changeCorporate(owner,input).replay,false);
  assert.equal(changeCorporate(owner,input).replay,true);
  assert.equal(current().reduction,null);
  assert.equal(current().state.ticket,60040);
  assert.equal(current().state.gratuity,7500);
  assert.deepEqual(current().tickets.filter(t=>t.status==='valid'),original.slice(0,3));
  assert.equal(processAdmission(owner,{action:'inspect',show,entry:ref}).record.guests,3);
  assert.equal(reductionReviews(owner.user,ref)[0].amount,44960);
  assert.equal(refundEvidence(owner,ref).manual,total-55000);
  assert.equal(refundEvidence(owner,ref).review,44960);
  assert.equal(corporateBrief(owner,ref).snapshot.ticketValue,599.4);
  assert.doesNotThrow(()=>financialReport(owner,{search:ref,from:'2026-01-01',to:'2026-01-01'}));
  assert.throws(()=>changeCorporate(owner,editor.update('amend',{guests:3,ticket:60040,gratuity:7500,discount,total:total-55000,extras:[],seating:oneZone(3)})),denied);
  editor.release();
  store.prepare("UPDATE tickets SET status='valid' WHERE id=?").run(original[4].id);
  assert.throws(()=>verifyTicketBooking(ref,show),denied);
  store.prepare("UPDATE tickets SET status='cancelled' WHERE id=?").run(original[4].id);
});

test('named Direct reductions retain paid extras, release unpaid amounts first and carry review and bar cents through another receipt',async()=>{
  const {bookingOperationalStaffIds}=await import('@/lib/bookingOperationalAuthority');
  const {directPreview}=await import('../lib/direct-reduction');
  const {refundEvidence}=await import('../lib/refund-review');
  const {verifyTicketBooking}=await import('../lib/admission');
  const actor='direct-reduction-staff',agent=who(actor),ref=fixedAgreement(40004);
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','local','unused','paired')").run(actor,actor);
  changeStaff(owner,{target:actor,version:1,revision:0,role:'box-office-staff',venues:['cape-town']});
  store.prepare('INSERT INTO staff_profile_bindings VALUES(?,?,1,1,1)').run(actor,bookingOperationalStaffIds[4]);
  const current=()=>corporateRecord(agent,ref);
  assert.equal(corporateRecord(owner,ref).reduction,null);
  receive(ref,10000);
  const editor=lock(ref,agent);
  function reduce(count:number,disposition:string){
    const basis=current().reduction!.basis;
    const preview=directPreview(basis,count,disposition);
    assert.ok(preview);
    return editor.update('reduce',{count,disposition,preview});
  }
  const input=reduce(4,'review-refund');
  changeCorporate(agent,input);
  assert.equal(current().balance,total-10000-22480);
  assert.equal(current().tickets.length,0);
  editor.release();
  receive(ref,current().balance);
  assert.equal(current().tickets.length,4);
  assert.equal(corporateBrief(owner,ref).snapshot.ticketGratuityAmount,100);
  const next=lock(ref,agent);
  const preview=directPreview(current().reduction!.basis,3,'bar-credit');
  assert.equal(preview?.barCreditAmount,224.8);
  const barChange=next.update('reduce',{count:3,disposition:'bar-credit',preview});
  changeCorporate(agent,barChange);
  assert.equal(corporateBrief(owner,ref).snapshot.barTabAmount,274.8);
  const revised=next.update('reduce',{count:2,disposition:'review-refund',preview:directPreview(current().reduction!.basis,2,'review-refund')});
  changeCorporate(agent,revised);
  assert.equal(current().state.reduction?.barCredit,22480);
  assert.equal(refundEvidence(owner,ref).review,22480);
  assert.doesNotThrow(()=>verifyTicketBooking(ref,40004));
  assert.equal(processAdmission(owner,{action:'inspect',show:40004,entry:ref}).record.guests,2);
  assert.equal(current().state.extras.length,2);
  assert.doesNotThrow(()=>financialReport(owner,{search:ref,from:'2026-01-01',to:'2026-01-01'}));
  const closed=fixedAgreement(40005);
  receive(closed,total-20000);
  const adjustment=lock(closed,agent),policy=corporateRecord(agent,closed).reduction!.basis;
  changeCorporate(agent,adjustment.update('reduce',{count:4,disposition:'review-refund',preview:directPreview(policy,4,'review-refund')}));
  const updated=corporateRecord(agent,closed);
  assert.equal(updated.balance,0);
  assert.equal(updated.tickets.length,4);
  assert.equal(refundEvidence(owner,closed).review,2480);
  const event=updated.id+':booking-confirmed';
  assert.equal(heldDietary(owner.user,event).filter(n=>n.event===event&&n.body).length,1);
  adjustment.release();
  store.prepare('UPDATE staff_profile_bindings SET active=0 WHERE actor=?').run(actor);
  assert.throws(()=>changeCorporate(agent,revised),{status:403});
  next.release();
});

test('only currently bound officers can change Direct attendance, with complete allocations and no repricing or ticket resurrection',async()=>{
  const {bookingOperationalStaffIds}=await import('@/lib/bookingOperationalAuthority');
  const {manageBooking}=await import('../lib/management');
  const show=40006,ref=historicalSeed(show),actor='zone-adjustment',agent=who(actor);
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','local','unused','paired')").run(actor,actor);
  changeStaff(owner,{target:actor,version:1,revision:0,role:'box-office-staff',venues:['cape-town']});
  const small=[{zoneId:'golden-circle',pax:2},{zoneId:'middle-ring',pax:1}];
  const record=()=>corporateRecord(agent,ref);
  const original=lock(ref,agent);
  assert.equal(record().eligibleAttendance,false);
  const unpaid=original.update('attendance',{count:3,seating:small});
  assert.throws(()=>changeCorporate(agent,unpaid),{status:403});
  store.prepare('INSERT INTO staff_profile_bindings VALUES(?,?,1,1,1)').run(actor,bookingOperationalStaffIds[6]);
  assert.ok(record().eligibleAttendance);
  const resize=original.update('attendance',{count:3,seating:small});
  for(const patch of [{count:4},{seating:[small[0],small[0]]},{total:1},{lockId:undefined},{count:999,seating:oneZone(999)}])
    assert.throws(()=>changeCorporate(agent,{...resize,...patch}));
  changeCorporate(agent,resize);
  assert.equal(changeCorporate(agent,resize).replay,true);
  assert.equal(record().balance,total);
  assert.equal(record().tickets.length,0);
  original.release();
  receive(ref,total);
  const {id,tickets}=record(),financial=fixedEvidence(id);
  assert.equal(tickets.length,3);
  const kept=corporateCode(owner,ref,tickets[0].id);
  const editor=lock(ref,agent);
  const save=(count:number,plan:typeof seating)=>editor.update('attendance',{count,seating:plan});
  changeCorporate(agent,save(5,seating));
  const removed=record().tickets[4].id;
  const oldCode=corporateCode(owner,ref,removed);
  const drop=save(3,small);
  store.exec("CREATE TRIGGER fail_resize BEFORE INSERT ON events WHEN new.action='booking.corporate-attendance' BEGIN SELECT RAISE(ABORT,'rollback attendance'); END");
  assert.throws(()=>changeCorporate(agent,drop),/rollback attendance/);
  store.exec('DROP TRIGGER fail_resize');
  assert.equal(corporateCode(owner,ref,removed),oldCode);
  changeCorporate(agent,drop);
  assert.throws(()=>corporateCode(owner,ref,removed));
  assert.throws(()=>processAdmission(owner,{action:'inspect',entry:oldCode,show}));
  changeCorporate(agent,save(5,seating));
  assert.equal(record().tickets.filter(t=>t.status==='valid').length,5);
  assert.equal(record().tickets.find(t=>t.id===removed)?.status,'cancelled');
  assert.equal(corporateCode(owner,ref,tickets[0].id),kept);
  assert.equal(processAdmission(owner,{action:'inspect',entry:kept,show}).record.guests,5);
  assert.deepEqual(fixedEvidence(id),financial);
  store.prepare('UPDATE staff_profile_bindings SET active=0 WHERE actor=?').run(actor);
  assert.throws(()=>changeCorporate(agent,drop),{status:403});
  store.prepare('UPDATE staff_profile_bindings SET active=1 WHERE actor=?').run(actor);
  editor.release();
  const p=manageBooking(agent,{ref,action:'cancellation-preview'},true);
  assert.ok('revision' in p);
  manageBooking(agent,{action:'cancel',ref,revision:p.revision,request:randomUUID()},true);
  assert.equal(record().status,'cancelled');
  assert.ok(record().tickets.every(t=>t.status==='cancelled'));
});
