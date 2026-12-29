import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff,staffList} from '../lib/staff';
import {potentialDuplicates} from '../lib/customer-duplicates';
import {customerDetail,customerDirectory,changeCustomer} from '../lib/customers';
import {customerExtract,customerFile} from '../lib/customer-export';
import {personFields,companyFields,projectionKey} from '../lib/customer-fields';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import type {Actor} from '../lib/common';
import {blankCorporate} from '../lib/corporate-request';
process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const owner:Actor={id:'owner',role:'owner',name:'Owner'};
const guest:Actor={id:'guest',role:'reviewer',name:'Guest'};
const box={...guest,id:'box'},marketing={...guest,id:'marketing'};
const access=(user=owner)=>({user,check:()=>{},checkFresh:()=>{}});
const config=structuredClone(defaultVenueSettings);
for(const v of ['cape-town','johannesburg'] as const)Object.assign(config.operationalSettings.publicBookings[v],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const insert=store.prepare("INSERT INTO shows VALUES(?,?,?,'18:00','active',0,'{}','{}','{}')");
insert.run(1,'cape-town','2099-06-01');insert.run(2,'johannesburg','2099-07-01');
installAuth(store);staffList(owner);
for(const [id,role] of [['box','box-office-staff'],['marketing','marketing']]){
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','fiction','fiction','fiction')").run(id,id);
  store.prepare("INSERT INTO staff_grants VALUES(?,1,?,'[\"cape-town\"]',1)").run(id,role);
}
const blank=(fields:Record<string,string>)=>Object.fromEntries(Object.keys(fields).map(k=>[k,'']));
const base={action:'create',id:null,tab:'customers',revision:0,venue:'cape-town'};
const record=(values:Record<string,string>,extra:Record<string,unknown>={})=>({...base,values:{...blank(personFields),...values},...extra,request:randomUUID()});
const company=(legalName:string,extra:Record<string,string>={})=>({...base,tab:'companies',request:randomUUID(),values:{...blank(companyFields),legalName,...extra}});
const query={action:'export',columns:['name','company','mobile','bookings','guests','value','payments','unitemised','outstanding','marketing'],
  format:'csv',venue:'all',scopes:['all'],archived:'active',from:'',to:'',kind:'all',marketing:false,selectedIds:null,search:''};
const contact={name:'Max García',email:'max@example.invalid',mobile:'+27821234567'};
function buy(patch:Partial<GuestDraft>={}){
  const draft:GuestDraft={kind:'booking',showId:1,venue:'cape-town',zone:'golden-circle',guests:2,attending:'Attending Person',
    phone:'+27829990123',first:'Pat',last:'Buyer',email:'buyer@example.invalid',consent:true,callback:false,
    requests:'',ageVersion:ageRestrictionPolicy.version,company:'',meals:{},...patch};
  return placeGuest(guest.id,draft,randomUUID(),reviewGuest(draft).version,true);
}
test('role and venue bound profile edits preserve financial, purchaser and attending snapshots through re-open',()=>{
  const order=buy(),other=buy({showId:2,venue:'johannesburg',email:'outside@example.invalid'});
  const read=(ref:string)=>store.prepare('SELECT customer_id,paid,balance,total,details FROM bookings WHERE ref=?').get(ref)!;
  const original=read(order.ref),id=Number(original.customer_id);
  const outside=Number(read(other.ref).customer_id);
  assert.equal(customerDirectory(box,'customers',{}).total,1);
  assert.equal(customerDirectory(marketing,'customers',{}).total,1);
  assert.throws(()=>customerDirectory(guest,'customers',{}),{status:403});
  assert.throws(()=>customerDirectory(box,'customers',{venue:'johannesburg'}),{status:403});
  assert.throws(()=>customerDetail(box,'customers',outside),{status:404});
  const edit=record({...contact,notes:'Relationship note'},{id,action:'edit'});
  assert.throws(()=>changeCustomer(access(marketing),edit),{status:403});
  let checks=0;
  assert.throws(()=>changeCustomer({...access(box),checkFresh:()=>{if(++checks===2)throw Error('Revoked')}},edit),/Revoked/);
  assert.equal(customerDetail(box,'customers',id).customer?.revision,0);
  assert.equal(changeCustomer(access(box),edit).revision,1);
  assert.equal(changeCustomer(access(box),edit).replay,true);
  assert.throws(()=>changeCustomer(access(box),{...edit,request:randomUUID()}),{status:409});
  const item=customerDetail(box,'customers',id);
  assert.equal(item.customer?.name,'Max García');assert.equal(item.customer?.notes,'Relationship note');
  assert.equal(item.history[0].purchaser,'Pat Buyer');assert.equal(item.history[0].attending,'Attending Person');
  assert.deepEqual(read(order.ref),original);
  assert.throws(()=>changeCustomer(access(box),record(contact)),{status:409});
  assert.throws(()=>changeCustomer(access(box),record({name:contact.name,mobile:'082 123 4567'})),{status:409});
  const separate=record({name:contact.name,email:'different@example.invalid'});
  assert.ok(changeCustomer(access(box),separate).id!==id);
  assert.throws(()=>changeCustomer(access(box),{...edit,request:randomUUID(),revision:1,action:'archive',reason:'Not authorised'}),{status:403});
  assert.throws(()=>store.prepare('DELETE FROM customer_actions').run());
});
test('legal identity conflict guards, venue restrictions, contact link history and archive/restore',()=>{
  assert.throws(()=>changeCustomer(access(),company('Rejected',{vatNumber:'123'})),{status:400});
  const firm=changeCustomer(access(),company('Lake & Pine Ltd',{vatNumber:'4123456789',registrationNumber:'100-20'}));
  assert.throws(()=>changeCustomer(access(),company('Lake & Pine')),{status:409});
  assert.throws(()=>changeCustomer(access(),company('Different',{registrationNumber:'100/20'})),{status:409});
  assert.throws(()=>changeCustomer(access(),company('Another',{vatNumber:'4123456789'})),{status:409});
  const id=customerDirectory(box,'customers',{search:'max@example.invalid'}).customers[0].id;
  const command={id,tab:'customers',revision:1,companyRevision:1,company:firm.id,action:'link',request:randomUUID()};
  const other=changeCustomer(access(),{...company('Outside'),venue:'johannesburg'});
  assert.throws(()=>changeCustomer(access(box),{...command,company:other.id}),{status:404});
  assert.throws(()=>changeCustomer(access(),{...command,company:other.id}),{status:409});
  changeCustomer(access(box),command);
  assert.equal(customerDirectory(box,'customers',{search:'Lake & Pine'}).total,1);
  const info=customerDetail(box,'companies',firm.id);
  assert.equal(info.history.length,1);assert.equal(info.contacts[0].id,id);
  const archive={id:firm.id,tab:'companies',action:'archive',request:randomUUID(),revision:1,reason:'Fictional record closed'};
  changeCustomer(access(),archive);
  assert.equal(customerDirectory(owner,'companies',{archived:'archived'}).total,1);
  assert.equal(customerDirectory(owner,'customers',{search:'Lake & Pine'}).total,0);
  changeCustomer(access(),{...archive,revision:2,request:randomUUID(),action:'restore'});
  assert.equal(customerDirectory(owner,'customers',{search:'Lake & Pine'}).total,1);
  changeCustomer(access(box),{...command,action:'unlink',revision:2,companyRevision:3,request:randomUUID()});
  assert.equal(customerDetail(box,'companies',firm.id).contacts.length,0);
});
test('customer export filters intersect selections, suppress unverified consent and preserve integer cents across CSV and Excel',async()=>{
  const profile=customerDirectory(owner,'customers',{search:'max@example.invalid'}).customers[0];
  const selectedIds=[projectionKey(profile.id)];
  assert.throws(()=>customerExtract(access(marketing),query),{status:403});
  assert.throws(()=>customerExtract(access(box),{...query,columns:['notes']}),{status:403});
  assert.throws(()=>customerExtract(access(),{...query,columns:['refunds']}),{status:409});
  assert.throws(()=>customerExtract(access(),{...query,marketing:true}),{status:409});
  assert.throws(()=>customerExtract(access(),{...query,selectedIds,venue:'johannesburg'}),{status:404});
  assert.throws(()=>customerExtract(access(),{...query,selectedIds,to:'2099-05-31'}),{status:404});
  assert.throws(()=>customerExtract(access(),{...query,selectedIds,search:'nobody'}),{status:404});
  assert.throws(()=>customerExtract(access(),{...query,selectedIds,from:'2099-02-30'}),{status:400});
  const selected={...query,selectedIds,from:'2099-06-01',to:'2099-06-01'};
  const data=customerExtract(access(box),selected);
  const b=store.prepare('SELECT total,paid,balance FROM bookings WHERE customer_id=?').get(profile.id)!;
  assert.deepEqual(data.rows,[[contact.name,'',contact.mobile,1,2,Number(b.total)/100,Number(b.paid)/100,0,Number(b.balance)/100,'Unknown']]);
  const csv=Buffer.from((await customerFile(access(box),selected)).bytes).toString();
  assert.ok(csv.includes('Max García')&&csv.includes("'+27821234567"));
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load((await customerFile(access(box),{...selected,format:'xlsx'})).bytes.buffer);
  assert.equal(workbook.worksheets[0].getCell('A2').value,contact.name);
  assert.equal(workbook.worksheets[0].getCell('G2').value,Number(b.paid)/100);
  const enquiry=buy({kind:'corporate',company:'Autumn',corporate:blankCorporate('cape-town','2099-02-15'),guests:21});
  assert.equal(customerExtract(access(),{...query,columns:['id'],scopes:['enquiries'],kind:'corporate'}).rows[0][0],'enquiry:'+enquiry.ref);
  assert.throws(()=>customerExtract(access(),{...query,scopes:['booked'],kind:'corporate'}),{status:404});
  assert.throws(()=>customerExtract(access(box),{...query,scopes:['enquiries']}),{status:404});
});
test('only a rendered file with current field and venue access and fresh proof records a completed export',async t=>{
  const request={...query,search:contact.email};
  const completed=()=>store.prepare("SELECT actor,data FROM events WHERE action='customers.exported' ORDER BY id").all();
  const before=completed().length;
  customerExtract(access(box),request);
  assert.equal(completed().length,before);
  const renderer=t.mock.method(ExcelJS.Workbook.prototype,'addWorksheet',()=>{throw Error('Workbook unavailable')});
  try{
    await assert.rejects(customerFile(access(box),{...request,format:'xlsx'}),/Workbook unavailable/);
  }finally{renderer.mock.restore()}
  const assign=(role:string,venue:string)=>{
    const {version,revision}=staffList(owner).find(s=>s.id===box.id)!;
    changeStaff(access(),{target:box.id,version,revision,role,venues:[venue]});
  };
  for(const [role,venue] of [['marketing','cape-town'],['box-office-staff','johannesburg']]){
    const pending=customerFile(access(box),request);
    assign(role,venue);
    try{await assert.rejects(pending,{status:403})}
    finally{assign('box-office-staff','cape-town')}
  }
  let checks=0;
  await assert.rejects(customerFile({...access(box),checkFresh(){
    if(++checks===4)throw Error('Proof expired at commit');
  }},request),/Proof expired at commit/);
  assert.equal(completed().length,before);
  const file=await customerFile(access(box),request);
  assert.equal(file.format,'csv');
  assert.ok(Buffer.from(file.bytes).toString().includes(contact.name));
  const events=completed().slice(before);
  assert.equal(events.length,1);
  assert.equal(events[0].actor,box.id);
  const evidence=JSON.parse(String(events[0].data));
  assert.deepEqual(evidence.venues,['cape-town']);
  assert.equal(evidence.count,1);
  for(const field of [contact.email,contact.mobile,contact.name])assert.ok(!String(events[0].data).includes(field));
});
test('paging and literal search work across a second 500-row batch and reject excessive sets',()=>{
  store.exec("WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<501) INSERT INTO customers(name) SELECT 'Batch contact '||i FROM n");
  const result=customerDirectory(owner,'customers',{search:'Batch',page:'99'});
  const first=customerDirectory(owner,'customers',{search:'Batch'});
  const next=customerDirectory(owner,'customers',{search:'Batch',page:'2'});
  assert.equal(first.customers.length,10);
  assert.equal(new Set([...first.customers,...next.customers].map(c=>c.id)).size,20);
  assert.equal(result.pages,51);assert.equal(result.customers.length,1);
  assert.equal(customerDirectory(owner,'customers',{search:'%'}).total,0);
  assert.equal(customerExtract(access(),{...query,search:'Batch'}).rows.length,501);
  store.exec("WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<20001) INSERT INTO customers(name) SELECT 'Huge '||i FROM n");
  assert.throws(()=>customerExtract(access(),{...query,search:'Huge'}),{status:413});
});
test('duplicate review requires compatible live purchaser evidence, rechecks both snapshots and moves only the relationship',()=>{
  const common={email:'same@example.invalid',phone:'+27821112222',first:'Pax',last:'Grove'};
  const first=buy(common),second=buy(common),third=buy({...common,last:'Other'});
  const record=(ref:string)=>store.prepare('SELECT * FROM bookings WHERE ref=?').get(ref)!;
  const id=Number(record(first.ref).customer_id),duplicate=Number(record(second.ref).customer_id);
  const detail=()=>customerDetail(owner,'customers',id);
  const match=()=>detail().matches.find(m=>m.id===duplicate)!;
  assert.equal(detail().matches.find(m=>m.id===record(third.ref).customer_id)?.signature,null);
  assert.equal(customerDetail(box,'customers',id).matches[0].signature,null);
  const snapshots=[first.ref,second.ref,third.ref].map(record);
  const money=store.prepare('SELECT * FROM receipts ORDER BY id').all();
  const tickets=store.prepare('SELECT * FROM tickets ORDER BY id').all();
  const command={action:'merge',tab:'customers',id,revision:0,duplicate,request:randomUUID(),signature:match().signature,reason:'Confirmed same guest account.'};
  assert.ok(command.signature);
  assert.throws(()=>changeCustomer(access(box),command),{status:403});
  assert.throws(()=>changeCustomer(access(),{...command,signature:'outdated'}),{status:409});
  let checks=0;
  assert.throws(()=>changeCustomer({...access(),checkFresh:()=>{if(++checks===2)throw Error('Revoked')}},command),/Revoked/);
  assert.deepEqual(record(second.ref),snapshots[1]);
  changeCustomer(access(),command);
  assert.deepEqual(record(first.ref),snapshots[0]);
  assert.deepEqual({...record(second.ref)},{...snapshots[1],customer_id:id});
  assert.deepEqual(record(third.ref),snapshots[2]);
  assert.equal(detail().history.length,2);
  assert.throws(()=>customerDetail(owner,'customers',duplicate),{status:404});
  assert.equal(changeCustomer(access(),command).replay,true);
  assert.deepEqual(store.prepare('SELECT * FROM receipts ORDER BY id').all(),money);
  assert.deepEqual(store.prepare('SELECT * FROM tickets ORDER BY id').all(),tickets);
  const groups=potentialDuplicates(owner);
  assert.equal(groups.length,1);
  assert.equal(groups[0].confidence,'probable');
  assert.equal(groups[0].capacityImpact,2);
  assert.throws(()=>potentialDuplicates(marketing),{status:403});
  assert.equal(store.prepare('PRAGMA foreign_key_check').all().length,0);
});

test('approved merge preserves distinct and overlapping active companies, rechecks revisions and leaves archived links alone',()=>{
  const identity={first:'Lin',last:'Cove',email:'lin@example.invalid',phone:'+27826661930'};
  const idOf=(ref:string)=>Number(store.prepare('SELECT customer_id FROM bookings WHERE ref=?').get(ref)?.customer_id);
  const id=idOf(buy(identity).ref),duplicate=idOf(buy(identity).ref);
  const [a,b,c]=['North Star','West Sea','South View'].map(name=>changeCustomer(access(),company(name)).id);
  const link=(id:number,company:number,revision:number,action='link')=>changeCustomer(access(),{
    id,company,tab:'customers',revision,companyRevision:1,action,request:randomUUID()});
  link(id,a,0);link(id,b,1);link(duplicate,b,0);link(duplicate,c,1);link(id,c,2);link(id,c,3,'unlink');
  const review=()=>customerDetail(owner,'customers',id).matches.find(m=>m.id===duplicate)!;
  assert.deepEqual(review().companies,['South View']);
  const input={action:'merge',tab:'customers',id,revision:4,duplicate,request:randomUUID(),
    signature:review().signature,reason:'Same account and contact confirmed.'};
  const archive={id:c,tab:'companies',revision:1,action:'archive',request:randomUUID(),reason:'Fixture closed'};
  changeCustomer(access(),archive);
  assert.equal(review().signature,null);
  changeCustomer(access(),{...archive,action:'restore',revision:2,request:randomUUID()});
  assert.throws(()=>changeCustomer(access(),input),{status:409});
  const current={...input,signature:review().signature};
  let checks=0;
  assert.throws(()=>changeCustomer({...access(),checkFresh(){if(++checks===2)throw Error('revoked')}},current),/revoked/);
  assert.deepEqual(review().companies,['South View']);
  assert.equal(changeCustomer(access(),current).replay,false);
  assert.equal(changeCustomer(access(),current).replay,true);
  assert.deepEqual(customerDetail(owner,'customers',id).linked.map(l=>l.id),[a,c,b]);
  assert.equal(store.prepare('SELECT count(*) n FROM customer_links WHERE active=1 AND customer=?').get(duplicate)?.n,0);
  for(const firm of [a,b,c])assert.deepEqual(customerDetail(owner,'companies',firm).contacts.map(c=>c.id),[id]);
});
