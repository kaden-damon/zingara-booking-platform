-- Read-only Operations summary; no financial, lifecycle or credential writes.
create or replace function public.platform_operations_payment_evidence()
returns jsonb language sql stable security definer set search_path=public as $$
select jsonb_build_object(
  'asAt',now(),
  'activeWindows',(select count(*) from bookings where archived_at is null
    and booking_status::text in ('new','pending_payment')
    and public_checkout_expires_at>now() and total_amount>amount_paid),
  'outstandingBookings',(select count(*) from bookings where archived_at is null
    and booking_status::text in ('new','confirmed','pending_payment','checked_in') and total_amount>amount_paid),
  'activeLinks',(select count(*) from booking_payment_links l join bookings b on b.id=l.booking_id
    where l.status='active' and l.expires_at>now() and b.archived_at is null
      and b.booking_status::text in ('new','confirmed','pending_payment','checked_in') and b.total_amount>b.amount_paid),
  'expiredHolds',(select count(*) from bookings where public_checkout_expired_at is not null),
  'pendingPreparations24h',(select count(*) from payments where payment_status='pending_payment'
    and amount>0 and created_at>now()-interval '24 hours'),
  'receivedItnsPending',(select count(*) from payfast_itn_receipts where processing_status not in ('processed','rejected')),
  'payfastInProgress',null,
  'awaitingProviderConfirmation',null
);
$$;
revoke all on function public.platform_operations_payment_evidence() from public,anon,authenticated;
grant execute on function public.platform_operations_payment_evidence() to service_role;
