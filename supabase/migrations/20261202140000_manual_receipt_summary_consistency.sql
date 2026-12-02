-- Keep the existing embedded financial summary atomic with manual receipt changes.
do $$
declare f record; d text; needle text; count_changed integer:=0;
begin
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in('record_manual_eft_payment_atomic','reverse_false_manual_payment_atomic') loop
    d:=pg_get_functiondef(f.oid);needle:=case when position('set amount_paid = v_new_amount_paid,' in d)>0
      then 'set amount_paid = v_new_amount_paid,' else 'set amount_paid=v_new_amount_paid,' end;
    if position(needle in d)=0 or position('''balanceDue''' in d)>0 then raise exception 'MANUAL_SUMMARY_FUNCTION_DRIFT';end if;
    d:=replace(d,needle,$patch$set amount_paid = v_new_amount_paid,
         notes = case when v_booking.notes like '__zingara_booking_meta__:%' then
           '__zingara_booking_meta__:'||(substring(v_booking.notes from length('__zingara_booking_meta__:')+1)::jsonb||
             jsonb_build_object('amountPaid',v_new_amount_paid,'balanceDue',v_new_balance,'totalPrice',v_booking.total_amount,
               'paymentStatus',case v_new_payment_status::text when 'fully_paid' then 'fully-paid'
                 when 'deposit_paid' then 'deposit-paid' else 'pending-payment' end))::text
           else v_booking.notes end,$patch$);
    execute d;count_changed:=count_changed+1;
  end loop;
  if count_changed<>2 then raise exception 'MANUAL_SUMMARY_FUNCTION_COUNT';end if;
end $$;
