import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {reviewGuest,reserveGuest,resumeGuest} from '../lib/guest';
import {decideLocalCheckout} from '../lib/checkout';
import {changePromotion,promotionsDesk} from '../lib/promotions-settings';
import type {GuestDraft} from '../lib/guest-types';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {bookingMatchesPromoFilter,getPersistedPromoDiscountLabel,getPersistedPromoFilterOptions} from '@/lib/bookingPromoUsage';
import type {DemoBooking} from '@/lib/zingaraDemo';
import {installAuth} from '../lib/auth-store';
import type {Actor} from '../lib/common';
import {staffList,scopedFilters} from '../lib/staff';
import {db} from '../lib/db';
import {register,filtersFromParams,lookup} from '../lib/register';
import {promoDiscountLabel,registerPromoOptions} from '../lib/register-promo';
import {report,exportParameters,exportRows,reportFilters,csv,headings} from '../lib/reports';
import {ledgerWorkbook} from '../lib/report-workbook';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const owner:Actor={id:'owner',name:'Owner',role:'owner'},local:Actor={id:'box',name:'Box',role:'reviewer'};
installAuth(store);staffList(owner);
store.exec(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('box','Box','reviewer','fixture','fixture','fiction');
  INSERT INTO staff_grants VALUES('box',1,'box-office','["cape-town"]',1);
  INSERT INTO shows VALUES(1,'cape-town','2099-08-01','19:30','active',0,'{}','{}','{}'),
    (2,'johannesburg','2099-08-02','18:30','active',0,'{}','{}','{}');
  INSERT INTO customers VALUES(1,'Fictional customer',null)`);
const add=store.prepare(`INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,subtotal,discount,total,paid,balance,imported,details,archived)
  VALUES(?,?,1,'online',2,'confirmed','deposit_paid','middle-ring',337620,33762,303858,110000,193858,?,?,?)`);
const baseline:DemoBooking[]=[];
function save(n:number,code?:string,show=1,imported=0,archived=0){
  const reference='ZNG-'+String(n).padStart(6,'0');
  const promoRedemption=code?{code,subtotalAmount:3376.20,discountAmount:337.62,redeemedAt:'2026-09-01T10:00:00Z'}:undefined;
  if(show===1&&!imported)baseline.push({reference,promoRedemption} as DemoBooking);
  add.run(reference,show,imported,JSON.stringify({bookingOrigin:'customer_public',promoRedemption}),archived);
  return reference;
}
for(let n=1;n<=59;n++)save(n,n%2?' countess10 ':'COUNTESS10');
const plain=save(60),unknown=save(61,undefined,1,1),other=save(62,'STAGE15'),foreign=save(63,'OVERSEAS',2),archived=save(64,'OLD',1,0,1);

test('Historical 59-redemption cohort is consistent across every page, register, source labels, reports, Excel and CSV',async()=>{
  const params=filtersFromParams({promo:' countess10 ',zone:'middle-ring',show:'1',status:'confirmed',performanceFrom:'2099-08-01',source:'customer_public'});
  assert.equal(params.promo,'COUNTESS10');
  const reference=baseline.filter(booking=>bookingMatchesPromoFilter(booking,'COUNTESS10')).map(b=>b.reference).reverse();
  assert.deepEqual(registerPromoOptions(local),getPersistedPromoFilterOptions(baseline));
  const first=register(params);
  assert.equal(first.total,59);assert.equal(first.pages,3);
  const listing=[...first.rows,...register({...params,page:'2'}).rows,...register({...params,page:'3'}).rows];
  assert.deepEqual(listing.map(r=>r.ref),reference);
  assert.ok(listing.every(row=>row.promoCode==='COUNTESS10'));
  const saved=lookup(reference[0],local)!.booking;
  assert.equal(saved.promoSubtotal,337620);
  assert.equal(saved.promoDiscount,33762);
  assert.equal(promoDiscountLabel(saved),getPersistedPromoDiscountLabel(baseline[0]));
  const filter=reportFilters({...params,selected:reference[0],page:'3'});
  for(const basis of ['performance','created'] as const){
    const aggregate=report(local,filter,basis);
    assert.equal(aggregate.sum.count,59);
    assert.equal(aggregate.sum.total,303858*59);
    assert.equal(aggregate.sum.paid,110000*59);
    assert.equal(aggregate.promotions.length,1);
    assert.deepEqual({...aggregate.promotions[0]},{code:'COUNTESS10',state:'historical',uses:0,records:59,documented:59,discount:33762*59});
  }
  const rows=exportRows(local,exportParameters({filters:filter,format:'xlsx'}).filters);
  assert.deepEqual(rows.map(row=>row[0]),reference);
  assert.deepEqual(rows[0].slice(16),['COUNTESS10',3376.2,337.62,'10% effective','Historical record']);
  const file=csv(rows).trim().split('\r\n');
  assert.equal(file.length,60);
  assert.ok(file[1].endsWith('"COUNTESS10",3376.20,337.62,"10% effective","Historical record"'));
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await ledgerWorkbook(rows,filter,'Operator')));
  const sheet=workbook.getWorksheet('Bookings')!;
  assert.equal(sheet.rowCount,60);
  assert.equal(sheet.getCell('Q60').value,'COUNTESS10');
  assert.equal(sheet.getCell('R60').value,3376.2);
  assert.equal(sheet.getCell('S60').value,337.62);
  assert.equal(sheet.getCell('T60').value,'10% effective');
  assert.equal(sheet.getCell('U60').value,'Historical record');
  assert.equal(sheet.getCell('N60').value,1938.58);
});
test('Unknown imports stay separate from No Promo Code, old discounts and unrelated sources do not manufacture usage',async()=>{
  assert.deepEqual(register({promo:'none'}).rows.map(row=>row.ref),[plain]);
  assert.deepEqual(register({promo:'unknown'}).rows.map(row=>row.ref),[unknown]);
  assert.equal(lookup(unknown,local)?.booking.promoCode,null);
  assert.equal(lookup(unknown,local)?.booking.promoDiscount,null);
  assert.deepEqual(exportRows(local,{promo:'unknown'})[0].slice(16),['Unavailable','','','','']);
  assert.deepEqual(exportRows(local,{promo:'none'})[0].slice(16),['No Promo Code','','','','']);
  assert.equal(register({promo:'COUNTESS10',q:other}).total,0);
  assert.equal(register({promo:'OLD'}).total,0);
  assert.equal(register({promo:'OLD',q:archived}).total,1);
  assert.equal(register({promo:'OLD',archived:'1'}).total,1);
  assert.equal(register(filtersFromParams({promo:['COUNTESS10','STAGE15']})).total,0);
  assert.equal(register({promo:'%'}).total,0);
  assert.equal(register({promo:'countess'}).total,0);
  for(const promo of [undefined,'all']){
    const filter={promo};
    const rows=exportRows(local,filter);
    assert.equal(rows.every(row=>row.length===headings.length),true);
    assert.equal(csv(rows).split('\r\n')[0].includes('Promo Code'),false);
    const workbook=new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await ledgerWorkbook(rows,filter,'Operator')));
    assert.equal(workbook.getWorksheet('Bookings')!.columnCount,16);
  }
});
test('Scoped activation-independent usage and financial evidence do not expose foreign codes or infer malformed discount amounts',()=>{
  const filter={q:foreign,promo:'OVERSEAS'};
  assert.equal(lookup(foreign,local),undefined);
  assert.equal(register(scopedFilters(local,'bookings:manage',filter)).total,0);
  assert.equal(report(local,filter,'created').sum.count,0);
  assert.deepEqual(exportRows(local,filter),[]);
  assert.ok(registerPromoOptions(owner).includes('OVERSEAS'));
  assert.ok(!JSON.stringify(report(local,{},'performance').promotions).includes('OVERSEAS'));
  store.exec('SAVEPOINT incomplete');
  try{
    store.prepare("UPDATE bookings SET details=json_remove(details,'$.promoRedemption.discountAmount') WHERE ref=?").run(other);
    const row=lookup(other,local)!.booking;
    assert.equal(row.promoCode,'STAGE15');
    assert.equal(row.promoDiscount,null);assert.equal(promoDiscountLabel(row),'');
    const usage=report(local,{promo:'STAGE15'},'created').promotions[0];
    assert.equal(usage.documented,0);assert.equal(usage.discount,null);
    assert.deepEqual(exportRows(local,{promo:'STAGE15'})[0].slice(16),['STAGE15',3376.2,'','','Historical record']);
    store.prepare("UPDATE bookings SET details=json_set(details,'$.promoRedemption.code','=Test') WHERE ref=?").run(other);
    assert.ok(csv(exportRows(local,{promo:'=test'})).includes("\"'=TEST\""));
    store.prepare("UPDATE auth_accounts SET enabled=0 WHERE id='box'").run();
    assert.throws(()=>registerPromoOptions(local),{status:403});
    assert.throws(()=>report(local,{},'performance'),{status:403});
  }finally{store.exec('ROLLBACK TO incomplete; RELEASE incomplete')}
});

test('Inherited ticket-validation exports accept the filter without disclosing new evidence outside their role',async()=>{
  store.exec('SAVEPOINT inherited');
  try{
    const filter={promo:'COUNTESS10'};
    for(const role of ['floor-manager','concierge']){
      store.prepare("UPDATE staff_grants SET role=? WHERE actor='box'").run(role);
      assert.throws(()=>registerPromoOptions(local),{status:403});
      assert.throws(()=>report(local,filter,'performance'),{status:403});
      const rows=exportRows(local,filter);
      assert.equal(rows.length,59);
      assert.ok(rows.every(row=>row.length===16));
      assert.equal(csv(rows).includes('Promo Code'),false);
      const workbook=new ExcelJS.Workbook();
      await workbook.xlsx.load(Buffer.from(await ledgerWorkbook(rows,filter,'Fictional')));
      assert.equal(workbook.getWorksheet('Bookings')!.columnCount,16);
      assert.deepEqual(exportRows(local,{promo:'OVERSEAS'}),[]);
    }
    store.prepare("UPDATE staff_grants SET role='finance' WHERE actor='box'").run();
    assert.throws(()=>exportRows(local,filter),{status:403});
    assert.ok(registerPromoOptions(local).includes('COUNTESS10'));
    assert.equal(report(local,filter,'performance').sum.count,59);
    assert.deepEqual(report(local,{promo:'OVERSEAS'},'performance').promotions,[]);
  }finally{store.exec('ROLLBACK TO inherited; RELEASE inherited')}
});
test('Checkout, register and report distinguish confirmed use from a hold, expired attempt and inconsistent saved evidence',()=>{
  const venue='cape-town',promo='ACTUAL10',access={user:owner,check(){},checkFresh(){}};
  const settings=structuredClone(defaultVenueSettings);
  settings.operationalSettings.publicBookings[venue]={...settings.operationalSettings.publicBookings[venue],enabled:true,opensAt:null};
  store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(settings));
  store.prepare("INSERT INTO shows VALUES(3,?,'2099-01-06','19:30','active',0,?,'{}','{}')")
    .run(venue,JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}}));
  const draft:GuestDraft={kind:'booking',showId:3,venue,zone:'golden-circle',guests:3,first:'Pat',last:'Guest',
    email:'guest@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',meals:{},
    promoCode:promo,consent:true,ageVersion:ageRestrictionPolicy.version};
  const saved=changePromotion(access,{action:'create',name:'Fictional',code:promo,discountType:'percentage',discountValue:10,
    usageLimit:2,location:venue,showId:3,validFrom:'',validUntil:''});
  const activated=changePromotion(access,{action:'activate',...saved});
  const hold=(actor:string)=>{
    const key=randomUUID();
    const ref=reserveGuest(actor,draft,key,reviewGuest(draft).version,true);
    return {key,ref};
  };
  const first=hold('first');
  assert.equal(lookup(first.ref,local)?.booking.promoState,'reserved');
  const usage=(filter:Record<string,string>={})=>report(local,{promo,...filter},'performance').promotions;
  assert.deepEqual(usage().map(item=>[item.state,item.uses,item.discount]),[['reserved',0,null]]);
  decideLocalCheckout('first',first.key,'failed');
  assert.equal(lookup(first.ref,local)?.booking.promoState,'expired');
  assert.deepEqual(usage({archived:'1'}).map(item=>[item.state,item.uses,item.discount]),[['expired',0,null]]);
  assert.equal(exportRows(local,{promo,archived:'1'})[0][20],'Expired');
  const second=hold('second'),third=hold('third');
  decideLocalCheckout('second',second.key,'approved');
  assert.equal(resumeGuest('second',second.key).ref,second.ref);
  changePromotion(access,{action:'disable',...activated});
  const desk=promotionsDesk(owner).promotions.find(p=>p.code===promo)!;
  assert.deepEqual([desk.redemptionCount,desk.reserved,desk.totalDiscountGiven],[1,1,37500]);
  assert.deepEqual(usage().map(item=>[item.state,item.records,item.uses,item.discount]),
    [['confirmed',1,desk.redemptionCount,desk.totalDiscountGiven],['reserved',desk.reserved,0,null]]);
  assert.equal(lookup(third.ref,local)?.booking.promoState,'reserved');
  assert.deepEqual(register({promo}).rows.map(row=>[row.ref,row.promoState]),[[third.ref,'reserved'],[second.ref,'confirmed']]);
  assert.deepEqual(exportRows(local,{promo,q:second.ref})[0].slice(16),[promo,3750,375,'10% effective','Confirmed']);
  assert.equal(lookup(other,local)?.booking.promoState,'historical');
  store.prepare("UPDATE bookings SET details=json_set(details,'$.promoRedemption.discountAmount',400) WHERE ref=?").run(second.ref);
  assert.equal(lookup(second.ref,local)?.booking.promoState,'unverified');
  assert.equal(usage().reduce((total,row)=>total+row.uses,0),0);
  assert.equal(usage().find(row=>row.state==='unverified')?.discount,null);
});
