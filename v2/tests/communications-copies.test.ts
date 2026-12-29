import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {atomic,db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {personFields,companyFields} from '../lib/customer-fields';
import {changeCustomer} from '../lib/customers';
import {corporateCreate} from '../lib/corporate-desk';
import {changeCorporate} from '../lib/corporate-office';
import {changeStaffSale} from '../lib/staff-sale';
import {dailyReviews,runDaily,updateDaily} from '../lib/communications-daily';
import type {Access} from '../lib/access';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const venue='cape-town',day=86400000,first=Date.parse('2099-01-01T08:00:00+02:00');
function account(id:string):Access{
  const role=id==='owner'?'owner':'reviewer';
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(id,id,role);
  return {user:{id,name:id,role},check(){},checkFresh(){}};
}
const owner=account('owner'),manager=account('manager'),staff=account('staff'),other=account('other');
for(const {user} of [manager,staff,other])changeStaff(owner,{target:user.id,version:1,revision:0,
  role:user===staff.user?'venue-manager':'super-admin',venues:[user===other.user?'johannesburg':venue]});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(defaultVenueSettings));
for(const id of [1,2,3])store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,'{}','{}','{}')").run(id,'2099-01-1'+id);
const preview=(actor=owner)=>dailyReviews(actor.user,first);
const run=(index:number)=>atomic(()=>runDaily(first+index*day));
const refs=(actor:Access,index:number)=>preview(actor).history.filter(entry=>entry.day==='2099-01-0'+(index+1))
  .flatMap(entry=>entry.items.map(item=>item.ref)).sort();
const standard='management-standard-booking-reviews',corporate='management-corporate-booking-reviews';
const subscribe=(actor:Access,topic:string,enabled=true,revision=0)=>updateDaily(actor,{action:'subscription',topic,enabled,revision});
function staffSale(actor:Access,show:number){
  const fields={show,guests:3,first:'Fictional',last:'Guest',email:'fiction@example.invalid',phone:'+27821234567',
    option:'deposit',consent:true,ageVersion:ageRestrictionPolicy.version,
    allocations:[{zoneId:'golden-circle',paidPax:2,complimentaryPax:1,complimentaryCategory:'media'}]};
  const {revision}=changeStaffSale(actor,{...fields,action:'review'});
  const {ref}=changeStaffSale(actor,{...fields,revision,action:'pay',request:randomUUID()});
  assert.ok(ref);
  return ref;
}
function corporateSale(){
  const blank=(fields:Record<string,string>)=>Object.fromEntries(Object.keys(fields).map(k=>[k,'']));
  const base={action:'create',id:null,revision:0,venue};
  const firm=changeCustomer(owner,{...base,tab:'companies',request:randomUUID(),
    values:{...blank(companyFields),legalName:'Fictional Media'}});
  const person=changeCustomer(owner,{...base,tab:'customers',request:randomUUID(),
    values:{...blank(personFields),name:'Lia Snow',email:'lia@example.invalid',mobile:'+27824445555'}});
  changeCustomer(owner,{tab:'customers',id:person.id,action:'link',request:randomUUID(),revision:1,companyRevision:1,company:firm.id});
  const d=corporateCreate(owner,1);
  const {ref}=changeCorporate(owner,{action:'create',show:1,version:d.version,request:randomUUID(),contact:d.contacts[0].key,search:'',
    attending:'Ella Snow',requests:'',ageVersion:ageRestrictionPolicy.version,consent:true,guests:5,
    ticket:100000,gratuity:12500,discount:0,total:112500,basis:'invoice-outstanding',
    seating:[{zoneId:'middle-ring',pax:5}],extras:[]});
  assert.ok(ref);
  return ref;
}
test('management copies use explicit independent selections, scope, personal opt-out, durable claims and current assignment',()=>{
  const direct=corporateSale(),own=staffSale(owner,2),sale=staffSale(staff,3);
  updateDaily(owner,{action:'daily',enabled:true,time:'08:00',subject:'Review {{reportDate}}',revision:0},first-day);
  assert.deepEqual(preview(manager).copies.map(p=>p.enabled),[false,false]);
  assert.deepEqual(preview(staff).copies,[]);
  assert.throws(()=>subscribe(staff,standard),{status:403});
  assert.throws(()=>subscribe(manager,'staff-issue-resolution'),{status:400});
  let checks=0;
  assert.throws(()=>subscribe({...manager,checkFresh(){if(++checks===2)throw Error('Revoked')}},standard),/Revoked/);
  assert.deepEqual(preview(manager).copies.map(p=>p.enabled),[false,false]);
  subscribe(manager,standard);
  assert.throws(()=>subscribe(manager,standard),{status:409});
  subscribe(other,standard);
  subscribe(other,corporate);
  subscribe(owner,corporate);
  subscribe(staff,'daily-booking-review',false);
  store.exec("CREATE TRIGGER block_copy BEFORE INSERT ON booking_digest_copies BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  assert.throws(()=>run(0),/interrupted/);
  assert.equal(store.prepare('SELECT count(*) n FROM booking_digests').get()?.n,0);
  store.exec('DROP TRIGGER block_copy');
  assert.equal(run(0),3);
  assert.equal(run(0),0);
  assert.deepEqual(refs(other,0),[]);
  assert.deepEqual(refs(owner,0),[direct,own].sort());
  assert.equal(preview(owner).history.length,1);
  assert.deepEqual(refs(manager,0),[own,sale].sort());
  assert.equal(preview(manager).history.length,2);
  assert.ok(preview(manager).history.every(h=>h.subject.endsWith('(management copy)')));
  assert.deepEqual(refs(staff,0),[]);
  subscribe(manager,corporate);
  subscribe(manager,standard,false,1);
  subscribe(owner,'daily-booking-review',false);
  assert.equal(run(0),0);
  assert.equal(run(1),2);
  assert.deepEqual(refs(owner,1),[direct]);
  assert.deepEqual(refs(manager,1),[direct]);
  assert.deepEqual(refs(manager,0),[own,sale].sort());
  subscribe(manager,standard,true,2);
  assert.equal(run(2),3);
  assert.deepEqual(refs(manager,2),[own,sale,direct].sort());
  assert.equal(store.prepare("SELECT count(*) n FROM booking_digest_copies WHERE actor='manager' AND day='2099-01-03'").get()?.n,2);
  assert.throws(()=>store.exec('DELETE FROM booking_digest_copies'),/Retain/);
  assert.throws(()=>store.exec("UPDATE booking_digest_copies SET subject='different'"),/Immutable/);
  store.exec('SAVEPOINT receipt');
  try{
    store.prepare('UPDATE receipts SET fee=fee+1 WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)').run(sale);
    assert.deepEqual(refs(manager,2),[own,direct].sort());
  }finally{store.exec('ROLLBACK TO receipt; RELEASE receipt')}
  for(const [revision,role] of [[1,'venue-manager'],[2,'super-admin']]){
    changeStaff(owner,{target:'manager',version:1,revision,role,venues:[venue]});
    assert.deepEqual(preview(manager).history,[]);
    assert.ok(preview(manager).copies.every(copy=>!copy.enabled));
  }
  assert.equal(run(3),1);
  subscribe(manager,corporate,true,1);
  assert.equal(run(4),2);
  assert.deepEqual(refs(manager,4),[direct]);
  store.exec("UPDATE auth_accounts SET version=2 WHERE id='manager'; UPDATE staff_grants SET account_version=2 WHERE actor='manager'");
  assert.deepEqual(preview(manager).history,[]);
  assert.ok(preview(manager).copies.every(copy=>!copy.enabled));
  assert.equal(run(5),1);
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});
