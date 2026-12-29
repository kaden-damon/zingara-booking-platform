import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {atomic,db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeBookingLock,requiredHolder} from '../lib/booking-locks';
import {editOf,missingSingleFit,type Plan,type Seat} from '../lib/floor-model';
import {chairEvidence,moveOwnPartyInTransaction,readFloor,resizePartyInTransaction,saveFloor} from '../lib/floor-store';
import {floorReview} from '../lib/floor-planning';
import {manageFloor} from '../lib/floor-operations';
import {placeGuest,reviewGuest,ownOrder,renameTicket} from '../lib/guest';
import {transferBooking,transferOptions} from '../lib/register-transfer';
import {dailyManifest} from '../lib/manifest';
import {manifestFloor,manifestView} from '../lib/manifest-filter';
import {changeStaff} from '../lib/staff';
import {tablePlan} from '../lib/calendar-report';
import type {Actor} from '../lib/common';
import type {GuestDraft} from '../lib/guest-types';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','now',?)").run(JSON.stringify(config));
installAuth(store);
store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('owner','Owner','owner','sample','sample','sample')");
const owner={id:'owner',role:'owner',name:'Owner'} as const;
const guest={id:'guest',role:'reviewer',name:'Guest'} as const;
const access={user:owner,check(){},checkFresh(){}};
const zone='golden-circle';
const read=(show:number)=>readFloor(owner,show);
const source=(plan:Plan)=>plan.parties[0];
const fixture=(show:number,guests=4,selectedZone:'golden-circle'|'royal-booths'=zone)=>{
  store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'17:00','active',0,'{}','{}','{}')")
    .run(show,'2099-02-'+String(show).padStart(2,'0'));
  const add=store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,?,?,?,'available',1,1,0)");
  for(const code of ['401','402','403','404'])add.run(show,code,zone,6);
  if(selectedZone==='royal-booths')add.run(show,'1',selectedZone,6);
  add.run(show,'200','middle-ring',4);
  if(guests){
    const draft:GuestDraft={kind:'booking',showId:show,venue:'cape-town',zone:selectedZone,guests,first:'Pat',last:'Example',
      email:'pat@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',
      requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
    placeGuest(guest.id,draft,randomUUID(),reviewGuest(draft).version,true);
  }
  let plan=read(show);
  for(const code of ['A','B','C','D'])plan=manageFloor(owner,{show,revision:plan.revision,key:randomUUID(),
    action:'temporary',zone,code,capacity:4,disabled:false,note:'',price:null});
  return plan;
};
const chair=(plan:Plan,code:string,guest:number,slot=1):Seat=>({guest,table:plan.units.find(t=>t.code===code)!.id,slot});
const command=(plan:Plan,seats:Seat[])=>({show:plan.show,key:randomUUID(),revision:plan.revision,action:'seats' as const,
  party:source(plan).id,...source(plan).seating!,seats});
const financial=(id:number)=>[store.prepare('SELECT * FROM bookings WHERE id=?').get(id),
  store.prepare('SELECT * FROM tickets WHERE booking_id=?').all(id),store.prepare('SELECT * FROM receipts WHERE booking_id=?').all(id)];

test('partial holds keep original guest and chair indexes outside automatic allocation, including after a failed competing edit',()=>{
  const plan=fixture(1),p=source(plan),before=financial(p.id);
  const seats=[chair(plan,'A',3,4)];
  const request=command(plan,seats), held=manageFloor(owner,request);
  assert.deepEqual(read(1),held);
  assert.deepEqual(manageFloor(owner,request),held);
  assert.deepEqual(source(held).seating?.seats,seats);
  assert.equal(source(held).eligible,false);
  assert.equal(floorReview(owner,1).assignments.length,0);
  assert.equal(floorReview(owner,1).guests,3);
  assert.equal(floorReview(owner,1).waiting,1);
  assert.equal(missingSingleFit(held.units,source(held)),false);
  assert.deepEqual(floorReview(owner,1).zones.find(z=>z.zone===zone)?.partial,[{ref:p.ref,remaining:3}]);
  assert.throws(()=>manageFloor(owner,command(plan,[chair(plan,'B',1)])),{status:409});
  assert.throws(()=>manageFloor(owner,{...command(held,[]),sources:[]}),{status:409});
  for(const list of [[...seats,chair(plan,'A',1,4)],[...seats,chair(plan,'B',3)],[chair(plan,'B',5)],
    [chair(plan,'B',0)],[chair(plan,'B',2,5)],[chair(plan,'200',1)],[{guest:1,table:-1,slot:1}]])
    assert.throws(()=>manageFloor(owner,command(held,list)),{status:409});
  const original=source(held).seating!.sources[0];
  assert.throws(()=>manageFloor(owner,{action:'temporary',id:original,code:'A',zone,capacity:2,
    disabled:true,note:'',price:null,key:randomUUID(),show:1,revision:held.revision}),{status:409});
  const split=['A','B','C','D'].map((code,i)=>chair(plan,code,i+1,i+1));
  const saved=manageFloor(owner,command(held,split));
  assert.deepEqual(source(saved).seating?.seats,split);
  assert.equal(source(saved).claims?.length,4);
  assert.deepEqual(financial(p.id),before);
  const merge=manageFloor(owner,{action:'merge',show:1,key:randomUUID(),revision:saved.revision,
    members:['401','402'].map(c=>chair(saved,c,1).table)});
  const parent=merge.units.find(t=>t.kind==='merged')!;
  const target=Array.from({length:p.guests},(_,i)=>chair(merge,parent.code,i+1,12-i));
  assert.throws(()=>manageFloor(owner,command(merge,[chair(merge,'401',1)])),{status:409});
  let passes=0;
  assert.throws(()=>manageFloor(owner,command(merge,target),()=>{if(++passes===2)throw Error('revoked')}),/revoked/);
  assert.deepEqual(read(1),merge);
  const moved=manageFloor(owner,command(merge,target));
  assert.deepEqual(source(moved).claims,[parent.code]);
  assert.deepEqual(source(moved).seating?.seats,target);
  assert.ok(manageFloor(owner,command(moved,[])).parties[0].eligible);
  assert.deepEqual(financial(p.id),before);
});

test('same-show saved whole claims may become explicit seats, respecting editor identity, changes and minimums',()=>{
  const plan=fixture(2),p=source(plan);
  const unit=plan.units.find(t=>t.code==='401')!;
  const assigned=saveFloor(owner,{key:randomUUID(),show:2,revision:plan.revision,edits:[{...editOf(unit),assignment:p.id}]});
  const request=command(assigned,[chair(plan,'401',1,3),chair(plan,'A',4,2)]);
  const editor=randomUUID(),ref=p.ref;
  const lock=changeBookingLock(access,{action:'acquire',ref,editor}).lock!;
  assert.throws(()=>manageFloor(owner,request),{status:409});
  assert.throws(()=>manageFloor(owner,request,access.check,requiredHolder(randomUUID(),lock.id)),{status:409});
  const holder=requiredHolder(editor,lock.id);
  const held=manageFloor(owner,request,access.check,holder);
  assert.deepEqual(source(held).seating?.seats,request.seats);
  changeBookingLock(access,{action:'release',ref,editor,lockId:lock.id});
  assert.throws(()=>manageFloor(owner,command(held,[]),access.check,holder),{status:409});
  assert.throws(()=>manageFloor(owner,command(held,[1,2,3].map(i=>chair(held,'A',i,i)).concat(chair(held,'401',4)))),{status:409});
  assert.throws(()=>atomic(()=>resizePartyInTransaction(owner,ref,3)),{status:409});
  assert.throws(()=>atomic(()=>resizePartyInTransaction(guest,ref,5)),{status:404});
  atomic(()=>resizePartyInTransaction(owner,ref,5));
  store.prepare('UPDATE bookings SET guests=5 WHERE id=?').run(p.id);
  assert.throws(()=>manageFloor(owner,command(held,[])),{status:409});
  assert.deepEqual(source(read(2)).seating?.seats,request.seats);
});

test('transfer binds exact guest seats and releases a complete split in the same transaction without auto-splitting the destination',()=>{
  const plan=fixture(3),p=source(plan);
  const dest=fixture(4,0),ref=p.ref;
  const held=manageFloor(owner,command(plan,[chair(plan,'C',1),chair(plan,'D',3)]));
  const transfer=()=>{
    const options=transferOptions(owner,ref);
    return {request:randomUUID(),ref,revision:options.revision,destination:4,signature:options.shows.find(s=>s.id===4)!.signature};
  };
  const stale=transfer();
  const latest=manageFloor(owner,command(held,[chair(plan,'C',1,3),chair(plan,'D',3)]));
  assert.throws(()=>transferBooking(access,stale),{status:409});
  const move=transfer();
  assert.throws(()=>atomic(()=>moveOwnPartyInTransaction(guest,ref,null,()=>{throw Error('rollback')})),/rollback/);
  assert.deepEqual(read(3),latest);
  assert.throws(()=>atomic(()=>moveOwnPartyInTransaction({...guest,id:'other'},ref,null,()=>{})),{status:404});
  const result=transferBooking(access,move);
  assert.equal(result.table,null);
  assert.equal(source(read(dest.show)).eligible,true);
  assert.equal(store.prepare('SELECT 1 FROM floor_seats WHERE booking_id=?').get(p.id),undefined);
  assert.equal(store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(p.id),undefined);
});

test('only explicitly named guests retain their ticket indexes and private chair notes are scoped, audited and cleared on release',async()=>{
  const plan=fixture(5),p=source(plan),ref=p.ref;
  const guest3=ownOrder(guest.id,ref).tickets[2];
  assert.equal(p.names,undefined);
  renameTicket(guest.id,ref,guest3.id,guest3.revision,'Third Attendee',undefined,{email:'visitor@example.invalid'});
  const next=read(5);
  assert.deepEqual(source(next).names,{3:'Third Attendee'});
  assert.ok(!JSON.stringify(next).includes('visitor@example.invalid'));
  const stale=command(plan,[chair(plan,'A',3)]);
  assert.throws(()=>manageFloor(owner,stale),{status:409});
  const placed=manageFloor(owner,command(next,[chair(next,'A',3)]));
  const note='Leave room for a folding chair';
  const save={key:randomUUID(),show:5,revision:placed.revision,action:'seat-note' as const,party:p.id,
    version:source(placed).seating!.version,...chair(placed,'A',3),note};
  assert.throws(()=>manageFloor(guest,save),{status:403});
  assert.throws(()=>manageFloor(owner,{...save,guest:1}),{status:409});
  assert.throws(()=>manageFloor(owner,{...save,slot:2}),{status:409});
  assert.throws(()=>manageFloor(owner,{...save,note:'x'.repeat(1001)}),{status:400});
  const saved=manageFloor(owner,save);
  assert.deepEqual(manageFloor(owner,save),saved);
  assert.deepEqual(source(read(5)).chairNotes,{3:note});
  assert.throws(()=>manageFloor(owner,{...save,key:randomUUID(),note:'Changed'}),{status:409});
  const activity=store.prepare("SELECT actor,data FROM events WHERE target='5' AND action='floor.seat-note'").all();
  assert.equal(activity.length,1);assert.equal(activity[0].actor,owner.id);
  assert.ok(!String(activity[0].data).includes(note));
  assert.ok(!JSON.stringify(ownOrder(guest.id,ref)).includes(note));
  const moved=manageFloor(owner,command(saved,[chair(saved,'C',3,2)]));
  assert.deepEqual(source(moved).chairNotes,{3:note});
  const floor=dailyManifest(owner,5,'floor')!;
  const partial=manifestView(floor.rows,ref,'unassigned','','','table').selected;
  const lines=manifestFloor(floor.tables,partial,'',ref);
  assert.equal(partial[0].unassigned,p.guests-1);
  assert.deepEqual(lines.map(l=>l.guests),[1,p.guests-1]);
  assert.equal(lines[0].notes,'Chair 2 · Guest 3 · '+note);
  async function exported(user:Actor){
    const workbook=new ExcelJS.Workbook();
    await workbook.xlsx.load((await tablePlan({...access,user},5)).bytes.buffer);
    const sheet=workbook.getWorksheet('Table Plan')!;
    return Array.from({length:sheet.rowCount},(_,i)=>String(sheet.getCell(i+1,10).value)).join('\n');
  }
  assert.ok((await exported(owner)).includes('Table C · Chair 2 · Guest 3 · '+note));
  for(const [id,role] of [['office','box-office-staff'],['floor','floor-manager'],['finance','finance']]){
    const user={...guest,id};
    store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','sample','sample','paired')").run(id,id);
    changeStaff(access,{target:id,version:1,revision:0,role,venues:['cape-town']});
    if(role==='finance')assert.ok(!(await exported(user)).includes(note));
    else assert.ok(!JSON.stringify(dailyManifest(user,5,'floor')).includes(note));
  }
  const released=manageFloor(owner,command(moved,[]));
  assert.ok(!JSON.stringify(dailyManifest(owner,5,'floor')).includes(note));
  assert.equal(source(released).chairNotes,undefined);
  assert.equal(source(released).released,true);
  assert.equal(store.prepare('SELECT 1 FROM floor_seat_notes WHERE booking_id=?').get(p.id),undefined);
});

test('an unclaimed imported row still contributes demand but cannot enter a native whole-party or manual placement',()=>{
  const plan=fixture(6);
  store.prepare('UPDATE bookings SET imported=1 WHERE show_id=6').run();
  const changed=read(6);
  assert.equal(source(changed).eligible,false);
  assert.equal(source(changed).seating,undefined);
  assert.equal(source(changed).tableSet,undefined);
  assert.equal(floorReview(owner,6).assignments.length,0);
  const proposal=floorReview(owner,6).zones.find(z=>z.zone===zone)!.proposals[0];
  assert.equal(proposal.party,null);
  assert.deepEqual(proposal.choices,[]);
  assert.equal(changed.areas.find(a=>a.zone===zone)?.active,4);
  assert.throws(()=>manageFloor(owner,command(plan,[chair(plan,'A',1)])),{status:409});
});

const setRequest=(plan:Plan,...codes:string[])=>({show:plan.show,revision:plan.revision,key:randomUUID(),
  action:codes.length?'table-set' as const:'release-set' as const,party:source(plan).id,...source(plan).tableSet!,
  tables:codes.map(code=>chair(plan,code,1).table)});

test('a whole-party set moves four verified claims to a merged unit atomically and retains every booking and receipt value',()=>{
  const plan=fixture(7),p=source(plan),before=financial(p.id);
  const merged=manageFloor(owner,{action:'merge',show:7,key:randomUUID(),revision:plan.revision,
    members:['401','402'].map(c=>chair(plan,c,1).table)});
  const parent=merged.units.find(t=>t.kind==='merged')!;
  const original=setRequest(merged,'A','B','C','D');
  const held=manageFloor(owner,original);
  assert.deepEqual(source(held).tableSet?.sources,original.tables);
  assert.deepEqual(source(held).claims,['A','B','C','D']);
  assert.equal(source(held).eligible,false);
  assert.equal(source(held).seating,undefined);
  assert.deepEqual(read(7),held);
  assert.deepEqual(manageFloor(owner,original),held);
  assert.equal(floorReview(owner,7).assignments.length,0);
  assert.equal(store.prepare('SELECT 1 FROM floor_seats WHERE booking_id=?').get(p.id),undefined);
  const report=dailyManifest(owner,7,'floor')!;
  const lines=manifestFloor(report.tables,report.rows,'',p.ref);
  assert.equal(report.rows[0].unassigned,0);
  assert.equal(lines.filter(l=>l.primary).length,1);
  assert.equal(lines.reduce((n,l)=>n+l.guests,0),p.guests);
  assert.equal(lines.length,4);
  const target=setRequest(held,parent.code);
  const foreign=fixture(8,0);
  const stale=[{...target,sources:target.sources.slice(1)},{...target,version:'stale'},
    {...target,tables:[chair(foreign,'A',1).table]},setRequest(held,'A','A'),setRequest(held,'200'),
    setRequest(held,'401'),setRequest(held,parent.code,'401'),setRequest(held,'403','404','D')];
  for(const data of stale)assert.throws(()=>manageFloor(owner,data),{status:409});
  let passes=0;
  assert.throws(()=>manageFloor(owner,target,()=>{if(++passes===2)throw Error('revoked')}),/revoked/);
  assert.deepEqual(read(7),held);
  const moved=manageFloor(owner,target);
  assert.equal(source(moved).source,parent.id);
  assert.deepEqual(source(moved).seating?.sources,[parent.id]);
  assert.equal(moved.units.filter(t=>t.parent===parent.id&&t.locked===p.id).length,2);
  assert.ok(moved.units.filter(t=>original.tables.includes(t.id)).every(t=>t.status==='available'));
  assert.equal(store.prepare('SELECT 1 FROM floor_table_claims WHERE booking_id=?').get(p.id),undefined);
  assert.throws(()=>manageFloor(owner,setRequest(held,'A','B')),{status:409});
  const next=manageFloor(owner,setRequest(moved,'A','C'));
  const retained=manageFloor(owner,setRequest(next,'A','B'));
  assert.deepEqual(source(retained).claims,['A','B']);
  assert.equal(retained.units.find(t=>t.id===parent.id)?.status,'available');
  assert.equal(retained.units.filter(t=>t.parent===parent.id&&t.locked===null).length,2);
  const release=setRequest(retained);
  const released=manageFloor(owner,release);
  assert.deepEqual(manageFloor(owner,release),released);
  assert.ok(source(released).eligible&&source(released).released);
  assert.deepEqual(financial(p.id),before);
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('set assignment requires both grants and the current editor, rejects occupied targets, stale parties, chairs and check-ins',()=>{
  const plan=fixture(9),p=source(plan),ref=p.ref,editor=randomUUID();
  const request=setRequest(plan,'A','B');
  for(const [id,role] of [['table-access','floor-manager'],['booking-access','box-office-staff']]){
    const actor={...guest,id};
    store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','sample','sample','paired')").run(id,id);
    changeStaff(access,{target:id,version:1,revision:0,role,venues:['cape-town']});
    assert.throws(()=>manageFloor(actor,request),{status:403});
  }
  const lock=changeBookingLock(access,{action:'acquire',ref,editor}).lock!;
  assert.throws(()=>manageFloor(owner,request),{status:409});
  assert.throws(()=>manageFloor(owner,request,access.check,requiredHolder(randomUUID(),lock.id)),{status:409});
  const held=manageFloor(owner,request,access.check,requiredHolder(editor,lock.id));
  changeBookingLock(access,{action:'release',ref,editor,lockId:lock.id});
  const destination=setRequest(held,'C','D');
  const other=source(fixture(10)).id;
  store.prepare("UPDATE tables SET status='booked',booking_id=? WHERE id=?").run(other,destination.tables[1]);
  assert.throws(()=>manageFloor(owner,destination),{status:409});
  store.prepare("UPDATE tables SET status='available',booking_id=NULL WHERE id=?").run(destination.tables[1]);
  store.prepare("UPDATE bookings SET details=json_set(details,'$.changed',1) WHERE id=?").run(p.id);
  assert.throws(()=>manageFloor(owner,destination),{status:409});
  const valid=read(9),current=setRequest(valid,'C','D');
  assert.throws(()=>manageFloor(owner,{...command(plan,[chair(plan,'A',1)]),revision:valid.revision,
    ...source(valid).tableSet}),{status:409});
  store.prepare("UPDATE tickets SET status='checked_in' WHERE booking_id=?").run(p.id);
  assert.equal(source(read(9)).tableSet,undefined);
  assert.throws(()=>manageFloor(owner,current),{status:409});
  assert.deepEqual(source(read(9)).claims,['A','B']);
});

test('sets transfer as a single claim group, resist broken provenance and require enough capacity to amend',()=>{
  const plan=fixture(11),p=source(plan),ref=p.ref;
  fixture(12,0);
  const held=manageFloor(owner,setRequest(plan,'A','B','C','D'));
  atomic(()=>resizePartyInTransaction(owner,ref,7));
  assert.throws(()=>atomic(()=>resizePartyInTransaction(owner,ref,3)),{status:409});
  assert.throws(()=>atomic(()=>resizePartyInTransaction(owner,ref,17)),{status:409});
  const request=()=>{
    const options=transferOptions(owner,ref);
    return {request:randomUUID(),ref,revision:options.revision,destination:12,signature:options.shows.find(s=>s.id===12)!.signature};
  };
  const stale=request();
  const moved=manageFloor(owner,setRequest(held,'B','C'));
  assert.throws(()=>transferBooking(access,stale),{status:409});
  assert.throws(()=>atomic(()=>moveOwnPartyInTransaction(guest,ref,null,()=>{throw Error('rollback')})),/rollback/);
  assert.deepEqual(read(11),moved);
  const sources=source(moved).tableSet!.sources;
  assert.deepEqual(chairEvidence(p.id,11,sources),[]);
  store.prepare("UPDATE floor_table_claims SET code='Wrong' WHERE table_id=?").run(sources[0]);
  assert.equal(chairEvidence(p.id,11,sources),null);
  assert.equal(source(read(11)).tableSet,undefined);
  assert.throws(()=>manageFloor(owner,setRequest(moved)),{status:409});
  assert.throws(()=>request(),{status:409});
  store.prepare("UPDATE floor_table_claims SET code='B' WHERE table_id=?").run(sources[0]);
  assert.equal(transferBooking(access,request()).table,null);
  assert.equal(store.prepare('SELECT 1 FROM floor_table_claims WHERE booking_id=?').get(p.id),undefined);
  assert.equal(store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(p.id),undefined);
  assert.ok(source(read(12)).eligible);
});

test('a manual assignment respects the physical booth fit without adding public seats or extending it to temporary stock',()=>{
  const show=13,booth='royal-booths',plan=fixture(show,8,booth),before=financial(source(plan).id);
  const inventory=manageFloor(owner,{action:'temporary',show,key:randomUUID(),revision:plan.revision,
    zone:booth,code:'T',capacity:6,price:null,disabled:false,note:''});
  const published=inventory.areas.find(a=>a.zone===booth)!.base;
  assert.throws(()=>manageFloor(owner,setRequest(inventory,'T')),{status:409});
  const held=manageFloor(owner,setRequest(inventory,'1','T'));
  const single=manageFloor(owner,setRequest(held,'1'));
  assert.equal(source(single).source,chair(single,'1',1).table);
  assert.equal(single.units.find(t=>t.id===source(single).source)!.capacity,6);
  assert.equal(single.areas.find(a=>a.zone===booth)!.base,published);
  assert.deepEqual(financial(source(single).id),before);
});

test('a former approval cannot be replayed as current evidence after a complete release and reassignment',()=>{
  const plan=fixture(14),party=source(plan);
  const original=manageFloor(owner,setRequest(plan,'A','B'));
  const released=manageFloor(owner,setRequest(original));
  const next=manageFloor(owner,setRequest(released,'B','A'));
  assert.deepEqual(source(next).claims,['A','B']);
  const reset=store.prepare('UPDATE floor_table_claims SET revision=? WHERE booking_id=?');
  reset.run(original.revision,party.id);
  assert.equal(source(read(14)).tableSet,undefined);
  assert.equal(chairEvidence(party.id,14,source(next).tableSet!.sources),null);
  assert.throws(()=>manageFloor(owner,setRequest(next,'C','D')),{status:409});
  reset.run(next.revision,party.id);
  assert.deepEqual(read(14),next);
});

test('the shortage review offers whole-party alternatives under the exact editor and current demand, including after capacity creation',()=>{
  const show=15,plan=fixture(show,8),party=source(plan),before=financial(party.id);
  const area=()=>floorReview(owner,show).zones.find(z=>z.zone===zone)!;
  const first=area();
  assert.equal(missingSingleFit(plan.units,party),true);
  assert.equal(missingSingleFit(plan.units,party,'middle-ring'),false);
  assert.deepEqual(first.proposals[0].choices,[]);
  assert.equal(first.extra,8);
  assert.equal(first.unused,0);
  assert.deepEqual(first.suggested,[{capacity:8,count:1}]);
  const created=manageFloor(owner,{action:'capacity',zone,show,key:randomUUID(),revision:plan.revision,
    confirm:true,capacities:[8],snapshot:floorReview(owner,show).snapshot});
  assert.equal(area().shortfall,0);
  assert.equal(area().available,first.available+8);
  assert.equal(area().waiting,1);
  assert.equal(missingSingleFit(created.units,source(created)),false);
  const alternative=manageFloor(owner,{action:'temporary',code:'Terrace',zone,show,capacity:10,key:randomUUID(),
    disabled:false,note:'',price:null,revision:created.revision});
  const offer=area().proposals[0];
  assert.equal(offer.choices.length,2);
  assert.equal(offer.recommended,offer.choices[0]);
  const selected=chair(alternative,'Terrace',1).table;
  assert.equal(offer.choices[1],selected);
  const ref=party.ref,editor=randomUUID();
  const lock=changeBookingLock(access,{action:'acquire',ref,editor}).lock!;
  const holder=requiredHolder(editor,lock.id);
  const reviewed={...setRequest(alternative,'Terrace'),reviewedPlan:floorReview(owner,show).snapshot};
  assert.throws(()=>manageFloor(owner,reviewed),{status:403});
  assert.throws(()=>manageFloor(owner,{...reviewed,tables:offer.choices},access.check,holder),{status:409});
  assert.throws(()=>manageFloor(owner,{...reviewed,reviewedPlan:'stale'},access.check,holder),{status:409});
  // A new booking can change demand without changing the drawing revision.
  const foreign=source(fixture(16));
  store.prepare('UPDATE bookings SET show_id=? WHERE id=?').run(show,foreign.id);
  assert.throws(()=>manageFloor(owner,reviewed,access.check,holder),{status:409});
  store.prepare('UPDATE bookings SET show_id=16 WHERE id=?').run(foreign.id);
  const saved=manageFloor(owner,reviewed,access.check,holder);
  assert.deepEqual(manageFloor(owner,reviewed,access.check,holder),saved);
  assert.equal(source(saved).source,selected);
  assert.equal(area().waiting,0);
  assert.equal(area().reserved,10);
  assert.equal(store.prepare("SELECT json_extract(data,'$.reviewedPlan') plan FROM events WHERE action='floor.saved' AND target='15'").get()?.plan,reviewed.reviewedPlan);
  assert.deepEqual(financial(party.id),before);
  changeBookingLock(access,{action:'release',ref,editor,lockId:lock.id});
});

test('manual minimum exception needs a named officer and follows only the saved set, with no automatic split',async()=>{
  const {bookingOperationalStaffIds}=await import('@/lib/bookingOperationalAuthority');
  const actor={...guest,id:'set-officer'};
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,'reviewer','sample','sample','paired')").run(actor.id,actor.id);
  changeStaff(access,{target:actor.id,version:1,revision:0,role:'venue-manager',venues:['cape-town']});
  const plan=fixture(17,3),p=source(plan),before=financial(p.id);
  const command=setRequest(plan,'401','402');
  assert.throws(()=>manageFloor(actor,command),{status:409});
  store.prepare('INSERT INTO staff_profile_bindings VALUES(?,?,1,1,1)').run(actor.id,bookingOperationalStaffIds[0]);
  assert.ok(readFloor(actor,17).canApproveMinimum);
  assert.throws(()=>manageFloor(actor,{...command,reviewedPlan:'untrusted'}));
  const held=manageFloor(actor,command);
  assert.deepEqual(source(held).claims,['401','402']);
  assert.equal(source(held).minimumAgreements?.[zone].guests,3);
  store.prepare('UPDATE staff_profile_bindings SET active=0 WHERE actor=?').run(actor.id);
  assert.throws(()=>manageFloor(actor,command),{status:409});
  assert.ok(source(read(17)).tableSet);
  assert.throws(()=>manageFloor(actor,setRequest(held,'401','402','A')),{status:409});
  const released=manageFloor(owner,setRequest(held));
  assert.equal(source(released).minimumAgreements?.[zone],undefined);
  assert.throws(()=>manageFloor(actor,setRequest(released,'401','402')),{status:409});
  assert.deepEqual(financial(p.id),before);
});
