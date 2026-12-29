import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {normalizeBookingCustomer} from '@/lib/bookingCreateValidation';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {atomic,db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {changeCustomer,customerDetail} from '../lib/customers';
import {personFields} from '../lib/customer-fields';
import {readBookingContact,saveBookingContact} from '../lib/register-edits';
import {changeStaffSale,staffTickets} from '../lib/staff-sale';
import {managementAnalytics} from '../lib/management-analytics';
import {searchSaleCustomers,resolveSaleCustomer,type SaleCustomer} from '../lib/staff-sale-customer';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const actor=(id:string)=>({user:{id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=actor('owner'),box=actor('box'),peer=actor('peer'),marketing=actor('marketing'),outside=actor('outside');
for(const {user} of [owner,box,peer,marketing,outside]){
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(user.id,user.name,user.role);
  if(user.role==='reviewer')changeStaff(owner,{target:user.id,version:1,revision:0,role:user===marketing.user?'marketing':'box-office-staff',
    venues:[user===outside.user?'johannesburg':'cape-town']});
}
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
for(let i=1;i<=6;i++){
  store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30','active',0,'{}','{}','{}')").run(i,i===6?'johannesburg':'cape-town','2099-04-0'+i);
  store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,'401','golden-circle',6,'available',1,1,0)").run(i);
}
const address=(id:string)=>id+'@example.invalid';
const blank=Object.fromEntries(Object.keys(personFields).map(k=>[k,'']));
function create(id:string,name:string,mobile='',venue='cape-town'){
  const values={...blank,name,mobile,email:address(id),notes:'Internal profile notes'};
  const saved=changeCustomer(owner,{action:'create',tab:'customers',id:null,revision:0,request:randomUUID(),values,venue});
  return {...saved,values};
}
function edit(profile:ReturnType<typeof create>,name:string){
  return changeCustomer(owner,{action:'edit',tab:'customers',id:profile.id,revision:profile.revision,request:randomUUID(),
    values:{...profile.values,name}});
}
const lookup=(lookup:string,show=1)=>searchSaleCustomers(box,{show,lookup}).matches;
const draft={action:'review',show:1,guests:3,option:'deposit',consent:true,ageVersion:ageRestrictionPolicy.version,
  allocations:[{zoneId:'golden-circle',paidPax:2,complimentaryPax:1,complimentaryCategory:'media'}]};
const select=(c:SaleCustomer,show=1)=>({...draft,show,first:c.first,last:c.last,email:c.email,phone:c.phone,
  customerId:c.id,customerStamp:c.stamp});
function payment(input:Record<string,unknown>){
  const quote=changeStaffSale(box,input);
  assert.ok(quote.revision);
  return {...input,action:'pay',request:randomUUID(),revision:quote.revision};
}
const counts=()=>store.prepare(`SELECT (SELECT count(*) FROM customers) people,(SELECT count(*) FROM bookings) orders,
  (SELECT count(*) FROM receipts) receipts,(SELECT count(*) FROM tickets) tickets`).get();

test('staff lookup returns only scoped contact fields, is bounded, and checks fresh access again at completion',()=>{
  const p=create('visible','Visible Fictional Person','+27821234567');
  const foreign=create('foreign','Visible Other','','johannesburg');
  const [hit]=lookup('visible@example.invalid');
  assert.deepEqual(Object.keys(hit).sort(),['email','first','id','last','phone','stamp']);
  assert.deepEqual([hit.first,hit.last,hit.id],['Visible','Fictional Person',p.id]);
  assert.deepEqual(lookup('082 123 4567'),[hit]);
  assert.deepEqual(lookup('Visible'),[hit]);
  assert.deepEqual(lookup(foreign.values.email),[]);
  assert.equal(searchSaleCustomers(outside,{show:6,lookup:'Visible'}).matches[0].id,foreign.id);
  for(const a of [outside,marketing])assert.throws(()=>searchSaleCustomers(a,{show:1,lookup:'Visible'}),{status:403});
  for(const input of [{lookup:'a',show:1},{lookup:'%',show:1},{lookup:'Visible',show:1,id:p.id},{lookup:'a'.repeat(255),show:1}])
    assert.throws(()=>searchSaleCustomers(box,input),{status:400});
  for(let i=0;i<6;i++)create('bounded'+i,'Bounded Record '+i);
  const limited=searchSaleCustomers(box,{show:1,lookup:'bounded'});
  assert.ok(limited.more&&limited.matches.length===5);
  let checks=0;
  assert.throws(()=>searchSaleCustomers({...box,checkFresh(){if(++checks===2)throw Error('Expired')}},{show:1,lookup:'Visible'}),/Expired/);
  assert.equal(checks,2);
});

test('selected booking preserves CRM, paid amount, immutable purchaser and private order after later profile edits',()=>{
  const original=create('linked','Original Profile','+27829990001');
  const saved=edit(original,'Current Buyer');
  const person=lookup(original.values.email)[0];
  assert.equal(person.id,original.id);
  const pay=payment(select(person));
  const before=counts();
  const {ref}=changeStaffSale(box,pay);
  assert.ok(ref);
  const current=store.prepare(`SELECT b.customer_id,l.customer_id linked,o.actor,b.details,b.paid,r.amount,b.balance,b.total
    FROM bookings b JOIN crm_booking_owner l ON l.booking_id=b.id JOIN guest_orders o ON o.booking_id=b.id
    JOIN receipts r ON r.booking_id=b.id WHERE b.ref=?`);
  const row=current.get(ref)!;
  const d=JSON.parse(String(row.details));
  assert.deepEqual([d.customerMatch,d.customer.name,d.customer.email],['selected','Current Buyer',original.values.email]);
  assert.deepEqual([row.customer_id,row.linked,row.actor],[original.id,original.id,'internal-staff:'+ref]);
  assert.equal(row.paid,row.amount);
  assert.equal(Number(row.paid)+Number(row.balance),row.total);
  assert.equal(counts()?.people,before?.people);
  const detail=()=>customerDetail(owner.user,'customers',original.id);
  assert.equal(detail().customer?.notes,'Internal profile notes');
  assert.equal(detail().customer?.revision,saved.revision);
  edit({...original,...saved},'Later Profile');
  assert.deepEqual(current.get(ref),row);
  assert.equal(detail().history[0].purchaser,'Current Buyer');
  assert.equal(staffTickets(box,ref).tickets.filter(t=>t.valid).length,3);
  assert.deepEqual(changeStaffSale(box,pay),{ref,replay:true});
  assert.equal(counts()?.receipts,Number(before?.receipts)+1);
});

test('a selected profile cannot be substituted, moved between actors or shows, edited, archived or reused after grant change',()=>{
  const first=create('stale','Stale Buyer');
  const other=create('replacement','Different Buyer');
  const chosen=select(lookup(first.values.email,2)[0],2);
  const before=counts();
  for(const patch of [{customerId:other.id},{customerStamp:undefined},{customerId:undefined},{show:3},{last:'Changed'},
    {phone:'+27829990002'},{email:other.values.email}])assert.throws(()=>changeStaffSale(box,{...chosen,...patch}),{status:409});
  assert.throws(()=>changeStaffSale(peer,chosen),{status:409});
  const pay=payment(chosen);
  const saved=edit(first,'Updated Buyer');
  assert.throws(()=>changeStaffSale(box,pay),{status:409});
  const again=select(lookup(first.values.email,2)[0],2);
  changeCustomer(owner,{action:'archive',tab:'customers',id:first.id,revision:saved.revision,request:randomUUID(),reason:'Fictional retirement'});
  assert.deepEqual(lookup(first.values.email),[]);
  assert.throws(()=>changeStaffSale(box,again),{status:409});
  const byPeer=select(searchSaleCustomers(peer,{show:2,lookup:other.values.email}).matches[0],2);
  changeStaff(owner,{target:peer.user.id,role:'',version:1,revision:1,venues:[]});
  assert.throws(()=>changeStaffSale(peer,byPeer),{status:403});
  changeStaff(owner,{target:peer.user.id,role:'box-office-staff',version:1,revision:2,venues:['cape-town']});
  assert.throws(()=>changeStaffSale(peer,byPeer),{status:409});
  assert.deepEqual(counts(),before);
});

test('release identity prefers unique email, requires a compatible unique phone and never infers a link from a name',()=>{
  const known=create('known','Known Person','+27829990003');
  const second=create('second','Second Person','+27829990003');
  const resolve=(name:string,email='',phone='')=>atomic(()=>resolveSaleCustomer(box.user,3,normalizeBookingCustomer({name,email,phone})));
  const unique=resolve('Second Person','KNOWN@EXAMPLE.INVALID','0829990003');
  assert.deepEqual([unique?.id,unique?.match],[known.id,'email']);
  const mobile=resolve('second   PERSON','','0829990003');
  assert.deepEqual([mobile?.id,mobile?.match],[second.id,'mobile']);
  assert.equal(resolve('Known Person'),null);
  assert.equal(resolve('Known Person',address('absent'),'0829990003'),null);
  assert.equal(resolve('Another Person','','0829990003'),null);
  create('shared-one','Shared Contact','+27829990004');
  create('shared-two','Shared Contact','+27829990004');
  assert.equal(resolve('Shared Contact','','0829990004'),null);
  // Restoring an older profile can leave two independently valid contacts with
  // the same email. Require a current positive selection instead of guessing.
  const retired=create('shared-address','Earlier Contact');
  const archive=changeCustomer(owner,{action:'archive',tab:'customers',id:retired.id,revision:retired.revision,
    request:randomUUID(),reason:'Fictional archive'});
  const later=create('shared-address','Later Contact');
  changeCustomer(owner,{action:'restore',tab:'customers',id:retired.id,revision:archive.revision,
    request:randomUUID(),reason:'Fictional restore'});
  assert.throws(()=>resolve('Later Contact',later.values.email),{status:409});
  const matches=lookup(later.values.email,3);
  assert.deepEqual(matches.map(m=>m.id),[retired.id,later.id]);
  assert.ok(changeStaffSale(box,select(matches[1],3)).revision);
  const pay=payment({...draft,show:3,first:'Independent',last:'Purchaser',email:known.values.email,phone:''});
  const {ref}=changeStaffSale(box,pay);
  assert.ok(ref);
  const linked=customerDetail(owner.user,'customers',known.id);
  assert.equal(linked.customer?.name,'Known Person');
  assert.equal(linked.history[0].purchaser,'Independent Purchaser');
  assert.equal(store.prepare("SELECT json_extract(details,'$.customerMatch') source FROM bookings WHERE ref=?").get(ref)?.source,'email');
  assert.deepEqual(lookup(known.values.email).map(p=>p.id),[known.id]);
});

test('late implicit profile edits invalidate settlement, and native repeat orders reuse their original contact only at the same venue',()=>{
  const saved=create('repeat','Repeat Buyer');
  const input={...draft,show:4,first:'Repeat',last:'Buyer',email:saved.values.email,phone:''};
  const pay=payment(input);
  const before=counts();
  edit(saved,'Repeat Changed');
  assert.throws(()=>changeStaffSale(box,pay),{status:409});
  assert.deepEqual(counts(),before);
  const native={...input,email:address('native')};
  const first=changeStaffSale(box,payment(native));
  assert.ok(first.ref);
  const hit=lookup(native.email)[0];
  assert.ok(hit);
  assert.deepEqual(searchSaleCustomers(owner,{show:6,lookup:native.email}).matches,[]);
  const again=changeStaffSale(box,payment({...native,show:5}));
  assert.ok(again.ref);
  const rows=store.prepare('SELECT customer_id FROM bookings WHERE ref IN (?,?)').all(first.ref,again.ref);
  assert.deepEqual(rows.map(r=>r.customer_id),[hit.id,hit.id]);
  const original=readBookingContact(box.user,first.ref);
  const correction=saveBookingContact(box.user,{...original,request:randomUUID(),
    values:{...original.values,name:'Corrected Contact',email:address('corrected')}},box.checkFresh);
  assert.equal(staffTickets(box,first.ref).tickets.length,3);
  saveBookingContact(box.user,{...correction,request:randomUUID(),
    values:{...correction.values,phone:'+27829990010',notes:'Fictional correction'}},box.checkFresh);
  assert.equal(staffTickets(box,first.ref).tickets.length,3);
  const crm=customerDetail(owner.user,'customers',hit.id);
  assert.equal(crm.customer?.name,'Repeat Buyer');
  assert.equal(crm.customer?.email,native.email);
  assert.equal(crm.history.find(row=>row.ref===first.ref)?.purchaser,'Corrected Contact');
  assert.equal(crm.history.find(row=>row.ref===again.ref)?.purchaser,'Repeat Buyer');
  assert.deepEqual(lookup(native.email).map(p=>p.id),[hit.id]);
  assert.deepEqual(lookup(address('corrected')),[]);
  assert.equal(readBookingContact(box.user,again.ref).values.email,native.email);
  // The repeat purchase can be filtered independently of the transaction
  // that established the customer. Use adjacent SAST days at midnight.
  store.prepare("UPDATE bookings SET created='2026-04-01 21:59:59' WHERE ref=?").run(first.ref);
  store.prepare("UPDATE bookings SET created='2026-04-01 22:00:00' WHERE ref=?").run(again.ref);
  const repeat=()=>managementAnalytics(owner,{source:'staff',performanceId:'5',venue:'cape-town',
    bookingCreatedFrom:'2026-04-02',bookingCreatedTo:'2026-04-02'});
  const report=repeat();
  assert.deepEqual([report.core.bookings,report.core.newCustomers,report.core.returningCustomers,
    report.core.completeContactCustomers,report.unknown],[1,0,1,0,0]);
  assert.doesNotMatch(JSON.stringify(report),/Repeat Buyer|Corrected Contact|native@/);
  store.exec("UPDATE shows SET venue='johannesburg' WHERE id=4");
  assert.equal(repeat().unknown,1);
  store.exec("UPDATE shows SET venue='cape-town' WHERE id=4");
  store.prepare("UPDATE bookings SET details=json_set(details,'$.customer.email',?) WHERE ref=?").run(address('unrecorded'),first.ref);
  assert.throws(()=>staffTickets(box,first.ref!),{status:409});
  assert.equal(staffTickets(box,again.ref).tickets.length,3);
  store.prepare("UPDATE bookings SET details=json_set(details,'$.customer.name','Unrecorded Name') WHERE ref=?").run(again.ref);
  assert.throws(()=>staffTickets(box,again.ref!),{status:409});
});

test('late staff authority loss rolls back the new baseline with the booking, tickets and receipt',()=>{
  const email=address('interrupted');
  const pay=payment({...draft,show:3,first:'Interrupted',last:'Profile',email,phone:''});
  const before=counts();
  let checks=0;
  assert.throws(()=>changeStaffSale({...box,checkFresh(){if(++checks===2)throw Error('Expired')}},pay),/Expired/);
  assert.equal(checks,2);
  assert.deepEqual(counts(),before);
  assert.deepEqual(lookup(email),[]);
  assert.equal(store.prepare("SELECT count(*) n FROM customer_profiles WHERE json_extract(data,'$.email')=?").get(email)?.n,0);
});
