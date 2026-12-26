// Phase 50.5. Only the active manager's exact editing session may change the
// CRM association. The released route resolves the actor before this SQL call.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {require as load} from 'tsx/cjs/api';
import {assertFixture} from './pg-release.mjs';
import {asRole} from './pg-dispatch.mjs';

const {getActorRoleLabel}=load('../../src/lib/auditTrail.ts',import.meta.url);
const {rolePermissions}=load('../../src/lib/zingaraAccess.ts',import.meta.url);

export async function verifyCustomerReassignment(pg,fixture,{one,seed,assignment,snapshot,rejects}) {
  assertFixture(pg);
  async function manager(role,venue='cape-town'){
    const label=getActorRoleLabel(role);
    assert.ok(rolePermissions[role].includes('bookings:manage'));
    await pg.query('insert into roles(name) values($1) on conflict(name) do nothing',[label]);
    const auth=randomUUID();
    await pg.query('insert into auth.users(id) values($1)',[auth]);
    return one(pg,`insert into staff_profiles(user_id,full_name,email,active,role_id,venue_scope)
      select $1,'QA Editor',$2,true,r.id,array[$3::text] from roles r where r.name=$4
      returning id,user_id auth,full_name,venue_scope scope, $4::text role`,
      [auth,'qa.'+role+'.'+venue+'@example.invalid',venue,label]);
  }
  const editor=await manager('box-office-manager'),other=await manager('venue-manager');
  const outside=await manager('venue-manager','johannesburg'),admin=await manager('super-admin','all');
  const ordinary=await manager('box-office');
  const company=async label=>(await one(pg,'insert into companies(legal_name) values($1) returning id',[label])).id;
  const original=await company('QA original company'),different=await company('QA other company');
  const person=async (name,company,merged=null,preferences={})=>(await one(pg,`insert into customers
    (first_name,surname,company_id,merged_into_customer_id,preferences)
    values($1,'Fixture',$2,$3,$4) returning id`,[name,company,merged,preferences])).id;
  const buyer=await person('Buyer',original),replacement=await person('Replacement',different);
  const merged=await person('Merged',different,replacement);
  const archived=await person('Archived',different,null,{archivedAt:'2026-12-01T12:00:00Z'});
  const {id:show}=await one(pg,`insert into shows(name,venue,date,time)
    values ('QA customer','Cape Town',current_date+101,'19:00') returning id`);
  const order=await seed(pg,{...fixture,customer:buyer,show},'QA-CHANGE-CRM','deposit');
  const contact={name:'Buyer Fixture',email:'buyer@example.invalid'};
  await pg.query(`update bookings set notes='__zingara_booking_meta__:'||
    jsonb_set(substring(notes from 26)::jsonb,'{customer}',$2::jsonb)::text where id=$1`,[order.id,contact]);
  await assignment(pg,{...fixture,show},order);
  const preserved=async()=>JSON.stringify(await one(pg,`select to_jsonb(b)-'customer_id'-'updated_at' booking,
    (select jsonb_agg(p order by id) from payments p where p.booking_id=b.id) receipts,
    (select jsonb_agg(t order by id) from tickets t where t.booking_id=b.id) tickets,
    (select jsonb_agg(l order by id) from booking_payment_links l where l.booking_id=b.id) links,
    (select jsonb_agg(s order by id) from show_tables s where s.booking_id=b.id) seating,
    (select jsonb_agg(c order by id) from customers c where c.id in ($2,$3)) customers
    from bookings b where b.id=$1`,[order.id,buyer,replacement]));
  const initial=await preserved();
  const sql=`select reassign_booking_customer_atomic(p_booking_reference=>$1,p_new_customer_id=>$2,
    p_expected_updated_at=>$3,p_reason=>$4,p_lock_session_id=>$5,p_actor_auth_user_id=>$6,
    p_actor_staff_profile_id=>$7,p_actor_name=>$8,p_actor_role=>$9,p_actor_location_scope=>$10,
    p_request_id=>$11,p_user_agent=>'offline-integration') result`;
  const search='select search_customer_crm_page(p_search=>$1) result';
  const searchFor=async customer=>{
    const {result}=await asRole(pg,'service_role',tx=>one(tx,search,[order.ref.toLowerCase()]));
    assert.ok(result.total===1&&result.ids.length===1&&result.ids[0]===customer);
  };
  const session=randomUUID(),reason='  Fictional CRM correction  ';
  const params=({actor=editor,target=replacement,revision=order.revision,why=reason,tab=session}={})=>
    [' '+order.ref.toLowerCase()+' ',target,revision,why,tab,actor.auth,actor.id,actor.full_name,actor.role,actor.scope,randomUUID()];
  const run=async args=>(await asRole(pg,'service_role',tx=>one(tx,sql,args))).result;
  const reject=(inputs,code)=>rejects(pg,()=>run(params(inputs)),code);
  for(const role of ['anon','authenticated']){
    for(const [query,args] of [[sql,params()],[search,[order.ref]]])
      await assert.rejects(asRole(pg,role,tx=>tx.query(query,args)),{code:'42501'});
  }
  await searchFor(buyer);
  await reject({actor:ordinary},'MANAGEMENT_PERMISSION_REQUIRED');
  await reject({actor:outside},'VENUE_SCOPE_REQUIRED');
  await reject({why:' 1234 '},'REASON_REQUIRED');
  await reject({},'BOOKING_LOCK_REQUIRED');
  async function acquire(actor){
    await pg.query(`insert into booking_edit_locks(booking_id,booking_reference,staff_profile_id,
      staff_user_id,staff_name,staff_role,session_id) values($1,$2,$3,$4,$5,$6,$7)`,
      [order.id,order.ref,actor.id,actor.auth,actor.full_name,actor.role,session]);
  }
  const release=()=>pg.query('update booking_edit_locks set released_at=now() where booking_id=$1 and released_at is null',[order.id]);
  await acquire(editor);
  await reject({tab:randomUUID()},'BOOKING_LOCK_REQUIRED');
  await reject({actor:other},'BOOKING_LOCK_REQUIRED');
  for(const target of [merged,archived,randomUUID()])await reject({target},'CUSTOMER_NOT_AVAILABLE');
  // Set the heartbeat and call inside one transaction for a precise cutoff.
  const boundary=(age,args)=>pg.transaction(async tx=>{
    await tx.query(`update booking_edit_locks set last_activity_at=now()-$2::interval
      where booking_id=$1 and released_at is null`,[order.id,age]);
    await tx.exec('set local role service_role');
    return (await one(tx,sql,args)).result;
  });
  await rejects(pg,()=>boundary('3 minutes',params()),'BOOKING_LOCK_REQUIRED');
  const first=params();
  const moved=await boundary('179.999 seconds',first);
  // A later request has its own transaction timestamp. Refresh the editor
  // heartbeat before exercising the independent replay and release guards.
  await pg.query('update booking_edit_locks set last_activity_at=now() where booking_id=$1',[order.id]);

  async function verify(result,args,before,from,to){
    assert.ok(!result.idempotent&&result.customerId===args[1]&&result.bookingReference===order.ref);
    const proof=await one(pg,`select b.company_id=$2 and b.customer_id=$3 and
      substring(b.notes from 26)::jsonb->'customer'=$4::jsonb customer,
      b.updated_at>$5::timestamptz and b.updated_at=$6::timestamptz and b.updated_at=e.created_at timing,
      e.actor_auth_user_id=$7 and e.actor_staff_profile_id=$8 and e.actor_role=$9 and e.actor_location_scope=$10
      and e.actor_name='QA Editor' and e.reason=trim($11) and e.outcome='success' and e.source_area='Bookings'
      and e.changed_fields=array['customer_id'] attribution,
      e.before_values=jsonb_build_object('customer_id',$12::uuid,'customer_name',$13::text,'company_id',$2::uuid)
      and e.after_values=jsonb_build_object('customer_id',$3::uuid,'customer_name',$14::text,'company_id',$2::uuid) history
      from bookings b join audit_events e on e.entity_id=b.id::text and e.entity_reference=b.booking_reference
      where b.id=$1 and e.action='booking.customer-reassigned' and e.request_id=$15`,
      [order.id,original,args[1],contact,args[2],result.updatedAt,args[5],args[6],args[8],args[9],args[3],
        before,from+' Fixture',to+' Fixture',args[10]]);
    assert.deepEqual(proof,{customer:true,timing:true,attribution:true,history:true});
    assert.ok(initial===await preserved(),'Customer change affected an agreement, receipt, ticket, seating or profile');
    await searchFor(args[1]);
  }
  await verify(moved,first,buyer,'Buyer','Replacement');
  await rejects(pg,()=>run(first),'BOOKING_CHANGED');
  const current={revision:moved.updatedAt};
  const unchanged=await snapshot(pg);
  const same=await run(params(current));
  assert.ok(same.idempotent&&same.customerId===replacement&&same.bookingReference===order.ref);
  assert.ok(unchanged===await snapshot(pg),'Same-customer save must not change the booking or audit');
  await release();
  await reject({...current,target:buyer},'BOOKING_LOCK_REQUIRED');
  await acquire(other);
  const reversal=params({...current,target:buyer,actor:other});
  const restored=await run(reversal);
  await verify(restored,reversal,replacement,'Replacement','Buyer');
  await release();
  await acquire(admin);
  const present=await run(params({actor:admin,target:buyer,revision:restored.updatedAt}));
  assert.ok(present.idempotent&&present.customerId===buyer);
  await release();
  const {events}=await one(pg,`select count(*) events from audit_events
    where action='booking.customer-reassigned' and entity_id=$1`,[order.id]);
  assert.equal(events,2);
  return {customerReassignments:events,customerNoOps:2,customerManagerRoles:3,customerDirectDenials:4,
    customerLockDenials:5,customerUnavailable:3};
}
