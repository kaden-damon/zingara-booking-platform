import {performanceById} from '../lib/availability';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db,atomic} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {changeStaffSale} from '../lib/staff-sale';
import {assignCheckoutTable,temporaryChoices} from '../lib/floor-checkout';
import {staffSaleClaims} from '../lib/floor-contract';
import {manageFloor} from '../lib/floor-operations';
import {readFloor} from '../lib/floor-store';
import {manageBooking} from '../lib/management';
import {changeCustomer} from '../lib/customers';
import {companyFields,personFields} from '../lib/customer-fields';
import {corporateCreate,corporateRecord} from '../lib/corporate-desk';
import {changeCorporate,reviewAllocation} from '../lib/corporate-office';
import {paymentRecord,recordEft} from '../lib/payments';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const actor=(id:string)=>({user:{id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=actor('owner'),office=actor('office'),foreign=actor('other');
for(const {user} of [owner,office,foreign])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(user.id,user.name,user.role);
for(const {user} of [office,foreign])changeStaff(owner,{target:user.id,version:1,revision:0,
  role:'box-office-staff',venues:[user.id==='other'?'johannesburg':'cape-town']});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','now',?)").run(JSON.stringify(defaultVenueSettings));
const zone='golden-circle';
function setup(show:number){
  store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30','active',0,'{}','{}','{}')").run(show,'2099-10-0'+show);
  const add=(code:string,price:number|null,id?:number)=>manageFloor(owner.user,{show,key:randomUUID(),id,
    revision:readFloor(owner.user,show).revision,action:'temporary',code,zone,capacity:4,price,disabled:false,note:''});
  add('Regular',null);
  add('Premium',1320.25);
  return add;
}
function review(show:number){
  const choice=temporaryChoices(show)[0];
  assert.ok(choice);
  const input={show,guests:3,allocations:[{zoneId:zone,paidPax:3,complimentaryPax:0}],option:'deposit',
    first:'Noa',last:'Sample',email:'noa@example.invalid',phone:'+27821234567',consent:true,
    ageVersion:ageRestrictionPolicy.version,rateKey:choice.id+'.'+choice.version};
  const quote=changeStaffSale(office,{...input,action:'review'});
  assert.equal(quote.total,396075);
  const command={...input,action:'pay',request:randomUUID(),revision:quote.revision};
  return {choice,pay:()=>changeStaffSale(office,command)};
}

test('only the last verified available temporary price is listed, with no schema change on read',()=>{
  const count=()=>store.prepare('SELECT count(*) n FROM sqlite_schema').get();
  const original=count();
  assert.deepEqual(temporaryChoices(1),[]);
  assert.deepEqual(count(),original);
  const edit=setup(1);
  const choices=temporaryChoices(1);
  assert.equal(choices.length,1);
  const selected=choices[0];
  assert.deepEqual([selected.code,selected.price,selected.capacity],['Premium',132025,4]);
  const corrupt=['custom_price=1','capacity=10',"status='disabled'","scope='public'",'configured=0','physical=1'];
  for(const change of corrupt)assert.throws(()=>atomic(()=>{
    store.prepare('UPDATE tables SET '+change+' WHERE id=?').run(selected.id);
    assert.deepEqual(temporaryChoices(1),[]);
    throw Error('restore');
  }),/restore/);
  const stale=review(1);
  edit('Premium',1375,selected.id);
  assert.throws(stale.pay,{status:409});
  assert.equal(store.prepare('SELECT count(*) n FROM receipts').get()?.n,0);
  assert.notEqual(temporaryChoices(1)[0].version,selected.version);
});

test('bookings-only staff can claim the quoted unit once, release on cancellation and never gain floor access',()=>{
  const show=2;
  setup(show);
  const {choice,pay}=review(show),other=review(show);
  assert.throws(()=>readFloor(office.user,show),{status:403});
  assert.throws(()=>assignCheckoutTable(office.user,show,1,choice),{status:409});
  assert.throws(()=>atomic(()=>assignCheckoutTable(foreign.user,show,1,choice)),{status:403});
  const {ref}=pay();
  assert.ok(ref);
  assert.equal(pay().replay,true);
  assert.throws(other.pay,{status:409});
  assert.deepEqual(temporaryChoices(show),[]);
  const plan=readFloor(owner.user,show),p=plan.parties[0];
  assert.equal(plan.revision,3);
  assert.deepEqual(p.contract?.zones,[{zone,guests:3,tables:[choice.id]}]);
  assert.equal(staffSaleClaims(show,p.id).owned.length,1);
  const preview=manageBooking(office,{action:'cancellation-preview',ref},true);
  assert.ok('revision' in preview);
  manageBooking(office,{action:'cancel',request:randomUUID(),revision:preview.revision,ref,reason:'Fictional cancellation'},true);
  assert.equal(temporaryChoices(show)[0].id,choice.id);
  assert.notEqual(temporaryChoices(show)[0].version,choice.version);
  assert.throws(()=>readFloor(office.user,show),{status:403});
});

test('late claim failure rolls back checkout, tickets, ledger and inventory',()=>{
  const show=3;
  setup(show);
  const {pay,choice}=review(show);
  const counts=()=>['bookings','tickets','receipts','floor_changes','floor_contract_claims','events','guest_orders']
    .map(table=>store.prepare('SELECT count(*) n FROM '+table).get()?.n);
  const before=counts();
  store.exec(`CREATE TRIGGER reject_checkout_claim AFTER INSERT ON floor_contract_claims
    BEGIN UPDATE tables SET custom_price=1 WHERE id=new.table_id; END`);
  try{assert.throws(pay,{status:409})}finally{store.exec('DROP TRIGGER reject_checkout_claim')}
  assert.deepEqual(counts(),before);
  assert.deepEqual(temporaryChoices(show),[choice]);
  assert.ok(pay().ref);
});

test('Corporate Direct retains the exact priced claim through deferred invoicing or an initial deposit and final settlement',()=>{
  const blank=(fields:Record<string,string>)=>Object.fromEntries(Object.keys(fields).map(k=>[k,'']));
  const base={action:'create',id:null,revision:0,venue:'cape-town'};
  const firm=changeCustomer(owner,{...base,tab:'companies',request:randomUUID(),values:{...blank(companyFields),legalName:'Sample Company'}});
  const person=changeCustomer(owner,{...base,tab:'customers',request:randomUUID(),
    values:{...blank(personFields),name:'Eli Snow',email:'eli@example.invalid',mobile:'+27821234599'}});
  changeCustomer(owner,{tab:'customers',id:person.id,action:'link',request:randomUUID(),revision:1,companyRevision:1,company:firm.id});
  for(const show of [4,5]){
    setup(show);
    const data=corporateCreate(office,show);
    const rate=data.rates.find(r=>r.table)!;
    const request={show,version:data.version,guests:3,allocations:[{zoneId:zone,paidPax:3,complimentaryPax:0}],
      rateKey:rate.key,extras:[],...(show===5?{option:'deposit'}:{})};
    const {ticket,discount,gratuity,total,proof}=reviewAllocation(office,{...request,action:'review-allocation'});
    const input={...request,action:'create',request:randomUUID(),contact:data.contacts[0].key,search:'',attending:'',requests:'',
      ageVersion:ageRestrictionPolicy.version,consent:true,ticket,discount,gratuity,total,allocationProof:proof,
      basis:show===4?'invoice-outstanding':'online',seating:[{zoneId:zone,pax:3}]};
    const ref=changeCorporate(office,input).ref!;
    assert.ok(changeCorporate(office,input).replay);
    const saved=corporateRecord(office,ref);
    assert.deepEqual(saved.tables,[{code:'Premium',zone}]);
    assert.deepEqual(saved.tickets,[]);
    assert.equal(saved.state.ticket,396075);
    assert.deepEqual(temporaryChoices(show),[]);
    recordEft(owner,{ref,confirmed:true,note:'Fictional payment',version:paymentRecord(owner.user,ref).version,
      bank:'Fiction '+randomUUID(),request:randomUUID(),received:'2026-01-01',amount:(saved.balance/100).toFixed(2)});
    const paid=corporateRecord(owner,ref);
    assert.equal(paid.tickets.length,3);
    assert.deepEqual(paid.tables,saved.tables);
    assert.equal(readFloor(owner.user,show).parties[0].contract?.zones[0].tables[0],rate.table!.id);
  }
});

test('approved staff capacity stays separate from a sold-out public zone, including concurrent edits and stale extra stock',()=>{
  const show=6;
  setup(show);
  const area=()=>corporateCreate(office,show).show.sections.find(z=>z.zone===zone)!;
  const website=()=>performanceById(show)!.offers.find(z=>z.zone===zone)!.remaining;
  const base=website();
  assert.ok(base>0);
  assert.equal(area().remaining,base+8);
  store.prepare("INSERT INTO customers(id,name) VALUES(800,'Fictional guest')").run();
  store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,imported)
    VALUES('ZNG-FULL',?,800,'online',?,'confirmed','fully_paid',?,100,100,0,1)`).run(show,base,zone);
  assert.deepEqual([website(),area().base,area().remaining],[0,0,8]);
  const {choice,pay}=review(show);
  assert.ok(pay().ref);
  assert.deepEqual([website(),area().remaining],[0,5]);
  const regular=readFloor(owner.user,show).units.find(t=>t.code==='Regular')!;
  const edit=()=>manageFloor(owner.user,{show,key:randomUUID(),id:regular.id,revision:readFloor(owner.user,show).revision,
    action:'temporary',code:regular.code,zone,capacity:0,price:null,disabled:true,note:''});
  edit();
  assert.equal(area().remaining,1);
  const input={action:'review',show,guests:3,allocations:[{zoneId:zone,paidPax:3,complimentaryPax:0}],option:'full',
    first:'Sky',last:'Example',email:'sky@example.invalid',phone:'+27821234567',consent:true,ageVersion:ageRestrictionPolicy.version};
  assert.throws(()=>changeStaffSale(office,input),/capacity/);
  store.prepare('UPDATE tables SET capacity=80 WHERE id=?').run(choice.id);
  assert.deepEqual([website(),area().remaining],[0,0]);
});

test('a priced temporary unit does not grant an exception to Standard booth limits',()=>{
  const show=7;
  setup(show);
  manageFloor(owner.user,{show,key:randomUUID(),revision:readFloor(owner.user,show).revision,action:'temporary',
    code:'Private',zone:'royal-booths',capacity:8,price:1500,disabled:false,note:''});
  const rate=corporateCreate(office,show).rates.find(r=>r.table?.code==='Private')!;
  assert.ok(rate);
  const submit=(guests:number)=>changeStaffSale(office,{action:'review',rateKey:rate.key,show,guests,
    allocations:[{zoneId:'royal-booths',paidPax:guests,complimentaryPax:0}],option:'full',first:'Sky',last:'Example',
    email:'sky@example.invalid',phone:'+27821234567',consent:true,ageVersion:ageRestrictionPolicy.version});
  assert.throws(()=>submit(2),/guest count/);
  assert.equal(submit(6).total,900000);
});
