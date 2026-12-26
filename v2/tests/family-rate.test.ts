import assert from 'node:assert/strict';
import test from 'node:test';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {settings} from '../lib/availability';
import {familyRate,saveFamilyRate,saveVenue,venueSales} from '../lib/settings';
import {guestInfo} from '../lib/guest';
import {auditLog} from '../lib/audit';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const owner={id:'owner',name:'Fictional administrator',role:'owner'} as const;
const access={user:owner,check(){},checkFresh(){}};
const venue='cape-town',other='johannesburg';
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
store.exec(`INSERT INTO shows VALUES(1,'cape-town','2099-10-21','19:00','active',0,'{}','{}','{}');
  INSERT INTO customers(id,name) VALUES(1,'Fictional guest');
  INSERT INTO bookings(ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,details)
    VALUES('ZNG-ABCDEF',1,1,'admin',2,'confirmed','fully_paid','golden-circle',100000,100000,0,
      '{"pricingProvenance":{"agreedPricePerPerson":500,"source":"friends-family"}}');`);
const read=()=>JSON.parse(String(store.prepare('SELECT settings FROM environment').get()!.settings));
const history=()=>store.prepare("SELECT actor,target,data FROM events WHERE action='venue.family-rate' ORDER BY id").all();
const command={action:'family-rate',venue,version:0,enabled:true,ratePerPerson:'654.32'};

test('only the bound administrator can configure rates and a revoked fresh session rolls back the audit and setting',()=>{
  const manager={id:'manager',role:'reviewer',name:'Local manager'} as const;
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')")
    .run(manager.id,manager.name,manager.role);
  changeStaff(access,{target:manager.id,version:1,revision:0,role:'box-office-manager',venues:[venue]});
  for(const user of [manager,{...owner,id:'other'}]){
    assert.throws(()=>familyRate(user,venue),{status:403});
    assert.throws(()=>saveFamilyRate({...access,user},command),{status:403});
  }
  for(const patch of [{venue:'elsewhere'},{venue:'__proto__'},{enabled:1},{enabled:false},{override:true},{version:'0'},
    ...['','-10','0','0.00','0.001','5.555','1e5','NaN','Infinity','100000000.00','5,00',10,null].map(ratePerPerson=>({ratePerPerson}))])
    assert.throws(()=>saveFamilyRate(access,{...command,...patch}),{status:400});
  let checks=0;
  assert.throws(()=>saveFamilyRate({...access,checkFresh(){if(++checks===2)throw Error('expired')}},command),/expired/);
  assert.equal(checks,2);
  assert.deepEqual(read(),JSON.parse(JSON.stringify(config)));
  assert.deepEqual(history(),[]);
});

test('per-venue revisions preserve other settings, public prices, prior agreements and audit across retries and disable',()=>{
  const before=familyRate(owner,venue),opposite=familyRate(owner,other),sales=venueSales(owner,venue);
  assert.deepEqual(before,{venue,enabled:false,ratePerPerson:0,version:0});
  const original=store.prepare('SELECT * FROM bookings').all();
  const now=new Date(),publicBefore=guestInfo(now);
  const saved=saveFamilyRate(access,command);
  assert.ok(saved.version>0);
  assert.deepEqual(familyRate(owner,venue),saved);
  assert.deepEqual(settings().operationalSettings.friendsAndFamily[venue],{enabled:true,ratePerPerson:654.32});
  assert.deepEqual(familyRate(owner,other),opposite);
  assert.deepEqual(venueSales(owner,venue),sales);
  assert.deepEqual(guestInfo(now),publicBefore);
  assert.throws(()=>saveFamilyRate(access,command),{status:409});
  assert.deepEqual(saveFamilyRate(access,{...command,version:saved.version}),saved);
  assert.equal(history().length,1);
  const event=history()[0];
  assert.deepEqual([event.actor,event.target,JSON.parse(String(event.data))],
    [owner.id,venue,{atVenue:venue,before,after:{enabled:true,ratePerPerson:654.32}}]);
  assert.equal(auditLog(owner,{venue,action:'venue.family-rate'}).rows[0].id,saved.version);
  const second=saveFamilyRate(access,{...command,venue:other,ratePerPerson:'120.01'});
  const updated=saveVenue(access,{...sales,enabled:false});
  assert.deepEqual(familyRate(owner,venue),saved);
  const off=saveFamilyRate(access,{...command,version:saved.version,enabled:false,ratePerPerson:'0'});
  assert.deepEqual(read().operationalSettings.friendsAndFamily[venue],{enabled:false,ratePerPerson:0});
  assert.equal(off.enabled,false);
  assert.deepEqual(familyRate(owner,other),second);
  assert.deepEqual(venueSales(owner,venue),updated);
  assert.throws(()=>saveFamilyRate(access,{...command,version:saved.version}),{status:409});
  assert.deepEqual(store.prepare('SELECT * FROM bookings').all(),original);
  assert.equal(history().length,3);
});
