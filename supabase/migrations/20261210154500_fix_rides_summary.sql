-- Fix rides_summary: aggregate the per-day buckets in a grouped subquery
-- (the original nested count()/sum() inside jsonb_agg — SQLSTATE 42803).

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
      'day', to_char(day_date, 'Dy'),
      'amount', amt,
      'rides', cnt)
    order by day_date)
  into v_day_rows
  from (
    select gs::date as day_date,
           coalesce(sum(r.amount), 0) as amt,
           count(r.id) as cnt
    from generate_series(v_start, v_today, interval '1 day') as gs
    left join public.rides r
      on r.rider_id = v_rider_id
     and (r.at at time zone 'Africa/Lagos')::date = gs::date
    group by gs::date
  ) per_day;

  return jsonb_build_object(
    'total', v_total,
    'trips', v_trips,
    'days', coalesce(v_day_rows, '[]'::jsonb));
end;
$$;

revoke all on function public.rides_summary(int) from public;
grant execute on function public.rides_summary(int) to authenticated;
