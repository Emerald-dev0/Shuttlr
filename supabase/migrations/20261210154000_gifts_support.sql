-- Shuttlr gifts, directory, support & ride summary (plan §8.5/§8.10, Phase 7)

-- A transfer ref legitimately appears on both gift legs (sender+recipient
-- tx/credit rows), so ref is an indexed human reference, not a row key.
alter table public.wallet_transactions
  drop constraint if exists wallet_transactions_ref_key;
alter table public.ticket_credits
  drop constraint if exists ticket_credits_ref_key;
create index wallet_transactions_ref_idx
  on public.wallet_transactions (ref);
create index ticket_credits_ref_idx
  on public.ticket_credits (ref);

alter table public.ticket_credits
  drop constraint if exists ticket_credits_reason_check;
alter table public.ticket_credits
  add constraint ticket_credits_reason_check
  check (reason in (
    'bundle-purchase', 'gift-received', 'gift-sent',
    'ride-refund', 'initial', 'ride-issue'));

-- Lightweight per-user rate limiting for directory search (plan §7.3).
create table public.api_rate_hits (
  user_id text not null,
  at timestamptz not null default now()
);
create index api_rate_hits_user_at_idx
  on public.api_rate_hits (user_id, at desc);
alter table public.api_rate_hits enable row level security;

-- ---------------------------------------------------------------------------
-- Gifts: atomic inventory move between riders (mock semantics, client.ts)
-- ---------------------------------------------------------------------------
create or replace function public.send_gift(
  p_to_id text,
  p_qty int,
  p_idempotency_key text default null
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_from_id text := public.current_rider_id();
  v_from public.riders;
  v_to public.riders;
  v_wallet public.wallets;
  v_unit_fare int;
  v_ref text;
  v_gift public.gifts;
  v_response jsonb;
begin
  if v_from_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in');
  end if;
  if p_qty < 1 or p_qty > 10 then
    perform public.fail('INVALID', 'Send between 1 and 10 tickets');
  end if;
  if p_to_id = v_from_id then
    perform public.fail('INVALID', 'You cannot gift tickets to yourself');
  end if;

  if p_idempotency_key is not null then
    perform pg_advisory_xact_lock(hashtext(v_from_id || ':' || p_idempotency_key));
    select response into v_response from public.idempotency_keys
    where user_id = v_from_id and key = p_idempotency_key
      and operation = 'send_gift';
    if v_response is not null then
      return v_response;
    end if;
  end if;

  select * into v_from from public.riders where id = v_from_id;
  select * into v_to from public.riders where id = p_to_id;
  if v_to.id is null then
    perform public.fail('NOT_FOUND', 'Recipient not found');
  end if;
  if v_from.status = 'frozen' then
    perform public.fail('FROZEN', 'This account is frozen');
  end if;
  if v_to.status = 'frozen' then
    perform public.fail('INVALID', 'This account cannot receive tickets right now');
  end if;

  -- Lock both wallets in id order to avoid deadlocks.
  perform 1 from public.wallets
  where rider_id in (v_from_id, p_to_id)
  order by rider_id
  for update;

  select tickets into v_wallet.tickets from public.wallets
  where rider_id = v_from_id;
  if v_wallet.tickets < p_qty then
    perform public.fail('INSUFFICIENT', 'Not enough tickets in your wallet');
  end if;

  select base_ticket into v_unit_fare from public.fare_config where id = 1;

  update public.wallets set tickets = tickets - p_qty
  where rider_id = v_from_id;
  update public.wallets set tickets = tickets + p_qty
  where rider_id = p_to_id;

  v_ref := 'GFT-' || lpad(nextval('public.ref_gft')::text, 5, '0');

  insert into public.gifts (
    id, from_id, to_id, from_name, to_name, to_handle,
    qty, unit_fare, ref, status)
  values (
    'gift-' || gen_random_uuid()::text,
    v_from_id, p_to_id, v_from.full_name, v_to.full_name, v_to.handle,
    p_qty, v_unit_fare, v_ref, 'sent')
  returning * into v_gift;

  insert into public.wallet_transactions (rider_id, kind, status, title, detail, amount, ref)
  values (
    v_from_id, 'gift-sent', 'completed',
    'Sent ' || p_qty || ' ticket' || case when p_qty > 1 then 's' else '' end
      || ' to ' || split_part(v_to.full_name, ' ', 1),
    'Ticket gift · ' || v_ref, 0, v_ref);
  insert into public.wallet_transactions (rider_id, kind, status, title, detail, amount, ref)
  values (
    p_to_id, 'gift-received', 'completed',
    'Received ' || p_qty || ' ticket' || case when p_qty > 1 then 's' else '' end
      || ' from ' || split_part(v_from.full_name, ' ', 1),
    'Ticket gift · ' || v_ref, 0, v_ref);

  insert into public.ticket_credits (rider_id, qty, reason, ref)
  values (v_from_id, -p_qty, 'gift-sent', v_ref);
  insert into public.ticket_credits (rider_id, qty, reason, ref)
  values (p_to_id, p_qty, 'gift-received', v_ref);

  perform public.notify(
    p_to_id, 'tickets', 'Transfer received',
    split_part(v_from.full_name, ' ', 1) || ' sent you ' || p_qty
      || ' ticket' || case when p_qty > 1 then 's' else '' end || '.',
    '/app/wallet');
  perform public.notify(
    v_from_id, 'tickets', 'Tickets sent',
    p_qty || ' ticket' || case when p_qty > 1 then 's' else '' end
      || ' delivered to ' || split_part(v_to.full_name, ' ', 1) || '.',
    '/app/activity?tab=transactions');

  v_response := to_jsonb(v_gift);

  if p_idempotency_key is not null then
    insert into public.idempotency_keys (user_id, key, operation, response)
    values (v_from_id, p_idempotency_key, 'send_gift', v_response)
    on conflict (user_id, key) do nothing;
  end if;

  return v_response;
end;
$$;

revoke all on function public.send_gift(text, int, text) from public;
grant execute on function public.send_gift(text, int, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Directory search: minimal DTO (never email/phone), rate-limited.
-- Match semantics mirror the mock (username/phone/email/full-name substring),
-- but only {id, full_name, username, handle} ever leaves the database.
-- ---------------------------------------------------------------------------
create or replace function public.directory_search(p_q text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rider_id text := public.current_rider_id();
  v_q text := regexp_replace(lower(ltrim(trim(p_q), '@')), '[\s-]', '', 'g');
  v_recent int;
begin
  if v_rider_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in');
  end if;
  if length(v_q) < 2 then
    return '[]'::jsonb;
  end if;

  delete from public.api_rate_hits
  where user_id = v_rider_id and at < now() - interval '1 hour';
  select count(*) into v_recent from public.api_rate_hits
  where user_id = v_rider_id and at > now() - interval '1 minute';
  if v_recent >= 30 then
    perform public.fail('RATE_LIMITED', 'Too many searches; wait a moment');
  end if;
  insert into public.api_rate_hits (user_id) values (v_rider_id);

  return coalesce((
    select jsonb_agg(to_jsonb(r) - 'email' - 'phone' - 'auth_id' - 'status'
             - 'phone_verified_at' - 'created_at'
             order by r.username)
    from (
      select id, full_name, username, handle from public.riders
      where id <> v_rider_id
        and (
          username like '%' || v_q || '%'
          or regexp_replace(phone, '[\s-]', '', 'g') like '%' || v_q || '%'
          or lower(email) like '%' || v_q || '%'
          or lower(full_name) like '%' || v_q || '%'
        )
      limit 6
    ) r
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.directory_search(text) from public;
grant execute on function public.directory_search(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Support intake (own-rows only; admins read via admin RPCs in Phase 8)
-- ---------------------------------------------------------------------------
create or replace function public.support_submit(
  p_topic text,
  p_subject text,
  p_message text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rider_id text := public.current_rider_id();
  v_row public.support_requests;
begin
  if v_rider_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in');
  end if;
  if p_topic not in (
    'report-problem', 'lost-phone', 'ticket-recovery',
    'account-freeze', 'payment-issue', 'other') then
    perform public.fail('INVALID', 'Unknown support topic');
  end if;
  if coalesce(trim(p_message), '') = '' then
    perform public.fail('INVALID', 'Describe the issue so we can help');
  end if;

  insert into public.support_requests (user_id, topic, subject, message, ref)
  values (
    v_rider_id, p_topic, trim(coalesce(p_subject, '')),
    trim(p_message),
    'SUP-' || lpad(nextval('public.ref_sup')::text, 5, '0'))
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.support_submit(text, text, text) from public;
grant execute on function public.support_submit(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Weekly ride summary (mock shape; Lagos day buckets, zero-filled)
-- ---------------------------------------------------------------------------
create or replace function public.rides_summary(p_days int default 7)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rider_id text := public.current_rider_id();
  v_days int := greatest(coalesce(p_days, 7), 1);
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_start date := v_today - (v_days - 1);
  v_from timestamptz := v_start::timestamp at time zone 'Africa/Lagos';
  v_total int;
  v_trips int;
  v_day_rows jsonb;
begin
  if v_rider_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in');
  end if;

  select coalesce(sum(amount), 0), count(*) into v_total, v_trips
  from public.rides
  where rider_id = v_rider_id and at >= v_from;

  select jsonb_agg(
    jsonb_build_object(
      'day', to_char(d, 'Dy'),
      'amount', coalesce(sum(r.amount), 0),
      'rides', count(r.id))
    order by d)
  into v_day_rows
  from generate_series(v_start, v_today, interval '1 day') as d
  left join public.rides r
    on r.rider_id = v_rider_id
   and (r.at at time zone 'Africa/Lagos')::date = d::date;

  return jsonb_build_object(
    'total', v_total,
    'trips', v_trips,
    'days', coalesce(v_day_rows, '[]'::jsonb));
end;
$$;

revoke all on function public.rides_summary(int) from public;
grant execute on function public.rides_summary(int) to authenticated;
