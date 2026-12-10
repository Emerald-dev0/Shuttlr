-- Shuttlr driver scans & sync (plan §8.6/§8.7, Phase 6)
-- redeem_ticket is the single redemption state machine, callable only by
-- Edge scan functions (service role) AFTER signature verification — SQL
-- cannot verify ECDSA, so signature truth enters through that boundary.
-- The ticket row lock + state branches make concurrent duplicates collapse
-- to exactly one accepted redemption; the rest flag, never pass.

create or replace function public.redeem_ticket(
  p_driver_id text,
  p_ticket_id text,
  p_at timestamptz,
  p_offline boolean,
  p_client_scan_id text default null,
  p_passengers int default 0
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_driver public.drivers;
  v_bus_label text;
  v_bus_id text;
  v_ticket public.tickets;
  v_effective_at timestamptz := case when p_offline then p_at else now() end;
  v_scan public.scans;
  v_receipt text;
  v_ref text;
  v_driver_first text;
begin
  -- Idempotent replay (sync retries): return the recorded outcome.
  if p_client_scan_id is not null then
    select * into v_scan from public.scans
    where driver_id = p_driver_id and client_scan_id = p_client_scan_id;
    if v_scan.id is not null then
      return jsonb_build_object(
        'outcome', case v_scan.result
          when 'verified' then 'accepted'
          when 'offline-verified' then 'accepted'
          when 'already-used' then 'already-used'
          when 'duplicate-local' then 'already-used'
          when 'expired' then 'expired'
          else 'invalid' end,
        'passengers', v_scan.passengers,
        'ticket_id', v_scan.ticket_id,
        'replayed', true);
    end if;
  end if;

  select * into v_driver from public.drivers where id = p_driver_id;
  if v_driver.id is null then
    perform public.fail('NOT_FOUND', 'Driver not found');
  end if;
  if v_driver.verification <> 'approved' then
    perform public.fail('UNAUTHORIZED', 'Driver not approved');
  end if;

  select id, label into v_bus_id, v_bus_label from public.buses
  where driver_id = p_driver_id
  limit 1;
  if v_bus_label is null and v_driver.bus_id is not null then
    select id, label into v_bus_id, v_bus_label from public.buses
    where id = v_driver.bus_id;
  end if;
  v_driver_first := split_part(v_driver.full_name, ' ', 1);

  select * into v_ticket from public.tickets
  where id = p_ticket_id
  for update;

  if v_ticket.id is null then
    insert into public.scans
      (driver_id, ticket_id, at, result, passengers, offline, client_scan_id)
    values
      (p_driver_id, null, v_effective_at, 'invalid', p_passengers, p_offline, p_client_scan_id);
    return jsonb_build_object('outcome', 'invalid', 'ticket_id', p_ticket_id);
  end if;

  -- Already used: flag for review, never accept twice.
  if v_ticket.state = 'used' then
    insert into public.scans
      (driver_id, ticket_id, at, result, passengers, offline, client_scan_id)
    values
      (p_driver_id, v_ticket.id, v_effective_at, 'already-used',
       v_ticket.passengers, p_offline, p_client_scan_id);

    v_ref := upper(left('SH-' || substr(replace(v_ticket.id, 'tkt-', ''), 1, 6), 9));
    insert into public.flagged_tickets (ticket_ref, ticket_id, issue, bus, driver)
    values (
      v_ref, v_ticket.id,
      case when p_offline then 'duplicate-redemption' else 'already-used' end,
      coalesce(v_bus_label, '—'), v_driver_first);

    return jsonb_build_object(
      'outcome', 'already-used',
      'passengers', v_ticket.passengers,
      'ticket_id', v_ticket.id,
      'used_at', v_ticket.used_at);
  end if;

  -- Expired at the effective scan time: run the state machine (plan fix).
  if v_ticket.state in ('active', 'offline-ready') and v_ticket.expires_at < v_effective_at then
    update public.tickets set state = 'expired' where id = v_ticket.id;
    insert into public.scans
      (driver_id, ticket_id, at, result, passengers, offline, client_scan_id)
    values
      (p_driver_id, v_ticket.id, v_effective_at, 'expired',
       v_ticket.passengers, p_offline, p_client_scan_id);
    return jsonb_build_object(
      'outcome', 'expired',
      'passengers', v_ticket.passengers,
      'ticket_id', v_ticket.id);
  end if;

  if v_ticket.state in ('gifted', 'rejected') then
    insert into public.scans
      (driver_id, ticket_id, at, result, passengers, offline, client_scan_id)
    values
      (p_driver_id, v_ticket.id, v_effective_at, 'rejected',
       v_ticket.passengers, p_offline, p_client_scan_id);
    return jsonb_build_object(
      'outcome', 'rejected',
      'passengers', v_ticket.passengers,
      'ticket_id', v_ticket.id);
  end if;
  if v_ticket.state = 'expired' then
    insert into public.scans
      (driver_id, ticket_id, at, result, passengers, offline, client_scan_id)
    values
      (p_driver_id, v_ticket.id, v_effective_at, 'expired',
       v_ticket.passengers, p_offline, p_client_scan_id);
    return jsonb_build_object(
      'outcome', 'expired',
      'passengers', v_ticket.passengers,
      'ticket_id', v_ticket.id);
  end if;

  -- Redeem: state active/offline-ready -> used, atomically (row lock held).
  update public.tickets
  set state = 'used',
      used_at = v_effective_at,
      used_by_driver_id = p_driver_id,
      used_by_driver_name = v_driver.full_name,
      used_by_bus = v_bus_label
  where id = v_ticket.id
  returning * into v_ticket;

  v_receipt := 'SCR-' || lpad(nextval('public.ref_scr')::text, 5, '0');

  insert into public.rides (
    route_id, route_label, rider_id, rider_name, passengers, fare_each,
    amount, driver_id, driver_name, bus_id, bus_label, ticket_id, at,
    receipt_ref, verification, reconciled)
  select
    t.route_id, t.route_label, t.rider_id,
    coalesce(r.full_name, 'Rider'),
    t.passengers, t.fare_each, t.amount,
    p_driver_id, v_driver.full_name,
    coalesce(v_bus_id, '—'), coalesce(v_bus_label, '—'),
    t.id, v_effective_at, v_receipt,
    case when p_offline then 'offline' else 'online' end,
    p_offline
  from public.tickets t
  left join public.riders r on r.id = t.rider_id
  where t.id = v_ticket.id;

  insert into public.scans
    (driver_id, ticket_id, at, result, passengers, offline, client_scan_id)
  values
    (p_driver_id, v_ticket.id, v_effective_at,
     case when p_offline then 'offline-verified' else 'verified' end,
     v_ticket.passengers, p_offline, p_client_scan_id);

  perform public.notify(
    v_ticket.rider_id, 'rides', 'Ride receipt available',
    v_ticket.route_label || ' · ' || coalesce(v_bus_label, 'shuttle') || ' · '
      || v_ticket.passengers || ' passenger'
      || case when v_ticket.passengers > 1 then 's' else '' end || '.',
    '/app/activity');

  return jsonb_build_object(
    'outcome', 'accepted',
    'passengers', v_ticket.passengers,
    'ticket_id', v_ticket.id,
    'used_at', v_ticket.used_at,
    'receipt_ref', v_receipt);
end;
$$;

revoke all on function public.redeem_ticket(text, text, timestamptz, boolean, text, int) from public;
grant execute on function public.redeem_ticket(text, text, timestamptz, boolean, text, int)
  to service_role;

-- ---------------------------------------------------------------------------
-- Driver application (public; dedupes a pending application per phone)
-- ---------------------------------------------------------------------------
create or replace function public.driver_apply(
  p_full_name text,
  p_phone text,
  p_driver_id text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_phone text := regexp_replace(trim(p_phone), '[\s-]', '', 'g');
  v_driver_id text := upper(trim(p_driver_id));
  v_app public.driver_applications;
begin
  select * into v_app from public.driver_applications
  where phone = v_phone and status = 'pending'
  order by submitted_at desc
  limit 1;
  if v_app.id is not null then
    return to_jsonb(v_app);
  end if;

  if exists (select 1 from public.drivers where phone = v_phone) then
    perform public.fail('CONFLICT', 'This phone is already registered as a driver');
  end if;
  if exists (select 1 from public.drivers where driver_id = v_driver_id) then
    perform public.fail('CONFLICT', 'Driver ID already in use');
  end if;

  insert into public.drivers (id, full_name, phone, driver_id, verification, status)
  values (
    'driver-' || gen_random_uuid()::text,
    trim(p_full_name), v_phone, v_driver_id, 'pending', 'active');

  insert into public.driver_applications
    (id, full_name, phone, driver_id, status, notes)
  values (
    'app-' || gen_random_uuid()::text,
    trim(p_full_name), v_phone, v_driver_id, 'pending',
    'Credential uploaded · transport operator review')
  returning * into v_app;

  return to_jsonb(v_app);
end;
$$;

revoke all on function public.driver_apply(text, text, text) from public;
grant execute on function public.driver_apply(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Driver dashboard aggregates (real counts; Lagos service day)
-- ---------------------------------------------------------------------------
create or replace function public.driver_dashboard()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_driver_id text := public.current_driver_id();
  v_start timestamptz;
  v_end timestamptz;
begin
  if v_driver_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in as a driver');
  end if;

  v_start := date_trunc('day', now() at time zone 'Africa/Lagos')
    at time zone 'Africa/Lagos';
  v_end := v_start + interval '1 day';

  return jsonb_build_object(
    'trips_today', (
      select count(*) from public.rides
      where driver_id = v_driver_id and at >= v_start and at < v_end),
    'earnings_today', coalesce((
      select sum(amount) from public.rides
      where driver_id = v_driver_id and at >= v_start and at < v_end), 0),
    'history_count', (
      select count(*) from public.scans where driver_id = v_driver_id));
end;
$$;

revoke all on function public.driver_dashboard() from public;
grant execute on function public.driver_dashboard() to authenticated;

create or replace function public.driver_daily_trips()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_driver_id text := public.current_driver_id();
  v_start timestamptz;
  v_end timestamptz;
  v_routes jsonb;
  v_total int;
begin
  if v_driver_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in as a driver');
  end if;

  v_start := date_trunc('day', now() at time zone 'Africa/Lagos')
    at time zone 'Africa/Lagos';
  v_end := v_start + interval '1 day';

  select jsonb_agg(jsonb_build_object('label', route_label, 'count', n) order by route_label),
         coalesce(sum(n), 0)
  into v_routes, v_total
  from (
    select route_label, count(*) as n from public.rides
    where driver_id = v_driver_id and at >= v_start and at < v_end
    group by route_label
  ) grouped;

  return jsonb_build_object(
    'total', coalesce(v_total, 0),
    'routes', coalesce(v_routes, '[]'::jsonb));
end;
$$;

revoke all on function public.driver_daily_trips() from public;
grant execute on function public.driver_daily_trips() to authenticated;
