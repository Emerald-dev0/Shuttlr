-- STATUS: AUTHORED, UNEXECUTED. Written without database access. Syntax and fixture assumptions are unverified; first execution may need fixes.
--
-- pgTAP Suite 1: Row Level Security Matrix across all 30 tables in `public`
-- (BACKEND_PLAN §4, §13, §14, §18 #7).
-- Covers:
--   1) RLS enabled on all 30 public tables (30 assertions)
--   2) Data-driven 30 tables x 4 actors SELECT matrix (120 assertions)
--   3) Data-driven write-denial & owner-write matrix (24 assertions)
--   4) Cross-user isolation, driver PII protection, and 2 KNOWN DEFECT TODO pins (12 assertions)
-- Total plan: 186 assertions.

begin;
\ir ../helpers/pgtap_helpers.sql

select plan(186);

select pg_temp.seed_fixtures();

-- Seed 1+ fixture rows in the remaining tables so SELECT visibility probes are non-vacuous
insert into public.otp_challenges (id, identifier, channel, purpose, code_hash, expires_at)
values ('pgtap-otp-1', 'pgtap-rider-a@test.shuttlr.local', 'email', 'verify', 'hash', now() + interval '5 minutes');

insert into public.driver_applications (id, full_name, phone, driver_id, status)
values ('pgtap-app-1', 'PgTap Applicant', '+2348099900099', 'DRV-PGTAP-APP', 'pending');

insert into public.payments (id, rider_id, amount, status, internal_ref, gateway_reference)
values
  ('pgtap-pay-a', 'pgtap-rider-a', 500, 'pending', 'TOP-99001', 'gw-pgtap-a'),
  ('pgtap-pay-b', 'pgtap-rider-b', 500, 'pending', 'TOP-99002', 'gw-pgtap-b');

insert into public.wallet_transactions (id, rider_id, kind, status, title, amount, balance_after, ref)
values
  ('pgtap-tx-a', 'pgtap-rider-a', 'topup', 'completed', 'Top-up A', 500, 2000, 'TOP-99001'),
  ('pgtap-tx-b', 'pgtap-rider-b', 'topup', 'completed', 'Top-up B', 500, 1000, 'TOP-99002');

insert into public.webhook_events (provider, gateway_reference, payload)
values ('novac', 'gw-pgtap-wh', '{"status":"completed"}'::jsonb);

insert into public.dev_novac_settlements (gateway_reference, outcome)
values ('gw-pgtap-dev', 'success');

insert into public.ticket_credits (id, rider_id, qty, reason, ref)
values
  ('pgtap-tc-a', 'pgtap-rider-a', 5, 'bundle-purchase', 'TCK-99001'),
  ('pgtap-tc-b', 'pgtap-rider-b', 3, 'bundle-purchase', 'TCK-99002');

insert into public.tickets (
  id, rider_id, route_id, route_label, from_stop, to_stop,
  fare_each, amount, passengers, state, source,
  credential_payload, signature, kid, expires_at
) values
  ('pgtap-tkt-a', 'pgtap-rider-a', 'pgtap-route-active', 'Main Gate → Campus Core (pgTAP)',
   'Main Gate', 'Campus Core', 100, 100, 1, 'active', 'ride',
   pg_temp.make_ticket_payload('pgtap-tkt-a', 'pgtap-rider-a'), 'sig-a', 'pgtap-key-1',
   now() + interval '5 minutes'),
  ('pgtap-tkt-b', 'pgtap-rider-b', 'pgtap-route-active', 'Main Gate → Campus Core (pgTAP)',
   'Main Gate', 'Campus Core', 100, 100, 1, 'active', 'ride',
   pg_temp.make_ticket_payload('pgtap-tkt-b', 'pgtap-rider-b'), 'sig-b', 'pgtap-key-1',
   now() + interval '5 minutes');

insert into public.gifts (id, from_id, to_id, from_name, to_name, to_handle, qty, unit_fare, ref)
values ('pgtap-gift-1', 'pgtap-rider-a', 'pgtap-rider-b', 'PgTap Rider A', 'PgTap Rider B', '@pgtap_rider_b', 1, 100, 'GFT-99001');

insert into public.rides (
  id, route_id, route_label, rider_id, rider_name, passengers, fare_each, amount,
  driver_id, driver_name, bus_id, bus_label, ticket_id, at, receipt_ref, verification
) values (
  'pgtap-ride-1', 'pgtap-route-active', 'Main Gate → Campus Core (pgTAP)',
  'pgtap-rider-a', 'PgTap Rider A', 1, 100, 100,
  'pgtap-driver-a', 'PgTap Driver A', 'pgtap-bus-1', 'PGTAP-BUS-1',
  'pgtap-tkt-a', now(), 'SCR-99001', 'online'
);

insert into public.scans (id, driver_id, ticket_id, result, passengers, offline)
values ('pgtap-scan-1', 'pgtap-driver-a', 'pgtap-tkt-a', 'verified', 1, false);

insert into public.notifications (id, user_id, category, title, body)
values
  ('pgtap-ntf-a', 'pgtap-rider-a', 'wallet', 'Title A', 'Body A'),
  ('pgtap-ntf-b', 'pgtap-rider-b', 'wallet', 'Title B', 'Body B'),
  ('pgtap-ntf-d', 'pgtap-driver-a', 'driver', 'Title D', 'Body D');

insert into public.notification_preferences (user_id, push_enabled)
values ('pgtap-rider-a', false), ('pgtap-driver-a', false);

insert into public.push_subscriptions (id, user_id, endpoint, keys)
values
  ('pgtap-psub-a', 'pgtap-rider-a', 'https://push.test/pgtap-a', '{"p256dh":"a","auth":"b"}'::jsonb),
  ('pgtap-psub-d', 'pgtap-driver-a', 'https://push.test/pgtap-d', '{"p256dh":"c","auth":"d"}'::jsonb);

insert into public.push_outbox (id, notification_id, user_id, status)
values ('pgtap-pout-1', 'pgtap-ntf-a', 'pgtap-rider-a', 'pending');

insert into public.support_requests (id, user_id, topic, subject, message, ref)
values
  ('pgtap-sup-a', 'pgtap-rider-a', 'other', 'Subj A', 'Msg A', 'SUP-99001'),
  ('pgtap-sup-b', 'pgtap-rider-b', 'other', 'Subj B', 'Msg B', 'SUP-99002');

insert into public.flagged_tickets (id, ticket_ref, ticket_id, issue, bus, driver)
values ('pgtap-flag-1', 'SH-PGTAP1', 'pgtap-tkt-a', 'already-used', 'PGTAP-BUS-1', 'PgTap');

insert into public.admin_actions (id, admin_id, action, target)
values ('pgtap-act-1', 'pgtap-admin-a', 'test_action', 'pgtap-target');

insert into public.idempotency_keys (user_id, key, operation, response)
values ('pgtap-rider-a', 'pgtap-idem-1', 'purchase_bundle', '{}'::jsonb);

insert into public.password_reset_grants (id, identifier, token_hash, expires_at)
values ('pgtap-grant-1', 'pgtap-rider-a@test.shuttlr.local', 'hash', now() + interval '10 minutes');

insert into public.api_rate_hits (user_id) values ('pgtap-rider-a');

-- ---------------------------------------------------------------------------
-- 1) RLS enabled on all 30 tables in public (30 assertions)
-- ---------------------------------------------------------------------------
select ok(
  coalesce((
    select c.relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = t.tbl
  ), false),
  'RLS is enabled on public.' || t.tbl
)
from (values
  ('riders'), ('drivers'), ('admins'), ('otp_challenges'), ('routes'),
  ('fare_config'), ('fare_rules'), ('buses'), ('driver_applications'), ('wallets'),
  ('payments'), ('wallet_transactions'), ('webhook_events'), ('dev_novac_settlements'),
  ('ticket_credits'), ('tickets'), ('gifts'), ('rides'), ('scans'), ('signing_keys'),
  ('notifications'), ('notification_preferences'), ('push_subscriptions'), ('push_outbox'),
  ('support_requests'), ('flagged_tickets'), ('admin_actions'), ('idempotency_keys'),
  ('password_reset_grants'), ('api_rate_hits')
) as t(tbl);

-- ---------------------------------------------------------------------------
-- 2) Data-driven SELECT matrix: 30 tables x 4 actors (120 assertions)
-- ---------------------------------------------------------------------------
create or replace function pg_temp.probe_select_visible(p_table text, p_actor text)
returns boolean language plpgsql as $$
declare
  v_cnt bigint := 0;
begin
  if p_actor = 'anon' then
    perform pg_temp.impersonate_anon();
  elsif p_actor = 'rider' then
    perform pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
  elsif p_actor = 'driver' then
    perform pg_temp.impersonate_authenticated('33333333-3333-4333-8333-333333333333');
  elsif p_actor = 'admin' then
    perform pg_temp.impersonate_authenticated('55555555-5555-4555-8555-555555555555');
  end if;

  begin
    execute format('select count(*) from public.%I', p_table) into v_cnt;
  exception when insufficient_privilege then
    v_cnt := 0;
  end;

  perform pg_temp.reset_role_and_jwt();
  return v_cnt > 0;
end;
$$;

select ok(
  pg_temp.probe_select_visible(m.tbl, m.actor) = m.expect_visible,
  format('SELECT on public.%s as %s expected visible=%s', m.tbl, m.actor, m.expect_visible)
)
from (values
  -- Public catalog
  ('routes', 'anon', true), ('routes', 'rider', true), ('routes', 'driver', true), ('routes', 'admin', true),
  ('fare_config', 'anon', true), ('fare_config', 'rider', true), ('fare_config', 'driver', true), ('fare_config', 'admin', true),
  ('fare_rules', 'anon', true), ('fare_rules', 'rider', true), ('fare_rules', 'driver', true), ('fare_rules', 'admin', true),
  ('buses', 'anon', false), ('buses', 'rider', true), ('buses', 'driver', true), ('buses', 'admin', true),
  ('signing_keys', 'anon', true), ('signing_keys', 'rider', true), ('signing_keys', 'driver', true), ('signing_keys', 'admin', true),
  -- Profiles
  ('riders', 'anon', false), ('riders', 'rider', true), ('riders', 'driver', false), ('riders', 'admin', true),
  ('drivers', 'anon', false), ('drivers', 'rider', false), ('drivers', 'driver', true), ('drivers', 'admin', true),
  ('admins', 'anon', false), ('admins', 'rider', false), ('admins', 'driver', false), ('admins', 'admin', true),
  -- Rider-owned
  ('wallets', 'anon', false), ('wallets', 'rider', true), ('wallets', 'driver', false), ('wallets', 'admin', true),
  ('payments', 'anon', false), ('payments', 'rider', true), ('payments', 'driver', false), ('payments', 'admin', true),
  ('wallet_transactions', 'anon', false), ('wallet_transactions', 'rider', true), ('wallet_transactions', 'driver', false), ('wallet_transactions', 'admin', true),
  ('tickets', 'anon', false), ('tickets', 'rider', true), ('tickets', 'driver', false), ('tickets', 'admin', true),
  ('ticket_credits', 'anon', false), ('ticket_credits', 'rider', true), ('ticket_credits', 'driver', false), ('ticket_credits', 'admin', true),
  ('gifts', 'anon', false), ('gifts', 'rider', true), ('gifts', 'driver', false), ('gifts', 'admin', true),
  ('support_requests', 'anon', false), ('support_requests', 'rider', true), ('support_requests', 'driver', false), ('support_requests', 'admin', true),
  -- Rides & scans
  ('rides', 'anon', false), ('rides', 'rider', true), ('rides', 'driver', true), ('rides', 'admin', true),
  ('scans', 'anon', false), ('scans', 'rider', false), ('scans', 'driver', true), ('scans', 'admin', true),
  -- Notifications & push
  ('notifications', 'anon', false), ('notifications', 'rider', true), ('notifications', 'driver', true), ('notifications', 'admin', true),
  ('notification_preferences', 'anon', false), ('notification_preferences', 'rider', true), ('notification_preferences', 'driver', true), ('notification_preferences', 'admin', true),
  ('push_subscriptions', 'anon', false), ('push_subscriptions', 'rider', true), ('push_subscriptions', 'driver', true), ('push_subscriptions', 'admin', false),
  -- Admin-only reads
  ('driver_applications', 'anon', false), ('driver_applications', 'rider', false), ('driver_applications', 'driver', false), ('driver_applications', 'admin', true),
  ('flagged_tickets', 'anon', false), ('flagged_tickets', 'rider', false), ('flagged_tickets', 'driver', false), ('flagged_tickets', 'admin', true),
  ('admin_actions', 'anon', false), ('admin_actions', 'rider', false), ('admin_actions', 'driver', false), ('admin_actions', 'admin', true),
  -- Internal / service-role-only (zero client policies)
  ('otp_challenges', 'anon', false), ('otp_challenges', 'rider', false), ('otp_challenges', 'driver', false), ('otp_challenges', 'admin', false),
  ('webhook_events', 'anon', false), ('webhook_events', 'rider', false), ('webhook_events', 'driver', false), ('webhook_events', 'admin', false),
  ('dev_novac_settlements', 'anon', false), ('dev_novac_settlements', 'rider', false), ('dev_novac_settlements', 'driver', false), ('dev_novac_settlements', 'admin', false),
  ('push_outbox', 'anon', false), ('push_outbox', 'rider', false), ('push_outbox', 'driver', false), ('push_outbox', 'admin', false),
  ('idempotency_keys', 'anon', false), ('idempotency_keys', 'rider', false), ('idempotency_keys', 'driver', false), ('idempotency_keys', 'admin', false),
  ('password_reset_grants', 'anon', false), ('password_reset_grants', 'rider', false), ('password_reset_grants', 'driver', false), ('password_reset_grants', 'admin', false),
  ('api_rate_hits', 'anon', false), ('api_rate_hits', 'rider', false), ('api_rate_hits', 'driver', false), ('api_rate_hits', 'admin', false)
) as m(tbl, actor, expect_visible);

-- ---------------------------------------------------------------------------
-- 3) Data-driven write-denial & owner-write checks (24 assertions)
--    In Postgres RLS: denied INSERT raises 42501; denied UPDATE/DELETE either
--    raises 42501 or affects 0 rows.
-- ---------------------------------------------------------------------------
create or replace function pg_temp.probe_write_allowed(p_actor text, p_sql text)
returns boolean language plpgsql as $$
declare
  v_rows int := 0;
begin
  if p_actor = 'anon' then
    perform pg_temp.impersonate_anon();
  elsif p_actor = 'rider' then
    perform pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
  elsif p_actor = 'driver' then
    perform pg_temp.impersonate_authenticated('33333333-3333-4333-8333-333333333333');
  elsif p_actor = 'admin' then
    perform pg_temp.impersonate_authenticated('55555555-5555-4555-8555-555555555555');
  end if;

  begin
    execute p_sql;
    get diagnostics v_rows = row_count;
    perform pg_temp.reset_role_and_jwt();
    return v_rows > 0;
  exception when insufficient_privilege then
    perform pg_temp.reset_role_and_jwt();
    return false;
  end;
end;
$$;

select ok(
  pg_temp.probe_write_allowed(w.actor, w.stmt) = w.expect_allowed,
  w.label
)
from (values
  ('anon',   $$insert into public.routes (id, label, from_stop, to_stop, direction, fare) values ('pgtap-x','x','a','b','outbound',100)$$, false, 'anon cannot INSERT public.routes'),
  ('anon',   $$insert into public.wallets (rider_id, balance, tickets) values ('pgtap-x', 999, 9)$$, false, 'anon cannot INSERT public.wallets'),
  ('anon',   $$update public.fare_config set base_ticket = 1 where id = 1$$, false, 'anon cannot UPDATE public.fare_config'),
  ('anon',   $$delete from public.signing_keys where kid = 'pgtap-key-1'$$, false, 'anon cannot DELETE public.signing_keys'),
  ('rider',  $$update public.wallets set balance = 999999 where rider_id = 'pgtap-rider-a'$$, false, 'rider cannot directly UPDATE own public.wallets'),
  ('rider',  $$insert into public.payments (id, rider_id, amount, status, internal_ref) values ('pgtap-p-bad','pgtap-rider-a',100,'completed','TOP-BAD1')$$, false, 'rider cannot directly INSERT public.payments'),
  ('rider',  $$insert into public.wallet_transactions (rider_id, kind, title, amount) values ('pgtap-rider-a','topup','fake',1000)$$, false, 'rider cannot directly INSERT public.wallet_transactions'),
  ('rider',  $$update public.tickets set state = 'active' where id = 'pgtap-tkt-a'$$, false, 'rider cannot directly UPDATE public.tickets'),
  ('rider',  $$delete from public.tickets where id = 'pgtap-tkt-a'$$, false, 'rider cannot directly DELETE public.tickets'),
  ('rider',  $$insert into public.admin_actions (admin_id, action, target) values ('pgtap-rider-a','fake','x')$$, false, 'rider cannot directly INSERT public.admin_actions'),
  ('rider',  $$insert into public.notifications (id, user_id, category, title, body) values ('pgtap-ntf-bad','pgtap-rider-a','system','x','y')$$, false, 'rider cannot directly INSERT public.notifications'),
  ('rider',  $$delete from public.notifications where id = 'pgtap-ntf-a'$$, false, 'rider cannot directly DELETE public.notifications'),
  ('rider',  $$update public.notifications set read = true where id = 'pgtap-ntf-a'$$, true, 'rider can UPDATE read=true on own public.notifications'),
  ('rider',  $$update public.notifications set read = true where id = 'pgtap-ntf-b'$$, false, 'rider cannot UPDATE another rider public.notifications'),
  ('rider',  $$update public.notification_preferences set push_enabled = true where user_id = 'pgtap-rider-a'$$, true, 'rider can UPDATE own public.notification_preferences'),
  ('rider',  $$update public.notification_preferences set push_enabled = true where user_id = 'pgtap-driver-a'$$, false, 'rider cannot UPDATE another user public.notification_preferences'),
  ('rider',  $$delete from public.push_subscriptions where id = 'pgtap-psub-a'$$, true, 'rider can DELETE own public.push_subscriptions'),
  ('rider',  $$delete from public.push_subscriptions where id = 'pgtap-psub-d'$$, false, 'rider cannot DELETE another user public.push_subscriptions'),
  ('driver', $$insert into public.rides (route_id, route_label, rider_id, rider_name, passengers, fare_each, amount, driver_id, driver_name, ticket_id, at, receipt_ref, verification) values ('pgtap-route-active','r','pgtap-rider-a','a',1,100,100,'pgtap-driver-a','d','pgtap-tkt-a',now(),'SCR-BAD1','online')$$, false, 'driver cannot directly INSERT public.rides'),
  ('driver', $$insert into public.scans (driver_id, ticket_id, result) values ('pgtap-driver-a','pgtap-tkt-a','verified')$$, false, 'driver cannot directly INSERT public.scans'),
  ('driver', $$update public.drivers set verification = 'approved', status = 'active' where id = 'pgtap-driver-a'$$, false, 'driver cannot directly UPDATE own public.drivers'),
  ('admin',  $$update public.wallets set balance = 999999 where rider_id = 'pgtap-rider-a'$$, false, 'admin cannot directly UPDATE public.wallets bypassing RPCs'),
  ('admin',  $$update public.routes set status = 'draft' where id = 'pgtap-route-active'$$, false, 'admin cannot directly UPDATE public.routes bypassing RPCs'),
  ('admin',  $$delete from public.admin_actions where id = 'pgtap-act-1'$$, false, 'admin cannot DELETE append-only public.admin_actions')
) as w(actor, stmt, expect_allowed, label);

-- ---------------------------------------------------------------------------
-- 4) Cross-user isolation, driver PII protection & KNOWN DEFECT TODO pins (12 assertions)
-- ---------------------------------------------------------------------------
select pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');

select is((select count(*)::int from public.routes where id = 'pgtap-route-draft'), 0, 'rider A cannot see draft routes');
select is((select count(*)::int from public.riders where id = 'pgtap-rider-b'), 0, 'rider A cannot read rider B profile');
select is((select count(*)::int from public.wallets where rider_id = 'pgtap-rider-b'), 0, 'rider A cannot read rider B wallet');
select is((select count(*)::int from public.payments where id = 'pgtap-pay-b'), 0, 'rider A cannot read rider B payments');
select is((select count(*)::int from public.wallet_transactions where id = 'pgtap-tx-b'), 0, 'rider A cannot read rider B ledger');
select is((select count(*)::int from public.tickets where id = 'pgtap-tkt-b'), 0, 'rider A cannot read rider B tickets');
select is((select count(*)::int from public.notifications where id = 'pgtap-ntf-b'), 0, 'rider A cannot read rider B notifications');
select is((select count(*)::int from public.support_requests where id = 'pgtap-sup-b'), 0, 'rider A cannot read rider B support requests');
select is((select count(*)::int from public.drivers), 0, 'rider A cannot read driver PII table');

select pg_temp.impersonate_authenticated('33333333-3333-4333-8333-333333333333');
select is((select count(*)::int from public.wallets), 0, 'driver A cannot read any rider wallets');

-- KNOWN DEFECT (20261210143000_initial_schema.sql:526-527, fixed by corrective migration in Task 4, needs Olly):
-- Policy `buses_read` allows `SELECT TO authenticated USING (true)` on all columns of `public.buses`,
-- exposing `driver_id` and `shift` to every authenticated rider.
select todo_start('KNOWN DEFECT: buses_read (20261210143000_initial_schema.sql:526-527) exposes driver_id and shift to riders; fixed in Task 4');
select pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
select is(
  (select count(*)::int from public.buses where id = 'pgtap-bus-1' and (driver_id is not null or shift is not null)),
  0,
  'rider A must not read driver_id or shift from public.buses'
);
select todo_end();

-- KNOWN DEFECT (20261210143000_initial_schema.sql:583-586, fixed by corrective migration in Task 4, needs Olly):
-- Policy `notifications_update_own` allows authenticated owners to UPDATE any column (`title`, `body`, `url`),
-- not only the `read` column.
select todo_start('KNOWN DEFECT: notifications_update_own (20261210143000_initial_schema.sql:583-586) permits mutating non-read columns; fixed in Task 4');
select pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
select throws_ok(
  $$update public.notifications set title = 'Spoofed title' where id = 'pgtap-ntf-a'$$,
  null,
  'rider must not be able to mutate title/body/url on public.notifications'
);
select todo_end();

select pg_temp.reset_role_and_jwt();
select * from finish();
rollback;
