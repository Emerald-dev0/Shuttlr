-- Shuttlr ticket issuance (plan §8.4, Phase 5)
-- The Edge issue-credential function signs the v2 credential first, then
-- calls issue_ticket_signed (service role) which re-validates everything
-- and debits inventory + inserts the ticket in ONE transaction. If Edge
-- crashes before the RPC, nothing was debited — there is no unsigned
-- ticket state to compensate.

create sequence if not exists public.ref_tkt;

-- Inventory ledger gains the ride-issue movement (mock TicketCredit reasons
-- had no slot for the issue-time debit).
alter table public.ticket_credits
  drop constraint if exists ticket_credits_reason_check;
alter table public.ticket_credits
  add constraint ticket_credits_reason_check
  check (reason in (
    'bundle-purchase', 'gift-received', 'ride-refund', 'initial', 'ride-issue'));

create or replace function public.issue_ticket_signed(
  p_ticket_id text,
  p_rider_id text,
  p_payload jsonb,
  p_signature text,
  p_kid text,
  p_idempotency_key text default null
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rider public.riders;
  v_route public.routes;
  v_wallet public.wallets;
  v_pax int := (p_payload ->> 'pax')::int;
  v_scope text := p_payload ->> 'scope';
  v_amount int;
  v_ref text;
  v_tx public.wallet_transactions;
  v_ticket public.tickets;
  v_response jsonb;
begin
  if p_idempotency_key is not null then
    perform pg_advisory_xact_lock(hashtext(p_rider_id || ':' || p_idempotency_key));
    select response into v_response from public.idempotency_keys
    where user_id = p_rider_id and key = p_idempotency_key
      and operation = 'issue_ticket';
    if v_response is not null then
      return v_response;
    end if;
  end if;

  -- Payload integrity: the signed blob must be about this rider/ticket.
  if coalesce(p_payload ->> 'tid', '') <> p_ticket_id
     or coalesce(p_payload ->> 'sub', '') <> p_rider_id
     or coalesce(p_payload ->> 'kid', '') <> p_kid
     or coalesce((p_payload ->> 'version')::int, 0) <> 2 then
    perform public.fail('INVALID', 'Credential payload mismatch');
  end if;
  if v_pax < 1 or v_pax > 4 then
    perform public.fail('INVALID', 'A group ride is 1–4 passengers');
  end if;
  if v_scope not in ('online', 'offline') then
    perform public.fail('INVALID', 'Unknown credential scope');
  end if;
  if (p_payload ->> 'exp')::bigint <= (p_payload ->> 'iat')::bigint
     or (p_payload ->> 'exp')::bigint > (p_payload ->> 'iat')::bigint + 90000000 then
    perform public.fail('INVALID', 'Credential lifetime out of bounds');
  end if;

  select * into v_rider from public.riders where id = p_rider_id;
  if v_rider.id is null then
    perform public.fail('NOT_FOUND', 'Rider not found');
  end if;
  if v_rider.status = 'frozen' then
    perform public.fail('FROZEN', 'This account is frozen');
  end if;

  select * into v_route from public.routes where id = p_payload ->> 'rid';
  if v_route.id is null then
    perform public.fail('NOT_FOUND', 'Route not found');
  end if;
  if v_route.status <> 'active' then
    perform public.fail('INVALID', 'This route is not open for booking');
  end if;
  if p_payload ->> 'from' <> v_route.from_stop
     or p_payload ->> 'to' <> v_route.to_stop then
    perform public.fail('INVALID', 'Credential route snapshot mismatch');
  end if;

  v_amount := v_route.fare * v_pax;

  select * into v_wallet from public.wallets
  where rider_id = p_rider_id
  for update;

  if v_wallet.tickets < v_pax then
    perform public.fail('INSUFFICIENT', 'Not enough tickets in your wallet');
  end if;

  update public.wallets
  set tickets = tickets - v_pax
  where rider_id = p_rider_id
  returning * into v_wallet;

  v_ref := 'TKT-' || lpad(nextval('public.ref_tkt')::text, 5, '0');

  insert into public.tickets (
    id, rider_id, route_id, route_label, from_stop, to_stop,
    fare_each, amount, passengers, state, source,
    credential_payload, signature, kid, issued_at, expires_at)
  values (
    p_ticket_id, p_rider_id, v_route.id, v_route.label,
    v_route.from_stop, v_route.to_stop,
    v_route.fare, v_amount, v_pax,
    case when v_scope = 'offline' then 'offline-ready' else 'active' end,
    case when v_scope = 'offline' then 'issued-offline' else 'ride' end,
    p_payload, p_signature, p_kid,
    to_timestamp((p_payload ->> 'iat')::bigint / 1000.0),
    to_timestamp((p_payload ->> 'exp')::bigint / 1000.0))
  returning * into v_ticket;

  insert into public.wallet_transactions (
    rider_id, kind, status, title, detail, amount, balance_after, ref,
    route_label, passengers, remaining_tickets)
  values (
    p_rider_id, 'ride', 'completed',
    'Boarding issued · ' || v_route.label,
    v_pax || ' passenger' || case when v_pax > 1 then 's' else '' end
      || ' · ₦' || v_route.fare || ' each',
    -v_amount, v_wallet.balance, v_ref,
    v_route.label, v_pax, v_wallet.tickets)
  returning * into v_tx;

  insert into public.ticket_credits (rider_id, qty, reason, ref)
  values (p_rider_id, -v_pax, 'ride-issue', v_ref);

  perform public.notify(
    p_rider_id, 'tickets', 'Ticket issued',
    v_route.label || ' · ' || v_pax || ' passenger'
      || case when v_pax > 1 then 's' else '' end
      || '. Show the QR when boarding.',
    '/app/tickets/' || p_ticket_id);

  v_response := to_jsonb(v_ticket);

  if p_idempotency_key is not null then
    insert into public.idempotency_keys (user_id, key, operation, response)
    values (p_rider_id, p_idempotency_key, 'issue_ticket', v_response)
    on conflict (user_id, key) do nothing;
  end if;

  return v_response;
end;
$$;

revoke all on function public.issue_ticket_signed(text, text, jsonb, text, text, text) from public;
grant execute on function public.issue_ticket_signed(text, text, jsonb, text, text, text)
  to service_role;

-- Sliding-window refresh for online credentials (mock semantics: unseen /
-- non-active tickets return unchanged; active ones get a fresh signature
-- and a new expiry even if the previous credential already lapsed).
create or replace function public.attach_credential(
  p_ticket_id text,
  p_rider_id text,
  p_payload jsonb,
  p_signature text,
  p_kid text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_ticket public.tickets;
begin
  select * into v_ticket from public.tickets
  where id = p_ticket_id and rider_id = p_rider_id
  for update;

  if v_ticket.id is null then
    perform public.fail('NOT_FOUND', 'Ticket not found');
  end if;
  if v_ticket.state <> 'active' then
    return to_jsonb(v_ticket);
  end if;
  if coalesce(p_payload ->> 'tid', '') <> p_ticket_id
     or coalesce(p_payload ->> 'sub', '') <> p_rider_id
     or coalesce(p_payload ->> 'kid', '') <> p_kid then
    perform public.fail('INVALID', 'Credential payload mismatch');
  end if;

  update public.tickets
  set credential_payload = p_payload,
      signature = p_signature,
      kid = p_kid,
      expires_at = to_timestamp((p_payload ->> 'exp')::bigint / 1000.0)
  where id = p_ticket_id
  returning * into v_ticket;

  return to_jsonb(v_ticket);
end;
$$;

revoke all on function public.attach_credential(text, text, jsonb, text, text) from public;
grant execute on function public.attach_credential(text, text, jsonb, text, text)
  to service_role;
