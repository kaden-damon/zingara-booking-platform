// Private fixture revision only. No URL, driver parameter, SQL-file entry point
// or deployment path. Reconstruct exact known bodies and refuse unfamiliar DDL.
// The caller still owns fresh sign-in, password/provider checks, the agreement
// and release credit line construction. This never authorises external posting.
import assert from 'node:assert/strict';
import {require as load} from 'tsx/cjs/api';
import {assertFixture,releases} from './pg-release.mjs';
import {candidate as refundCorrection,replaceOnce} from './pg-refund-candidate.mjs';
import {mappedCreditPayment,selected} from './pg-credit-candidate.mjs';

const {approvedInvoiceConversionStaffProfileIds:authorised}=load('../../src/lib/xero/invoiceRequests.ts',import.meta.url);
const refund='reconcile_payfast_refund_atomic';
const draft='create_xero_credit_note_draft_atomic';
const review='z2_private_credit_review';
const venue="replace(lower(trim(performance.venue)),' ','-')";
const scoped=`${venue} in ('cape-town','johannesburg')
    and ('all'=any(p_actor_location_scope) or ${venue}=any(p_actor_location_scope))`;

function refundDDL(source){
  let sql=refundCorrection(source,true);
  // Retained cancellation value cannot be returned as a full provider refund.
  // A malformed saved allocation must also go to manual review.
  sql=replaceOnce(sql,'if v_booking.id is null',`if char_length(trim(coalesce(p_reason,''))) not between 3 and 255 then
    raise exception 'REFUND_REASON_REQUIRED';
  end if;
  if starts_with(v_booking.notes,'__zingara_booking_meta__:') then
    begin
      if substr(v_booking.notes,length('__zingara_booking_meta__:')+1)::jsonb->>'valueAllocation' is not null then
        raise exception 'GUEST_REDUCTION_MANUAL_REVIEW';
      end if;
    exception when invalid_text_representation then
      raise exception 'GUEST_REDUCTION_MANUAL_REVIEW';
    end;
  end if;
  if v_booking.id is null
     or v_booking.booking_status='refunded'
     or coalesce(v_payment.transaction_fee_amount,0)<0`);
  sql=replaceOnce(sql,`and ('all'=any(p_actor_location_scope) or
         ${venue}=any(p_actor_location_scope))`,`and ${scoped}
       for update of booking for share of performance`);
  sql=replaceOnce(sql,'v_payment.provider_transaction_id <> v_refund.provider_payment_id',
    'v_payment.provider_transaction_id is distinct from v_refund.provider_payment_id');
  sql=replaceOnce(sql,"if v_refund.refund_status = 'accepted' then",`if v_refund.refund_status = 'accepted' then
    if v_refund.provider_refund_id is distinct from nullif(trim(p_provider_refund_id),'') then
      raise exception 'REFUND_RELATIONSHIP_INVALID';
    end if;`);
  return sql;
}

function creditAuthority(source){
  // TypeScript permits three profiles. Retain the intersection, never the union.
  const ids=[...source.matchAll(/'([a-f0-9-]{36})'::uuid/g)].map(match=>match[1]);
  const permitted=Object.values(authorised).filter(id=>id!==authorised.kadenPlatformOwner);
  assert.ok(ids.length===2&&new Set(ids).size===2&&permitted.length===2&&ids.every(id=>permitted.includes(id)));
  return `select staff.full_name,role.name,staff.venue_scope
    into p_actor_name,p_actor_role,p_actor_location_scope
    from public.staff_profiles staff
    join public.roles role on role.id=staff.role_id
    join auth.users account on account.id=staff.user_id
   where staff.active and staff.id=p_actor_staff_profile_id and account.id=p_actor_auth_user_id
     and staff.id in (${ids.map(id=>"'"+id+"'::uuid").join(',')})
   for share of staff,role,account;
  if not found then raise exception 'XERO_CREDIT_NOTE_NOT_AUTHORISED'; end if;
  if lower(trim(p_actor_role)) is distinct from 'finance' then
    perform 1 from public.role_permissions rp
      join public.permissions permission on permission.id=rp.permission_id
     where rp.role_id=(select role_id from public.staff_profiles where id=p_actor_staff_profile_id)
       and permission.key='bookings:reconcile' for share of rp,permission;
    if not found then raise exception 'XERO_CREDIT_NOTE_NOT_AUTHORISED'; end if;
  end if;`;
}

function draftDDL(source,identity){
  // Lock the invoice before checking idempotency, including exact replays.
  let sql=replaceOnce(source,'begin\n  if p_actor_staff_profile_id not in (',`begin
  ${identity}
  perform 1 from public.xero_documents invoice
    join public.bookings booking on booking.id=invoice.source_booking_id
    join public.shows performance on performance.id=booking.show_id
   where invoice.id=p_original_invoice_document_id and invoice.venue=${venue}
     and invoice.source_booking_reference=booking.booking_reference and ${scoped}
     for update of invoice for share of booking,performance;
  if not found then raise exception 'XERO_CREDIT_NOTE_NOT_AUTHORISED'; end if;
  if p_actor_staff_profile_id not in (`);
  sql=replaceOnce(sql,'or v_credit.created_by_staff_profile_id <> p_actor_staff_profile_id then',
    `or v_credit.created_by_staff_profile_id is distinct from p_actor_staff_profile_id
       or v_credit.refund_id is distinct from p_refund_id
       or v_credit.reason is distinct from trim(p_reason)
       or v_credit.line_amount_type is distinct from p_line_amount_type
       or v_credit.lines is distinct from p_lines
       or v_credit.subtotal_cents is distinct from p_subtotal_cents
       or v_credit.tax_cents is distinct from p_tax_cents
       or v_credit.total_cents is distinct from p_total_cents then`);
  sql=replaceOnce(sql,'if p_total_cents <= 0',`if p_total_cents is null or p_total_cents <= 0
     or p_line_amount_type is null or p_lines is null
     or p_total_cents is distinct from p_subtotal_cents+p_tax_cents`);
  sql=replaceOnce(sql,'or v_invoice.xero_document_id is null',
    "or nullif(trim(v_invoice.xero_document_id),'') is null");
  sql=replaceOnce(sql,'if p_refund_id is not null then',`if not (
    select count(*)=count(line->>'totalCents') and count(*)=count(line->>'taxCents')
       and count(*)=count(line->>'subtotalCents')
       and count(*)<=jsonb_array_length(v_invoice.lines)
       and bool_and(exists (
         select 1 from jsonb_array_elements(v_invoice.lines) original
          where original->>'description'=line->>'description'
            and original->>'taxCode' is not distinct from line->>'taxCode'
            and original->>'taxRatePercent' is not distinct from line->>'taxRatePercent'
            and original->>'mappingCategory' is not distinct from line->>'mappingCategory'
            and (line->>'quantity')::numeric>0
            and (line->>'quantity')::numeric<=abs((original->>'quantity')::numeric)
            and sign((line->>'unitPrice')::numeric)=sign((original->>'unitPrice')::numeric)
            and abs((line->>'unitPrice')::numeric)<=abs((original->>'unitPrice')::numeric)
       ))
       and sum((line->>'totalCents')::bigint)=p_total_cents
       and sum((line->>'subtotalCents')::bigint)=p_subtotal_cents
       and sum((line->>'taxCents')::bigint)=p_tax_cents
       and bool_and((line->>'totalCents')::bigint=(line->>'subtotalCents')::bigint+(line->>'taxCents')::bigint)
      from jsonb_array_elements(p_lines) line
  ) then raise exception 'XERO_CREDIT_NOTE_TOTAL_INVALID'; end if;
  if p_refund_id is not null then`);
  return sql;
}

function reviewDDL(identity){
  // Return the release read model for one booking only. Processing time is
  // a compatibility alias, never evidence of payment. The remaining credit
  // calculation includes all non-voided drafts, even beyond the display limit.
  return `create function public.${review}(p_reference text,p_actor_staff_profile_id uuid,p_actor_auth_user_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog, public, pg_temp as $$
declare
  p_actor_name text;
  p_actor_role text;
  p_actor_location_scope text[];
  v_booking uuid;
  v_venue text;
begin
  ${identity}
  select booking.id,${venue} into v_booking,v_venue from public.bookings booking
    join public.shows performance on performance.id=booking.show_id
   where booking.booking_reference=p_reference and ${scoped}
   for share of booking,performance;
  if not found then raise exception 'XERO_CREDIT_NOTE_NOT_AUTHORISED'; end if;
  return jsonb_build_object(
    'booking',(select to_jsonb(b) from (select ${selected.bookings}
      from public.bookings where id=v_booking) b),
    'payments',(select coalesce(jsonb_agg(p),'[]') from (select ${mappedCreditPayment},
      transaction_fee_amount,provider_gross_amount from public.payments where booking_id=v_booking
      order by created_at desc,id limit 100) p),
    'refunds',(select coalesce(jsonb_agg(r),'[]') from (select ${selected.payment_refunds}
      from public.payment_refunds where booking_id=v_booking order by requested_at desc,id limit 100) r),
    'invoices',(select coalesce(jsonb_agg(d),'[]') from (select ${selected.xero_documents},
      greatest(0,invoice.total_cents-(select coalesce(sum(c.total_cents),0)
        from public.xero_credit_notes c where c.original_invoice_document_id=invoice.id
          and c.status<>'voided')) as "remainingCreditCents"
      from public.xero_documents invoice where source_booking_id=v_booking and kind='invoice'
        and venue=v_venue and source_booking_reference=p_reference order by created_at desc,id limit 20) d),
    'credits',(select coalesce(jsonb_agg(c),'[]') from (select ${selected.xero_credit_notes}
      from public.xero_credit_notes where source_booking_id=v_booking and venue=v_venue
        and source_booking_reference=p_reference order by created_at desc,id limit 100) c)
  );
end;
$$`;
}

function corrections(){
  const versions=releases();
  function ddl(version,name){
    const matches=versions.find(row=>row.version===version).statements
      .filter(sql=>sql.startsWith('create or replace function public.'+name+'('));
    assert.equal(matches.length,1);
    return matches[0];
  }
  const refundSource=ddl('20260827180000',refund);
  const draftSource=ddl('20261029193000',draft);
  const identity=creditAuthority(draftSource);
  return [
    [refund,refundSource,refundDDL(refundSource)],
    [draft,draftSource,draftDDL(draftSource,identity)],
    [review,null,reviewDDL(identity)]
  ];
}

async function definition(tx,name){
  const {rows}=await tx.query(`select prosrc as body, proacl::text as acl, proowner, proconfig, prosecdef,
      has_function_privilege('service_role',oid,'EXECUTE') as service,
      has_function_privilege('anon',oid,'EXECUTE') or has_function_privilege('authenticated',oid,'EXECUTE') as client
    from pg_proc where pronamespace='public'::regnamespace and proname=$1`,[name]);
  assert.ok(rows.length<=1,'Unexpected financial overload');
  const row=rows[0];
  if(row){
    assert.ok(row.prosecdef&&row.service&&!row.client,'Financial routine must remain private');
    assert.deepEqual(row.proconfig,[name===review?'search_path=pg_catalog, public, pg_temp':'search_path=public']);
  }
  return row;
}

export async function applyPrivateAccounts(pg){
  assertFixture(pg);
  const plan=corrections();
  return pg.transaction(async tx=>{
    let changes=0;
    for(const [name,source,sql] of plan){
      const before=await definition(tx,name);
      const wanted=sql.split('$$')[1];
      if(before?.body===wanted)continue;
      assert.ok(source?before?.body===source.split('$$')[1]:!before,'Unexpected financial routine body');
      await tx.exec(sql+';');
      if(name===review){
        const signature='public.'+review+'(text,uuid,uuid)';
        await tx.exec(`revoke all on function ${signature} from public,anon,authenticated;
          grant execute on function ${signature} to service_role;`);
      }
      const after=await definition(tx,name);
      assert.ok(after.body===wanted,'Correction mismatch');
      if(before)assert.ok(after.acl===before.acl&&after.proowner===before.proowner,'Financial routine authority changed');
      changes++;
    }
    const {rows}=await tx.query(`select has_table_privilege('service_role','public.bookings','SELECT')
      or has_table_privilege('service_role','public.payments','SELECT') as exposed`);
    assert.equal(rows[0].exposed,false);
    return changes;
  });
}
