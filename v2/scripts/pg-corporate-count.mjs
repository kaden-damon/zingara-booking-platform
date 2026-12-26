// Exercise the installed release routine through the actual route's named
// parameters. Fictional data only. No release procedure is replaced here.
import assert from 'node:assert/strict';
import {require as load} from 'tsx/cjs/api';
import {assertFixture} from './pg-release.mjs';
import {asRole,branches,call} from './pg-dispatch.mjs';

const {getInternalShowBookingDecision}=load('../../src/lib/internalShowBookingPolicy.ts',import.meta.url);
const {args,sql,name}=branches.corporate;
const action='booking.corporate-guest-count-reconciliation';
const zone='golden-circle';
const seating=pax=>[{zoneId:zone,pax}];
const marker='__zingara_booking_meta__:';

export async function verifyCorporateCount(pg,base,{one,seed,metadata,balance,snapshot,rejects,assertActor},peer){
  assertFixture(pg);
  assert.equal(name,'reconcile_corporate_booking_guest_count_atomic');
  const [named,ordinary,reconciler]=[base.staff[0],base.staff[10],base.staff[11]];
  const show=async(days,status='active')=>({...base,show:(await one(pg,`insert into shows(name,venue,date,time,status)
    values('Fixture Corporate count','Cape Town',current_date+$1::int,'18:10',$2) returning id`,[days,status])).id});
  const ceiling=async fixture=>(await one(pg,'select booking_capacity_zone_effective_limit($1,$2) capacity',[fixture.show,zone])).capacity;
  const request=(b,count,actor=reconciler)=>({...metadata(b,actor),p_guest_count:count});
  const submit=r=>call(pg,'corporate',r);
  let blocked=0,saved=0;
  const deny=async(r,code)=>{
    await rejects(pg,()=>submit(r),code);
    blocked++;
  };
  const configure=async(b,sql,params=[])=>{
    const row=await one(pg,'update bookings set '+sql+' where id=$1 returning updated_at::text revision',[b.id,...params]);
    b.revision=row.revision;
  };
  const before=async b=>one(pg,`select b.guest_count pax,b.table_id,b.zone_entitlements,
    b.updated_at::text revision,b.booking_status::text status,
    (select jsonb_agg(to_jsonb(p) order by p.id)::text from payments p where p.booking_id=b.id) receipts,
    (select jsonb_agg(to_jsonb(t) order by t.id)::text from tickets t where t.booking_id=b.id) tickets,
    (select jsonb_agg(to_jsonb(l) order by l.id)::text from booking_payment_links l where l.booking_id=b.id) links,
    (select count(*) from payment_refunds f where f.booking_id=b.id) refunds
    from bookings b where b.id=$1`,[b.id]);
  const fixed=async(b,original,r,queued)=>{
    const result=await before(b);
    const pax=r.p_guest_count;
    const paid=original.status==='confirmed';
    const terms={total_amount:1200,amount_paid:paid?1200:0,balance_outstanding:paid?0:1200};
    assert.notEqual(result.revision,original.revision);
    assert.equal(result.pax,pax);
    assert.equal(result.table_id,queued?null:original.table_id);
    assert.deepEqual(result.zone_entitlements,seating(pax));
    assert.equal(result.status,original.status);
    for(const key of ['receipts','links','refunds'])assert.ok(original[key]===result[key],'Changed '+key);
    const initial=JSON.parse(original.tickets)??[],current=JSON.parse(result.tickets)??[];
    assert.ok(initial.every(t=>current.some(next=>JSON.stringify(next)===JSON.stringify(t))));
    if(initial.length){
      assert.equal(initial.length,original.pax);
      assert.equal(current.length,pax);
      const expected=Array.from({length:pax},(_,i)=>b.ref+'-'+String(i+1).padStart(2,'0'));
      assert.deepEqual(current.map(t=>t.ticket_code).sort(),expected);
      assert.ok(current.every(t=>t.ticket_status==='valid'&&t.qr_payload===t.ticket_code));
      const population=await one(pg,`select after_values result from audit_events where entity_id=$1
        and action='booking.missing-guest-tickets-reconciled' and after_values->>'guest_count'=$2 and outcome='success'`,
        [b.id,String(pax)]);
      assert.deepEqual(population.result.created_ticket_codes,expected.slice(original.pax));
      assert.equal(population.result.reactivated_count,0);
    }else assert.equal(current.length,0);
    assert.equal(result.refunds,0);
    assert.deepEqual(await balance(pg,b),{guests:pax,state:paid?'fully_paid':'pending_payment',subtotal:'1200.00',
      total:'1200.00',paid:paid?'1200.00':'0.00',due:paid?'0.00':'1200.00',link:'active'});
    await assertActor(pg,r,action);
    const log=await one(pg,`select before_values old,after_values current,changed_fields fields,
      outcome,reason,source_area area,entity_reference ref,actor_location_scope scope
      from audit_events where action=$1 and request_id=$2 and entity_id=$3`,[action,r.p_request_id,b.id]);
    assert.equal(log.ref,b.ref);
    assert.deepEqual([log.outcome,log.reason,log.area,log.scope],['success',r.p_reason.trim(),'Bookings',['cape-town']]);
    assert.deepEqual(log.fields,['guest_count','zone_entitlements','table_id']);
    assert.deepEqual(log.old,{guest_count:original.pax,zone_entitlements:original.zone_entitlements,table_id:original.table_id,...terms});
    assert.deepEqual(log.current,{guest_count:pax,zone_entitlements:seating(pax),table_id:result.table_id,
      additional_amount:0,pricing_source:'corporate-fixed-total',...terms});
    b.revision=result.revision;
    saved++;
  };
  async function increase(b,r,queued){
    const prior=await before(b);
    const {rows:[row]}=await submit(r);
    const v=row[name];
    assert.equal(v.booking_id,b.id);
    assert.equal(v.booking_reference,b.ref);
    assert.deepEqual([v.guest_count,v.previous_guest_count,v.added_guests,v.unit_amount,v.additional_amount,
      v.payment_basis,v.total_amount,v.floor_assignment_required],
      [r.p_guest_count,prior.pax,r.p_guest_count-prior.pax,0,0,'full',1200,queued]);
    assert.equal(v.table_id,queued?null:prior.table_id);
    assert.equal(v.table_code,queued?null:b.ref);
    await fixed(b,prior,r,queued);
    await deny(r,'BOOKING_REVISION_CHANGED');
  }

  const fixture=await show(271);
  const paid=await seed(pg,fixture,'QA-COUNT-PAID','corporate');
  // Synthetic receipt evidence from the common seed and both issued tickets.
  // The release's after-update trigger extends an existing ticket family.
  await pg.query('update tickets set ticket_code=$2,qr_payload=$2 where booking_id=$1',[paid.id,paid.ref+'-01']);
  await pg.query(`insert into tickets(booking_id,ticket_code,qr_payload,ticket_status)
    values($1,$2,$2,'valid')`,[paid.id,paid.ref+'-02']);
  const receipt=await one(pg,`select amount::text principal,provider_gross_amount::text gross,transaction_fee_amount::text fee
    from payments where booking_id=$1`,[paid.id]);
  assert.deepEqual(receipt,{principal:'1200.00',gross:'1210.00',fee:'10.00'});
  const meta={partySize:2,zoneId:zone,zoneTitle:'Golden Circle',tableNumber:paid.ref,
    guestTickets:[1,2].map(index=>({index,total:2,ticketCode:paid.ref+'-0'+index,status:'valid'})),totalPrice:1200};
  const table=await pg.transaction(async tx=>{
    const venue=await one(tx,`insert into venue_tables(table_code,section,capacity,minimum_capacity,maximum_capacity,is_physical)
      values($1,'Golden Circle',4,2,4,true) returning id`,[paid.ref]);
    const claim=await one(tx,`insert into show_tables(show_id,table_code,section,capacity,status,booking_id,is_physical,venue_table_id)
      values($1,$2,'Golden Circle',4,'booked',$3,true,$4) returning id`,[fixture.show,paid.ref,paid.id,venue.id]);
    meta.tableId=claim.id;
    const row=await one(tx,`update bookings set table_id=$2,zone_entitlements=$3::jsonb,notes=$4
      where id=$1 returning updated_at::text revision`,[paid.id,claim.id,JSON.stringify(seating(2)),marker+JSON.stringify(meta)]);
    paid.revision=row.revision;
    await tx.exec('set constraints all immediate');
    return claim.id;
  });
  const readClaim=()=>one(pg,`select booking_id,status::text state,to_jsonb(t)::text original
    from show_tables t where t.id=$1`,[table]);
  const initial=await readClaim();
  assert.equal(initial.booking_id,paid.id);
  assert.equal(initial.state,'booked');
  const purpose=request(paid,3);
  const denied='RECONCILIATION_PERMISSION_REQUIRED';
  for(const role of ['anon','authenticated']){
    const original=await snapshot(pg);
    await assert.rejects(asRole(pg,role,tx=>tx.query(sql,args.map(k=>purpose[k]))),{code:'42501'});
    assert.ok(original===await snapshot(pg));
    blocked++;
  }
  await deny(request(paid,3,ordinary),denied);
  await deny({...purpose,p_actor_auth_user_id:ordinary.auth},denied);
  await pg.query('update staff_profiles set active=false where id=$1',[reconciler.id]);
  try{await deny(purpose,denied)}
  finally{await pg.query('update staff_profiles set active=true where id=$1',[reconciler.id])}
  await pg.query("update staff_profiles set venue_scope='{johannesburg}' where id=$1",[reconciler.id]);
  try{await deny(purpose,'SHOW_OUTSIDE_STAFF_SCOPE')}
  finally{await pg.query("update staff_profiles set venue_scope='{cape-town}' where id=$1",[reconciler.id])}
  await deny({...purpose,p_reason:'  '},'RECONCILIATION_REASON_REQUIRED');
  await deny(request(paid,0),'GUEST_COUNT_INVALID');
  await deny(request(paid,2),'GUEST_COUNT_UNCHANGED');
  const outside=await seed(pg,fixture,'QA-COUNT-STANDARD');
  await deny(request(outside,3),'CORPORATE_BOOKING_REQUIRED');
  const split=await seed(pg,fixture,'QA-COUNT-SPLIT','corporate');
  await configure(split,'zone_entitlements=$2::jsonb',[JSON.stringify([...seating(1),{zoneId:'middle-ring',pax:1}])]);
  await deny(request(split,3),'CORPORATE_ZONE_ALLOCATION_REQUIRED');
  await configure(split,"booking_status='checked_in'");
  await deny(request(split,3),'BOOKING_RECONCILIATION_NOT_ALLOWED');
  await configure(split,"booking_status='confirmed',archived_at=clock_timestamp()");
  await deny(request(split,3),'BOOKING_RECONCILIATION_NOT_ALLOWED');

  // Exercise rollback after the function has attempted to unbind a too-small
  // table. No trigger or ownership rule is disabled to manufacture the failure.
  const broken={...meta,guestTickets:[{index:'invalid',total:2}]};
  await configure(paid,'notes=$2',[marker+JSON.stringify(broken)]);
  await deny(request(paid,5),'BOOKING_METADATA_INVALID');
  const ambiguous={...meta,guestTickets:[meta.guestTickets[0],{...meta.guestTickets[1],ticketCode:'QA-DIFFERENT-02'}]};
  await configure(paid,'notes=$2',[marker+JSON.stringify(ambiguous)]);
  await deny(request(paid,5),'TICKET_POPULATION_FAMILY_AMBIGUOUS');
  assert.ok((await readClaim()).original===initial.original);
  await configure(paid,'notes=$2',[marker+JSON.stringify(meta)]);
  const details=async pax=>{
    const data=JSON.parse((await one(pg,'select notes from bookings where id=$1',[paid.id])).notes.slice(marker.length));
    const expected=Array.from({length:pax},(_,i)=>{
      const index=i+1;
      const guest=i<2?meta.guestTickets[i]:{index,ticketCode:paid.ref+'-0'+index,status:'valid',
        email:'',fullName:'Guest '+index,id:paid.ref+'-'+index,mobile:''};
      return {...guest,total:pax};
    });
    const queue=pax>4?{tableId:'requires-floor-assignment',tableNumber:'Requires floor assignment'}:{};
    assert.deepEqual(data,{...meta,...queue,partySize:pax,guestTickets:expected});
  };
  await increase(paid,request(paid,3),false);
  assert.ok((await readClaim()).original===initial.original);
  await details(3);
  await increase(paid,request(paid,5),true);
  const released=await readClaim();
  assert.equal(released.booking_id,null);
  assert.equal(released.state,'available');
  await details(5);
  // A terminal ticket without successful reduction evidence cannot be reissued.
  await pg.query(`insert into tickets(booking_id,ticket_code,qr_payload,ticket_status)
    values($1,$2,$2,'void')`,[paid.id,paid.ref+'-06']);
  await deny(request(paid,6),'TICKET_POPULATION_TERMINAL_IDENTITY_REVIEW_REQUIRED');

  // Public closure is distinct from an internal capacity check in 20261105171000.
  // The route separately enforces the show decision, including actual closures.
  assert.equal(getInternalShowBookingDecision({status:'blackout'}).allowed,true);
  for(const status of ['archived','venue_closure'])
    assert.equal(getInternalShowBookingDecision({status}).allowed,false);
  const held=await show(272,'blackout');
  const pending=await seed(pg,held,'QA-COUNT-PENDING','corporate-expiry');
  await configure(pending,"booking_status='pending_payment'");
  await increase(pending,request(pending,4,named),true);
  const capacity=await ceiling(held);
  assert.ok(Number.isSafeInteger(capacity)&&capacity>4);
  const original=await snapshot(pg);
  await assert.rejects(submit(request(pending,capacity+1)),e=>e.code==='23514'&&
    e.message==='ZONE_CAPACITY_EXCEEDED|'+zone+'|'+capacity+'|'+(capacity+1));
  assert.ok(original===await snapshot(pg));
  blocked++;
  const result={corporateFixedIncreases:saved,corporateIncreaseDenials:blocked,corporateClaimPreserved:1,
    corporateClaimReleased:1,corporateClaimReleaseRolledBack:2,corporateBlackoutIncrease:1,corporatePassesAdded:3};
  if(!peer)return result;

  // Two distinct pending bookings compete for the same final seat. Confirm
  // PostgreSQL itself reports the wait, then test commit and rollback separately.
  assert.notEqual(pg.pid,peer.pid);
  for(const rollback of [false,true]){
    const local=await show(273+Number(rollback));
    const limit=await ceiling(local);
    assert.ok(limit>7);
    const prefix='QA-COUNT-RACE-'+Number(rollback);
    const pair=[];
    for(const actor of [named,reconciler]){
      const b=await seed(pg,local,prefix+'-'+pair.length,'corporate-expiry');
      await configure(b,"booking_status='pending_payment'");
      pair.push({b,prior:await before(b),r:request(b,3,actor)});
    }
    const filler=await seed(pg,local,prefix+'-OTHER','complimentary');
    await configure(filler,'guest_count=$2',[limit-5]);
    const [first,second]=pair,abort=new Error('Withdrawn fictional amendment');
    let contender;
    try{
      await asRole(pg,'service_role',async tx=>{
        await tx.query(sql,args.map(k=>first.r[k]));
        contender=call(peer,'corporate',second.r).then(()=>null,error=>error);
        let waiting=false;
        for(let i=0;i<100&&!waiting;i++){
          const lock=await one(tx,'select $1::int=any(pg_blocking_pids($2::int)) blocked',[pg.pid,peer.pid]);
          waiting=lock.blocked;
          if(!waiting)await new Promise(resolve=>setTimeout(resolve,12));
        }
        assert.ok(waiting,'Second increase did not wait for the first');
        if(rollback)throw abort;
      });
    }catch(error){if(error!==abort)throw error}
    const rejected=await contender;
    if(rollback)assert.equal(rejected,null);
    else assert.ok(rejected?.code==='23514'&&rejected.message==='ZONE_CAPACITY_EXCEEDED|'+zone+'|'+limit+'|'+(limit+1));
    const [winner,loser]=rollback?[second,first]:pair;
    await fixed(winner.b,winner.prior,winner.r,true);
    assert.deepEqual(await before(loser.b),loser.prior);
    assert.equal((await one(pg,'select count(*) n from audit_events where request_id=$1',[loser.r.p_request_id])).n,0);
    assert.equal((await one(pg,'select sum(guest_count)::int n from bookings where show_id=$1',[local.show])).n,limit);
  }
  return {...result,corporateNativeSeatWaits:2,corporateNativeSeatDeniedAfterCommit:1,corporateNativeSeatWonAfterRollback:1};
}
