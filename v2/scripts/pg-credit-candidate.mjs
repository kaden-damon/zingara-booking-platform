// Rollback-only read comparison against the original credit-note RPC. Keep
// processing time distinct from settlement and never grant a client access.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {require as load} from 'tsx/cjs/api';
import {assertFixture} from './pg-release.mjs';

const {canManageXeroCreditNotes,buildCreditNoteLines,remainingCreditCents}=
  load('../../src/lib/xero/creditNotes.ts',import.meta.url);
const {canCreateXeroInvoice}=load('../../src/lib/xero/access.ts',import.meta.url);
const route=readFileSync(new URL('../../src/app/api/admin/xero/credit-notes/route.ts',import.meta.url),'utf8');
export const selected=Object.fromEntries([...route.matchAll(/from\("(\w+)"\)\s*\.select\("([a-z_,]+)"\)/g)]
  .filter(match=>match[2].includes('created_at')||match[2].includes('local_reference')||
    match[2].includes('requested_at')||match[1]==='bookings')
  .map(([,table,fields])=>[table,fields]));
const aliases={payment_method:'method',transaction_id:'provider_transaction_id',paid_at:'processed_at'};
export const mappedCreditPayment=selected.payments.split(',').map(key=>Object.hasOwn(aliases,key)?
  aliases[key]+' as '+key:key).join(',');

export const creditSQL=`select id,status,sync_status,subtotal_cents,tax_cents,total_cents,lines
  from public.create_xero_credit_note_draft_atomic(
    p_original_invoice_document_id=>$1,p_idempotency_key=>$2,p_refund_id=>$3,p_reason=>'Fictional account credit',
    p_line_amount_type=>$4,p_lines=>$5,p_subtotal_cents=>$6,p_tax_cents=>$7,p_total_cents=>$8,
    p_actor_auth_user_id=>$9,p_actor_staff_profile_id=>$10,p_actor_name=>'Fixture Accounts',
    p_actor_role=>'Accounts',p_actor_location_scope=>'{cape-town}')`;

export async function sampleInvoice(pg,one,invoice,source,lines,reference,db=pg){
  assertFixture(pg);
  return one(db,`insert into xero_documents(kind,local_reference,source_booking_id,source_booking_reference,
    venue,status,line_amount_type,customer_name,document_date,lines,subtotal_cents,tax_cents,total_cents,
    xero_document_id,xero_status,created_by_staff_profile_id,updated_by_staff_profile_id)
    select kind,$5,$2,$3,venue,'issued',line_amount_type,
      customer_name,document_date,$4,subtotal_cents,tax_cents,total_cents,$5,'AUTHORISED',
      created_by_staff_profile_id,updated_by_staff_profile_id from xero_documents where id=$1 returning id`,
    [invoice.id,source.id,source.ref,JSON.stringify(lines),reference]);
}

export async function verifyCreditCandidate(pg,tx,{one,snapshot,booking,refund,accounts,owner,other,invoice,row}){
  assertFixture(pg);
  await tx.exec('savepoint credit_comparison');
  const lines=row.lines.map(line=>({...line,description:line.description.replace(row.source_booking_reference,booking.ref)}));
  const issued=await sampleInvoice(pg,one,invoice,booking,lines,'QA-credit-refund',tx);
  const [first,second]=accounts;
  const totals=unitPrice=>buildCreditNoteLines({amountType:row.line_amount_type,invoiceLines:lines,
    selections:[{lineIndex:0,quantity:'1',unitPrice}]});
  const args=(actor,amount,key=randomUUID(),evidence=refund)=>{
    const t=totals(amount);
    return [issued.id,key,evidence,row.line_amount_type,JSON.stringify(t.lines),t.subtotalCents,t.taxCents,
      t.totalCents,actor.auth,actor.id];
  };
  const denied=async (query,params,guard)=>{
    const prior=await snapshot(tx);
    await tx.exec('savepoint credit_guard; set local role service_role');
    let error;
    try{await tx.query(query,params)}catch(e){error=e}
    await tx.exec('rollback to savepoint credit_guard; release savepoint credit_guard');
    assert.ok(guard==='42501'?error?.code===guard:guard==='23505'?
      error?.code===guard&&error.constraint==='xero_credit_notes_refund_uidx':error?.code==='P0001'&&error.message===guard,
      'Expected credit guard '+guard);
    assert.ok(prior===await snapshot(tx),'Denied operation changed credit history');
  };

  // The reconstructed service grants lack both reads. Compare the corrected
  // read shape as the fixture owner only; test all draft writes as service_role.
  const bookings=`select ${selected.bookings} from bookings where id=$1`;
  const payments=`select ${mappedCreditPayment} from payments where booking_id=$1 order by created_at desc limit 100`;
  await denied(bookings,[booking.id],'42501');
  await denied(payments,[booking.id],'42501');
  const current=await one(tx,bookings,[booking.id]);
  const payment=await one(tx,payments,[booking.id]);
  const proof=await one(tx,`select ${selected.payment_refunds} from payment_refunds
    where booking_id=$1 order by requested_at desc limit 100`,[booking.id]);
  const raw=await one(tx,`select method,provider_transaction_id,processed_at,transaction_fee_amount fee,
    provider_gross_amount gross from payments where id=$1`,[payment.id]);
  assert.ok(proof.id===refund&&proof.payment_id===payment.id&&proof.completed_at);
  assert.ok(payment.transaction_id===raw.provider_transaction_id&&payment.payment_method===raw.method);
  assert.deepEqual(payment.paid_at,raw.processed_at);
  assert.deepEqual([current.payment_status,payment.payment_status,payment.payment_method,payment.amount,
    raw.fee,raw.gross,proof.refund_status,proof.refund_amount],
    ['refunded','refunded','payfast','1200.00','10.00','1210.00','accepted','1210.00']);
  const document=await one(tx,`select ${selected.xero_documents} from xero_documents
    where source_booking_id=$1 and kind='invoice' order by created_at desc limit 20`,[booking.id]);
  assert.ok(document.id===issued.id&&document.xero_document_id&&document.xero_status==='AUTHORISED');
  assert.deepEqual(document.lines,lines);
  assert.equal(document.total_cents,120000);
  const protectedRows=async()=>JSON.stringify(await one(tx,`select to_jsonb(b) booking,to_jsonb(p) payment,
    to_jsonb(t) ticket,to_jsonb(r) refund,to_jsonb(d) invoice,(select count(*) from xero_sync_outbox) queued
    from bookings b join payments p on p.booking_id=b.id join tickets t on t.booking_id=b.id
    join payment_refunds r on r.payment_id=p.id join xero_documents d on d.source_booking_id=b.id
    where b.id=$1`,[booking.id]));
  const untouched=await protectedRows();
  // The TypeScript guard allows three active profiles with invoice authority.
  // SQL restricts creation to two. Keep that smaller set and recheck venue.
  const eligible=async actor=>{
    const profile=await one(tx,`select s.id,s.active,s.user_id=$2 bound,$3=any(s.venue_scope) scoped,
      r.name role,array_agg(p.key) permissions from staff_profiles s join roles r on s.role_id=r.id
      join role_permissions rp on rp.role_id=r.id join permissions p on p.id=rp.permission_id
      where s.id=$1 group by s.id,r.name`,[actor.id,actor.auth,document.venue]);
    return profile.bound&&profile.scoped&&canManageXeroCreditNotes(profile,canCreateXeroInvoice({
      roleName:profile.role,permissions:profile.permissions}));
  };
  for(const actor of [owner,first,second])assert.ok(await eligible(actor));
  assert.ok(!await eligible(other)&&!await eligible({...first,auth:second.auth}));
  for(const actor of [owner,other])await denied(creditSQL,args(actor,'300.00'),'XERO_CREDIT_NOTE_NOT_AUTHORISED');
  await tx.exec('savepoint credit_profile');
  await tx.query('update staff_profiles set active=false where id=$1',[first.id]);
  assert.ok(!await eligible(first));
  await tx.query("update staff_profiles set active=true,venue_scope='{johannesburg}' where id=$1",[first.id]);
  assert.ok(!await eligible(first));
  await tx.exec('rollback to savepoint credit_profile; release savepoint credit_profile');

  async function readCredits(count,remaining){
    const {rows}=await tx.query(`select ${selected.xero_credit_notes} from xero_credit_notes
      where source_booking_id=$1 order by created_at desc limit 100`,[booking.id]);
    assert.equal(rows.length,count);
    assert.ok(rows.every(c=>c.original_invoice_document_id===issued.id&&c.status==='draft'&&
      c.sync_status==='local_only'&&!c.reconciled_at&&!c.xero_credit_note_id));
    const credited=rows.filter(c=>c.status!=='voided').reduce((sum,c)=>sum+c.total_cents,0);
    assert.equal(remainingCreditCents(document.total_cents,credited),remaining);
    assert.equal(credited+remaining,document.total_cents);
    if(count)assert.equal(rows.filter(c=>c.refund_id===refund).length,1);
    assert.ok(untouched===await protectedRows(),'A draft changed payment, refund, ticket, invoice or queue');
  }
  async function save(actor,amount,key=randomUUID(),evidence=refund){
    assert.ok(await eligible(actor)&&accounts.includes(actor));
    await tx.exec('set local role service_role');
    const draft=await one(tx,creditSQL,args(actor,amount,key,evidence));
    await tx.exec('reset role');
    const expected=totals(amount);
    assert.deepEqual(draft.lines,expected.lines);
    assert.deepEqual([draft.subtotal_cents,draft.tax_cents,draft.total_cents],
      [expected.subtotalCents,expected.taxCents,expected.totalCents]);
    const {matches}=await one(tx,`select e.actor_auth_user_id=$2 and e.actor_staff_profile_id=$3
      and e.after_values->>'originalInvoiceDocumentId'=$4::text
      and (e.after_values->>'refundId') is not distinct from $5::text
      and (e.after_values->>'totalCents')::bigint=$6 matches from audit_events e
      where e.entity_id=$1 and e.action='xero_credit_note_draft_created'`,
      [draft.id,actor.auth,actor.id,issued.id,evidence,draft.total_cents]);
    assert.ok(matches);
    return draft.id;
  }
  await readCredits(0,120000);
  await tx.exec('savepoint full_credit');
  await save(first,'1200.00');
  await readCredits(1,0);
  await denied(creditSQL,args(second,'0.01'),'XERO_CREDIT_EXCEEDS_REMAINING_VALUE');
  await tx.exec('rollback to savepoint full_credit; release savepoint full_credit');
  await readCredits(0,120000);
  const key=randomUUID();
  const partial=await save(first,'300.00',key);
  await readCredits(1,90000);
  const once=await snapshot(tx);
  assert.ok(partial===await save(first,'300.00',key)&&once===await snapshot(tx));
  await denied(creditSQL,args(second,'900.01'),'XERO_CREDIT_EXCEEDS_REMAINING_VALUE');
  await denied(creditSQL,args(second,'900.00'),'23505');
  await save(second,'900.00',randomUUID(),null);
  await readCredits(2,0);
  await denied(creditSQL,args(first,'0.01'),'XERO_CREDIT_EXCEEDS_REMAINING_VALUE');
  await tx.exec('rollback to savepoint credit_comparison; release savepoint credit_comparison');
  return {creditCandidateReadDenials:2,creditCandidateFull:1,creditCandidateSplit:2,
    creditExcessDenials:3,creditRefundReuseDenied:1,creditCandidateRolledBack:true};
}
