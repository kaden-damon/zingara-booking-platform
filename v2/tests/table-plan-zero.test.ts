import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import ExcelJS from 'exceljs';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings,getConfiguredZonePrice,getZoneById} from '@/lib/zingaraDemo';
import {installAuth} from '../lib/auth-store';
import {tablePlan} from '../lib/calendar-report';
import {db} from '../lib/db';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {changePromotion} from '../lib/promotions-settings';
import {changeStaffSale} from '../lib/staff-sale';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const access={user:{id:'owner',role:'owner' as const,name:'Owner'},check(){},checkFresh(){}};
store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('owner','Owner','owner','local','unused','paired')").run();
const venue='johannesburg',zone='golden-circle',promoCode='ZEROQA',show=1;
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','test',?)").run(JSON.stringify(config));
store.prepare("INSERT INTO shows VALUES(?,?,'2099-02-10','18:00','active',0,?,'{}','{}')")
  .run(show,venue,JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{[zone]:1250}}));
for(const code of ['401','402','403'])
  store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,?,?,6,'available',1,1,0)").run(show,code,zone);
const terms=changePromotion(access,{action:'create',name:'Fictional promotion',code:promoCode,location:venue,showId:show,
  usageLimit:2,validFrom:'',validUntil:'',discountType:'percentage',discountValue:100});
const active=changePromotion(access,{action:'activate',...terms});
const ageVersion=ageRestrictionPolicy.version;
const guest:GuestDraft={kind:'booking',showId:show,venue,zone,guests:3,first:'Lake',last:'Example',
  email:'buyer@example.invalid',phone:'+27820001234',company:'',requests:'',attending:'',callback:false,
  promoCode,meals:{'dietary-kosher':1},consent:true,ageVersion};
const publicRef=placeGuest('buyer',guest,randomUUID(),reviewGuest(guest).version,true).ref;
const draft={show,allocations:[{zoneId:zone,paidPax:2,complimentaryPax:1,complimentaryCategory:'media'}],
  guests:3,option:'deposit',action:'review',first:'Toni',last:'Example',email:'party@example.invalid',
  phone:'+27821234567',consent:true,ageVersion,promoCode,extras:{'dietary-strictly-halaal':2}};
const {revision}=changeStaffSale(access,draft);
const staffRef=changeStaffSale(access,{...draft,action:'pay',request:randomUUID(),revision}).ref!;
changePromotion(access,{action:'disable',...active});
store.exec(`INSERT INTO customers(id,name) VALUES(700,'Legacy');
  INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,imported,details)
  VALUES('ZNG-LEGACY',1,700,'online',2,'confirmed','fully_paid','golden-circle',0,0,0,1,'{"bookingOrigin":"data_import"}');`);

test('verified R0 promotions preserve public meals and mixed staff seating, while the original legacy price fallback survives',async()=>{
  const saved=()=>store.prepare('SELECT ref,total,paid,balance,details FROM bookings ORDER BY id').all();
  const before=saved();
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load((await tablePlan(access,show)).bytes.buffer);
  const sheet=workbook.getWorksheet('Table Plan')!;
  const rows=Array.from({length:sheet.rowCount},(_,i)=>sheet.getRow(i+1));
  const booking=(ref:string)=>{
    const matches=rows.filter(r=>r.getCell(8).value===ref);
    assert.equal(matches.length,1);
    return matches[0];
  };
  const customer=booking(publicRef),staff=booking(staffRef),legacy=booking('ZNG-LEGACY');
  for(const row of [customer,staff]){
    assert.equal(row.getCell(18).value,0);
    assert.equal([14,15,16,17,24,25,26,28,29].reduce((sum,i)=>sum+Number(row.getCell(i).value),0),0);
    assert.doesNotMatch(String(row.getCell(12).value),/reduction|forfeit|refund/i);
  }
  assert.match(String(staff.getCell(11).value),/Mixed Paid \/ COMP/);
  assert.ok(Number(staff.getCell(19).value)>0);
  assert.equal(staff.getCell(22).value,2);
  assert.equal(customer.getCell(23).value,1);
  const fallback=2*getConfiguredZonePrice(config,getZoneById(zone)!);
  assert.ok(fallback>0);
  assert.equal(legacy.getCell(18).value,fallback);
  assert.deepEqual(saved(),before);
});

test('damaged public or staff R0 evidence stops the export before any workbook is released',async()=>{
  for(const ref of [publicRef,staffRef]){
    const {id,details}=store.prepare('SELECT id,details FROM bookings WHERE ref=?').get(ref)!;
    store.prepare('UPDATE receipts SET fee=1 WHERE booking_id=?').run(id);
    await assert.rejects(tablePlan(access,show),{status:409});
    store.prepare('UPDATE receipts SET fee=0 WHERE booking_id=?').run(id);
    for(const [field,value] of [['promoRedemption.revision',0],['bookingOrigin','data_import'],['complimentaryCategory','standard']] as const){
      store.prepare('UPDATE bookings SET details=json_set(details,?,?) WHERE id=?').run('$.'+field,value,id);
      await assert.rejects(tablePlan(access,show),{status:409});
      store.prepare('UPDATE bookings SET details=? WHERE id=?').run(details,id);
    }
  }
});
