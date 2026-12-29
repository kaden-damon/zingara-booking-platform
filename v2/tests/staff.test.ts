import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {adminIpUndertaking} from '@/lib/adminIpUndertaking';
import {rolePermissions,type Permission,type AdminRole} from '@/lib/zingaraAccess';
import {installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {destinations} from '../app/navigation';
import {accountVenues} from '../lib/accounts';
import {noticeScope} from '../lib/communications-staff';
import {operationalAccess} from '../lib/communications-operational';
import {managesSecret} from '../lib/enquiry-secret';
import {staffLinks,canStaff,staffList,changeStaff,acceptTerms,termsRegister,requiresTerms,scopedFilters} from '../lib/staff';
import {bookingActivity,lookup,register} from '../lib/register';
import {readBookingContact,saveBookingContact} from '../lib/register-edits';
import {report,exportRows} from '../lib/reports';
import {processAdmission} from '../lib/admission';
import {paymentRecord} from '../lib/payments';
import {canPreview} from '../lib/scam-access';

process.env.Z2_MEMORY='1';
const store=db();
installAuth(store);
store.exec(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES
  ('owner','Owner','owner','local','unused','paired'),('staff','Staff','reviewer','local','unused','paired'),
  ('other','Other','reviewer','local','unused',NULL);
  INSERT INTO shows VALUES(1,'cape-town','2099-01-01','19:00','active',0,'{}','{}','{}'),
    (2,'johannesburg','2099-01-02','19:00','active',0,'{}','{}','{}');
  INSERT INTO customers VALUES(1,'Fictional',NULL);
  INSERT INTO bookings(id,ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,archived,imported)
  VALUES (1,'ZNG-ABC123',1,1,'online',2,'confirmed','fully_paid','golden-circle',300,300,0,0,1),
    (2,'ZNG-ABC124',2,1,'online',2,'confirmed','fully_paid','golden-circle',600,600,0,0,1),
    (3,'ZNG-ABC125',2,1,'online',2,'confirmed','fully_paid','golden-circle',600,600,0,1,1);`);
const owner={id:'owner',role:'owner',name:'Owner'} as const;
const person={id:'staff',role:'reviewer',name:'Staff'} as const;
const admin={user:owner,check(){},checkFresh(){}};
const access={...admin,user:person};
const confirm={accepted:true,version:adminIpUndertaking.version};
const command=(role:string)=>{const {id:target,revision,version}=staffList(owner)[0];return {target,revision,version,role,venues:role?['cape-town']:[]}};
test('terms are explicit, current, immutable and bound to the paired generation',()=>{
  assert.ok(requiresTerms(owner));
  assert.equal(requiresTerms(person),false);
  assert.throws(()=>acceptTerms(access,confirm),{status:403});
  assert.throws(()=>acceptTerms(admin,{...confirm,accepted:false}),{status:400});
  assert.throws(()=>acceptTerms(admin,{...confirm,version:'old'}),{status:400});
  acceptTerms(admin,confirm);acceptTerms(admin,confirm);
  assert.equal(requiresTerms(owner),false);
  assert.equal(termsRegister(owner).length,1);
  assert.throws(()=>termsRegister(person),{status:403});
  assert.throws(()=>store.exec('DELETE FROM staff_acceptances'),/Immutable/);
  assert.equal(staffList(owner).length,1);
});
test('grant and revoke require a fresh owner, compare identity version and revision and revoke sessions atomically',()=>{
  const grant=command('concierge');
  assert.throws(()=>changeStaff(access,grant),{status:403});
  for(const extra of [{role:'__proto__'},{role:'owner'},{target:'owner'},{venues:['all']},{venues:[]},{permissions:[]}])
    assert.throws(()=>changeStaff(admin,{...grant,...extra}));
  store.exec("INSERT INTO auth_sessions VALUES('unused','staff',1,1); INSERT INTO auth_challenges VALUES('unused','staff',NULL,1)");
  let checks=0;
  assert.throws(()=>changeStaff({...admin,checkFresh(){if(++checks===2)throw Error('revoked')}},grant),/revoked/);
  assert.ok(store.prepare('SELECT 1 FROM auth_sessions').get());
  assert.equal(canStaff(person,'tickets:validate'),false);
  changeStaff(admin,grant);
  for(const table of ['auth_sessions','auth_challenges'])assert.equal(store.prepare('SELECT 1 FROM '+table).get(),undefined);
  assert.throws(()=>changeStaff(admin,grant),{status:409});
  assert.ok(requiresTerms(person));acceptTerms(access,confirm);
  assert.equal(requiresTerms(person),false);
  assert.equal(canStaff(person,'tickets:validate','cape-town'),true);
  assert.throws(()=>processAdmission(access,{show:2,action:'inspect',entry:'ZNG-ABC124'}),{status:403});
  assert.throws(()=>readBookingContact(person,'ZNG-ABC123'),{status:403});
});
test('each role uses its release permission set with independent finance, location and private case gates',()=>{
  const permissions=new Set<Permission>(Object.values(rolePermissions).flat());
  for(const role of Object.keys(rolePermissions) as AdminRole[]){
    changeStaff(admin,command(role));
    for(const permission of permissions){
      assert.equal(canStaff(person,permission,'cape-town'),rolePermissions[role].includes(permission));
      assert.equal(canStaff(person,permission,'johannesburg'),false);
    }
    assert.throws(()=>paymentRecord(person,'ZNG-ABC123'),{status:403});
    assert.equal(canPreview(person),false);
    const grants={permitted:staffLinks(person),analytics:canStaff(person,'analytics:read'),
      accounts:!!accountVenues(person).length,operational:operationalAccess(person),
      notices:!!noticeScope(person).length,secret:managesSecret(person),packages:canStaff(person,'settings:manage')};
    const menu=(route:string)=>{
      const url=new URL(route,'http://localhost:4270');
      return destinations(person,grants,url.pathname,url.searchParams,url.hash);
    };
    const model=menu(grants.permitted[0]);
    const commands=new Set(model.entries.map(entry=>entry.href));
    const links=model.sections.flatMap(s=>s.links.flatMap(d=>'items' in d?d.items:[d]));
    assert.equal(new Set(links.map(d=>d.href)).size,links.length,role);
    for(const {href} of links){
      assert.ok(commands.has(href),role+' '+href);
      assert.equal(menu(href).current,href,role+' '+href);
    }
    for(const href of grants.permitted)assert.ok(commands.has(href),role+' '+href);
    for(const href of ['/settings','/operations','/operations/maintenance','/settings/promotions','/payments/reviews','/verification']){
      assert.equal(commands.has(href),false,role+' '+href);
    }
    assert.ok(commands.has(model.home));
    assert.equal(commands.has('/bookings/new'),canStaff(person,'bookings:manage'));
    assert.equal(commands.has('/customers?id=new'),canStaff(person,'bookings:manage'));
    assert.equal(commands.has('/reports/forecast'),grants.analytics);
    assert.equal(commands.has('/payments/accounts'),grants.accounts);
    assert.equal(commands.has('/communications/operations'),grants.operational);
    assert.equal(commands.has('/communications/feedback'),grants.permitted.includes('/communications'));
    const guestMenu=menu('/book').entries.map(d=>d.href);
    assert.ok(guestMenu.includes('/communications/reviews/guest'));
    assert.ok(!guestMenu.includes('/communications/reviews/published'));
    assert.ok(!commands.has('/communications/reviews/published'));
    assert.equal(menu('/communications/feedback/guest').current,'/communications?mine=1');
    assert.equal(commands.has('/communications/staff'),grants.notices);
    assert.equal(commands.has('/corporate?mode=packages'),grants.packages);
    assert.equal(menu('/book').entries.some(d=>d.href==='/bookings/new'),false);
  }
});
test('concierge and floor manager register exports preserve inherited financial fields only at the assigned venue',()=>{
  for(const role of ['concierge','floor-manager']){
    changeStaff(admin,command(role));
    assert.equal(canStaff(person,'bookings:manage'),false);
    assert.equal(canStaff(person,'tickets:validate','cape-town'),true);
    assert.throws(()=>report(person,{},'performance'),{status:403});
    assert.throws(()=>paymentRecord(person,'ZNG-ABC123'),{status:403});
    const rows=exportRows(person,{});
    assert.deepEqual(rows.map(row=>[row[0],row[5],...row.slice(11,14)]),[['ZNG-ABC123','Cape Town',3,3,0]]);
    for(const filter of [{venue:'johannesburg'},{show:'2'},{q:'ZNG-ABC124'},{archived:'1'}])
      assert.deepEqual(exportRows(person,filter),[]);
    changeStaff(admin,{...command(role),venues:['johannesburg']});
    assert.deepEqual(exportRows(person,{}).map(r=>r[0]),['ZNG-ABC124']);
    assert.deepEqual(exportRows(person,{archived:'1'}).map(r=>r[0]),['ZNG-ABC125']);
    assert.deepEqual(exportRows(person,{venue:'cape-town'}),[]);
    changeStaff(admin,command(''));
    assert.throws(()=>exportRows(person,{}),{status:403});
  }
});
test('direct detail, archived reference, notes, report and export do not widen the selected venue',()=>{
  changeStaff(admin,command('box-office'));
  assert.equal(register(scopedFilters(person,'bookings:manage',{})).total,1);
  assert.equal(lookup('ZNG-ABC124',person),undefined);
  assert.throws(()=>bookingActivity(person,'ZNG-ABC124'),{status:403});
  assert.throws(()=>readBookingContact(person,'ZNG-ABC124'),{status:403});
  const cross=readBookingContact(owner,'ZNG-ABC124');
  assert.throws(()=>saveBookingContact(person,{...cross,values:{...cross.values,notes:'test'},request:randomUUID()},access.check),{status:403});
  const local=readBookingContact(person,'ZNG-ABC123');
  saveBookingContact(person,{...local,values:{...local.values,notes:'test'},request:randomUUID()},access.check);
  assert.equal(readBookingContact(owner,local.ref).values.notes,'test');
  assert.equal(report(person,{},'performance').sum.total,300);
  for(const filter of [{venue:'johannesburg'},{show:'2'},{q:'ZNG-ABC125'},{archived:'1'}]){
    assert.equal(report(person,filter,'performance').sum.count,0);
    assert.equal(exportRows(person,filter).length,0);
  }
  assert.equal(exportRows(person,{}).length,1);
  changeStaff(admin,command('finance'));
  assert.equal(report(person,{},'created').sum.total,300);
  assert.throws(()=>exportRows(person,{}),{status:403});
  const stale=command('marketing');
  store.exec("UPDATE auth_accounts SET version=version+1 WHERE id='staff'");
  assert.equal(canStaff(person,'analytics:read'),false);
  assert.throws(()=>changeStaff(admin,stale),{status:409});
  changeStaff(admin,command('marketing'));
  assert.equal(requiresTerms(person),true);
  changeStaff(admin,command(''));
  assert.equal(canStaff(person,'communications:manage'),false);
});
test('cross-venue transfers redact each historical stop and restrict prior floor and booking activity before pagination',()=>{
  changeStaff(admin,command('box-office'));
  const ref='ZNG-ABC123';
  const event=store.prepare('INSERT INTO events(actor,action,target,data) VALUES(?,?,?,?)');
  store.exec(`INSERT INTO tables(id,show_id,code,zone,status,physical,configured,override) VALUES
    (1,1,'Visible','golden-circle','available',1,1,0),(2,2,'Private','golden-circle','available',1,1,0)`);
  const local={show:1,venue:'cape-town',date:'2099-01-01',time:'19:00',table:'Visible'};
  const remote={show:2,venue:'johannesburg',date:'2099-01-02',time:'19:00',table:'Private'};
  event.run('staff','booking.show-transfer',ref,JSON.stringify({before:local,after:remote}));
  for(let n=0;n<27;n++)event.run('outside','ticket.name-edited',ref,'{}');
  event.run('outside','floor.saved','2',JSON.stringify({bookings:[{id:1,table:2}]}));
  event.run('staff','booking.show-transfer',ref,JSON.stringify({before:remote,after:local}));
  event.run('staff','floor.saved','1',JSON.stringify({bookings:[{id:1,table:1}]}));
  const scoped=bookingActivity(person,ref)!;
  assert.equal(scoped.next,undefined);
  assert.equal(scoped.activity[0].tableCode,'Visible');
  assert.deepEqual(scoped.activity[1].transfer,{before:null,after:local});
  assert.deepEqual(scoped.activity[2].transfer,{before:local,after:null});
  assert.doesNotMatch(JSON.stringify(scoped),/johannesburg|Private|outside|2099-01-02/);
  const full=bookingActivity(owner,ref)!;
  assert.ok(full.next);
  assert.deepEqual(full.activity[1].transfer,{before:remote,after:local});
  assert.equal(full.activity[2].tableCode,'Private');
  assert.doesNotMatch(JSON.stringify(bookingActivity(person,ref,full.next)),/johannesburg|Private|outside|2099-01-02/);
});

import {acknowledge,auditLog} from '../lib/audit';
import {audit} from '../lib/db';
test('audit access filters the original venue before page boundaries, limits data and acknowledges each alert once',()=>{
  assert.throws(()=>auditLog(person,{}),{status:403});
  changeStaff(admin,command('venue-manager'));
  store.exec("INSERT INTO events(actor,action,target,data,created) VALUES ('tester','booking.created','ZNG-ABC123','{\"atVenue\":\"cape-town\"}','2026-12-25 22:00:00')");
  for(let i=0;i<32;i++)audit('tester','booking.settled','ZNG-ABC123',{paid:i,raw:'hidden'});
  audit('outside','booking.settled','ZNG-ABC124',{paid:45});
  audit('local-operator','auth.reset','other');
  const alert=auditLog(owner,{category:'auth'}).rows[0];
  assert.equal(auditLog(person,{category:'auth'}).rows.length,0);
  assert.throws(()=>acknowledge(access,alert.id),{status:403});
  const first=auditLog(person,{action:'booking.settled'});
  assert.equal(first.rows.length,25);assert.ok(first.older);
  assert.doesNotMatch(JSON.stringify(first.rows),/hidden|outside|raw/);
  audit('tester','booking.settled','ZNG-ABC123',{paid:100});
  const second=auditLog(person,{action:'booking.settled',older:first.older!});
  assert.equal(second.rows.length,7);
  assert.equal(auditLog(person,{from:'2026-12-26',to:'2026-12-26',action:'booking.created'}).rows.length,1);
  assert.equal(auditLog(person,{venue:'johannesburg'}).rows.length,0);
  assert.equal(auditLog(owner,{venue:'johannesburg',actor:'outside',q:'settled'}).rows.length,1);
  assert.throws(()=>acknowledge({...admin,checkFresh(){throw Error('expired')}},alert.id),/expired/);
  assert.deepEqual(acknowledge(admin,alert.id),{acknowledged:true,replay:false});
  assert.deepEqual(acknowledge(admin,alert.id),{acknowledged:true,replay:true});
  assert.equal(auditLog(owner,{category:'auth'}).rows[0].ack,owner.id);
  assert.throws(()=>acknowledge(admin,second.rows[0].id),{status:404});
});

import {cookiePrivacy,savePrivacy} from '../lib/privacy';
import {defaultCookieConsentConfig} from '@/lib/cookieConsentConfig';
test('consent configuration is versioned and independent from the customer profile and marketing',()=>{
  const initial=cookiePrivacy();
  assert.deepEqual(initial.config,{...defaultCookieConsentConfig,...{
    bannerHeading:'Your privacy matters',
    bannerDescription:'We use essential cookies for secure bookings and optional cookies to improve your experience.',
    acceptAllLabel:'Accept all',essentialOnlyLabel:'Essential only',
    marketingDescription:'Allows Google Ads and Meta Pixel to measure advertising effectiveness and booking journeys.'
  }});
  const update={...initial,reset:true};
  assert.throws(()=>savePrivacy(access,update),{status:403});
  assert.throws(()=>savePrivacy(admin,{...update,config:{...initial.config,acceptAllLabel:''}}),{status:400});
  assert.throws(()=>savePrivacy(admin,{...update,config:{...initial.config,consentVersion:100}}),{status:400});
  const changed=savePrivacy(admin,update);
  assert.equal(changed.config.consentVersion,initial.config.consentVersion+1);
  assert.throws(()=>savePrivacy(admin,update),{status:409});
  assert.deepEqual(savePrivacy(admin,{...changed,reset:false}),changed);
});
