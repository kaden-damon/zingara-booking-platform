-- Issued customer documents are local snapshots, never an instruction to Xero.
create sequence public.customer_financial_document_number_seq;
create table public.customer_financial_documents (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id),
  kind text not null check(kind in ('invoice','receipt')),
  document_key text not null,
  reference text not null unique,
  snapshot jsonb not null check(jsonb_typeof(snapshot)='object'),
  source_xero_document_id uuid references public.xero_documents(id),
  issued_at timestamptz not null default now(),
  unique(booking_id,kind,document_key)
);
create unique index customer_financial_one_invoice_idx on public.customer_financial_documents(booking_id) where kind='invoice';
alter table public.customer_financial_documents enable row level security;
revoke all on public.customer_financial_documents from public,anon,authenticated;
grant select,insert on public.customer_financial_documents to service_role;
grant usage,select on sequence public.customer_financial_document_number_seq to service_role;
create function public.prevent_customer_financial_document_mutation() returns trigger
language plpgsql set search_path=public as $$ begin raise exception 'Issued documents are immutable'; end $$;
create trigger customer_financial_document_immutable before update or delete on public.customer_financial_documents
for each row execute function public.prevent_customer_financial_document_mutation();

create function public.issue_customer_financial_document(
  p_booking_id uuid,p_kind text,p_key text,p_snapshot jsonb,
  p_expected_updated_at timestamptz,p_expected_payments jsonb,p_expected_refunds jsonb,p_source_xero_id uuid default null
) returns public.customer_financial_documents language plpgsql security definer set search_path=public as $$
declare b public.bookings%rowtype; d public.customer_financial_documents%rowtype;
  x public.xero_documents%rowtype; current_payments jsonb; current_refunds jsonb; ref text;
begin
  select * into b from public.bookings where id=p_booking_id for update;
  if b.id is null or p_kind not in('invoice','receipt') then raise exception 'DOCUMENT_NOT_AVAILABLE'; end if;
  select * into d from public.customer_financial_documents where booking_id=b.id and kind=p_kind and document_key=p_key;
  if found then return d; end if;
  if b.updated_at is distinct from p_expected_updated_at then raise exception 'BOOKING_CHANGED'; end if;
  select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]'::jsonb) into current_payments from public.payments p where p.booking_id=b.id;
  if current_payments is distinct from p_expected_payments then raise exception 'PAYMENTS_CHANGED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('refund_amount',r.refund_amount,'refund_status',r.refund_status) order by r.id),'[]'::jsonb)
    into current_refunds from public.payment_refunds r where r.booking_id=b.id and r.refund_status in('accepted','reconciliation_required');
  if current_refunds is distinct from p_expected_refunds then raise exception 'REFUNDS_CHANGED'; end if;
  if p_kind='invoice' then
    select * into x from public.xero_documents where kind='invoice'
      and (source_booking_id=b.id or source_booking_reference=b.booking_reference or (b.corporate_request_id is not null and source_corporate_request_id=b.corporate_request_id))
      and status not in('voided','superseded') and coalesce(xero_status,'') not in('VOIDED','DELETED')
      order by created_at desc limit 1 for update;
    if found then
      if x.id is distinct from p_source_xero_id or x.xero_document_id is null then raise exception 'EXISTING_ACCOUNTING_DOCUMENT'; end if;
      if x.total_cents<>(p_snapshot->>'totalCents')::bigint then raise exception 'ACCOUNTING_DOCUMENT_CHANGED'; end if;
      ref:=coalesce(x.xero_document_number,x.local_reference);
    elsif p_source_xero_id is not null then raise exception 'ACCOUNTING_DOCUMENT_CHANGED';
    else
      if b.archived_at is not null or b.booking_status::text in('cancelled','expired','refunded') then raise exception 'BOOKING_NOT_INVOICEABLE'; end if;
      if (p_snapshot->>'totalCents')::bigint <> round(b.total_amount*100) then raise exception 'INVOICE_AMOUNT_CHANGED'; end if;
    end if;
  elsif jsonb_array_length(p_snapshot->'payments')=0 then raise exception 'NO_VERIFIED_PAYMENTS';
  end if;
  ref:=coalesce(ref,case when p_kind='invoice' then 'ZINV-' else 'ZREC-' end||lpad(nextval('public.customer_financial_document_number_seq')::text,7,'0'));
  insert into public.customer_financial_documents(booking_id,kind,document_key,reference,snapshot,source_xero_document_id)
    values(b.id,p_kind,p_key,ref,p_snapshot||jsonb_build_object('reference',ref,'issuedAt',case when p_source_xero_id is not null then to_jsonb(x.document_date) else to_jsonb(now()) end),p_source_xero_id) returning * into d;
  return d;
end $$;
revoke all on function public.issue_customer_financial_document(uuid,text,text,jsonb,timestamptz,jsonb,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.issue_customer_financial_document(uuid,text,text,jsonb,timestamptz,jsonb,jsonb,uuid) to service_role;

-- A local issued invoice must never generate a competing invoice in Xero later.
-- Existing Xero documents/queues are untouched; issuance reuses those first.
create function public.guard_customer_invoice_duplicate_sync() returns trigger
language plpgsql set search_path=public as $$
declare x public.xero_documents%rowtype;
begin
  select * into x from public.xero_documents where id=new.document_id;
  perform 1 from public.bookings where id=x.source_booking_id or booking_reference=x.source_booking_reference or (x.source_corporate_request_id is not null and corporate_request_id=x.source_corporate_request_id) order by id for update;
  if x.kind='invoice' and exists(select 1 from public.customer_financial_documents d
    join public.bookings b on b.id=d.booking_id where d.kind='invoice' and d.source_xero_document_id is null
    and (x.source_booking_id=b.id or x.source_booking_reference=b.booking_reference or (x.source_corporate_request_id is not null and x.source_corporate_request_id=b.corporate_request_id))) then
    raise exception 'An issued local invoice already exists for this booking. Reuse that invoice; do not issue a duplicate.';
  end if;
  return new;
end $$;
create trigger customer_invoice_no_duplicate_sync before insert or update of status on public.xero_sync_outbox
for each row execute function public.guard_customer_invoice_duplicate_sync();
