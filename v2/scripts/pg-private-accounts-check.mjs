// Exercise committed state on the disposable fixture after all release comparisons.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {require as load} from 'tsx/cjs/api';
import {assertFixture} from './pg-release.mjs';
import {applyPrivateAccounts} from './pg-private-accounts.mjs';
import {creditSQL,sampleInvoice} from './pg-credit-candidate.mjs';

const {buildCreditNoteLines}=load('../../src/lib/xero/creditNotes.ts',import.meta.url);
const {readReductionAllocation}=load('../../src/lib/guestReductionPolicy.ts',import.meta.url);
const review='select public.z2_private_credit_review($1,$2,$3) result';
const denied='XERO_CREDIT_NOTE_NOT_AUTHORISED';
const invalid='REFUND_RELATIONSHIP_INVALID';

export async function verifyPrivateAccounts(pg,{accounts,owner,other,invoice,row,one,snapshot,booking,sql,args,
  service,directDenied,rejects,roleNone}){
  assertFixture(pg);
  await assert.rejects(applyPrivateAccounts({}),/disposable release fixture/);
  const before=await snapshot(pg);
  // Simulate a different installed draft body. The preceding refund replacement
  // must roll back with the rejected plan, before any financial operation.
  const definitions=()=>one(pg,`select
    (select pg_get_functiondef(oid) from pg_proc where pronamespace='public'::regnamespace
      and proname='reconcile_payfast_refund_atomic') refund,
    (select pg_get_functiondef(oid) from pg_proc where pronamespace='public'::regnamespace
      and proname='create_xero_credit_note_draft_atomic') draft`);
  const original=await definitions();
  try{
    await pg.exec(original.draft.replace('declare\n','declare\n  -- Unrecognised fixture revision\n'));
    await assert.rejects(applyPrivateAccounts(pg),/Unexpected financial routine body/);
    assert.ok((await definitions()).refund===original.refund,'Partial financial DDL escaped rollback');
  }finally{
    await pg.exec(original.draft);
  }
  assert.equal(await applyPrivateAccounts(pg),3);
  assert.equal(await applyPrivateAccounts(pg),0);
  assert.ok(before===await snapshot(pg),'Private correction changed existing evidence');

  const [refund,profile,user,request]=args;
  const [first,second]=accounts;
  const readArgs=actor=>[booking.ref,actor.id,actor.auth];
  const read=async actor=>(await service(review,readArgs(actor))).result;
  const refuse=(query,params,code)=>rejects(pg,()=>service(query,params),code);
  const changed=(update,bindings,query,params,code)=>rejects(pg,()=>pg.transaction(async tx=>{
    await tx.query(update,bindings);
    await tx.exec('set local role service_role');
    await tx.query(query,params);
  }),code);
  await directDenied(sql,args);
  await directDenied(review,readArgs(first));
  for(const target of ['payments','bookings'])await assert.rejects(service('select id from '+target+' limit 1',[]),{code:'42501'});
  await refuse(sql,[refund,profile,other.auth,request],'REFUND_AUTHORITY_REQUIRED');
  await refuse(sql.replace("'Fictional refund'","'  '"),args,'REFUND_REASON_REQUIRED');
  const retained='__zingara_booking_meta__:'+JSON.stringify({valueAllocation:{
    policyApplied:true,version:1,ticketAmount:900,ticketGratuityAmount:0,barTabAmount:0,
    forfeitedAmount:300,gratuityForfeitedAmount:0,refundReviewAmount:0,gratuityReviewAmount:0}});
  assert.ok(readReductionAllocation(retained));
  for(const notes of [retained,'__zingara_booking_meta__:{']){
    await changed('update bookings set notes=$2 where id=$1',[booking.id,notes],sql,args,'GUEST_REDUCTION_MANUAL_REVIEW');
  }
  await changed('update payment_refunds set refund_amount=1200 where id=$1',[refund],sql,args,invalid);
  await changed('update bookings set amount_paid=1210 where id=$1',[booking.id],sql,args,invalid);
  await changed("update staff_profiles set venue_scope='{johannesburg}' where id=$1",[profile],sql,args,'SHOW_OUTSIDE_STAFF_SCOPE');
  const held=await one(pg,'select table_id from bookings where id=$1',[booking.id]);
  assert.ok(held.table_id);
  assert.equal((await service(sql,args)).result.status,'reconciled');
  const proof=await one(pg,`select b.booking_status booking,b.payment_status payment,b.table_id is null unassigned,
      s.status released,s.booking_id is null free,t.ticket_status ticket,
      (select count(*) from booking_lifecycle_events where booking_id=b.id and to_status='refunded' and changed_by=$2) lifecycle,
      (select count(*) from audit_events where action='booking.refund' and actor_auth_user_id=$2
        and request_id=$3 and actor_staff_profile_id=$4 and entity_id=b.id::text) audits
    from bookings b join show_tables s on s.id=$5 join tickets t on t.booking_id=b.id where b.id=$1`,
    [booking.id,user,request,profile,held.table_id]);
  assert.deepEqual(proof,{booking:'refunded',payment:'refunded',unassigned:true,released:'available',free:true,
    ticket:'refunded',lifecycle:1,audits:1});
  const accepted=await snapshot(pg);
  assert.equal((await service(sql,args)).result.status,'already_reconciled');
  assert.ok(accepted===await snapshot(pg));
  await refuse(sql.replace("'QA-only'","'QA-other'"),args,invalid);
  await refuse(sql,[refund,other.id,other.auth,request],'REFUND_AUTHORITY_REQUIRED');

  const lines=row.lines.map(line=>({...line,description:line.description.replace(row.source_booking_reference,booking.ref)}));
  const issued=await sampleInvoice(pg,one,invoice,booking,lines,'QA-private-credit');
  const credit=(actor,unitPrice,evidence=null,key=randomUUID())=>{
    const t=buildCreditNoteLines({amountType:row.line_amount_type,invoiceLines:lines,
      selections:[{lineIndex:0,quantity:'1',unitPrice}]});
    return [issued.id,key,evidence,row.line_amount_type,JSON.stringify(t.lines),t.subtotalCents,t.taxCents,
      t.totalCents,actor.auth,actor.id];
  };
  const partial=credit(first,'300.00',refund);
  await directDenied(creditSQL,partial);
  for(const actor of [other,owner,{...first,auth:second.auth},{...first,auth:null}]){
    await refuse(review,readArgs(actor),denied);
    await refuse(creditSQL,credit(actor,'300.00',refund),denied);
  }
  for(const [update,bindings] of [
    ['update staff_profiles set active=false where id=$1',[first.id]],
    ['update staff_profiles set role_id=$2 where id=$1',[first.id,roleNone]],
    ["update staff_profiles set venue_scope='{johannesburg}' where id=$1",[first.id]]
  ]){
    await changed(update,bindings,review,readArgs(first),denied);
    await changed(update,bindings,creditSQL,partial,denied);
  }
  // Profile ID or a foreign owner's binding alone cannot substitute for
  // the immutable pair restored by 403111f9.
  const bindOwner="insert into platform_owner_bindings(staff_profile_id,auth_user_id,binding_reference) values ($1,$2,'QA isolated')";
  await changed(bindOwner,[owner.id,other.auth],review,readArgs(owner),denied);
  await pg.query(bindOwner,[owner.id,owner.auth]);
  await changed('update staff_profiles set active=false where id=$1',[owner.id],review,readArgs(owner),denied);
  await changed('update staff_profiles set role_id=$2 where id=$1',[owner.id,roleNone],creditSQL,credit(owner,'1.00'),denied);
  await changed("update staff_profiles set venue_scope='{johannesburg}' where id=$1",[owner.id],creditSQL,credit(owner,'1.00'),denied);
  const model=await read(first);
  assert.deepEqual(await read(owner),model);
  assert.ok(model.booking.id===booking.id&&model.booking.payment_status==='refunded'&&model.booking.amount_paid===1200);
  const [leg]=model.payments;
  assert.deepEqual([model.payments.length,leg.payment_method,leg.payment_status,leg.amount,
    leg.transaction_fee_amount,leg.provider_gross_amount], [1,'payfast','refunded',1200,10,1210]);
  const raw=await one(pg,'select provider_transaction_id,to_jsonb(processed_at) processed_at from payments where id=$1',[leg.id]);
  assert.ok(leg.transaction_id===raw.provider_transaction_id&&leg.paid_at===raw.processed_at);
  const [evidence]=model.refunds;
  assert.ok(model.refunds.length===1&&evidence.id===refund&&evidence.payment_id===leg.id
    &&evidence.refund_status==='accepted'&&evidence.refund_amount===1210&&evidence.completed_at);
  assert.ok(model.invoices.length===1&&model.invoices[0].id===issued.id&&model.credits.length===0);
  assert.equal(model.invoices[0].remainingCreditCents,120000);
  const changedCents=[...partial];
  changedCents[5]++;
  changedCents[7]++;
  await refuse(creditSQL,changedCents,'XERO_CREDIT_NOTE_TOTAL_INVALID');
  // A balanced but false VAT split, or an inflated line with intact invoice
  // identifiers, must not pass merely because the supplied totals add up.
  const invent=(sub,tax)=>{
    const args=[...partial],lines=JSON.parse(args[4]);
    lines[0].subtotalCents+=sub;
    lines[0].taxCents+=tax;
    lines[0].totalCents+=sub+tax;
    args[4]=JSON.stringify(lines);
    args[5]+=sub;args[6]+=tax;args[7]+=sub+tax;
    return args;
  };
  await refuse(creditSQL,invent(-1,1),'XERO_CREDIT_NOTE_TOTAL_INVALID');
  await refuse(creditSQL,invent(1,0),'XERO_CREDIT_NOTE_TOTAL_INVALID');
  // Give the invoice a second, differently described line. Reusing
  // the first twice must still fail even though the document total fits.
  const duplicate=[...partial],firstLine=JSON.parse(partial[4])[0];
  duplicate[4]=JSON.stringify([firstLine,firstLine]);
  for(const pos of [5,6,7])duplicate[pos]*=2;
  await changed('update xero_documents set lines=$2 where id=$1',
    [issued.id,JSON.stringify([lines[0],{...lines[0],description:'Separate item'}])],
    creditSQL,duplicate,'XERO_CREDIT_NOTE_TOTAL_INVALID');
  const changedLines=[...partial];
  changedLines[4]=JSON.stringify(JSON.parse(partial[4]).map(l=>({...l,description:'Other charge'})));
  await refuse(creditSQL,changedLines,'XERO_CREDIT_NOTE_TOTAL_INVALID');
  await changed("update xero_documents set xero_status='VOIDED' where id=$1",[issued.id],
    creditSQL,partial,'XERO_ORIGINAL_INVOICE_NOT_CREDITABLE');
  const {count}=await one(pg,'select count(*) from xero_sync_outbox');
  const saved=await service(creditSQL,partial);
  assert.deepEqual([saved.status,saved.sync_status,saved.total_cents],['draft','local_only',30000]);
  const once=await snapshot(pg);
  assert.ok(saved.id===(await service(creditSQL,partial)).id&&once===await snapshot(pg));
  await refuse(creditSQL,credit(first,'300.01',refund,partial[1]),'XERO_CREDIT_NOTE_IDEMPOTENCY_CONFLICT');
  await changed('update staff_profiles set active=false where id=$1',[first.id],creditSQL,partial,denied);
  assert.equal((await read(second)).invoices[0].remainingCreditCents,90000);
  await refuse(creditSQL,credit(second,'900.01'),'XERO_CREDIT_EXCEEDS_REMAINING_VALUE');
  const ownerDraft=credit(owner,'0.01');
  const approved=await service(creditSQL,ownerDraft);
  assert.equal(approved.total_cents,1);
  assert.equal((await service(creditSQL,ownerDraft)).id,approved.id);
  assert.equal((await read(second)).invoices[0].remainingCreditCents,89999);
  const complete=await service(creditSQL,credit(second,'899.99'));
  assert.equal(complete.total_cents,89999);
  await refuse(creditSQL,credit(first,'0.01'),'XERO_CREDIT_EXCEEDS_REMAINING_VALUE');
  const after=await snapshot(pg);
  assert.equal(await applyPrivateAccounts(pg),0);
  assert.ok(after===await snapshot(pg));
  const final=await read(first);
  assert.equal(final.invoices[0].remainingCreditCents,0);
  assert.ok(final.credits.length===3&&final.credits.filter(c=>c.refund_id===refund).length===1&&
    final.credits.every(c=>c.status==='draft'&&c.sync_status==='local_only'&&!c.xero_credit_note_id&&!c.reconciled_at));
  for(const key of ['booking','payments','refunds'])assert.ok(JSON.stringify(final[key])===JSON.stringify(model[key]));
  assert.equal((await one(pg,'select count(*) from xero_sync_outbox')).count,count);
  for(const [entry,actor] of [[saved,first],[approved,owner],[complete,second]]){
    const audit=await one(pg,`select actor_staff_profile_id=$2 and actor_auth_user_id=$3
      and actor_name=staff.full_name and actor_role=role.name and actor_location_scope=staff.venue_scope matches
      from audit_events join staff_profiles staff on staff.id=actor_staff_profile_id
      join roles role on role.id=staff.role_id where action='xero_credit_note_draft_created' and entity_id=$1`,
      [entry.id,actor.id,actor.auth]);
    assert.ok(audit.matches);
  }
  return {privatePlanDriftRollback:true,privateCorrectedRoutines:3,privateReapplyChanges:0,
    privateRefunds:1,privateAllocationHolds:2,privateCreditDrafts:3,privateApprovedProfiles:3,privateLineDenials:3,
    privateRemainingCreditCents:0,privatePostingRequests:0};
}
