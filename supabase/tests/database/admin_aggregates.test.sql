-- STATUS: AUTHORED, UNEXECUTED. Written without database access. Syntax and fixture assumptions are unverified; first execution may need fixes.
--
-- pgTAP Suite 7: Admin Role Enforcement, Audit Logging, Aggregates, Directory & Driver Apply
-- (BACKEND_PLAN §7.1, §8.8, §8.10, §13; migrations 145500, 151000, 153000, 154000, 154500, 155000, 155500).
-- Total plan: 22 assertions.

begin;
\ir ../helpers/pgtap_helpers.sql

select plan(22);

select pg_temp.seed_fixtures();

-- Seed supporting fixtures for admin mutations & aggregates
insert into public.flagged_tickets (id, ticket_ref, issue, bus, driver, status)
values ('pgtap-flag-admin', 'SH-ADM001', 'already-used', 'PGTAP-BUS-1', 'PgTap', 'needs-review');

insert into public.drivers (id, full_name, phone, driver_id, verification, status)
values ('pgtap-driver-pending', 'Pending Driver', '+2348099900055', 'DRV-PGTAP-PEND', 'pending', 'active');

insert into public.driver_applications (id, full_name, phone, driver_id, status)
values ('pgtap-app-admin', 'Pending Driver', '+2348099900055', 'DRV-PGTAP-PEND', 'pending');

-- 1) Admin RPCs reject rider and driver callers with UNAUTHORIZED (10 assertions)
select pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
select throws_ok($$select public.admin_overview()$$, 'P0001', 'Admins only', 'rider rejected by admin_overview');
select throws_ok($$select public.admin_revenue()$$, 'P0001', 'Admins only', 'rider rejected by admin_revenue');
select throws_ok($$select public.admin_demand()$$, 'P0001', 'Admins only', 'rider rejected by admin_demand');
select throws_ok($$select public.admin_counts()$$, 'P0001', 'Admins only', 'rider rejected by admin_counts');
select throws_ok($$select public.admin_set_route_status('pgtap-route-active', 'draft')$$, 'P0001', 'Admins only', 'rider rejected by admin_set_route_status');
select throws_ok($$select public.admin_publish_fare_rule('pgtap-rule-draft')$$, 'P0001', 'Admins only', 'rider rejected by admin_publish_fare_rule');
select throws_ok($$select public.admin_assign_bus('pgtap-bus-2', 'pgtap-driver-a')$$, 'P0001', 'Admins only', 'rider rejected by admin_assign_bus');
select throws_ok($$select public.admin_resolve_flag('pgtap-flag-admin', 'resolve')$$, 'P0001', 'Admins only', 'rider rejected by admin_resolve_flag');
select throws_ok($$select public.admin_review_application('pgtap-app-admin', 'rejected', null, null)$$, 'P0001', 'Admins only', 'rider rejected by admin_review_application');

select pg_temp.impersonate_authenticated('33333333-3333-4333-8333-333333333333');
select throws_ok($$select public.admin_overview()$$, 'P0001', 'Admins only', 'driver rejected by admin_overview');

-- 2) Every mutating admin RPC writes an admin_actions audit row (6 assertions)
select pg_temp.impersonate_authenticated('55555555-5555-4555-8555-555555555555');
select public.admin_set_route_status('pgtap-route-draft', 'active');
select public.admin_publish_fare_rule('pgtap-rule-draft');
select public.admin_assign_bus('pgtap-bus-2', 'pgtap-driver-a');
select public.admin_resolve_flag('pgtap-flag-admin', 'resolve');
select public.admin_set_account_status('rider', 'pgtap-rider-b', 'frozen');
select public.admin_review_application('pgtap-app-admin', 'rejected', null, null);

select pg_temp.reset_role_and_jwt();
select ok(
  exists (select 1 from public.admin_actions where admin_id = 'pgtap-admin-a' and action = a.act),
  'mutating admin RPC recorded admin_actions row for action=' || a.act
)
from (values
  ('set_route_status'),
  ('publish_fare_rule'),
  ('assign_bus'),
  ('resolve_flag'),
  ('set_account_status'),
  ('review_application')
) as a(act);

-- 3) KNOWN DEFECT: admin_demand peak window double-counts hour h+1 (1 assertion)
-- (20261210155500_fix_admin_aggregates.sql:78-94: inner subquery joins in (gs, gs+1), then outer
--  window sums `current row and 1 following`, double-counting hour h+1 so peakShare can reach 200%;
--  fixed by corrective migration in Task 4, needs Olly.)
delete from public.rides;
insert into public.tickets (
  id, rider_id, route_id, route_label, from_stop, to_stop,
  fare_each, amount, passengers, state, source,
  credential_payload, signature, kid, expires_at
) values (
  'pgtap-tkt-dem', 'pgtap-rider-a', 'pgtap-route-active', 'Main Gate → Campus Core (pgTAP)',
  'Main Gate', 'Campus Core', 100, 100, 1, 'used', 'ride',
  pg_temp.make_ticket_payload('pgtap-tkt-dem', 'pgtap-rider-a'), 'sig-dem', 'pgtap-key-1',
  now() + interval '5 minutes'
);
insert into public.rides (
  route_id, route_label, rider_id, rider_name, passengers, fare_each, amount,
  driver_id, driver_name, bus_id, bus_label, ticket_id, at, receipt_ref, verification
) values (
  'pgtap-route-active', 'Main Gate → Campus Core (pgTAP)', 'pgtap-rider-a', 'PgTap Rider A',
  1, 100, 100, 'pgtap-driver-a', 'PgTap Driver A', 'pgtap-bus-2', 'PGTAP-BUS-2',
  'pgtap-tkt-dem',
  (((now() at time zone 'Africa/Lagos')::date)::timestamp + interval '9 hours 15 minutes') at time zone 'Africa/Lagos',
  'SCR-DEM-1', 'online'
);

select todo_start('KNOWN DEFECT: admin_demand (20261210155500_fix_admin_aggregates.sql:78-94) double-counts hour h+1 producing peakShare > 100; fixed in Task 4');
select pg_temp.impersonate_authenticated('55555555-5555-4555-8555-555555555555');
select ok(
  ((public.admin_demand() ->> 'peakShare')::numeric <= 100.0),
  'admin_demand peakShare must never exceed 100%'
);
select todo_end();

-- 4) KNOWN DEFECT: rides_summary has no upper bound on p_days (1 assertion)
-- (20261210154500_fix_rides_summary.sql:9: greatest(coalesce(p_days, 7), 1) has no cap; fixed in Task 4.)
-- Accepts either clamping (<= 366 buckets) or rejecting via P0001 INVALID.
create or replace function pg_temp.rides_summary_is_bounded(p_days int)
returns boolean language plpgsql as $$
begin
  return jsonb_array_length(public.rides_summary(p_days) -> 'days') <= 366;
exception when raise_exception then
  return true;
end;
$$;

select todo_start('KNOWN DEFECT: rides_summary (20261210154500_fix_rides_summary.sql:9) lacks upper bound on p_days; fixed in Task 4');
select pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
select ok(
  pg_temp.rides_summary_is_bounded(1000),
  'rides_summary caps or rejects oversized p_days (<= 366 days) to prevent unbounded generate_series'
);
select todo_end();

-- Restore Rider B to active before directory_search checks
select pg_temp.reset_role_and_jwt();
update public.riders set status = 'active' where id = 'pgtap-rider-b';

-- 5) directory_search omits email/phone (2 assertions) & escapes LIKE wildcards (1 TODO assertion)
select pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
select ok(
  not exists (
    select 1
    from jsonb_array_elements(public.directory_search('pgtap_rider_b')) as el
    where el ? 'email' or el ? 'phone'
  ),
  'directory_search DTO never contains email or phone keys'
);
select is(
  jsonb_array_length(public.directory_search('pgtap_rider_b')),
  1,
  'directory_search finds matching other rider by username'
);

-- KNOWN DEFECT (20261210154000_gifts_support.sql:194-197, fixed by corrective migration in Task 4, needs Olly):
-- `directory_search` interpolates raw `v_q` into `LIKE '%' || v_q || '%'` without escaping `%` or `_`.
select todo_start('KNOWN DEFECT: directory_search (20261210154000_gifts_support.sql:194-197) does not escape LIKE wildcards; fixed in Task 4');
select is(
  jsonb_array_length(public.directory_search('%%')),
  0,
  'directory_search escapes SQL LIKE wildcards so %% does not dump arbitrary riders'
);
select todo_end();

-- 6) KNOWN DEFECT: driver_apply leaks pending applicant PII to anon (1 assertion)
-- (20261210153000_scans.sql:207-213 returns full `to_jsonb(v_app)` including `full_name` and `driver_id`
--  when an anonymous caller submits an existing pending phone; fixed in Task 4, needs Olly.)
select pg_temp.reset_role_and_jwt();
insert into public.driver_applications (id, full_name, phone, driver_id, status)
values ('pgtap-app-pii', 'Secret Applicant Name', '+2348099900077', 'DRV-PGTAP-PII', 'pending');

create or replace function pg_temp.driver_apply_leaks_name(p_phone text, p_secret_name text)
returns boolean language plpgsql as $$
declare
  v_res jsonb;
begin
  v_res := public.driver_apply('Probe Attacker', p_phone, 'DRV-PROBE');
  return coalesce(v_res ->> 'full_name', '') = p_secret_name;
exception when raise_exception then
  -- Raising CONFLICT without echoing applicant PII is compliant.
  return false;
end;
$$;

select todo_start('KNOWN DEFECT: driver_apply (20261210153000_scans.sql:207-213) returns full pending applicant PII to anon; fixed in Task 4');
select pg_temp.impersonate_anon();
select is(
  pg_temp.driver_apply_leaks_name('+2348099900077', 'Secret Applicant Name'),
  false,
  'driver_apply must not return existing pending applicant full_name to anonymous callers'
);
select todo_end();

select pg_temp.reset_role_and_jwt();
select * from finish();
rollback;
