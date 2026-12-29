import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {bookingOperationalStaffIds} from '@/lib/bookingOperationalAuthority';
import {canStaff,changeStaff} from '../lib/staff';
import {changeBookingLock,requiredHolder} from '../lib/booking-locks';
import {readFloor,saveFloor} from '../lib/floor-store';
import {editOf} from '../lib/floor-model';
import {transferBooking,transferOptions} from '../lib/register-transfer';
import {zoneChoices} from '../lib/floor-zone';
import {manageFloor} from '../lib/floor-operations';
import {dailyManifest} from '../lib/manifest';
import {ownOrder,placeGuest,reserveGuest,reviewGuest,ticketPass} from '../lib/guest';
import {decideLocalCheckout} from '../lib/checkout';
import {amendGuests,type AmendmentPreview} from '../lib/amend';
import type {GuestDraft} from '../lib/guest-types';
import {processAdmission} from '../lib/admission';
import {performanceById} from '../lib/availability';
import {actOnLink,linkPanel} from '../lib/balance-links';
import {paymentRecord,recordEft} from '../lib/payments';
import {bookingActivity} from '../lib/register';
import {financialReport} from '../lib/calendar-financial';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const access=(id:string)=>({user:{id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=access('owner'),manager=access('manager'),other=access('other'),floor=access('floor'),office=access('office');
for(const {user} of [owner,manager,other,floor,office]){
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'local','unused','paired')").run(user.id,user.name,user.role);
  if(user.role!=='owner')changeStaff(owner,{target:user.id,version:1,revision:0,
    role:user.id==='floor'?'floor-manager':user.id==='office'?'box-office-staff':'venue-manager',
    venues:[user.id==='other'?'johannesburg':'cape-town']});
}
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
Object.assign(config.operationalSettings.publicBookings.johannesburg,{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','now',?)").run(JSON.stringify(config));
const gc='golden-circle',mr='middle-ring';
const pricing=(price:number)=>JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{[gc]:1250,[mr]:price}});
function fixture(show:number,assigned=false,price=1050,actor=manager,meals:GuestDraft['meals']={}){
  const venue=Object.keys(meals).length?'johannesburg':'cape-town';
  store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30','active',0,?,'{}','{}')").run(show,venue,'2099-02-'+String(show).padStart(2,'0'),pricing(price));
  for(const [zone,code,max] of [[gc,'401',6],[mr,'200',4]] as const)
    store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,?,?,?,'available',1,1,0)")
      .run(show,code,zone,max);
  const draft:GuestDraft={kind:'booking',showId:show,venue,zone:gc,guests:4,first:'Pat',last:'Guest',
    email:'someone@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',
    requests:'',meals,consent:true,ageVersion:ageRestrictionPolicy.version};
  const {ref,tickets}=placeGuest('guest',draft,randomUUID(),reviewGuest(draft).version,true);
  const original=readFloor(actor.user,show),party=original.parties[0].id;
  if(assigned)saveFloor(actor.user,{show,revision:original.revision,key:randomUUID(),
    edits:[{...editOf(original.units.find(t=>t.code==='401')!),assignment:party}]});
  const editor=randomUUID();
  const lockId=changeBookingLock(actor,{ref,action:'acquire',editor}).lock!.id;
  const holder=requiredHolder(editor,lockId);
  const page=()=>readFloor(actor.user,show);
  const terms=()=>[store.prepare(`SELECT guests,total,paid,balance,payment,subtotal,discount,gratuity,addons,details FROM bookings WHERE id=?`).get(party),
    store.prepare('SELECT * FROM receipts WHERE booking_id=?').all(party),store.prepare('SELECT * FROM tickets WHERE booking_id=?').all(party)];
  const select=()=>({show,revision:page().revision,party,editor,lockId});
  function review(){
    const selected=select();
    const data=zoneChoices(actor,selected);
    const choice=data.targets[0];
    assert.ok(choice);
    const input={show,revision:selected.revision,key:randomUUID(),action:'move-zone' as const,party,target:choice.id,
      decision:choice.decision,snapshot:choice.snapshot,confirm:true as const};
    return {data,choice,input};
  }
  return {draft,ref,tickets,terms,party,page,select,review,holder,release:()=>changeBookingLock(actor,{ref,action:'release',editor,lockId})};
}

test('whole Standard move preserves paid value, original ticket proof, guest view and a single floor claim in both directions',()=>{
  const show=1,f=fixture(show,true),before=f.terms(),offers=()=>performanceById(show)!.offers;
  const previous=offers();
  const code=ticketPass('guest',f.ref,f.tickets[0].id).code!;
  const {choice,input}=f.review();
  assert.equal(choice.decision,'retain-price');
  assert.equal(choice.difference,-80000);
  assert.match(choice.confirmation,/No change/);
  const saved=manageFloor(manager.user,input,manager.check,f.holder);
  assert.equal(saved.parties[0].zone,mr);
  assert.deepEqual(saved.parties[0].claims,['200']);
  assert.equal(saved.units.find(t=>t.code==='401')!.status,'available');
  assert.deepEqual(manageFloor(manager.user,input,manager.check,f.holder),saved);
  assert.deepEqual(f.terms(),before);
  assert.equal(ownOrder('guest',f.ref).section,'Middle Ring');
  assert.equal(ticketPass('guest',f.ref,f.tickets[0].id).code,code);
  assert.equal(processAdmission(owner,{action:'inspect',show,entry:code}).record.zone,'Middle Ring');
  assert.equal(dailyManifest(owner.user,show)!.rows[0].area,'Middle Ring');
  assert.equal(offers().find(o=>o.zone===mr)!.remaining,previous.find(o=>o.zone===mr)!.remaining-4);
  const back=f.review();
  assert.equal(back.choice.decision,'same-price');
  const moved=manageFloor(manager.user,back.input,manager.check,f.holder);
  assert.deepEqual(moved.parties[0].claims,['401']);
  assert.deepEqual(f.terms(),before);
  assert.deepEqual(offers(),previous);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE actor='manager' AND action='booking.zone-change' AND target=?").get(f.ref)?.n,2);
});

test('zone choice is bound to holder, target, available inventory, original terms and quoted price; failure rolls back',()=>{
  const show=2,f=fixture(show,false,1450),before=f.terms(),original=f.page();
  const {choice,input}=f.review();
  assert.equal(choice.decision,'comp-upgrade');
  assert.equal(choice.difference,80000);
  const save=(change=input)=>manageFloor(manager.user,change,manager.check,f.holder);
  for(const user of [other,floor,office]){
    assert.throws(()=>zoneChoices(user,f.select()),{status:403});
    assert.throws(()=>manageFloor(user.user,input,user.check,f.holder),{status:403});
  }
  assert.throws(()=>manageFloor(owner.user,input,owner.check,f.holder),{status:409});
  assert.throws(()=>save({...input,decision:'retain-price'}),{status:409});
  assert.throws(()=>save({...input,snapshot:'wrong'}),{status:409});
  assert.throws(()=>save({...input,target:original.units.find(t=>t.zone===gc)!.id}),{status:409});
  const modify=store.prepare('UPDATE shows SET pricing=? WHERE id=?');
  modify.run(pricing(1300),show);
  assert.throws(()=>save(),{status:409});
  modify.run(pricing(1450),show);
  const block=store.prepare('UPDATE tables SET status=? WHERE id=?');
  block.run('disabled',input.target);
  assert.throws(()=>save(),{status:409});
  block.run('available',input.target);
  let n=0;
  assert.throws(()=>manageFloor(manager.user,input,()=>{if(++n===2)throw new Error('expired');},f.holder),/expired/);
  assert.deepEqual(f.page(),original);
  assert.deepEqual(f.terms(),before);
  assert.equal(ownOrder('guest',f.ref).section,'Golden Circle');
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.zone-change'").get(f.ref)?.n,0);
  assert.equal(save().parties[0].zone,mr);
  assert.deepEqual(f.terms(),before);
  f.release();
  assert.throws(()=>save(),{status:409});
});

test('live competing guest holds stale the quote; an approved move retains the original contractual basis for later guest changes',()=>{
  const show=3,f=fixture(show),previous=f.review();
  const key=randomUUID(),draft:GuestDraft={...f.draft,zone:mr};
  reserveGuest('neighbour',draft,key,reviewGuest(draft).version,true);
  assert.throws(()=>manageFloor(manager.user,previous.input,manager.check,f.holder),{status:409});
  assert.equal(f.page().parties.find(p=>p.id===f.party)?.zone,gc);
  decideLocalCheckout('neighbour',key,'cancelled');
  const changed=manageFloor(manager.user,f.review().input,manager.check,f.holder);
  assert.equal(changed.parties.find(p=>p.id===f.party)?.zone,mr);
  f.release();
  const editor=randomUUID(),ref=f.ref;
  const lease=changeBookingLock(owner,{ref,action:'acquire',editor}).lock!;
  const review={action:'preview',editor,lockId:lease.id,ref,guests:3,previous:4,disposition:'outstanding-balance'};
  const preview=amendGuests(owner,review) as AmendmentPreview;
  assert.equal(preview.total,375000);
  amendGuests(owner,{...review,action:'save',reason:'Fictional adjustment',request:randomUUID(),revision:preview.revision});
  const moved=ownOrder('guest',ref);
  assert.equal(moved.section,'Middle Ring');
  assert.equal(moved.total,375000);
  assert.equal(moved.tickets.length,3);
  assert.equal(f.page().parties.find(p=>p.id===f.party)?.zoneReview,undefined);
});

test('unverified ledger components and ticket use invalidate an in-progress move',()=>{
  const show=4,f=fixture(show,true),review=f.review();
  const save=()=>manageFloor(manager.user,review.input,manager.check,f.holder);
  store.prepare('UPDATE bookings SET subtotal=subtotal-1 WHERE id=?').run(f.party);
  assert.throws(save,{status:409});
  store.prepare('UPDATE bookings SET subtotal=subtotal+1 WHERE id=?').run(f.party);
  const scan={show,entry:f.ref,action:'inspect'};
  const {record}=processAdmission(owner,scan);
  processAdmission(owner,{...scan,action:'admit',version:record.version,request:randomUUID(),selection:f.tickets[0].id});
  assert.throws(save,{status:409});
  const p=f.page().parties.find(p=>p.id===f.party)!;
  assert.deepEqual(p.claims,['401']);
  assert.equal(p.zone,gc);
});

function priceChange(f:ReturnType<typeof fixture>){
  const {choice,input}=f.review(),quote=choice.financial;
  assert.ok(quote);
  return {quote,request:{...input,decision:quote.decision,snapshot:quote.snapshot}};
}

test('charged upgrade and reduced return preserve original receipts, fees, meals, ticket codes and ledger evidence',()=>{
  const show=5,f=fixture(show,true,1450.25,owner,{'dietary-kosher':1}),ref=f.ref;
  const link=actOnLink(owner,{action:'create',ref,revision:linkPanel(owner.user,ref)!.revision,request:randomUUID()});
  const code=ticketPass('guest',ref,f.tickets[0].id).code!;
  const records=()=>[...f.terms().slice(1),
    ...['checkout_holds','checkout_decisions','outbox'].map(t=>store.prepare('SELECT * FROM '+t+' WHERE booking_id=?').all(f.party)),
    store.prepare("SELECT * FROM events WHERE target=? AND action='booking.created'").all(ref),
    store.prepare("SELECT actor,request,fingerprint,json_extract(summary,'$.payment') paid,json_extract(summary,'$.fee') fee FROM guest_orders WHERE booking_id=?").get(f.party)];
  const initial=records();
  const terms=()=>ownOrder('guest',ref);
  const original=terms();
  const {request,quote}=priceChange(f);
  assert.equal(quote.decision,'charge');
  assert.doesNotMatch(quote.confirmation,/No change/);
  assert.equal(quote.after.total-original.total,80100);
  assert.deepEqual([quote.after.components.ticketAmount,quote.after.components.gratuityAmount,
    quote.after.components.otherAmount],[5801,0,original.addons/100]);
  const save=()=>manageFloor(owner.user,request,owner.checkFresh,f.holder);
  const plan=save();
  assert.deepEqual(save(),plan);
  assert.equal(plan.parties[0].zone,mr);
  assert.deepEqual(records(),initial);
  const moved=terms();
  assert.deepEqual([moved.price,moved.total,moved.balance,moved.payment,moved.fee,moved.addons],
    [145025,original.total+80100,original.balance+80100,original.payment,original.fee,original.addons]);
  assert.equal(linkPanel(owner.user,ref)!.items.find(row=>row.id===link.id)?.status,'revoked');
  assert.equal(ticketPass('guest',ref,f.tickets[0].id).code,code);
  assert.equal(processAdmission(owner,{show,action:'inspect',entry:code}).record.balance,moved.balance);
  assert.equal(dailyManifest(owner.user,show)!.rows[0].balance,moved.balance);
  const financial=financialReport(owner,{search:ref,bookingType:'standard'}).report;
  assert.deepEqual([financial.sales.bookingValue,financial.sales.outstanding,financial.sales.amountPaid],
    [moved.total/100,moved.balance/100,moved.payment/100]);
  const activity=bookingActivity(owner.user,ref)!.activity.filter(e=>e.action==='booking.zone-change');
  assert.equal(activity.length,1);
  assert.deepEqual([activity[0].financial?.decision,activity[0].financial?.fromTotal,
    activity[0].financial?.toTotal,activity[0].beforeBalance,activity[0].afterBalance],
    ['charge',original.total,moved.total,original.balance,moved.balance]);
  const back=priceChange(f);
  assert.equal(back.quote.decision,'reduce');
  manageFloor(owner.user,back.request,owner.checkFresh,f.holder);
  assert.deepEqual(records(),initial);
  assert.equal(terms().total,original.total);
  assert.equal(terms().balance,original.balance);
  assert.equal(terms().price,original.price);
});

test('reduction adjusts follow-on amendment basis, settles exact deposits and preserves excess receipts',()=>{
  const show=6,f=fixture(show,false,1050,owner);
  const move=priceChange(f);
  assert.equal(move.quote.decision,'reduce');
  manageFloor(owner.user,move.request,owner.checkFresh,f.holder);
  const ref=f.ref,{editor,lockId}=f.select();
  const input={action:'preview',editor,lockId,ref,guests:3,previous:4,disposition:'outstanding-balance'};
  const preview=amendGuests(owner,input) as AmendmentPreview;
  assert.equal(preview.total,315000);
  amendGuests(owner,{...input,action:'save',reason:'Fictional reduction',request:randomUUID(),revision:preview.revision});
  assert.equal(ownOrder('guest',ref).total,315000);
  const settled=fixture(7,false,550,owner),capture=priceChange(settled);
  manageFloor(owner.user,capture.request,owner.checkFresh,settled.holder);
  assert.equal(ownOrder('guest',settled.ref).balance,0);
  assert.equal(store.prepare('SELECT payment FROM bookings WHERE id=?').get(settled.party)?.payment,'fully_paid');
  const excess=fixture(8,false,1050,owner);
  recordEft(owner,{confirmed:true,note:'Fictional verification',ref:excess.ref,version:paymentRecord(owner.user,excess.ref).version,
    bank:'Test '+randomUUID(),request:randomUUID(),received:'2025-01-01',amount:'2800.00'});
  assert.equal(excess.review().choice.decision,'retain-price');
  const previous=excess.terms().slice(1),reduction=priceChange(excess);
  assert.match(reduction.quote.confirmation,/Unallocated/);
  assert.equal(reduction.quote.after.unallocated,80000);
  manageFloor(owner.user,reduction.request,owner.checkFresh,excess.holder);
  const current=()=>ownOrder('guest',excess.ref);
  assert.deepEqual([current().total,current().payment,current().balance,current().tickets.length],[420000,500000,0,4]);
  assert.deepEqual(excess.terms().slice(1),previous);
  const inspect=()=>processAdmission(owner,{show:8,action:'inspect',entry:excess.ref});
  assert.equal(inspect().record.balance,0);
  store.prepare('UPDATE bookings SET total=total-1 WHERE id=?').run(excess.party);
  try{
    assert.throws(current,{status:409});
    assert.throws(inspect,{status:409});
  }finally{store.prepare('UPDATE bookings SET total=total+1 WHERE id=?').run(excess.party)}
  const returnMove=priceChange(excess);
  assert.equal(returnMove.quote.before.unallocated,80000);
  manageFloor(owner.user,returnMove.request,owner.checkFresh,excess.holder);
  assert.deepEqual([current().total,current().payment,current().balance],[500000,500000,0]);
  assert.deepEqual(excess.terms().slice(1),previous);
});

test('a reduction below the initial deposit leaves the original payment intact and never stores negative due',()=>{
  const f=fixture(12,false,450,owner),{request}=priceChange(f);
  const saved=manageFloor(owner.user,request,owner.checkFresh,f.holder);
  assert.deepEqual(manageFloor(owner.user,request,owner.checkFresh,f.holder),saved);
  const summary=JSON.parse(String(store.prepare('SELECT summary FROM guest_orders WHERE booking_id=?').get(f.party)!.summary));
  assert.deepEqual([summary.total,summary.payment,summary.balance],[180000,220000,0]);
  assert.equal(ownOrder('guest',f.ref).tickets.length,4);
  assert.equal(priceChange(f).quote.after.balance,280000);
});

test('changing price requires reconciliation, a decision-specific current quote and a complete atomic commit',()=>{
  const f=fixture(9,true,1450,owner),{request}=priceChange(f);
  const before=f.terms(),original=f.page();
  const save=(cmd=request)=>manageFloor(owner.user,cmd,owner.checkFresh,f.holder);
  assert.throws(()=>save({...request,decision:'reduce'}),{status:409});
  assert.throws(()=>save({...request,snapshot:f.review().choice.snapshot}),{status:409});
  assert.throws(()=>save({...request,...{amount:1}}));
  store.prepare('UPDATE shows SET pricing=? WHERE id=9').run(pricing(1400));
  assert.throws(()=>save(),{status:409});
  store.prepare('UPDATE shows SET pricing=? WHERE id=9').run(pricing(1450));
  store.exec(`CREATE TRIGGER reject_target BEFORE UPDATE ON tables WHEN new.booking_id IS NOT NULL AND new.zone='middle-ring'
    BEGIN SELECT RAISE(ABORT,'Late seating failure'); END;`);
  try{assert.throws(()=>save(),/Late seating failure/)}finally{store.exec('DROP TRIGGER reject_target')}
  assert.deepEqual(f.terms(),before);
  assert.deepEqual(f.page(),original);
  assert.equal(bookingActivity(owner.user,f.ref)!.activity.filter(e=>e.action==='booking.zone-change').length,0);
  f.release();
  const editor=randomUUID(),lockId=changeBookingLock(manager,{ref:f.ref,action:'acquire',editor}).lock!.id;
  const retained=zoneChoices(manager,{...f.select(),editor,lockId}).targets[0];
  assert.equal(retained.financial,undefined);
  assert.throws(()=>manageFloor(manager.user,request,manager.checkFresh,requiredHolder(editor,lockId)),{status:403});
  assert.deepEqual(f.terms(),before);
});

test('only live independent named bindings can authorise a Floor price change without reconciliation access',()=>{
  const f=fixture(13,true,1050.22,manager),initial=f.terms();
  assert.equal(f.review().choice.financial,undefined);
  const bind=store.prepare(`INSERT OR REPLACE INTO staff_profile_bindings(actor,profile,account_version,grant_revision,active)
    SELECT actor,?,account_version,revision,1 FROM staff_grants WHERE actor=?`);
  const save=(request:ReturnType<typeof priceChange>['request'])=>manageFloor(manager.user,request,manager.checkFresh,f.holder);
  try{
    for(const account of [other,office,floor]){
      bind.run(bookingOperationalStaffIds[0],account.user.id);
      assert.throws(()=>zoneChoices(account,f.select()),{status:403});
    }
    bind.run(randomUUID(),manager.user.id);
    assert.equal(f.review().data.direct,false);
    assert.equal(f.review().choice.financial,undefined);
    for(const [i,profile] of bookingOperationalStaffIds.entries()){
      bind.run(profile,manager.user.id);
      assert.equal(canStaff(manager.user,'bookings:reconcile'),false);
      const {request}=priceChange(f);
      assert.equal(f.review().data.direct,true);
      store.prepare('UPDATE staff_profile_bindings SET active=0 WHERE actor=?').run(manager.user.id);
      assert.throws(()=>save(request),{status:403});
      bind.run(bookingOperationalStaffIds[(i+1)%bookingOperationalStaffIds.length],manager.user.id);
      assert.throws(()=>save(request),{status:409});
      bind.run(profile,manager.user.id);
      const current=save(request);
      assert.equal(current.parties[0].zone,i%2===0?mr:gc);
      assert.deepEqual(save(request),current);
      const event=store.prepare("SELECT actor,data FROM events WHERE action='booking.zone-change' AND target=? ORDER BY id DESC LIMIT 1").get(f.ref)!;
      assert.equal(event.actor,manager.user.id);
      assert.equal(JSON.parse(String(event.data)).profile,profile);
      assert.deepEqual(f.terms().slice(1),initial.slice(1));
    }
    store.prepare('UPDATE staff_profile_bindings SET grant_revision=grant_revision+1 WHERE actor=?').run(manager.user.id);
    assert.equal(f.review().choice.financial,undefined);
  }finally{
    store.prepare('DELETE FROM staff_profile_bindings WHERE actor=?').run(manager.user.id);
  }
});

test('one priced zone move can replace a complete table set atomically without assigning individual guests',()=>{
  const show=10,f=fixture(show,true,1450,owner),ref=f.ref,party=f.party;
  const add=(zone:typeof gc|typeof mr,code:string,capacity:number,price:number|null=null)=>{
    const plan=manageFloor(owner.user,{action:'temporary',key:randomUUID(),show,revision:f.page().revision,
      zone,code,capacity,price,note:'',disabled:false});
    return plan.units.find(t=>t.code===code)!.id;
  };
  const a=add(mr,'A',2),b=add(mr,'B',2),c=add(mr,'C',1),d=add(mr,'D',2,1000);
  const e=add(gc,'E',2),g=add(gc,'G',2);
  store.prepare("UPDATE tables SET status='disabled' WHERE show_id=? AND code='200'").run(show);
  const before=f.terms(),initial=f.page(),source=initial.parties[0].source!,code=ticketPass('guest',ref,f.tickets[0].id).code!;
  const quote=(tables:number[])=>zoneChoices(owner,{...f.select(),tables}).targets[0];
  const options=zoneChoices(owner,f.select());
  assert.deepEqual(options.targets,[]);
  assert.deepEqual(options.groups.map(group=>group.zone),[mr]);
  assert.deepEqual(options.groups[0].ids.sort((x,y)=>x-y),[a,b,c]);
  for(const bad of [[a,b,c,d],[a,a],[a,b,e],[a,c],[a],[a,d],[a,source],[a,b,100000]])
    assert.throws(()=>quote(bad),{status:409});
  const move=(tables:number[])=>{
    const option=quote(tables);
    const price=option.financial!;
    return {action:'move-zone' as const,show,party,key:randomUUID(),revision:f.page().revision,confirm:true as const,
      target:option.id,tables:option.tables!,decision:price.decision,snapshot:price.snapshot};
  };
  const charge=move([b,a]);
  assert.deepEqual(charge.tables,[a,b]);
  assert.equal(charge.decision,'charge');
  const save=(input=charge)=>manageFloor(owner.user,input,owner.checkFresh,f.holder);
  assert.throws(()=>save({...charge,target:b}),{status:409});
  assert.throws(()=>save({...charge,tables:[a,b,c]}),{status:409});
  const custom=store.prepare('UPDATE tables SET custom_price=? WHERE id=?');
  for(const unit of [source,b]){
    custom.run(100000,unit);
    assert.throws(()=>save(),{status:409});
    custom.run(null,unit);
  }
  store.exec(`CREATE TRIGGER reject_second BEFORE UPDATE ON tables WHEN new.id=${b} AND new.booking_id IS NOT NULL
    BEGIN SELECT RAISE(ABORT,'Second table unavailable'); END`);
  try{assert.throws(()=>save(),/Second table unavailable/)}finally{store.exec('DROP TRIGGER reject_second')}
  assert.deepEqual(f.page(),initial);
  assert.deepEqual(f.terms(),before);
  const saved=save();
  assert.deepEqual(saved,save());
  assert.equal(saved.revision,initial.revision+1);
  assert.equal(saved.parties[0].zone,mr);
  assert.deepEqual(saved.parties[0].tableSet?.sources,[a,b]);
  assert.equal(saved.parties[0].seating,undefined);
  assert.equal(ownOrder('guest',ref).total,580000);
  assert.deepEqual(processAdmission(owner,{action:'inspect',entry:code,show}).record.tables,['A','B']);
  assert.equal(dailyManifest(owner.user,show)!.rows[0].balance,360000);
  const timeline=bookingActivity(owner.user,ref)!.activity.find(a=>a.action==='floor.saved');
  assert.deepEqual([timeline?.tableCode,timeline?.fromCode],['A, B','401']);
  const reduce=move([e,g]);
  assert.equal(reduce.decision,'reduce');
  const newer=save(reduce);
  assert.deepEqual(newer.parties[0].tableSet?.sources,[e,g]);
  assert.equal(ownOrder('guest',ref).total,500000);
  assert.deepEqual(f.terms().slice(1),before.slice(1));
  assert.throws(()=>save(),{status:409});
  const last=move([a,b]);
  store.prepare('DELETE FROM floor_table_claims WHERE table_id=?').run(e);
  assert.throws(()=>save(last),{status:409});
});

test('retained-rate zone moves can consolidate a manual set, and editor and capacity evidence remain mandatory',()=>{
  const show=11,f=fixture(show,false,1050),party=f.party;
  const plan=manageFloor(manager.user,{action:'temporary',key:randomUUID(),show,revision:f.page().revision,zone:gc,
    code:'Extra',capacity:2,price:null,note:'',disabled:false});
  const original=plan.parties[0],tables=plan.units.filter(t=>t.zone===gc).map(t=>t.id);
  const grouped=manageFloor(manager.user,{action:'table-set',key:randomUUID(),show,revision:plan.revision,party,tables,
    ...original.tableSet!},manager.check,f.holder);
  const before=f.terms(),{input,choice}=f.review();
  assert.match(choice.confirmation,/Extra/);
  assert.equal(choice.financial,undefined);
  assert.throws(()=>manageFloor(manager.user,input),{status:400});
  assert.throws(()=>manageFloor(manager.user,input,manager.check,requiredHolder(randomUUID(),randomUUID())),{status:409});
  assert.deepEqual(f.page(),grouped);
  const moved=manageFloor(manager.user,input,manager.check,f.holder);
  assert.deepEqual(moved.parties[0].claims,['200']);
  assert.equal(moved.parties[0].source,input.target);
  assert.equal(store.prepare('SELECT 1 FROM floor_table_claims WHERE booking_id=?').get(party),undefined);
  assert.deepEqual(f.terms(),before);
});

test('a transfer retains the original price proof for a later reviewed reduction and return',()=>{
  const f=fixture(14,false,1050,owner),{ref,party}=f;
  store.prepare("INSERT INTO shows VALUES(15,'cape-town','2099-02-15','19:30','active',0,?,'{}','{}')").run(pricing(450));
  store.prepare(`INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override)
    SELECT 15,code,zone,capacity,'available',1,1,0 FROM tables WHERE show_id=14`).run();
  const move=(destination:number)=>{
    const {revision,shows}=transferOptions(owner.user,ref);
    const {signature}=shows.find(s=>s.id===destination)!;
    transferBooking(owner,{ref,destination,signature,revision,request:randomUUID()});
  };
  const change=(show:number)=>{
    const editor=randomUUID(),lockId=changeBookingLock(owner,{ref,editor,action:'acquire'}).lock!.id;
    const revision=readFloor(owner.user,show).revision;
    const choice=zoneChoices(owner,{show,party,revision,editor,lockId}).targets[0];
    assert.ok(choice.financial);
    const {decision,snapshot}=choice.financial;
    manageFloor(owner.user,{show,party,revision,decision,snapshot,target:choice.id,action:'move-zone',
      key:randomUUID(),confirm:true},owner.checkFresh,requiredHolder(editor,lockId));
    changeBookingLock(owner,{ref,action:'release',editor,lockId});
  };
  f.release();
  const receipts=f.terms()[1];
  move(15);
  change(15);
  assert.equal(ownOrder('guest',ref).total,180000);
  assert.equal(processAdmission(owner,{action:'inspect',show:15,entry:ref}).record.balance,0);
  move(14);
  assert.equal(processAdmission(owner,{action:'inspect',show:14,entry:ref}).record.balance,0);
  change(14);
  assert.equal(ownOrder('guest',ref).total,500000);
  assert.equal(processAdmission(owner,{action:'inspect',show:14,entry:ref}).record.balance,280000);
  assert.deepEqual(f.terms()[1],receipts);
});
