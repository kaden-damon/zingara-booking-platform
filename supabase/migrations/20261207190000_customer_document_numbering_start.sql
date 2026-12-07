-- Owner-authorised forward jump for future local documents only. Issued
-- references and the independent accounting/Xero sequences stay untouched.
do $$
declare previous_value bigint; next_start bigint;
begin
  -- Acquire the sequence's transactional DDL lock before reading its value.
  -- NO CYCLE is already the existing setting; never use nontransactional setval.
  alter sequence public.customer_financial_document_number_seq no cycle;
  select last_value into previous_value from public.customer_financial_document_number_seq;
  if previous_value >= 1000000 then return; end if;
  next_start := greatest(previous_value + 1, 1000000 + floor(random() * 7000000)::bigint);
  execute format('alter sequence public.customer_financial_document_number_seq start with %s restart with %s', next_start, next_start);
end $$;
