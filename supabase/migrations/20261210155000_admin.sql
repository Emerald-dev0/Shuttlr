-- Shuttlr admin console APIs (plan §8.8, Phase 8)
-- All numbers are real aggregates over rides/wallet_transactions (the mock's
-- seeded analytics blob and +2860 baseline are NOT ported). Revenue headline
-- = completed top-up cash-in in the window (plan §17 decision default);
-- fareByRoute is derived (rides per route x current base ticket).
-- Windows are Africa/Lagos days: [today-6, today] inclusive, zero-filled.

-- Shared week series for overview/revenue/demand. Service-role/internal
-- only: authenticated callers reach it through the admin_* RPCs below.
create or replace function public.admin_week_series()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_start date := v_today - 6;
  v_from timestamptz := v_start::timestamp at time zone 'Africa/Lagos';
begin
  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'day', to_char(day_date, 'Dy DD Mon'),
        'rides', rc,
        'revenue', rev)
      order by day_date)
    from (
      select gs::date as day_date,
             count(r.id) as rc,
             coalesce((
               select sum(t.amount) from public.wallet_transactions t
               where t.kind = 'topup' and t.status = 'completed'
                 and (t.at at time zone 'Africa/Lagos')::date = gs::date
             ), 0) as rev
      from generate_series(v_start, v_today, interval '1 day') as gs
      left join public.rides r
        on (r.at at time zone 'Africa/Lagos')::date = gs::date
       and r.at >= v_from
      group by gs::date
    ) per_day
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_week_series() from public;
grant execute on function public.admin_week_series() to service_role;

create or replace function public.admin_overview()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin_id text := public.current_admin_id();
  v_start timestamptz;
  v_today_start timestamptz;
  v_rides int;
  v_revenue int;
  v_assigned int;
  v_total_buses int;
  v_flagged int;
  v_pending int;
  v_week jsonb;
  v_top_routes jsonb;
  v_attention jsonb;
  v_offline_today int;
  v_last_bus text;
begin
  if v_admin_id is null then
    perform public.fail('UNAUTHORIZED', 'Admins only');
  end if;

  v_start := ((now() at time zone 'Africa/Lagos')::date - 6)::timestamp
    at time zone 'Africa/Lagos';
  v_today_start := ((now() at time zone 'Africa/Lagos')::date)::timestamp
    at time zone 'Africa/Lagos';

  select count(*) into v_rides from public.rides where at >= v_start;
  select coalesce(sum(amount), 0) into v_revenue
  from public.wallet_transactions
  where kind = 'topup' and status = 'completed' and at >= v_start;
  select count(*) into v_assigned from public.buses where status = 'assigned';
  select count(*) into v_total_buses from public.buses;
  select count(*) into v_flagged from public.flagged_tickets where status = 'needs-review';
  select count(*) into v_pending from public.driver_applications where status = 'pending';

  v_week := public.admin_week_series();

  select coalesce(jsonb_agg(
    jsonb_build_object('label', route_label, 'rides', n) order by n desc, route_label), '[]'::jsonb)
  into v_top_routes
  from (
    select route_label, count(*) as n from public.rides
    where at >= v_start
    group by route_label
    order by n desc, route_label
    limit 5
  ) top5;

  select count(*), max(bus_label) into v_offline_today, v_last_bus
  from public.rides
  where verification = 'offline' and reconciled and at >= v_today_start;

  select coalesce(jsonb_agg(item order by ord, raised_at), '[]'::jsonb) into v_attention
  from (
    select 1 as ord, f.raised_at,
      jsonb_build_object(
        'item', case f.issue
          when 'duplicate-redemption' then 'Duplicate scan'
          when 'already-used' then 'Already used scan'
          when 'offline-reconciliation' then 'Offline reconciliation'
          else 'Expired boarding' end,
        'reference', f.ticket_ref,
        'status', 'Needs review',
        'updated', to_char(f.raised_at at time zone 'Africa/Lagos', 'DD Mon · HH24:MI'),
        'nextStep', 'Review flags',
        'severity', 'danger') as item
    from public.flagged_tickets f
    where f.status = 'needs-review'

    union all

    select 2 as ord, a.submitted_at,
      jsonb_build_object(
        'item', 'Driver application',
        'reference', a.driver_id,
        'status', 'Under review',
        'updated', to_char(a.submitted_at at time zone 'Africa/Lagos', 'DD Mon'),
        'nextStep', 'Review application',
        'severity', 'warning') as item
    from public.driver_applications a
    where a.status = 'pending'

    union all

    select 3 as ord, now(),
      jsonb_build_object(
        'item', 'Offline queue',
        'reference', coalesce(v_last_bus, '—'),
        'status', 'Synced',
        'updated', to_char(now() at time zone 'Africa/Lagos', 'DD Mon · HH24:MI'),
        'nextStep', 'View ride records',
        'severity', 'info') as item
    where v_offline_today > 0
  ) attention;

  return jsonb_build_object(
    'rides', v_rides,
    'revenue', v_revenue,
    'activeVehicles', v_assigned,
    'totalVehicles', v_total_buses,
    'flagged', v_flagged,
    'pendingApplications', v_pending,
    'week', v_week,
    'topRoutes', v_top_routes,
    'needsAttention', v_attention);
end;
$$;

revoke all on function public.admin_overview() from public;
grant execute on function public.admin_overview() to authenticated;

create or replace function public.admin_revenue()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin_id text := public.current_admin_id();
  v_start timestamptz;
  v_base int;
  v_total int;
  v_weekday int;
  v_by_route jsonb;
  v_fare_by_route jsonb;
begin
  if v_admin_id is null then
    perform public.fail('UNAUTHORIZED', 'Admins only');
  end if;

  v_start := ((now() at time zone 'Africa/Lagos')::date - 6)::timestamp
    at time zone 'Africa/Lagos';
  select base_ticket into v_base from public.fare_config where id = 1;

  select coalesce(sum(amount), 0) into v_total
  from public.wallet_transactions
  where kind = 'topup' and status = 'completed' and at >= v_start;

  select coalesce(sum(amount), 0) into v_weekday
  from public.wallet_transactions
  where kind = 'topup' and status = 'completed' and at >= v_start
    and extract(dow from (at at time zone 'Africa/Lagos')) between 1 and 5;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'label', route_label,
      'value', amt,
      'share', case when coalesce(tot, 0) > 0
        then round(100.0 * amt / tot, 1) else 0 end)
    order by amt desc, route_label), '[]'::jsonb)
  into v_by_route
  from (
    select route_label, sum(amount) as amt,
           sum(sum(amount)) over () as tot
    from public.rides
    where at >= v_start
    group by route_label
  ) per_route;

  select coalesce(jsonb_agg(
    jsonb_build_object('label', route_label, 'value', n * v_base)
    order by n desc, route_label), '[]'::jsonb)
  into v_fare_by_route
  from (
    select route_label, count(*) as n from public.rides
    group by route_label
  ) per_route_all;

  return jsonb_build_object(
    'total', v_total,
    'weekday', v_weekday,
    'week', public.admin_week_series(),
    'byRoute', v_by_route,
    'fareByRoute', v_fare_by_route);
end;
$$;

revoke all on function public.admin_revenue() from public;
grant execute on function public.admin_revenue() to authenticated;

create or replace function public.admin_demand()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin_id text := public.current_admin_id();
  v_start timestamptz;
  v_rides int;
  v_passengers int;
  v_peak_hours jsonb;
  v_peak_window text;
  v_peak_share numeric;
  v_by_route jsonb;
begin
  if v_admin_id is null then
    perform public.fail('UNAUTHORIZED', 'Admins only');
  end if;

  v_start := ((now() at time zone 'Africa/Lagos')::date - 6)::timestamp
    at time zone 'Africa/Lagos';

  select count(*), coalesce(sum(passengers), 0) into v_rides, v_passengers
  from public.rides where at >= v_start;

  select coalesce(jsonb_agg(
    jsonb_build_object('label', label, 'value', n) order by h), '[]'::jsonb)
  into v_peak_hours
  from (
    select gs as h,
           lpad(gs::text, 2, '0') || ':00' as label,
           count(r.id) as n
    from generate_series(0, 23) as gs
    left join public.rides r
      on extract(hour from (r.at at time zone 'Africa/Lagos')) = gs
     and r.at >= v_start
    group by gs
  ) hours;

  select
    lpad(best_h::text, 2, '0') || ':00–' || lpad((best_h + 1)::text, 2, '0') || ':00',
    case when v_rides > 0 then round(100.0 * best_n / v_rides, 1) else 0 end
  into v_peak_window, v_peak_share
  from (
    select h, sum(n) over (order by h rows between current row and 1 following) as best_n
    from (
      select gs as h, count(r.id) as n
      from generate_series(0, 22) as gs
      left join public.rides r
        on extract(hour from (r.at at time zone 'Africa/Lagos')) in (gs, gs + 1)
       and r.at >= v_start
      group by gs
    ) pairs
    order by best_n desc, h
    limit 1
  ) best;

  select coalesce(jsonb_agg(
    jsonb_build_object('label', route_label, 'value', n) order by n desc, route_label), '[]'::jsonb)
  into v_by_route
  from (
    select route_label, count(*) as n from public.rides group by route_label
  ) per_route_all;

  return jsonb_build_object(
    'rides', v_rides,
    'passengers', v_passengers,
    'peakWindow', coalesce(v_peak_window, '08:00–10:00'),
    'peakShare', coalesce(v_peak_share, 0),
    'peakHours', v_peak_hours,
    'week', public.admin_week_series(),
    'byRoute', v_by_route);
end;
$$;

revoke all on function public.admin_demand() from public;
grant execute on function public.admin_demand() to authenticated;

-- ---------------------------------------------------------------------------
-- Bus assignment (mock assignBus semantics + uniqueness upkeep)
-- ---------------------------------------------------------------------------
create or replace function public.admin_assign_bus(
  p_bus_id text,
  p_driver_id text
)
returns public.buses language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin_id text := public.current_admin_id();
  v_bus public.buses;
  v_driver public.drivers;
begin
  if v_admin_id is null then
    perform public.fail('UNAUTHORIZED', 'Admins only');
  end if;

  select * into v_bus from public.buses where id = p_bus_id for update;
  if v_bus.id is null then
    perform public.fail('NOT_FOUND', 'Bus not found');
  end if;
  select * into v_driver from public.drivers where id = p_driver_id for update;
  if v_driver.id is null then
    perform public.fail('NOT_FOUND', 'Driver not found');
  end if;
  if v_driver.verification <> 'approved' then
    perform public.fail('INVALID', 'Only verified drivers can be assigned a bus');
  end if;

  -- Clear the bus's previous driver and the driver's previous bus.
  update public.drivers set bus_id = null
  where bus_id = p_bus_id and id <> p_driver_id;
  update public.buses set driver_id = null, status = 'available'
  where driver_id = p_driver_id and id <> p_bus_id;

  update public.buses
  set driver_id = p_driver_id, status = 'assigned'
  where id = p_bus_id
  returning * into v_bus;

  update public.drivers set bus_id = p_bus_id where id = p_driver_id;

  perform public.notify(
    p_driver_id, 'driver', 'Bus assignment updated',
    'You are now driving ' || v_bus.label || '. See your dashboard for shift details.',
    null);

  insert into public.admin_actions (admin_id, action, target, detail)
  values (
    v_admin_id, 'assign_bus', p_bus_id,
    jsonb_build_object('driver_id', p_driver_id, 'bus_label', v_bus.label));

  return v_bus;
end;
$$;

revoke all on function public.admin_assign_bus(text, text) from public;
grant execute on function public.admin_assign_bus(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Flag resolution + account status + counts
-- ---------------------------------------------------------------------------
create or replace function public.admin_resolve_flag(
  p_flag_id text,
  p_decision text
)
returns public.flagged_tickets language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin_id text := public.current_admin_id();
  v_row public.flagged_tickets;
begin
  if v_admin_id is null then
    perform public.fail('UNAUTHORIZED', 'Admins only');
  end if;
  if p_decision not in ('resolve', 'reject') then
    perform public.fail('INVALID', 'decision must be resolve or reject');
  end if;

  update public.flagged_tickets
  set status = case when p_decision = 'resolve' then 'resolved' else 'rejected' end
  where id = p_flag_id
  returning * into v_row;

  if v_row.id is null then
    perform public.fail('NOT_FOUND', 'Flagged ticket not found');
  end if;

  insert into public.admin_actions (admin_id, action, target, detail)
  values (
    v_admin_id, 'resolve_flag', p_flag_id,
    jsonb_build_object('decision', p_decision, 'ticket_ref', v_row.ticket_ref));

  return v_row;
end;
$$;

revoke all on function public.admin_resolve_flag(text, text) from public;
grant execute on function public.admin_resolve_flag(text, text) to authenticated;

create or replace function public.admin_set_account_status(
  p_kind text,
  p_profile_id text,
  p_status text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin_id text := public.current_admin_id();
  v_found int;
begin
  if v_admin_id is null then
    perform public.fail('UNAUTHORIZED', 'Admins only');
  end if;
  if p_kind not in ('rider', 'driver') then
    perform public.fail('INVALID', 'kind must be rider or driver');
  end if;
  if p_status not in ('active', 'frozen') then
    perform public.fail('INVALID', 'status must be active or frozen');
  end if;

  if p_kind = 'rider' then
    update public.riders set status = p_status where id = p_profile_id;
    get diagnostics v_found = row_count;
  else
    update public.drivers set status = p_status where id = p_profile_id;
    get diagnostics v_found = row_count;
  end if;
  if v_found = 0 then
    perform public.fail('NOT_FOUND', 'Account not found');
  end if;

  perform public.notify(
    p_profile_id,
    case when p_kind = 'rider' then 'account' else 'driver' end,
    case when p_status = 'frozen' then 'Account frozen' else 'Account restored' end,
    case
      when p_status = 'frozen' and p_kind = 'rider'
        then 'Your wallet and tickets are locked. We have emailed recovery steps.'
      when p_status = 'frozen'
        then 'Your driver account is locked. Contact operations for details.'
      when p_kind = 'rider'
        then 'Your account is active again.'
      else 'Your driver account is active again.' end,
    null);

  insert into public.admin_actions (admin_id, action, target, detail)
  values (
    v_admin_id, 'set_account_status', p_profile_id,
    jsonb_build_object('kind', p_kind, 'status', p_status));

  return jsonb_build_object('id', p_profile_id, 'kind', p_kind, 'status', p_status);
end;
$$;

revoke all on function public.admin_set_account_status(text, text, text) from public;
grant execute on function public.admin_set_account_status(text, text, text) to authenticated;

create or replace function public.admin_counts()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin_id text := public.current_admin_id();
begin
  if v_admin_id is null then
    perform public.fail('UNAUTHORIZED', 'Admins only');
  end if;

  return jsonb_build_object(
    'rides', (select count(*) from public.rides),
    'pendingApplications', (
      select count(*) from public.driver_applications where status = 'pending'),
    'openFlags', (
      select count(*) from public.flagged_tickets where status = 'needs-review'));
end;
$$;

revoke all on function public.admin_counts() from public;
grant execute on function public.admin_counts() to authenticated;
