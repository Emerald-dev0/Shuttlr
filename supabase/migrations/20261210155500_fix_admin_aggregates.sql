-- Fix admin_week_series (42803: correlated subquery referenced the raw
-- series column, which is not grouped) and admin_demand peak-window
-- outer-select alias (42703: best_h does not exist).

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
      group by gs
    ) per_day
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_week_series() from public;
grant execute on function public.admin_week_series() to service_role;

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
    lpad(best.h::text, 2, '0') || ':00–' || lpad((best.h + 1)::text, 2, '0') || ':00',
    case when v_rides > 0 then round(100.0 * best.best_n / v_rides, 1) else 0 end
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
