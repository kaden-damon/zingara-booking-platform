import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {audit,db} from '../lib/db';
import {dailyManifest} from '../lib/manifest';
import {manifestView} from '../lib/manifest-filter';
import {processAdmission} from '../lib/admission';
import {placeGuest,reviewGuest,ticketPass,renameTicket} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {recordEft,paymentRecord} from '../lib/payments';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const insert=store.prepare("INSERT INTO shows VALUES(?,?,'2099-11-14',?,?,?,?,'{}','{}')");
for(const id of [1,2,3,4,5,6])insert.run(id,id===2?'johannesburg':'cape-town',id===3?'20:00':'19:30',
  id===4?'venue_closure':id===5?'archived':'active',Number(id===6),
  JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}}));
const actor={id:'staff',role:'owner',name:'Test'} as const;
const access={user:actor,check(){},checkFresh(){}};
const read=(n:number)=>dailyManifest(actor,n)!.rows;
const view=(n:number,term='',state='active',area='',rsvp='',sort='table')=>manifestView(read(n),term,state,area,rsvp,sort);

test('manifest requires authorised staff and one exact open performance, with no migration on empty reads',()=>{
  const previous=store.prepare("SELECT count(*) n FROM sqlite_schema").get()?.n;
  assert.throws(()=>dailyManifest({...actor,role:'reviewer'},1),{status:403});
  for(const id of [0,-1,1.1,4,5,6,999,NaN])assert.equal(dailyManifest(actor,id),null);
  assert.deepEqual(read(1),[]);
  assert.equal(store.prepare("SELECT count(*) n FROM sqlite_schema").get()?.n,previous);
});

test('unreconciled imports, no-shows and table claims stay distinct by venue, performance and archival status',()=>{
  store.exec("INSERT INTO customers VALUES(1,'Parker Guest',NULL)");
  const imported=store.prepare(`INSERT INTO bookings(id,ref,show_id,customer_id,source,guests,status,payment,zone,
    total,paid,balance,imported,archived) VALUES(?,?,?,1,'legacy',3,?,'deposit_paid','golden-circle',370000,165000,205000,1,?)`);
  for(const [index,status] of ['confirmed','checked_in','no_show','cancelled','refunded','confirmed'].entries())
    imported.run(index+1,'FICTION-'+index,1,status,Number(index===5));
  imported.run(7,'OTHER-VENUE',2,'confirmed',0);
  imported.run(8,'OTHER-TIME',3,'confirmed',0);
  store.exec(`INSERT INTO tables VALUES(1,1,'112','golden-circle',3,'booked',1,NULL,1,1,0,NULL,NULL),
    (2,1,'113','golden-circle',3,'booked',1,NULL,1,1,0,NULL,NULL)`);
  const current=view(1);
  assert.equal(current.selected.length,2);
  assert.deepEqual(current.totals,{guests:6,entered:0,review:2,balance:410000});
  assert.ok(current.selected.every(r=>r.rsvp==='Unknown'&&r.valid===null&&r.entered===null&&r.imported));
  assert.deepEqual(view(1,'112').selected[0].tables,['112','113']);
  assert.equal(view(1,'112').totals.balance,205000);
  assert.equal(view(1,'','arrived').selected.length,0);
  // Unassigned is a separate filter covering every non-archived status.
  const unassigned=view(1,'','unassigned').selected;
  assert.equal(unassigned.length,4);
  assert.equal(unassigned.filter(r=>r.active).length,1);
  assert.equal(unassigned.some(r=>r.tables.length>0),false);
  assert.equal(view(1,'','no_show').selected.length,1);
  assert.equal(view(1,'','cancelled').totals.balance,0);
  assert.equal(view(1,'','refunded').totals.balance,0);
  assert.equal(view(1,'','all').selected.length,5);
  assert.equal(view(1,'','active','','Awaiting').selected.length,0);
  assert.equal(view(2).selected[0].ref,'OTHER-VENUE');
  assert.equal(view(3).selected[0].ref,'OTHER-TIME');
});

test('current RSVPs, guest names, admissions and settlement are independent and projected without credentials',()=>{
  const draft:GuestDraft={kind:'booking',showId:3,venue:'cape-town',zone:'golden-circle',
    guests:2,first:'Rowan',last:'Guest',email:'guest@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,
    attending:'Taylor Lake',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const {ref,tickets}=placeGuest('booker',draft,randomUUID(),reviewGuest(draft).version,true);
  renameTicket('booker',ref,tickets[1].id,1,'Jordan Vale');
  const pass=ticketPass('booker',ref,tickets[0].id).code;
  assert.ok(pass);
  const fresh=view(3,ref);
  assert.equal(fresh.selected[0].valid,2);
  assert.equal(fresh.selected[0].rsvp,'Awaiting');
  assert.ok([pass,draft.email,draft.phone,'sealed','digest'].every(secret=>!JSON.stringify(fresh).includes(secret)));
  audit('booker','attendance.confirmed',ref,{show:3});
  audit('booker','attendance.declined',ref,{show:3});
  audit('booker','attendance.confirmed',ref,{show:1});
  for(const query of [ref,'rowan','Taylor','Jordan Vale','Golden Circle']){
    const filtered=view(3,query,'active','golden-circle','Declined','name');
    assert.equal(filtered.selected.length,1);
    assert.equal(filtered.selected[0].entered,0);
  }
  assert.equal(view(3,ref,'active','middle-ring').selected.length,0);
  function admit(selection:number){
    const check={action:'inspect',show:3,entry:ref};
    const {record}=processAdmission(access,check);
    processAdmission(access,{...check,action:'admit',version:record.version,request:randomUUID(),selection});
  }
  admit(tickets[0].id);
  const partial=view(3,ref,'partial');
  assert.deepEqual(partial.totals,{guests:2,entered:1,review:0,balance:140000});
  assert.equal(partial.selected[0].valid,1);
  assert.equal(view(3,ref,'arrived').selected.length,1);
  admit(tickets[1].id);
  assert.equal(view(3,ref,'partial').selected.length,0);
  const arrival=view(3,ref,'arrived');
  assert.equal(arrival.selected[0].valid,0);
  assert.equal(arrival.selected[0].status,'checked_in');
  assert.deepEqual(arrival.totals,{guests:2,entered:2,review:0,balance:140000});
  const payment=paymentRecord(actor,ref);
  recordEft(access,{ref,version:payment.version,request:randomUUID(),bank:'EFT-MANIFEST',received:'2026-01-01',amount:'1400'});
  const before=store.prepare('SELECT total_changes() n').get()?.n;
  assert.deepEqual(view(3,ref,'arrived').totals,{guests:2,entered:2,review:0,balance:0});
  assert.equal(view(3,'','active','','','balance').selected[0].ref,'OTHER-TIME');
  assert.equal(store.prepare('SELECT total_changes() n').get()?.n,before);
});
