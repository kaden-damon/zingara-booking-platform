// Exercise the release's real guard functions, permissions and deferred
// constraints. The static profile keys are labels from the release allowlist.
// Every user binding, profile attribute, customer, order and receipt is synthetic.
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {require as loadTypeScript} from 'tsx/cjs/api';
import {asRole,call,branches} from './pg-dispatch.mjs';
import {assertFixture} from './pg-release.mjs';
import {verifyLinks} from './pg-links.mjs';
import {verifyReinstatement} from './pg-reinstatement.mjs';
import {verifyRefundCandidate} from './pg-refund-candidate.mjs';
import {creditSQL,sampleInvoice,verifyCreditCandidate} from './pg-credit-candidate.mjs';
import {verifyPrivateAccounts} from './pg-private-accounts-check.mjs';
import {verifyQuoteConversion} from './pg-quote-conversion.mjs';
import {verifyCustomerReassignment} from './pg-reassign.mjs';
import {verifyAddonChanges} from './pg-addons.mjs';
import {verifyCorporateCount} from './pg-corporate-count.mjs';

const {bookingOperationalStaffIds,canAmendBookingFinancials}=
  loadTypeScript('../../src/lib/bookingOperationalAuthority.ts',import.meta.url);

async function one(db,sql,params=[]) {
  const {rows} = await db.query(sql,params);
  assert.equal(rows.length,1);
  return rows[0];
}
async function prepare(pg) {
  assert.equal(new Set(bookingOperationalStaffIds).size,10);
  const roles = {};
  for (const name of ['manage','reconcile','none']) {
    const {id}=await one(pg,'insert into roles(name) values($1) returning id',['Fixture '+name]);
    roles[name]=id;
    if (name==='none') continue;
    const permission=await one(pg,`insert into permissions(key,description)
      values ($1,'QA fixture') returning id`,['bookings:'+name]);
    await pg.query('insert into role_permissions(role_id,permission_id) values($1,$2)',[id,permission.id]);
  }
  const staff=[];
  for (const id of [...bookingOperationalStaffIds,randomUUID(),randomUUID()]) {
    const auth=randomUUID();
    await pg.query('insert into auth.users(id) values ($1)',[auth]);
    const role=staff.length===11 ? roles.reconcile : roles.manage;
    await pg.query(`insert into staff_profiles(id,user_id,full_name,email,active,role_id,venue_scope)
      values ($1,$2,'Fixture Operator',$3,true,$4,'{cape-town}')`,[id,auth,`qa${staff.length}@example.invalid`,role]);
    staff.push({id,auth});
  }
  const customer=await one(pg,"insert into customers(first_name) values ('Fixture') returning id");
  const show=await one(pg,`insert into shows(name,venue,date,time)
    values ('Fixture','Cape Town',current_date+90,'19:00') returning id`);
  await pg.exec(`insert into shows(name,venue,date,time,status)
    values ('Hidden','Cape Town',current_date+90,'20:00','inactive')`);
  return {roles,show:show.id,customer:customer.id,staff};
}

async function rights(pg,fixture) {
  const {staff,roles}=fixture;
  const check='select public.has_booking_operational_authority($1,$2) allowed';
  const permitted=async ({id,auth},expected)=>{
    const {allowed}=await asRole(pg,'service_role',tx=>one(tx,check,[id,auth]));
    assert.equal(allowed,expected);
  };
  for (const role of ['anon','authenticated']) {
    const {count}=await asRole(pg,role,tx=>one(tx,'select count(*) from shows'));
    assert.equal(count,1);
    for (const sql of ['select * from bookings','select * from payments',
      'select * from staff_profiles','select * from tickets',"update shows set name='Blocked'"]) {
      await assert.rejects(asRole(pg,role,tx=>tx.query(sql)),{code:'42501'});
    }
    await assert.rejects(asRole(pg,role,tx=>tx.query(check,[staff[0].id,staff[0].auth])),{code:'42501'});
  }
  // The staff policy exists but there is no release SELECT grant. Exercise the
  // predicate independently under temporary SELECT, then revert it atomically.
  await pg.transaction(async tx=>{
    await tx.exec('grant select on staff_profiles to authenticated; set local role authenticated');
    for (const {id,auth} of staff) {
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[auth]);
      assert.ok((await one(tx,'select id from staff_profiles')).id===id);
    }
    await tx.rollback();
  });
  await assert.rejects(asRole(pg,'authenticated',tx=>tx.query('select * from staff_profiles')),{code:'42501'});
  for (const user of staff.slice(0,10)) {
    assert.ok(canAmendBookingFinancials({...user,active:true},['bookings:manage']));
    assert.ok(!canAmendBookingFinancials({...user,active:false},['bookings:manage']));
    assert.ok(!canAmendBookingFinancials({...user,active:true},[]));
    await permitted(user,true);
    await permitted({...user,auth:staff[10].auth},false);
    await pg.query('update staff_profiles set active=false where id=$1',[user.id]);
    await permitted(user,false);
    await pg.query('update staff_profiles set active=true,role_id=$2 where id=$1',[user.id,roles.none]);
    await permitted(user,false);
    await pg.query('update staff_profiles set role_id=$2 where id=$1',[user.id,roles.manage]);
  }
  await permitted(staff[10],false);
  await permitted(staff[11],false);
  assert.ok(!canAmendBookingFinancials({...staff[10],active:true},['bookings:manage']));
  assert.ok(canAmendBookingFinancials({...staff[11],active:true},['bookings:reconcile']));
}

async function seed(pg,fixture,ref,kind='standard') {
  const deposit=kind==='deposit';
  const imported=['import','invoice','legacy-aggregate'].includes(kind);
  const corporate=['corporate','corporate-expiry','buyout','corporate-aggregate'].includes(kind);
  const comp=['complimentary','invoice'].includes(kind);
  const awaiting=['unpaid','corporate-expiry','buyout'].includes(kind);
  const provenance={source:'standard-zone',paymentModel:'full',agreedPricePerPerson:600,depositPerPerson:300};
  const full={paymentOption:'full',pricePerPerson:600,partySize:2,totalPrice:1200};
  const data=kind==='increase' ? full
    : deposit ? {...full,paymentOption:'deposit',pricingProvenance:{...provenance,
      depositPerPerson:550,feePolicyVersion:'payment-method-v2',paymentModel:'deposit'}}
    : kind==='unpaid' ? {...full,pricingProvenance:provenance,zoneId:'golden-circle'}
    : kind==='buyout' ? {commercialModel:'fixed-buyout-package',partySize:2}
    : comp ? {agreedPriceSource:'complimentary',partySize:2} : null;
  const notes=data ? '__zingara_booking_meta__:'+JSON.stringify(data) : null;
  const total=comp?0:kind==='buyout'?1275:1200;
  const paid=awaiting?0:deposit?1100:total;
  const status=awaiting?'pending_payment':comp?'comp_vip':deposit?'deposit_paid':'fully_paid';
  const gratuity=kind==='buyout'?125:0;
  const origin=imported?'data_import':corporate?'corporate':comp?'admin_staff':'customer_public';
  const source=imported?'legacy':corporate?'corporate-direct':comp?'admin':'online';
  const booking=await one(pg,`insert into bookings(booking_origin,booking_source,customer_id,show_id,
    booking_reference,guest_count,booking_status,payment_status,section,subtotal_amount,total_amount,
    amount_paid,balance_outstanding,service_fee,notes) values ($1,$2,$3,$4,$5,2,$6,$7,
      'Golden Circle',$8,$9,$10,$11,$12,$13) returning id,updated_at::text revision`,
    [origin,source,fixture.customer,fixture.show,ref,kind==='unpaid'?'pending_payment':'confirmed',
      status,total-gratuity,total,paid,total-paid,gratuity,notes]);
  if (paid&&!['legacy-aggregate','corporate-aggregate'].includes(kind)) {
    await pg.query(`insert into payments(booking_id,payment_type,payment_status,amount,
      provider_transaction_id,provider_gross_amount,transaction_fee_amount,method)
      values ($1,$2,$3,$4,$5,$6,10,'payfast')`,
    [booking.id,deposit?'deposit':'full_payment',status,paid,'QA-receipt-'+ref,paid+10]);
  }
  if (paid) {
    await pg.query(`insert into tickets(booking_id,ticket_code,qr_payload,ticket_status)
      values ($1,$2,$2,'valid')`,[booking.id,'QA-ticket-'+ref]);
  }
  // Deliberately include a residual active link even for previously paid orders
  // to record which individual RPCs invalidate one. There is no usable URL.
  await pg.query(`insert into booking_payment_links(booking_id,booking_reference,token_hash,expires_at)
    values ($1,$2,$3,now()+interval '1 day')`,[booking.id,ref,'QA-link-'+ref]);
  return {...booking,ref};
}

function metadata(booking,user) {
  return {
    p_actor_auth_user_id:user.auth,p_actor_staff_profile_id:user.id,p_expected_updated_at:booking.revision,
    p_booking_reference:booking.ref,p_reason:'Fictional fixture allocation',p_request_id:randomUUID(),
    p_user_agent:'offline-integration',
  };
}

function operational(booking,user) {
  return {...metadata(booking,user),p_amount_paid:1200,p_total_amount:1050.01,
    p_operational_components:{ticketAmount:1000.01,gratuityAmount:50,barTabAmount:0,
      otherAmount:0,forfeitedAmount:0,gratuityForfeitedAmount:0,refundReviewAmount:0,
      gratuityReviewAmount:0,discountAmount:0,_agreedFinancialEdit:true}};
}

// Snapshot before and after rejection without printing identifiers or payloads.
async function snapshot(pg) {
  const result=[];
  for (const table of ['bookings','payments','payment_refunds','tickets','audit_events',
    'booking_lifecycle_events','booking_payment_links','show_tables','booking_edit_locks',
    'corporate_buyouts','legacy_booking_payment_evidence','manual_eft_payment_evidence','manual_payment_reversals',
    'xero_documents','xero_document_versions','xero_credit_notes','xero_bulk_invoice_batches','xero_bulk_invoice_items','xero_sync_outbox',
    'corporate_requests','xero_quote_acceptance_links','xero_quote_email_deliveries','companies','customers']) {
    result.push((await pg.query('select to_jsonb(t)::text from '+table+' t order by id')).rows);
  }
  return JSON.stringify(result);
}
async function rejects(pg,operation,code) {
  const before=await snapshot(pg);
  await assert.rejects(operation(),e=>e.code==='P0001' && e.message===code);
  assert.ok(await snapshot(pg)===before,'Unexpected partial writes after '+code);
}
async function evidence(pg,booking) {
  return (await one(pg,`select
    (select to_jsonb(p)::text from payments p where p.booking_id=$1 and p.method='payfast') receipt,
    (select to_jsonb(t)::text from tickets t where t.booking_id=$1) ticket,
    (select to_jsonb(s)::text from show_tables s where s.booking_id=$1) assignment`,[booking.id]));
}
async function balance(pg,booking) {
  return one(pg,`select b.guest_count guests,b.payment_status::text state,
    b.subtotal_amount subtotal,b.total_amount total,b.amount_paid paid,b.balance_outstanding due,
    l.status link from bookings b join booking_payment_links l on l.booking_id=b.id where b.id=$1`,[booking.id]);
}
async function assertActor(pg,request,action) {
  const {matches}=await one(pg,`select actor_auth_user_id=$1 and actor_staff_profile_id=$2 matches
    from audit_events where action=$3 and request_id=$4`,
    [request.p_actor_auth_user_id,request.p_actor_staff_profile_id,action,request.p_request_id]);
  assert.ok(matches);
}

async function assignment(pg,fixture,booking) {
  await pg.transaction(async tx=>{
    const venue=await one(tx,`insert into venue_tables(table_code,section,capacity,minimum_capacity,
      maximum_capacity,is_physical) values ($1,'Golden Circle',2,2,2,true) returning id`,[booking.ref]);
    const table=await one(tx,`insert into show_tables(show_id,table_code,section,capacity,status,
      booking_id,is_physical,venue_table_id) values ($1,$4,'Golden Circle',2,'booked',$2,true,$3)
      returning id`,[fixture.show,booking.id,venue.id,booking.ref]);
    const updated=await one(tx,`update bookings set table_id=$1 where id=$2
      returning updated_at::text revision`,[table.id,booking.id]);
    booking.revision=updated.revision;
    await tx.exec('set constraints all immediate');
  });
  let deferred=false;
  await rejects(pg,()=>pg.transaction(async tx=>{
    await tx.query('update bookings set guest_count=3 where id=$1',[booking.id]);
    deferred=true;
    await tx.exec('set constraints all immediate');
  }),'TABLE_OCCUPANCY_OUT_OF_RANGE|2|2|golden-circle');
  assert.ok(deferred,'Expected rejection when the deferred constraint was forced');
}

async function guards(pg,fixture,booking,request) {
  const {staff,roles}=fixture;
  const deny=async (patch,code)=>rejects(pg,()=>call(pg,'operational',{...request,...patch}),code);
  const permission='RECONCILIATION_PERMISSION_REQUIRED';
  await deny(operational(booking,staff[10]),permission);
  await deny({p_actor_auth_user_id:staff[10].auth},permission);
  await pg.query('update staff_profiles set active=false where id=$1',[staff[0].id]);
  await deny({},permission);
  await pg.query('update staff_profiles set active=true,role_id=$2 where id=$1',[staff[0].id,roles.none]);
  await deny({},permission);
  await pg.query('update staff_profiles set role_id=$2 where id=$1',[staff[0].id,roles.manage]);
  await deny({p_total_amount:1050.02},'FINANCIAL_RECONCILIATION_INVALID');
  await deny({p_amount_paid:1199.99},'MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED');
  await deny({p_amount_paid:1200.01},'MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED');
  await pg.query(`insert into payment_refunds(booking_id,payment_id,booking_reference,
    provider_payment_id,refund_amount,refund_reason)
    select booking_id,id,$1,provider_transaction_id,provider_gross_amount,'QA refund'
    from payments where booking_id=$2`,[booking.ref,booking.id]);
  await deny({},'FINANCIAL_REFUND_IN_PROGRESS');
  await pg.query("update payment_refunds set refund_status='failed' where booking_id=$1",[booking.id]);
  await pg.query(`insert into booking_edit_locks(booking_id,booking_reference,staff_profile_id,
    staff_user_id,staff_name,staff_role,session_id)
    values ($1,$2,$3,$4,'Fixture','Fixture','QA-lock')`,[booking.id,booking.ref,staff[1].id,staff[1].auth]);
  await deny({},'BOOKING_REVISION_CHANGED');
  await pg.query(`update booking_edit_locks set last_activity_at=now()-interval '6 minutes'
    where booking_id=$1`,[booking.id]);
}

async function save(pg,fixture,index) {
  const booking=await seed(pg,fixture,'QA-FINANCIAL-'+index);
  if (!index) await assignment(pg,fixture,booking);
  const request=operational(booking,fixture.staff[index]);
  if (!index) await guards(pg,fixture,booking,request);
  const before=await evidence(pg,booking);
  await call(pg,'operational',request);
  assert.deepEqual(await balance(pg,booking),{guests:2,state:'fully_paid',subtotal:'1000.01',
    total:'1050.01',paid:'1200.00',due:'0.00',link:'revoked'});
  assert.ok(JSON.stringify(before)===JSON.stringify(await evidence(pg,booking)));
  await assertActor(pg,request,'booking.financial-reconciliation');
  const result=await one(pg,`select after_values->>'unallocated_payment_amount' excess,
    before_values->>'total_amount' previous from audit_events
    where action='booking.financial-reconciliation' and request_id=$1`,[request.p_request_id]);
  assert.deepEqual(result,{excess:'149.99',previous:'1200.00'});
  if (!index) {
    await rejects(pg,()=>call(pg,'operational',request),'BOOKING_REVISION_CHANGED');
    await rejects(pg,()=>call(pg,'operational',operational(booking,fixture.staff[1])),'BOOKING_REVISION_CHANGED');
  }
}

// The December release records an optional answer, never a rate or a new
// sale. Compare identical authorised edits with no answer, yes and no.
async function verifyGratuity(pg,base) {
  const show=await one(pg,`insert into shows(name,venue,date,time)
    values ('QA gratuity','cape-town',current_date+100,'19:00') returning id`);
  const fixture={...base,show:show.id};
  const actor=fixture.staff[0];
  const answer=(booking,value,user=actor)=>{
    const request=operational(booking,user);
    if (value!==undefined) request.p_operational_components._guestGratuityAccepted=value;
    return request;
  };
  const record=async (booking,request)=>{
    const prior=await evidence(pg,booking);
    await call(pg,'operational',request);
    await assertActor(pg,request,'booking.financial-reconciliation');
    await assertActor(pg,request,'booking.commercial-exception');
    assert.ok(JSON.stringify(prior)===JSON.stringify(await evidence(pg,booking)));
    const row=await one(pg,`select b.updated_at::text revision,b.service_fee fee,
      substring(b.notes from 26)::jsonb meta,e.before_values previous,e.after_values current_values,
      (select count(*)::int from payments p where p.booking_id=b.id) receipts
      from bookings b join audit_events e on e.entity_id=b.id::text
      where b.id=$1 and e.request_id=$2 and e.action='booking.commercial-exception'`,
      [booking.id,request.p_request_id]);
    const {meta,previous,current_values:current}=row;
    assert.equal(row.receipts,1);
    assert.equal(Number(row.fee),request.p_operational_components.gratuityAmount);
    assert.equal(current.total_amount,request.p_total_amount);
    assert.equal(meta.serviceFeeAmount,Number(row.fee));
    assert.equal(meta.totalPrice,request.p_total_amount);
    assert.ok(!JSON.stringify([meta,current]).includes('_guestGratuityAccepted'));
    assert.ok(JSON.stringify(current.gratuityAcceptance)===JSON.stringify(meta.gratuityAcceptance??null));
    return {meta,previous,revision:row.revision};
  };
  let saved;
  for (const [index,value] of [undefined,true,false].entries()) {
    const booking=await seed(pg,fixture,'QA-GRAT-'+index);
    const request=answer(booking,value);
    const {meta,previous,revision}=await record(booking,request);
    assert.deepEqual(await balance(pg,booking),{guests:2,state:'fully_paid',subtotal:'1000.01',
      total:'1050.01',paid:'1200.00',due:'0.00',link:'revoked'});
    assert.equal(previous.gratuityAcceptance,null);
    if (value===undefined) assert.ok(!Object.hasOwn(meta,'gratuityAcceptance'));
    else {
      const consent=meta.gratuityAcceptance;
      assert.equal(consent.accepted,value);
      assert.equal(consent.showGratuityAmount,50);
      assert.equal(consent.totalAmount,1050.01);
      assert.ok(consent.staffProfileId===actor.id);
      assert.ok(Number.isFinite(Date.parse(consent.recordedAt)));
      assert.equal(consent.recordedAt,meta.operationalFinancialAgreement.recordedAt);
      if (value) saved={booking:{...booking,revision},consent};
    }
  }

  // A later edit with no answer keeps the historical basis and original
  // operator. It does not retarget the previous answer to the new price.
  const {booking,consent}=saved;
  const malformed=[null,'true',1,{},[]];
  for (const value of malformed) await rejects(pg,()=>call(pg,'operational',answer(booking,value)),
    'GRATUITY_ACCEPTANCE_INVALID');
  await rejects(pg,()=>call(pg,'operational',answer(booking,true,fixture.staff[10])),
    'RECONCILIATION_PERMISSION_REQUIRED');
  await rejects(pg,()=>pg.query("update bookings set notes='__zingara_booking_meta__:{' where id=$1",
    [booking.id]),'OPERATIONAL_EVIDENCE_CANNOT_BE_CHANGED');
  const revise=answer(booking,undefined,fixture.staff[1]);
  revise.p_total_amount=1200;
  Object.assign(revise.p_operational_components,{ticketAmount:1200,gratuityAmount:0});
  const {meta,previous,revision}=await record(booking,revise);
  assert.ok([previous,meta].every(row=>JSON.stringify(row.gratuityAcceptance)===JSON.stringify(consent)));
  await rejects(pg,()=>call(pg,'operational',answer(booking,false)),'BOOKING_REVISION_CHANGED');
  const zero={...revise,p_request_id:randomUUID(),p_expected_updated_at:revision,
    p_operational_components:{...revise.p_operational_components,_guestGratuityAccepted:true}};
  const unchanged=await balance(pg,booking);
  const result=await record(booking,zero);
  assert.deepEqual(await balance(pg,booking),unchanged);
  assert.ok(JSON.stringify(result.previous.gratuityAcceptance)===JSON.stringify(consent));
  assert.equal(result.meta.gratuityAcceptance.accepted,true);
  assert.equal(result.meta.gratuityAcceptance.showGratuityAmount,0);
  assert.equal(result.meta.gratuityAcceptance.totalAmount,1200);
  assert.ok(result.meta.gratuityAcceptance.staffProfileId===fixture.staff[1].id);
  for (const kind of ['corporate','import','complimentary']) {
    const request=answer(await seed(pg,fixture,'QA-GRAT-'+kind.toUpperCase(),kind),false);
    if (kind==='complimentary') request.p_amount_paid=0;
    await rejects(pg,()=>call(pg,'operational',request),'GRATUITY_ACCEPTANCE_INVALID');
  }
  return {gratuityAnswers:3,gratuityOmitted:2,gratuityInvalid:malformed.length,gratuityNonstandardDenied:4};
}

// Only disposable PostgreSQL fixtures can exercise these release RPCs.
// Never infer a component, payment or ticket from the anonymised projection.
async function importedCorrections(pg,base){
  const {id:show}=await one(pg,`insert into shows(name,venue,date,time)
    values ('QA legacy evidence','cape-town',current_date+106,'19:00') returning id`);
  const fixture={...base,show};
  const [user]=fixture.staff;
  const make=(ref,kind='legacy-aggregate')=>seed(pg,fixture,ref,kind);
  const request=(booking,paid,total=1200,actor=user)=>({...metadata(booking,actor),
    p_operational_components:null,p_total_amount:total,p_amount_paid:paid});
  const save=body=>call(pg,'operational',body);
  const deny=(body,reason='MANUAL_PAYMENT_CORRECTION_NOT_ALLOWED')=>rejects(pg,()=>save(body),reason);
  let rowNumber=1;
  const source=async booking=>{
    await pg.query(`insert into legacy_booking_payment_evidence(booking_id,source_system,source_document,
      source_checksum,source_row_number,source_row_fingerprint,source_payment_amount,full_card_amount,
      pre_paid_eft_amount,classification_reason,match_basis)
      values ($1,'dineplan','Fictional QA ledger',repeat('a',64),$2,md5($3)||md5($3),1200,400,100,'Fixture','{reference}')`,
      [booking.id,++rowNumber,booking.ref]);
  };
  const snapshotFor=booking=>one(pg,`select
    (select to_jsonb(e)::text from legacy_booking_payment_evidence e where booking_id=$1) legacy,
    (select jsonb_agg(to_jsonb(p) order by p.id)::text from payments p where booking_id=$1) receipts,
    (select jsonb_agg(to_jsonb(t) order by t.id)::text from tickets t where booking_id=$1) tickets`,[booking.id]);
  const booking=await make('QA-LEGACY-AGGREGATE');
  await deny(request(booking,800));
  await source(booking);
  const before=await snapshotFor(booking);
  await deny(request(booking,700,1200,fixture.staff[10]),'RECONCILIATION_PERMISSION_REQUIRED');
  await deny(request(booking,499.99),'AMOUNT_PAID_BELOW_IMMUTABLE_EVIDENCE');
  async function replace(paid,old){
    const body=request(booking,paid);
    await save(body);
    await assertActor(pg,body,'booking.imported-payment-corrected');
    await assertActor(pg,body,'booking.financial-reconciliation');
    const result=await one(pg,`select before_values->>'amount_paid' prior,(after_values->>'amount_paid')::numeric(12,2)::text paid,
      after_values->>'replaces_imported_total' replaced,after_values->>'refund_amount' refunded,
      after_values->>'bar_credit_amount' credited,after_values->>'original_evidence_preserved' original,
      before_values->'imported_evidence'->0=to_jsonb(e) retained
      from audit_events a join legacy_booking_payment_evidence e on e.booking_id::text=a.entity_id
      where a.action='booking.imported-payment-corrected' and request_id=$1`,[body.p_request_id]);
    assert.deepEqual(result,{prior:old.toFixed(2),paid:paid.toFixed(2),replaced:'true',refunded:'0',credited:'0',original:'true',retained:true});
    assert.deepEqual(await balance(pg,booking),{guests:2,state:'deposit_paid',subtotal:'1200.00',total:'1200.00',
      paid:paid.toFixed(2),due:(1200-paid).toFixed(2),link:'revoked'});
    const {revision,meta}=await one(pg,`select updated_at::text revision,substring(notes from 26)::jsonb meta from bookings where id=$1`,[booking.id]);
    assert.equal(meta.importedPaymentCorrection.previousRecordedPaid,old);
    assert.equal(meta.importedPaymentCorrection.recordedTotalPaid,paid);
    assert.equal(meta.importedPaymentCorrection.replacesImportedTotal,true);
    assert.deepEqual(await snapshotFor(booking),before);
    await deny(body,'BOOKING_REVISION_CHANGED');
    booking.revision=revision;
  }
  await replace(500,1200);
  await replace(700.01,500);
  const price=request(booking,700.01,699.99);
  await save(price);
  await assertActor(pg,price,'booking.financial-reconciliation');
  assert.deepEqual(await balance(pg,booking),{guests:2,state:'fully_paid',subtotal:'699.99',
    total:'699.99',paid:'700.01',due:'0.00',link:'revoked'});
  const {meta}=await one(pg,`select substring(notes from 26)::jsonb meta from bookings where id=$1`,[booking.id]);
  assert.equal(meta.unallocatedPaymentAmount,0.02);
  assert.equal(meta.valueAllocation,undefined);
  assert.equal(meta.operationalFinancialAgreement,undefined);
  assert.equal(meta.importedPaymentCorrection.recordedTotalPaid,700.01);
  assert.deepEqual(await snapshotFor(booking),before);
  const manual=await make('QA-LEGACY-MANUAL');
  await source(manual);
  await pg.query(`insert into payments(booking_id,payment_type,payment_status,amount,transaction_fee_amount,method)
    values ($1,'deposit','deposit_paid',600.01,0,'manual')`,[manual.id]);
  const receipts=await snapshotFor(manual);
  await deny(request(manual,600));
  const settled=request(manual,600.01);
  await save(settled);
  await assertActor(pg,settled,'booking.imported-payment-corrected');
  assert.equal((await balance(pg,manual)).paid,'600.01');
  assert.deepEqual(await snapshotFor(manual),receipts);
  const provider=await make('QA-LEGACY-PROVIDER','import');
  await source(provider);
  await deny(request(provider,1199.99));
  // A different release branch permits a downward Corporate correction
  // only against a successful staff audit of the exact existing aggregate.
  const historical=await make('QA-AUDITED-CORPORATE','corporate-aggregate');
  const correction=()=>({...operational(historical,user),p_amount_paid:1049.99});
  await deny(correction());
  const agreed=operational(historical,user);
  await save(agreed);
  const prior=await one(pg,`select b.updated_at::text revision,e.id,to_jsonb(e)::text original
    from bookings b join audit_events e on e.entity_id=b.id::text
    where b.id=$1 and e.action='booking.financial-reconciliation' and e.request_id=$2`,
    [historical.id,agreed.p_request_id]);
  historical.revision=prior.revision;
  const edit=correction();
  await save(edit);
  await assertActor(pg,edit,'booking.manual-payment-corrected');
  const audit=await one(pg,`select before_values->'original_evidence'->>'audit_id' source,
    after_values->>'source_kind' kind,after_values->>'refund_amount' refunded,
    (select to_jsonb(e)::text from audit_events e where id=$2) original,
    (select count(*) from payments p where p.booking_id=$3) receipts
    from audit_events where action='booking.manual-payment-corrected' and request_id=$1`,
    [edit.p_request_id,prior.id,historical.id]);
  assert.ok(audit.original===prior.original&&audit.source===prior.id&&audit.kind==='audited-booking-aggregate'&&
    audit.refunded==='0'&&Number(audit.receipts)===0);
  assert.deepEqual(await balance(pg,historical),{guests:2,state:'deposit_paid',subtotal:'1000.01',
    total:'1050.01',paid:'1049.99',due:'0.02',link:'revoked'});
  return {importedReplacements:3,importedProviderBlocked:1,importedFloors:2,importedUnitemisedPrice:1,corporateAggregate:1};
}

export async function verifyAuthority(pg,{importedOnly=false}={}) {
  assertFixture(pg);
  const fixture=await prepare(pg);
  if(importedOnly)return importedCorrections(pg,fixture);
  await rights(pg,fixture);
  for (const index of [0,1,2,3,4,5,6,7,8,9,11]) await save(pg,fixture,index);
  const gratuity=await verifyGratuity(pg,fixture);
  await overloads(pg,fixture);
  await financialBranches(pg,fixture);
  await cancellation(pg,fixture);
  await correction(pg,fixture);
  const links=await verifyLinks(pg,fixture);
  const restored=await verifyReinstatement(pg,fixture,{one,seed,assignment,rejects,snapshot});
  const {verifyCorrection,...accounts}=await verifyAccounts(pg,fixture);
  const addons=await verifyAddonChanges(pg,fixture,{one,seed,rejects,metadata,balance,evidence,assertActor});
  const customers=await verifyCustomerReassignment(pg,fixture,{one,seed,assignment,snapshot,rejects});
  const peer=pg.connect?await pg.connect():null;
  const counts=await verifyCorporateCount(pg,fixture,{one,seed,metadata,balance,snapshot,rejects,assertActor},peer);
  const races=peer?await concurrentChanges(pg,fixture,peer):{};
  // All comparisons, including native races, must run on the unmodified release.
  const imported=await importedCorrections(pg,fixture);
  const revised=await verifyCorrection();
  return {...imported,...races,...links,...restored,...accounts,...gratuity,...customers,...addons,...counts,...revised,
    serviceRoleVariantsSaved:11,retiredRetainedValueDenied:1,
    reductionDispositions:3,manualCorrections:2,manualReversals:1,cancelled:2,cancellationReplays:2,reviewedGuestIncrease:1,importedAttendanceOnly:1,eftPosts:1,eftReplays:1,
    namedOperationalSaves:10,reconciliationOnlySaves:1,successfulPolicyReads:14};
}

async function overloads(pg,fixture) {
  const user=fixture.staff[1];
  const imported=await seed(pg,fixture,'QA-IMPORT','import');
  const preserve={...metadata(imported,user),p_guest_count:1,p_preserve_unitemised_financials:true};
  const original=await evidence(pg,imported);
  await call(pg,'preserve',preserve);
  assert.deepEqual(await balance(pg,imported),{guests:1,state:'fully_paid',subtotal:'1200.00',
    total:'1200.00',paid:'1200.00',due:'0.00',link:'active'});
  assert.ok(JSON.stringify(original)===JSON.stringify(await evidence(pg,imported)));
  await assertActor(pg,preserve,'booking.guest-count-financial-reconciliation');
  await rejects(pg,()=>call(pg,'preserve',preserve),'BOOKING_REVISION_CHANGED');

  const native=await seed(pg,fixture,'QA-NATIVE','increase');
  const before=await evidence(pg,native);
  const increase={...metadata(native,user),p_guest_count:3,p_expected_additional_amount:600};
  await rejects(pg,()=>call(pg,'increase',{...increase,p_expected_additional_amount:599.99}),
    'ADDED_GUEST_PRICE_REVIEW_REQUIRED');
  await call(pg,'increase',increase);
  assert.deepEqual(await balance(pg,native),{guests:3,state:'deposit_paid',subtotal:'1800.00',
    total:'1800.00',paid:'1200.00',due:'600.00',link:'active'});
  assert.ok(JSON.stringify(before)===JSON.stringify(await evidence(pg,native)));
  await assertActor(pg,increase,'booking.guest-count-financial-reconciliation');
  await rejects(pg,()=>call(pg,'increase',increase),'BOOKING_REVISION_CHANGED');

  const {revision}=await one(pg,'select updated_at::text revision from bookings where id=$1',[native.id]);
  const key=randomUUID();
  const eft=(operator,amount=600,role='service_role')=>asRole(pg,role,tx=>tx.query(`select
    public.record_manual_eft_payment_fee_aware_atomic(
      p_booking_reference=>$1,p_expected_updated_at=>$2,p_amount_received=>$3,
      p_received_on=>current_date,p_bank_reference=>'QA-bank',p_evidence_note=>'Fictional fixture',
      p_confirmed=>true,p_idempotency_key=>$4,p_ticket_code=>'QA-new',p_ticket_url=>null,
      p_actor_staff_profile_id=>$5,p_actor_auth_user_id=>$6,p_user_agent=>'offline-integration')`,
    [native.ref,revision,amount,key,operator.id,operator.auth]));
  for (const role of ['anon','authenticated']) {
    await assert.rejects(eft(user,600,role),{code:'42501'});
  }
  await rejects(pg,()=>eft(fixture.staff[10]),'MANUAL_EFT_PERMISSION_REQUIRED');
  await rejects(pg,()=>eft(user,600.01),'MANUAL_EFT_EXCEEDS_OUTSTANDING');
  await pg.query("update staff_profiles set venue_scope='{johannesburg}' where id=$1",[user.id]);
  await rejects(pg,()=>eft(user),'SHOW_OUTSIDE_STAFF_SCOPE');
  await pg.query("update staff_profiles set venue_scope='{cape-town}' where id=$1",[user.id]);
  await eft(user);
  const posted=await snapshot(pg);
  await eft(user);
  assert.ok(posted===await snapshot(pg),'EFT replay changed durable state');
  assert.deepEqual(await balance(pg,native),{guests:3,state:'fully_paid',subtotal:'1800.00',
    total:'1800.00',paid:'1800.00',due:'0.00',link:'revoked'});
  assert.ok(before.receipt===(await evidence(pg,native)).receipt);
  const payment=await one(pg,`select amount,transaction_fee_amount fee,provider_gross_amount gross
    from payments where booking_id=$1 and method='manual_eft'`,[native.id]);
  assert.deepEqual(payment,{amount:'600.00',fee:null,gross:null});
  const ticket=await one(pg,'select ticket_status state from tickets where booking_id=$1',[native.id]);
  assert.equal(ticket.state,'valid');
  await assertActor(pg,{...increase,p_request_id:key},'booking.payment-recorded');
}

// Exercise supported RPC contracts directly. The route can prefer the reviewed
// policy over earlier entry points. This is not a claim of browser reachability.
async function financialBranches(pg,fixture) {
  const operator=fixture.staff[2];
  const pending={guests:2,state:'pending_payment',subtotal:'1200.00',
    total:'1200.00',paid:'0.00',due:'1200.00',link:'revoked'};
  const charged={guests:1,state:'fully_paid',subtotal:'1200.00',
    total:'1200.00',paid:'1200.00',due:'0.00',link:'active'};
  for (const [branch,kind,params,outcome,event] of [
    ['financial','unpaid',{p_total_amount:1300,p_amount_paid:0},
      {...pending,subtotal:'1300.00',total:'1300.00',due:'1300.00'},'financial-reconciliation'],
    ['unpaid','unpaid',{p_guest_count:1},
      {...pending,guests:1,subtotal:'600.00',total:'600.00',due:'600.00'},'unpaid-guest-reduction-repriced'],
    ['manual','import',{p_guest_count:3,p_unit_amount:600,p_payment_basis:'full'},
      {...charged,guests:3,state:'deposit_paid',subtotal:'1800.00',total:'1800.00',due:'600.00'},
      'legacy-guest-increase-reconciliation'],
    ['corporate','corporate',{p_guest_count:1},charged,'corporate-guest-count-reconciliation'],
    ['guest','complimentary',{p_guest_count:1},
      {...charged,state:'comp_vip',subtotal:'0.00',total:'0.00',paid:'0.00'},'guest-count-financial-reconciliation'],
  ]) {
    const booking=await seed(pg,fixture,'QA-'+branch.toUpperCase(),kind);
    const request={...metadata(booking,operator),...params};
    const before=await evidence(pg,booking);
    await call(pg,branch,request);
    assert.deepEqual(await balance(pg,booking),outcome);
    assert.ok(JSON.stringify(before)===JSON.stringify(await evidence(pg,booking)));
    await assertActor(pg,branch==='unpaid'?{...request,p_request_id:request.p_request_id+':unpaid-reprice'}:request,'booking.'+event);
    await rejects(pg,()=>call(pg,branch,request),'BOOKING_REVISION_CHANGED');
  }
  const retired=await seed(pg,fixture,'QA-RETIRED');
  await rejects(pg,()=>call(pg,'retained',{...metadata(retired,operator),p_guest_count:1,
    p_transfer_gratuity_to_bar_tab:true,p_transfer_released_value_to_bar_tab:true}),
  'GUEST_REDUCTION_POLICY_REVIEW_REQUIRED');

  // The invoice and reduction policy functions compare the venue string
  // literally. Scope 'cape-town' does not authorise the 'Cape Town' spelling.
  const canonical=await one(pg,`insert into shows(name,venue,date,time)
    values ('QA canonical','cape-town',current_date+91,'19:00') returning id`);
  const scoped={...fixture,show:canonical.id};
  const invoice={p_source_document:'Fictional invoice',p_source_ticket_amount:1200,
    p_source_gratuity_amount:50,p_total_amount:1200,p_amount_paid:0,p_discount_amount:50};
  const excluded=await seed(pg,fixture,'QA-VENUE','invoice');
  await rejects(pg,()=>call(pg,'invoice',{...metadata(excluded,operator),...invoice}),
    'RECONCILIATION_PERMISSION_REQUIRED');
  const imported=await seed(pg,scoped,'QA-INVOICE','invoice');
  const request={...metadata(imported,operator),...invoice};
  await rejects(pg,()=>call(pg,'invoice',{...request,p_discount_amount:49.99}),
    'FINANCIAL_RECONCILIATION_INVALID');
  await call(pg,'invoice',request);
  assert.deepEqual(await balance(pg,imported),pending);
  assert.deepEqual(await one(pg,`select discount_amount discount,service_fee gratuity,
    (select count(*) from payments where booking_id=$1) receipts from bookings where id=$1`,[imported.id]),
  {discount:'50.00',gratuity:'50.00',receipts:0});
  await assertActor(pg,request,'booking.financial-reconciliation');
  const excludedPolicy=await seed(pg,fixture,'QA-POLICY-VENUE','increase');
  await rejects(pg,()=>call(pg,'policy',{...metadata(excludedPolicy,operator),p_guest_count:1,
    p_disposition:'review-refund',p_expected_preview:null}),'RECONCILIATION_PERMISSION_REQUIRED');
  await reviewedReduction(pg,scoped,operator,charged);
  await agreement(pg,fixture,operator);
}

async function reviewedReduction(pg,fixture,operator,expected) {
  const {previewGuestReduction,readReductionAllocation}=loadTypeScript('../../src/lib/guestReductionPolicy.ts',import.meta.url);
  for (const disposition of ['review-refund','bar-credit','outstanding-balance']) {
    const deposit=disposition==='outstanding-balance';
    const booking=await seed(pg,fixture,'QA-'+disposition.toUpperCase(),deposit?'deposit':'increase');
    const {basis}=await asRole(pg,'service_role',tx=>one(tx,
      'select booking_guest_reduction_basis($1,$2,$3) basis',[booking.id,operator.id,operator.auth]));
    const preview=previewGuestReduction(basis,1,disposition);
    assert.ok(preview);
    const request={...metadata(booking,operator),p_guest_count:1,p_disposition:disposition,
      p_expected_preview:preview};
    await rejects(pg,()=>call(pg,'policy',{...request,p_expected_preview:{...preview,ticketAmount:1}}),
      'GUEST_REDUCTION_POLICY_REVIEW_REQUIRED');
    await call(pg,'policy',request);
    const saved=await snapshot(pg);
    await call(pg,'policy',request);
    assert.ok(saved===await snapshot(pg),'Reduction replay changed durable state');
    assert.deepEqual(await balance(pg,booking),deposit?{...expected,total:'1100.00',subtotal:'1100.00',
      paid:'1100.00',link:'revoked'}:expected);
    await assertActor(pg,request,'booking.policy-guest-reduction');
    const {notes,refunds}=await one(pg,`select notes,(select count(*) from payment_refunds where booking_id=$1)
      refunds from bookings where id=$1`,[booking.id]);
    assert.equal(refunds,0);
    const allocation=readReductionAllocation(notes);
    assert.equal(allocation.ticketAmount,deposit?600:595);
    assert.equal(allocation.releasedUnpaidAmount,deposit?50:0);
    assert.equal(allocation.outstandingBalanceAllocationAmount,deposit?50:0);
    assert.equal(allocation.barTabAmount,disposition==='bar-credit'?595:0);
    assert.equal(allocation.refundReviewAmount,deposit?500:disposition==='review-refund'?595:0);
    assert.equal(allocation.totalRetainedValue,deposit?1100:1200);
  }
}

async function agreement(pg,fixture,operator) {
  const booking=await seed(pg,fixture,'QA-BUYOUT','buyout');
  const company=await one(pg,"insert into companies(legal_name) values ('QA Fictional') returning id");
  const pkg=await one(pg,`insert into corporate_buyout_packages(code,version,display_name,base_amount,
    gratuity_amount,vat_amount,total_amount) values ('qa-fictional',1,'Fictional',1000,125,150,1275)
    returning id`);
  await pg.query(`insert into corporate_buyouts(current_guest_count,included_guest_count,
    unallocated_guest_count,commercial_base_amount,booking_id,commercial_vat_amount,
    commercial_total_amount,created_by_staff_profile_id,commercial_gratuity_amount,show_id,
    company_id,contact_customer_id,package_id,package_snapshot,expected_guest_count)
    values (2,2,2,1000,$1,150,1275,$2,125,$3,$4,$5,$6,'{}',2)`,
    [booking.id,operator.id,fixture.show,company.id,fixture.customer,pkg.id]);
  const consent={...operational(booking,operator),p_amount_paid:0};
  consent.p_operational_components._guestGratuityAccepted=true;
  await rejects(pg,()=>call(pg,'operational',consent),'GRATUITY_ACCEPTANCE_INVALID');
  const components={originalBase:1000,discount:100,vat:135,gratuity:125,
    addons:[{id:'custom-qa',name:'QA item',description:'Fixture',amount:17.35}],
    requirements:{strictlyHalaal:0,kosher:0,sourceQuantity:'QA'},
    sourceDocument:'QA test agreement',sourceSha256:'a'.repeat(64),packageName:'Fixture'};
  const request={...metadata(booking,operator),p_total_amount:1177.35,p_amount_paid:0,p_components:components};
  await rejects(pg,()=>call(pg,'buyout',{...request,p_components:{...components,vat:134.99}}),
    'BUYOUT_COMPONENTS_INVALID');
  await call(pg,'buyout',request);
  await assertActor(pg,request,'corporate.buyout.component-reconciliation');
  assert.deepEqual(await balance(pg,booking),{guests:2,state:'pending_payment',subtotal:'1152.35',
    total:'1177.35',paid:'0.00',due:'1177.35',link:'revoked'});
  const result=await one(pg,`select c.commercial_total_amount package,c.commercial_base_amount base,
    c.commercial_vat_amount vat,b.service_fee gratuity,b.discount_amount discount,b.addons_total addons
    from corporate_buyouts c join bookings b on b.id=c.booking_id where b.id=$1`,[booking.id]);
  assert.deepEqual(result,{package:'1160.00',base:'900.00',vat:'135.00',gratuity:'125.00',
    discount:'100.00',addons:'17.35'});
}

async function cancellation(pg,base) {
  const display=await one(pg,`insert into shows(name,venue,date,time)
    values ('QA cancellation','cape-town',current_date+92,'19:00') returning id`);
  const fixture={...base,show:display.id};
  const {resolveBookingCancellationPolicy}=loadTypeScript('../../src/lib/bookingManagementPolicy.ts',import.meta.url);
  const operator=fixture.staff[3];
  for (const kind of ['standard','corporate']) {
    const corporate=kind==='corporate';
    const booking=await seed(pg,fixture,'QA-CANCEL-'+kind.toUpperCase(),kind);
    if (!corporate) await assignment(pg,fixture,booking);
    const before=await evidence(pg,booking);
    const show=await one(pg,'select date::text as show_date,time::text as show_time from shows where id=$1',[fixture.show]);
    const payment=await one(pg,`select id,method,amount::float8 amount,
      payment_status "paymentStatus",provider_transaction_id "providerTransactionId",
      provider_gross_amount::float8 "providerGrossAmount",transaction_fee_amount::float8 "transactionFeeAmount"
      from payments where booking_id=$1`,[booking.id]);
    const policy=(now,refunds=[])=>resolveBookingCancellationPolicy({
      now,refunds,bookingKind:kind,depositAmount:1100,payments:[payment],totalAmount:1200,
      performanceDate:show.show_date,performanceTime:show.show_time,
    });
    const cutoff=new Date(Date.parse(show.show_date+'T'+show.show_time+'+02:00')-(corporate?7:5)*86400000);
    const full=policy(cutoff);
    assert.equal(full.refundableAmount,1200);
    assert.equal(full.transactionFeeAmount,10);
    assert.equal(full.fullRefundWindow,true);
    assert.equal(full.cutoffAt,cutoff.toISOString());
    const late=policy(new Date(cutoff.getTime()+1));
    assert.equal(late.forfeitedAmount,corporate?1200:1100);
    assert.equal(late.refundableAmount,corporate?0:100);
    for (const status of ['processing','reconciliation_required','accepted']) {
      const pending=policy(cutoff,[{status,amount:1200}]);
      assert.equal(pending.refundableAmount,0);
      assert.equal(pending.automaticRefundEligible,false);
    }
    const request=metadata(booking,operator);
    const cancel=(origin,revision=booking.revision,role='service_role')=>asRole(pg,role,tx=>one(tx,`select
      public.cancel_managed_booking_atomic(p_booking_reference=>$1,p_expected_updated_at=>$2,
        p_reason=>'QA cancellation',p_action_origin=>$3,p_policy=>$4,p_actor_staff_profile_id=>$5,
        p_actor_auth_user_id=>$6,p_actor_name=>$7,p_actor_role=>$8,p_actor_location_scope=>$9,
        p_request_id=>$10,p_user_agent=>'offline-integration') result`,
    [booking.ref,revision,origin,full,origin==='staff'?operator.id:null,origin==='staff'?operator.auth:null,
      origin==='staff'?'QA Operator':null,origin==='staff'?'Fixture':null,
      origin==='staff'?['cape-town']:[],request.p_request_id]));
    const origin=corporate?'staff':'guest-self-service';
    for (const role of ['anon','authenticated']) {
      await assert.rejects(cancel(origin,booking.revision,role),{code:'42501'});
    }
    if (corporate) await rejects(pg,()=>cancel('guest-self-service'),'GUEST_MANAGEMENT_NOT_ALLOWED');
    await rejects(pg,()=>cancel(origin,'2000-01-01T00:00:00Z'),'BOOKING_CHANGED');
    await cancel(origin);
    const committed=await snapshot(pg);
    assert.equal((await cancel(origin)).result.idempotent,true);
    assert.ok(committed===await snapshot(pg),'Cancellation replay changed durable state');
    const result=await one(pg,`select b.booking_status state,b.table_id,t.ticket_status ticket,l.status link,
      (select count(*) from booking_lifecycle_events where booking_id=b.id and to_status='cancelled') lifecycle,
      (select count(*) from payment_refunds where booking_id=b.id) refunds
      from bookings b join tickets t on t.booking_id=b.id join booking_payment_links l on l.booking_id=b.id
      where b.id=$1`,[booking.id]);
    assert.deepEqual(result,{state:'cancelled',table_id:null,ticket:'cancelled',link:'revoked',lifecycle:1,refunds:0});
    const audit=await one(pg,`select after_values->'policy' policy,after_values->>'action_origin' origin
      from audit_events where request_id=$1 and action='booking.cancel'`,[request.p_request_id]);
    assert.deepEqual(audit,{policy:full,origin});
    if (corporate) await assertActor(pg,request,'booking.cancel');
    const after=await evidence(pg,booking);
    assert.equal(after.assignment,null);
    assert.ok(before.receipt===after.receipt);
  }
}

async function correction(pg,base) {
  const display=await one(pg,`insert into shows(name,venue,date,time)
    values ('QA EFT','cape-town',current_date+93,'19:00') returning id`);
  const fixture={...base,show:display.id};
  const manager=fixture.staff[4];
  const reconciler=fixture.staff[11];
  for (const op of ['PARTIAL','ZERO','REVERSAL']) {
    const booking=await seed(pg,fixture,'QA-EFT-'+op,'unpaid');
    await asRole(pg,'service_role',tx=>tx.query(`select record_manual_eft_payment_fee_aware_atomic(
      $1,$2,1200,current_date,$3,'Fictional proof',true,$4,$5,null,$6,$7,'QA local')`,
    [booking.ref,booking.revision,'QA-EFT-'+op,randomUUID(),'QA-code-'+op,manager.id,manager.auth]));
    const payment=await one(pg,`select p.id,b.updated_at::text revision from payments p
      join bookings b on b.id=p.booking_id where p.booking_id=$1`,[booking.id]);
    const original=async ()=>one(pg,`select to_jsonb(e)::text evidence from manual_eft_payment_evidence e
      where e.payment_id=$1 and e.amount_received=1200`,[payment.id]);
    const before=await original();
    await rejects(pg,()=>pg.query('update manual_eft_payment_evidence set amount_received=100 where payment_id=$1',
      [payment.id]),'IMMUTABLE_FINANCIAL_EVIDENCE');
    booking.revision=payment.revision;
    const request=operational(booking,manager);
    const remaining=op==='PARTIAL'?1100:0;
    if (op==='REVERSAL') {
      const reverse=user=>asRole(pg,'service_role',tx=>tx.query(`select reverse_false_manual_payment_atomic(
        $1,$2,$3,'Fictional correction',$4,$5,$6,'QA local')`,
      [booking.ref,payment.id,booking.revision,request.p_request_id,user.id,user.auth]));
      await rejects(pg,()=>reverse(manager),'MANUAL_EFT_PERMISSION_REQUIRED');
      await reverse(reconciler);
      const saved=await snapshot(pg);
      await reverse(reconciler);
      assert.ok(saved===await snapshot(pg),'Reversal replay changed durable state');
      await assertActor(pg,{...request,p_actor_auth_user_id:reconciler.auth,
        p_actor_staff_profile_id:reconciler.id},'booking.manual-payment-reversed');
    } else {
      request.p_operational_components.ticketAmount=1200;
      request.p_operational_components.gratuityAmount=0;
      request.p_total_amount=1200;
      request.p_amount_paid=remaining;
      await call(pg,'operational',request);
      await rejects(pg,()=>call(pg,'operational',request),'BOOKING_REVISION_CHANGED');
      await assertActor(pg,request,'booking.manual-payment-corrected');
      const {valid}=await one(pg,`select (before_values#>>'{original_evidence,amount_received}')::numeric=1200
        and (after_values->>'refund_amount')::numeric=0 and (after_values->>'bar_credit_amount')::numeric=0 valid
        from audit_events where request_id=$1 and action='booking.manual-payment-corrected'`,[request.p_request_id]);
      assert.ok(valid);
    }
    assert.ok(before.evidence===(await original()).evidence);
    const receipt=await one(pg,`select amount,payment_status state from payments where id=$1`,[payment.id]);
    assert.deepEqual(receipt,{amount:op==='REVERSAL'?'1200.00':remaining.toFixed(2),
      state:remaining?'fully_paid':'cancelled'});
    // The released routines can leave a valid ticket row after all money is
    // removed. Admission must independently evaluate the current obligation.
    const result=await one(pg,`select b.payment_status state,b.amount_paid paid,b.balance_outstanding due,
      t.ticket_status ticket,(select count(*) from payment_refunds where booking_id=$1) refunds
      from bookings b join tickets t on t.booking_id=b.id where b.id=$1`,[booking.id]);
    assert.deepEqual(result,{state:remaining?'deposit_paid':'pending_payment',paid:remaining.toFixed(2),
      due:(1200-remaining).toFixed(2),ticket:'valid',refunds:0});
  }
}

// Hold the original writer open until the other session really waits for it.
// Then verify the post-wait revision check and rollback recovery in PostgreSQL.
async function concurrentChanges(pg,fixture,peer){
  const show=await one(pg,`insert into shows(name,venue,date,time)
    values ('Competing changes','Cape Town',current_date+135,'19:00') returning id`);
  fixture={...fixture,show:show.id};
  assert.notEqual(peer.pid,pg.pid);
  const {args,sql}=branches.operational;
  for(const rollback of [false,true]){
    const b=await seed(pg,fixture,'QA-CONCURRENCY-'+Number(rollback));
    const before=await evidence(pg,b);
    const first=operational(b,fixture.staff[0]),second=operational(b,fixture.staff[1]);
    const abort=new Error('First operator cancelled');
    let contender;
    try{
      await asRole(pg,'service_role',async tx=>{
        await tx.query(sql,args.map(k=>first[k]));
        contender=call(peer,'operational',second).then(()=>null,error=>error);
        let waiting=false;
        for(let retry=0;retry<100&&!waiting;retry++){
          const result=await one(tx,'select $1::int=ANY(pg_blocking_pids($2::int)) waiting',[pg.pid,peer.pid]);
          waiting=result.waiting;
          if(!waiting)await new Promise(resolve=>setTimeout(resolve,12));
        }
        assert.ok(waiting,'Second writer did not contend');
        if(rollback)throw abort;
      });
    }catch(error){if(error!==abort)throw error}
    const rejected=await contender;
    if(rollback)assert.equal(rejected,null);
    else assert.ok(rejected?.code==='P0001'&&rejected.message==='BOOKING_REVISION_CHANGED');
    await assertActor(peer,rollback?second:first,'booking.financial-reconciliation');
    const events=await one(peer,`select count(*) filter(where action='booking.financial-reconciliation')::int saved,
      count(*) filter(where request_id=$2)::int rejected from audit_events where request_id in ($1,$2)`,
      rollback?[second.p_request_id,first.p_request_id]:[first.p_request_id,second.p_request_id]);
    assert.deepEqual(events,{saved:1,rejected:0});
    assert.deepEqual(await balance(peer,b),{guests:2,state:'fully_paid',subtotal:'1000.01',total:'1050.01',paid:'1200.00',due:'0.00',link:'revoked'});
    assert.deepEqual(await evidence(peer,b),before);
  }
  return {nativeConnections:2,observedLockWaits:2,staleAfterCommit:1,successAfterRollback:1};
}

// Offline authority boundaries only. The released checkout and Xero routes
// load live clients and are never imported here. Use their pure predicates,
// record SQL calls on the disposable cluster and assert genuine discrepancies.
async function verifyAccounts(pg,base){
  const src=file=>loadTypeScript('../../src/lib/'+file+'.ts',import.meta.url);
  const {approvedInvoiceConversionStaffProfileIds:conversion}=src('xero/invoiceRequests');
  const {canManageXeroCreditNotes}=src('xero/creditNotes');
  const {canManageBulkInvoices}=src('xero/bulkInvoicing');
  const {approvedRefundStaffProfileIds:refund,canProcessRefund}=src('refundAuthorization');
  const allowed=Object.values(conversion),finance=Object.values(refund);
  assert.deepEqual([allowed.length,finance.length],[3,5]);
  const refundProfile=finance.find(id=>!allowed.includes(id));
  assert.ok(refundProfile);
  const superAdmin=await one(pg,"insert into roles(name) values('Super Admin') returning id");
  const staff=new Map();
  for(const id of new Set([...allowed,...finance])){
    const auth=randomUUID();
    await pg.query('insert into auth.users(id) values($1)',[auth]);
    await pg.query(`insert into staff_profiles(id,user_id,full_name,email,active,role_id,venue_scope)
      values($1,$2,'Fixture Accounts',$3,true,$4,'{cape-town}')`,
      [id,auth,'accounts'+staff.size+'@example.invalid',id===refundProfile?superAdmin.id:base.roles.reconcile]);
    staff.set(id,{id,auth});
  }
  for(const id of allowed){
    assert.ok(canManageBulkInvoices(id));
    assert.ok(canManageXeroCreditNotes({id,active:true},true));
    assert.ok(!canManageXeroCreditNotes({id,active:false},true));
    assert.ok(!canManageXeroCreditNotes({id,active:true},false));
  }
  for(const id of finance){
    assert.ok(canProcessRefund({id,active:true},true));
    assert.ok(!canProcessRefund({id,active:true},false));
    assert.ok(!canProcessRefund({id,active:false},true));
  }
  const unknown=base.staff[11];
  assert.ok(!canProcessRefund({...unknown,active:true},true));
  assert.ok(!canManageBulkInvoices(unknown.id)&&!canManageXeroCreditNotes({...unknown,active:true},true));
  const {id:show}=await one(pg,`insert into shows(name,venue,date,time)
    values ('QA accounting','cape-town',current_date+96,'19:00') returning id`);
  const fixture={...base,show};
  const service=(sql,args)=>asRole(pg,'service_role',tx=>one(tx,sql,args));
  async function directDenied(sql,args){
    for(const role of ['anon','authenticated'])
      await assert.rejects(asRole(pg,role,tx=>tx.query(sql,args)),{code:'42501'});
  }
  const context={src,service,directDenied};
  const accounts=allowed.filter(id=>id!==conversion.kadenPlatformOwner).map(id=>staff.get(id));
  assert.equal(accounts.length,2);
  const {invoice,row}=await checkBulk(pg,fixture,accounts[0],context);
  const original={accounts,owner:staff.get(conversion.kadenPlatformOwner),invoice,row};
  const {refundId,...refundProof}=await checkRefund(pg,fixture,staff.get(refundProfile),context,original);
  const credits=await checkCredit(pg,fixture,context,{...original,refundId});
  const quote=await verifyQuoteConversion(pg,fixture,allowed.map(id=>staff.get(id)),
    {...context,one,snapshot,rejects});
  return {refundProfiles:finance.length,...refundProof,bulkDrafts:1,...credits,...quote};
}

async function checkRefund(pg,fixture,actor,{src,service,directDenied},original){
  const {buildRefundEligibilityRows}=src('refundReadiness');
  const booking=await seed(pg,fixture,'QA-ACCOUNT-REFUND');
  await assignment(pg,fixture,booking);
  const saved=await one(pg,`select id,booking_reference,booking_status,payment_status,amount_paid::float8
    from bookings where id=$1`,[booking.id]);
  const leg=await one(pg,`select id,booking_id,amount::float8,provider_gross_amount::float8,provider_transaction_id
    from payments where booking_id=$1`,[booking.id]);
  const assess=(payments,refunds=[])=>buildRefundEligibilityRows({bookings:[saved],payments,refunds,ready:true,readinessReason:''})[0];
  const result=assess([leg]);
  assert.deepEqual([result.eligible,result.refundAmount],[true,1210]);
  assert.equal(assess([{...leg,amount:600},{...leg,amount:600}]).eligible,false);
  for(const refund_status of ['processing','accepted','reconciliation_required'])
    assert.equal(assess([leg],[{booking_id:booking.id,refund_status}]).eligible,false);
  const create=()=>service(`insert into payment_refunds(booking_id,booking_reference,payment_id,provider_payment_id,
    refund_amount,refund_reason,refund_status,refund_type,requested_auth_user_id,requested_by)
    values($1,$2,$3,$4,$5,'Fictional refund','processing','full',$6,$7) returning id`,
    [booking.id,booking.ref,leg.id,leg.provider_transaction_id,result.refundAmount,actor.auth,actor.id]);
  const {id}=await create();
  await assert.rejects(create(),{code:'23505'});
  const sql=`select reconcile_payfast_refund_atomic(p_refund_id=>$1,p_provider_refund_id=>'QA-only',
    p_provider_response=>'{}',p_actor_staff_profile_id=>$2,p_actor_auth_user_id=>$3,
    p_actor_name=>'Fixture Accounts',p_actor_role=>'Super Admin',p_actor_location_scope=>'{cape-town}',
    p_reason=>'Fictional refund',p_request_id=>$4,p_ip_address=>null,p_user_agent=>'offline-integration') result`;
  const args=[id,actor.id,actor.auth,randomUUID()];
  await directDenied(sql,args);
  const invoke=()=>service(sql,args);
  await rejects(pg,()=>service(sql,[randomUUID(),...args.slice(1)]),'REFUND_NOT_FOUND');
  await pg.query("update payment_refunds set refund_status='failed' where id=$1",[id]);
  await rejects(pg,invoke,'REFUND_NOT_RECONCILABLE');
  await pg.query(`update payment_refunds set refund_status='reconciliation_required',provider_payment_id='QA-other'
    where id=$1`,[id]);
  await rejects(pg,invoke,'REFUND_RELATIONSHIP_INVALID');
  await pg.query('update payment_refunds set provider_payment_id=$2 where id=$1',[id,leg.provider_transaction_id]);
  await assert.rejects(create(),{code:'23505'});

  // Known release mismatch. The RPC writes the profile ID to changed_by,
  // whose FK targets auth.users. Do not alias the two IDs or alter the FK.
  assert.ok(actor.id!==actor.auth);
  const before=await snapshot(pg);
  await assert.rejects(invoke(),e=>e.code==='23503'&&e.constraint==='booking_lifecycle_events_changed_by_fkey');
  assert.ok(before===await snapshot(pg),'Failed refund must roll back booking, ticket, ledger, table and audit changes');
  const locked=await one(pg,`select refund_status state,completed_at is null pending from payment_refunds where id=$1`,[id]);
  assert.deepEqual(locked,{state:'reconciliation_required',pending:true});
  const candidate=await verifyRefundCandidate(pg,{sql,args,booking,other:fixture.staff[11],one,snapshot,
    checkCredits:tx=>verifyCreditCandidate(pg,tx,{...original,one,snapshot,booking,refund:id,other:fixture.staff[10]})});
  const verifyCorrection=()=>verifyPrivateAccounts(pg,{...original,one,snapshot,booking,sql,args,service,
    directDenied,rejects,other:fixture.staff[11],roleNone:fixture.roles.none});
  return {refundId:id,refundActorMismatch:'23503 rollback',...candidate,verifyCorrection};
}

async function checkBulk(pg,fixture,actor,{src,service,directDenied}){
  const {bulkInvoiceBatchLimit,bulkInvoiceChunkSize,bulkInvoiceBlockers,paymentPosition,
    bulkInvoiceEligibleBookingStatuses}=src('xero/bulkInvoicing');
  const {getPersistedBookingFeeAmount}=src('bookingFees');
  const {buildAuthoritativeBookingInvoiceDraft,directBookingInvoiceRevenueCategory}=src('xero/bookingInvoice');
  const {calculateXeroDocumentTotals}=src('xero/documentMath');
  assert.deepEqual([bulkInvoiceBatchLimit,bulkInvoiceChunkSize],[50,10]);
  const booking=await seed(pg,fixture,'QA-ACCOUNT-BULK','deposit');
  const dbBooking=await one(pg,`select b.*,s.date::text performance_date,s.time::text performance_time,
    s.venue,current_date::text document_date from bookings b join shows s on s.id=b.show_id where b.id=$1`,[booking.id]);
  assert.ok(!dbBooking.archived_at&&bulkInvoiceEligibleBookingStatuses.includes(dbBooking.booking_status));
  const position=paymentPosition({amountPaid:Number(dbBooking.amount_paid),outstanding:Number(dbBooking.balance_outstanding),
    total:Number(dbBooking.total_amount)});
  assert.equal(position,'partially_paid');
  const billing={billingAddress:'Fictional venue',customerEmail:'billing@example.invalid',customerName:'Fixture Buyer',
    existingInvoice:false,paymentPosition:position,venue:dbBooking.venue};
  assert.deepEqual(bulkInvoiceBlockers(billing),[]);
  assert.equal(bulkInvoiceBlockers({...billing,billingAddress:'',customerName:'',customerEmail:'',existingInvoice:true,
    venue:null,paymentPosition:'unreconciled'}).length,6);
  const batch=n=>service(`insert into xero_bulk_invoice_batches(requested_by_staff_profile_id,date_from,date_to,selected_count)
    values($1,current_date,current_date+96,$2) returning id`,[actor.id,n]);
  for(const n of [0,51])await assert.rejects(batch(n),{code:'23514'});
  const {id}=await batch(1);
  const item=()=>service('insert into xero_bulk_invoice_items(batch_id,booking_id) values($1,$2) returning id',[id,booking.id]);
  const entry=await item();
  await assert.rejects(item(),{code:'23505'});
  const claim=()=>asRole(pg,'service_role',tx=>tx.query(`update xero_bulk_invoice_items set status='preparing'
    where id=$1 and status='queued' returning id`,[entry.id]));
  assert.equal((await claim()).rows.length,1);
  assert.equal((await claim()).rows.length,0);
  const subtotalAmount=Number(dbBooking.subtotal_amount),addonsTotal=Number(dbBooking.addons_total);
  const draft=buildAuthoritativeBookingInvoiceDraft({
    bookingNotes:dbBooking.notes,bookingReference:booking.ref,subtotalAmount,addonsTotal,
    bookingFeeAmount:getPersistedBookingFeeAmount(dbBooking.notes,subtotalAmount-addonsTotal),
    revenueCategory:directBookingInvoiceRevenueCategory({bookingNotes:dbBooking.notes,bookingOrigin:dbBooking.booking_origin,
      bookingSource:dbBooking.booking_source,corporateRequestId:dbBooking.corporate_request_id}),
    totalAmount:Number(dbBooking.total_amount),discountAmount:Number(dbBooking.discount_amount),serviceFee:Number(dbBooking.service_fee),
  });
  const totals=calculateXeroDocumentTotals(draft.lines,draft.lineAmountType);
  assert.equal(totals.totalCents,120000);
  assert.equal(totals.taxCents+totals.subtotalCents,totals.totalCents);
  const row={customer_email:billing.customerEmail,customer_name:billing.customerName,billing_address:billing.billingAddress,
    contact_customer_id:dbBooking.customer_id,currency_code:'ZAR',document_date:dbBooking.document_date,guest_count:dbBooking.guest_count,
    kind:'invoice',line_amount_type:draft.lineAmountType,lines:totals.lines,payment_terms:'Outstanding balance: R100.00',
    performance_date:dbBooking.performance_date,performance_time:dbBooking.performance_time,seating_summary:dbBooking.section,
    source_booking_id:booking.id,source_booking_reference:booking.ref,status:'draft',subtotal_cents:totals.subtotalCents,
    tax_cents:totals.taxCents,total_cents:totals.totalCents,sync_status:'local_only',venue:dbBooking.venue};
  const sql=`select id from public.create_xero_document_draft_atomic(p_document=>$1,p_actor_auth_user_id=>$2,
    p_actor_staff_profile_id=>$3,p_actor_name=>'Fixture Accounts',p_actor_role=>'Accounts',p_actor_location_scope=>'{cape-town}')`;
  const args=[row,actor.auth,actor.id];
  await directDenied(sql,args);
  const invoice=await service(sql,args);
  await assert.rejects(service(sql,args),{code:'23505',constraint:'xero_documents_one_direct_invoice_per_booking_idx'});
  const version=await one(pg,`select d.status,d.sync_status,d.total_cents,d.tax_cents,d.subtotal_cents,d.lines,
    v.snapshot=to_jsonb(d) unchanged from xero_documents d join xero_document_versions v
    on d.id=v.document_id where d.id=$1 and v.version=1`,[invoice.id]);
  assert.deepEqual(version,{status:'draft',sync_status:'local_only',total_cents:totals.totalCents,tax_cents:totals.taxCents,
    subtotal_cents:totals.subtotalCents,lines:totals.lines,unchanged:true});
  await service(`update xero_bulk_invoice_items set document_id=$2,status='draft_ready' where id=$1
    and status='preparing' returning id`,[entry.id,invoice.id]);
  await service(`update xero_bulk_invoice_batches set status='drafts_ready',ready_count=1 where id=$1
    and requested_by_staff_profile_id=$2 returning id`,[id,actor.id]);
  assert.deepEqual(bulkInvoiceBlockers({...billing,existingInvoice:true}),['Invoice already exists']);
  return {invoice,row};
}

async function checkCredit(pg,fixture,{src,service,directDenied},{accounts,owner,refundId,invoice,row}){
  const {buildCreditNoteLines,remainingCreditCents}=src('xero/creditNotes');
  const source=await seed(pg,fixture,'QA-ACCOUNT-CREDIT','deposit');
  const invoiceLines=row.lines.map(line=>({...line,description:line.description.replace(row.source_booking_reference,source.ref)}));
  const creditLines=quantity=>buildCreditNoteLines({amountType:row.line_amount_type,invoiceLines,
    selections:invoiceLines.map(({unitPrice},lineIndex)=>({lineIndex,quantity,unitPrice}))});
  const partial=creditLines('0.50');
  assert.equal(partial.totalCents,60000);
  const credit=(actor,doc,totals=partial,refund=null,key=randomUUID())=>[doc,key,refund,row.line_amount_type,
    JSON.stringify(totals.lines),totals.subtotalCents,totals.taxCents,totals.totalCents,actor.auth,actor.id];
  const queueSQL=`select id from public.queue_xero_invoice_sync_atomic(p_document_id=>$1,p_expected_version=>1,
    p_tenant_id=>'offline',p_idempotency_key=>'QA-only',p_payload=>'{}',p_actor_auth_user_id=>$2,
    p_actor_staff_profile_id=>$3,p_actor_name=>'Fixture Accounts',p_actor_role=>'Accounts',p_actor_location_scope=>'{cape-town}')`;
  const queue=actor=>[invoice.id,actor.auth,actor.id];
  const [first,second]=accounts;
  await directDenied(creditSQL,credit(first,invoice.id));
  await directDenied(queueSQL,queue(first));
  for(const staff of [owner,fixture.staff[11]]){
    await rejects(pg,()=>service(creditSQL,credit(staff,invoice.id)),'XERO_CREDIT_NOTE_NOT_AUTHORISED');
    await rejects(pg,()=>service(queueSQL,queue(staff)),'XERO_INVOICE_CONVERTER_NOT_AUTHORISED');
  }
  for(const staff of accounts){
    await rejects(pg,()=>service(creditSQL,credit(staff,invoice.id)),'XERO_ORIGINAL_INVOICE_NOT_CREDITABLE');
    await rejects(pg,()=>service(queueSQL,queue(staff)),'XERO_LIVE_SYNC_NOT_READY');
  }
  // A separate, fictional existing-invoice record is a prerequisite of the
  // isolated credit RPC. Never promote the real local-only draft or enqueue it.
  const original=await sampleInvoice(pg,one,invoice,source,invoiceLines,'QA-original');
  await rejects(pg,()=>service(creditSQL,credit(first,original.id,partial,refundId)),'XERO_REFUND_EVIDENCE_INVALID');
  const key=randomUUID();
  const firstDraft=credit(first,original.id,partial,null,key);
  const save=async params=>{
    const result=await service(creditSQL,params);
    assert.deepEqual([result.status,result.sync_status,result.total_cents,result.tax_cents,result.subtotal_cents,result.lines],
      ['draft','local_only',60000,partial.taxCents,partial.subtotalCents,partial.lines]);
    return result;
  };
  const initial=await save(firstDraft);
  const after=await snapshot(pg);
  assert.ok((await save(firstDraft)).id===initial.id);
  assert.ok(after===await snapshot(pg),'Duplicate credit changed a draft or audit');
  await rejects(pg,()=>service(creditSQL,credit(second,original.id,partial,null,key)),'XERO_CREDIT_NOTE_IDEMPOTENCY_CONFLICT');
  await rejects(pg,()=>service(creditSQL,credit(second,original.id,creditLines('1'))),'XERO_CREDIT_EXCEEDS_REMAINING_VALUE');
  await save(credit(second,original.id));
  await rejects(pg,()=>service(creditSQL,credit(first,original.id)),'XERO_CREDIT_EXCEEDS_REMAINING_VALUE');
  const evidence=await one(pg,`select count(*) credits,sum(c.total_cents)::bigint credited,
    count(e.id) audits,(select count(*) from xero_sync_outbox) queued
    from xero_credit_notes c left join audit_events e on e.entity_id=c.id::text
    and e.action='xero_credit_note_draft_created' where c.original_invoice_document_id=$1`,[original.id]);
  assert.deepEqual(evidence,{credits:2,credited:120000,audits:2,queued:0});
  assert.equal(remainingCreditCents(row.total_cents,evidence.credited),0);

  // Verify the current GET projection against the installed source DDL.
  // The fixture owner isolates column availability from separate GRANT gaps.
  const route=readFileSync(new URL('../../src/app/api/admin/xero/credit-notes/route.ts',import.meta.url),'utf8');
  const projection=route.match(/from\("payments"\)\.select\("([a-z_,]+)"\)/)?.[1];
  assert.equal(projection,'id,amount,payment_method,payment_status,transaction_id,paid_at,created_at');
  await assert.rejects(pg.query('select '+projection+' from payments limit 0'),{code:'42703'});
  const columns=await pg.query("select column_name from information_schema.columns where table_schema='public' and table_name='payments'");
  const missing=projection.split(',').filter(key=>!columns.rows.some(c=>c.column_name===key));
  assert.deepEqual(missing,['payment_method','transaction_id','paid_at']);
  return {creditDrafts:2,queueEntries:0,creditNamedProfiles:3,creditSqlProfiles:2,missingCreditLookupFields:missing.length};
}
