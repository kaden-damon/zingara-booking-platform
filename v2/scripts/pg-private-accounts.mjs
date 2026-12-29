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
  // 403111f9 explicitly restored owner credit access after 20261029193000.
  // Only the immutable owner pair can use this third identity, in addition
  // to the same active, current permission and venue checks as Accounts.
  const ids=[...source.matchAll(/'([a-f0-9-]{36})'::uuid/g)].map(match=>match[1]);
  const permitted=Object.values(authorised).filter(id=>id!==authorised.kadenPlatformOwner);
  assert.ok(ids.length===2&&new Set(ids).size===2&&permitted.length===2&&ids.every(id=>permitted.includes(id)));
  assert.match(authorised.kadenPlatformOwner,/^[0-9a-f-]{36}$/);
  return `select staff.full_name,role.name,staff.venue_scope
    into p_actor_name,p_actor_role,p_actor_location_scope
    from public.staff_profiles staff
    join public.roles role on role.id=staff.role_id
    join auth.users account on account.id=staff.user_id
   where staff.active and staff.id=p_actor_staff_profile_id and account.id=p_actor_auth_user_id
     and (staff.id in (${ids.map(id=>"'"+id+"'::uuid").join(',')})
       or (staff.id='${authorised.kadenPlatformOwner}'::uuid and exists (
         select 1 from public.platform_owner_bindings binding
          where binding.staff_profile_id=staff.id and binding.auth_user_id=account.id
          and binding.authority='platform-owner')))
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
  const oldGate=source.match(/begin\n  if p_actor_staff_profile_id not in \([^)]+\) then\s+raise exception 'XERO_CREDIT_NOTE_NOT_AUTHORISED';\s+end if;/);
  assert.ok(oldGate);
  let sql=replaceOnce(source,oldGate[0],`begin
  ${identity}
  perform 1 from public.xero_documents invoice
    join public.bookings booking on booking.id=invoice.source_booking_id
    join public.shows performance on performance.id=booking.show_id
   where invoice.id=p_original_invoice_document_id and invoice.venue=${venue}
     and invoice.source_booking_reference=booking.booking_reference and ${scoped}
     for update of invoice for share of booking,performance;
  if not found then raise exception 'XERO_CREDIT_NOTE_NOT_AUTHORISED'; end if;`);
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
       and sum((line->>'totalCents')::bigint)=p_total_cents
       and sum((line->>'subtotalCents')::bigint)=p_subtotal_cents
       and sum((line->>'taxCents')::bigint)=p_tax_cents
       and bool_and((line->>'totalCents')::bigint=(line->>'subtotalCents')::bigint+(line->>'taxCents')::bigint)
      from jsonb_array_elements(p_lines) line
  ) then raise exception 'XERO_CREDIT_NOTE_TOTAL_INVALID'; end if;
  if p_refund_id is not null then`);
  // Each original line can be credited only once in a draft. The release
  // DTO omits the original index. Assign the most demanding quantities first
  // to the lowest matching price ceiling, consuming each ordinal once.
  sql=replaceOnce(sql,'if p_refund_id is not null then',`declare
    requested jsonb; matched bigint; used bigint[]:='{}';
  begin
    for requested in select value from jsonb_array_elements(p_lines)
      order by (value->>'quantity')::numeric desc
    loop
      select idx into matched from jsonb_array_elements(v_invoice.lines) with ordinality as src(original,idx)
       where not (idx=any(used))
         and original->>'description'=requested->>'description'
         and original->>'taxCode' is not distinct from requested->>'taxCode'
         and original->>'taxRatePercent' is not distinct from requested->>'taxRatePercent'
         and original->>'mappingCategory' is not distinct from requested->>'mappingCategory'
         and (requested->>'quantity')::numeric>0
         and (requested->>'quantity')::numeric<=abs((original->>'quantity')::numeric)
         and sign((requested->>'unitPrice')::numeric)=sign((original->>'unitPrice')::numeric)
         and abs((requested->>'unitPrice')::numeric)<=abs((original->>'unitPrice')::numeric)
       order by abs((original->>'unitPrice')::numeric),idx limit 1;
      if not found then raise exception 'XERO_CREDIT_NOTE_TOTAL_INVALID'; end if;
      used:=array_append(used,matched);
    end loop;
  end;
  if p_refund_id is not null then`);
  // Mirror documentMath.ts. Round the extended price to four decimals
  // before rounding cents. Exclusive tax rounds the combined amount once.
  sql=replaceOnce(sql,'if p_refund_id is not null then',`if exists (
    with inputs as (
      select line,trim(line->>'quantity') qty,trim(line->>'unitPrice') price,
        coalesce(nullif(trim(line->>'taxRatePercent'),''),'0') rate
      from jsonb_array_elements(p_lines) line
    ), prices as (
      select *,round(qty::numeric*price::numeric,4) extended,rate::numeric*100 basis from inputs
    ), amounts as (
      select *,round(extended*100) gross from prices
    )
    select 1 from amounts
     where qty !~ '^[0-9]+([.][0-9]{1,4})?$' or price !~ '^-?[0-9]+([.][0-9]{1,4})?$'
       or rate !~ '^[0-9]+([.][0-9]{1,2})?$' or basis not between 0 and 10000
       or abs(qty::numeric*price::numeric*100000000)>9007199254740991
       or line->'subtotalCents' is distinct from to_jsonb(case when p_line_amount_type='inclusive'
         then round(gross*10000/(10000+basis)) else gross end)
       or line->'totalCents' is distinct from to_jsonb(case when p_line_amount_type='exclusive'
         then round(extended*(10000+basis)/100) else gross end)
       or line->'taxCents' is distinct from to_jsonb((line->>'totalCents')::numeric-(line->>'subtotalCents')::numeric)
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
