-- STATUS: AUTHORED, UNEXECUTED. Written without database access. Syntax and fixture assumptions are unverified; first execution may need fixes.
--
-- pgTAP Suite 8: Catalog Fare Atomicity & Idempotency Key Semantics
-- (BACKEND_PLAN §7.5, §8.2; 20261210151000_catalog.sql, 20261210143000_initial_schema.sql:428-435).
-- Total plan: 5 assertions.

begin;
\ir ../helpers/pgtap_helpers.sql

select plan(5);

select pg_temp.seed_fixtures();

-- 1) admin_publish_fare_rule atomically updates fare_config.base_ticket for 'Base ticket' only (4 assertions)
insert into public.fare_rules (id, name, scope, amount, status)
values
  ('pgtap-fare-base-new', 'Base ticket', 'Campus shuttle', 150, 'draft'),
  ('pgtap-fare-other', 'Evening surcharge', 'Campus shuttle', 200, 'draft');

select pg_temp.impersonate_authenticated('55555555-5555-4555-8555-555555555555');
select is(
  (public.admin_publish_fare_rule('pgtap-fare-other')).status,
  'active',
  'admin_publish_fare_rule activates a non-base fare rule'
);

select pg_temp.reset_role_and_jwt();
select is(
  (select base_ticket from public.fare_config where id = 1),
  100,
  'publishing a non-base rule leaves fare_config.base_ticket unchanged'
);

select pg_temp.impersonate_authenticated('55555555-5555-4555-8555-555555555555');
select is(
  (public.admin_publish_fare_rule('pgtap-fare-base-new')).status,
  'active',
  'admin_publish_fare_rule activates Base ticket rule'
);

select pg_temp.reset_role_and_jwt();
select is(
  (select base_ticket from public.fare_config where id = 1),
  150,
  'publishing Base ticket rule updates fare_config.base_ticket atomically in the same transaction'
);

-- 2) KNOWN DEFECT: idempotency_keys PK is (user_id, key) instead of (user_id, operation, key) (1 assertion)
-- (20261210143000_initial_schema.sql:428-435; 20261210154000_gifts_support.sql:147 uses ON CONFLICT (user_id, key) DO NOTHING,
--  so reusing the same client key across two different operations silently drops the second operation's stored response;
--  fixed by corrective migration in Task 4, needs Olly.)
select todo_start('KNOWN DEFECT: idempotency_keys PK (20261210143000_initial_schema.sql:434) omits operation column; fixed in Task 4');
select pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
select public.purchase_bundle(1, 'pgtap-shared-key');
select public.send_gift('pgtap-rider-b', 1, 'pgtap-shared-key');

select pg_temp.reset_role_and_jwt();
select is(
  (select count(*)::int from public.idempotency_keys where user_id = 'pgtap-rider-a' and key = 'pgtap-shared-key'),
  2,
  'idempotency_keys stores separate entries per (user_id, operation, key) when two operations share a key'
);
select todo_end();

select * from finish();
rollback;
