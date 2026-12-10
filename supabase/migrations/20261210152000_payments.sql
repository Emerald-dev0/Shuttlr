-- Shuttlr wallet & payments (plan §8.3, Phase 4)
-- Payment truth (handover §1/§5): the wallet is credited in exactly one
-- place — settle_payment — reachable only by the service role (Edge
-- payments/webhook functions) after trusted gateway verification. The
-- conditional UPDATE ... WHERE status='pending' is the exactly-once
-- guarantee under concurrent confirm + webhook races.

create or replace function public.create_payment_intent(
  p_amount int,
  p_gateway_reference text,
  p_authorization_url text
)
returns public.payments language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rider_id text := public.current_rider_id();
  v_status text;
  v_row public.payments;
begin
  if v_rider_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in');
  end if;
  select status into v_status from public.riders where id = v_rider_id;
  if v_status = 'frozen' then
    perform public.fail('FROZEN', 'This account is frozen');
  end if;
  if p_amount < 100 then
    perform public.fail('INVALID', 'Minimum top-up is ₦100');
  end if;
  if p_amount > 500000 then
    perform public.fail('INVALID', 'Maximum top-up is ₦500,000');
  end if;

  insert into public.payments (
    id, rider_id, provider, purpose, amount, status,
    internal_ref, gateway_reference, authorization_url)
  values (
    'pay-' || gen_random_uuid()::text,
    v_rider_id, 'novac', 'wallet-topup', p_amount, 'pending',
    'TOP-' || lpad(nextval('public.ref_top')::text, 5, '0'),
    p_gateway_reference, p_authorization_url)
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.create_payment_intent(int, text, text) from public;
grant execute on function public.create_payment_intent(int, text, text) to authenticated;

-- The single credit path. Service role only.
create or replace function public.settle_payment(
  p_payment_id text,
  p_status text,
  p_failure_reason text default null
)
returns public.payments language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_row public.payments;
  v_balance int;
begin
  if p_status not in ('completed', 'failed') then
    perform public.fail('INVALID', 'settle status must be completed or failed');
  end if;

  -- Exactly-once gate: only the caller that flips pending -> terminal
  -- proceeds to credit/notify. Losers return the current row untouched.
  update public.payments
  set status = p_status,
      settled_at = case when p_status = 'completed' then now() else settled_at end,
      failure_reason = case
        when p_status = 'failed'
        then coalesce(nullif(p_failure_reason, ''), 'Payment declined')
        else failure_reason end
  where id = p_payment_id and status = 'pending'
  returning * into v_row;

  if v_row.id is null then
    select * into v_row from public.payments where id = p_payment_id;
    if v_row.id is null then
      perform public.fail('NOT_FOUND', 'Payment not found');
    end if;
    return v_row;
  end if;

  if p_status = 'completed' then
    select balance into v_balance from public.wallets
    where rider_id = v_row.rider_id
    for update;

    update public.wallets
    set balance = balance + v_row.amount
    where rider_id = v_row.rider_id
    returning balance into v_balance;

    insert into public.wallet_transactions (
      rider_id, kind, status, title, detail, amount, balance_after, ref, payment_id)
    values (
      v_row.rider_id, 'topup', 'completed', 'Wallet top-up',
      'Top-up via Novac · ' || v_row.internal_ref,
      v_row.amount, v_balance, v_row.internal_ref, v_row.id);

    perform public.notify(
      v_row.rider_id, 'wallet', 'Top-up confirmed',
      '₦' || to_char(v_row.amount, 'FM999,999,999') || ' added to your wallet.',
      '/app/wallet');
  else
    perform public.notify(
      v_row.rider_id, 'wallet', 'Top-up failed',
      '₦' || to_char(v_row.amount, 'FM999,999,999')
        || ' could not be added. Your card was not charged.',
      '/app/wallet');
  end if;

  return v_row;
end;
$$;

revoke all on function public.settle_payment(text, text, text) from public;
grant execute on function public.settle_payment(text, text, text) to service_role;

create or replace function public.cancel_payment(p_payment_id text)
returns public.payments language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rider_id text := public.current_rider_id();
  v_row public.payments;
begin
  if v_rider_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in');
  end if;

  update public.payments set status = 'cancelled'
  where id = p_payment_id and rider_id = v_rider_id and status = 'pending'
  returning * into v_row;

  if v_row.id is null then
    select * into v_row from public.payments
    where id = p_payment_id and rider_id = v_rider_id;
    if v_row.id is null then
      perform public.fail('NOT_FOUND', 'Payment not found');
    end if;
  end if;

  return v_row;
end;
$$;

revoke all on function public.cancel_payment(text) from public;
grant execute on function public.cancel_payment(text) to authenticated;

-- Internal transfer balance -> ticket inventory. Server-priced: the client
-- sends only qty (+ optional idempotency key). One transaction.
create or replace function public.purchase_bundle(
  p_qty int,
  p_idempotency_key text default null
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rider_id text := public.current_rider_id();
  v_status text;
  v_base int;
  v_total int;
  v_wallet public.wallets;
  v_ref text;
  v_tx public.wallet_transactions;
  v_response jsonb;
begin
  if v_rider_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in');
  end if;

  if p_idempotency_key is not null then
    -- Serialize concurrent retries with the same key so the replay check
    -- below observes the first call's committed response.
    perform pg_advisory_xact_lock(hashtext(v_rider_id || ':' || p_idempotency_key));
    select response into v_response from public.idempotency_keys
    where user_id = v_rider_id and key = p_idempotency_key
      and operation = 'purchase_bundle';
    if v_response is not null then
      return v_response;
    end if;
  end if;

  select status into v_status from public.riders where id = v_rider_id;
  if v_status = 'frozen' then
    perform public.fail('FROZEN', 'This account is frozen');
  end if;

  select base_ticket into v_base from public.fare_config where id = 1;
  if not exists (
    select 1 from public.fare_config fc,
      jsonb_array_elements(fc.bundles) as b
    where fc.id = 1 and (b ->> 'qty')::int = p_qty
  ) then
    perform public.fail('INVALID', 'Choose a valid bundle');
  end if;

  v_total := p_qty * v_base;

  select * into v_wallet from public.wallets
  where rider_id = v_rider_id
  for update;

  if v_wallet.balance < v_total then
    perform public.fail('INSUFFICIENT', 'Insufficient wallet balance');
  end if;

  update public.wallets
  set balance = balance - v_total, tickets = tickets + p_qty
  where rider_id = v_rider_id
  returning * into v_wallet;

  v_ref := 'TCK-' || lpad(nextval('public.ref_tck')::text, 5, '0');

  insert into public.wallet_transactions (
    rider_id, kind, status, title, detail, amount, balance_after, ref, remaining_tickets)
  values (
    v_rider_id, 'ticket-bundle', 'completed',
    'Ticket bundle · ' || p_qty || ' ticket' || case when p_qty > 1 then 's' else '' end,
    'Ticket store · ₦' || v_base || ' per ticket',
    -v_total, v_wallet.balance, v_ref, v_wallet.tickets)
  returning * into v_tx;

  insert into public.ticket_credits (rider_id, qty, reason, ref)
  values (v_rider_id, p_qty, 'bundle-purchase', v_ref);

  perform public.notify(
    v_rider_id, 'tickets',
    case when p_qty = 1 then 'Ticket purchased' else p_qty || ' tickets purchased' end,
    'They are ready in your wallet. Board any main-gate shuttle.',
    '/app/tickets');

  v_response := jsonb_build_object(
    'wallet', jsonb_build_object(
      'balance', v_wallet.balance,
      'tickets', v_wallet.tickets,
      'currency', 'NGN'),
    'transaction', to_jsonb(v_tx));

  if p_idempotency_key is not null then
    insert into public.idempotency_keys (user_id, key, operation, response)
    values (v_rider_id, p_idempotency_key, 'purchase_bundle', v_response)
    on conflict (user_id, key) do nothing;
  end if;

  return v_response;
end;
$$;

revoke all on function public.purchase_bundle(int, text) from public;
grant execute on function public.purchase_bundle(int, text) to authenticated;
