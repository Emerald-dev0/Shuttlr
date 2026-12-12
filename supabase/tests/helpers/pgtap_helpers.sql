-- STATUS: AUTHORED, UNEXECUTED. Written without database access. Syntax and fixture assumptions are unverified; first execution may need fixes.
--
-- Shared transaction-scoped pgTAP helpers (defined in `pg_temp`, so every
-- function and fixture is automatically discarded on `rollback;`).
-- Included by each `supabase/tests/database/*.test.sql` via `\ir ../helpers/pgtap_helpers.sql`.
--
-- Requires the `pgtap` extension to be installed on the target database
-- (typically in `extensions` or `public` on Supabase Postgres).
create extension if not exists pgtap;

-- ---------------------------------------------------------------------------
-- Deterministic throwaway UUIDs (all prefixed / isolated from seed data)
-- ---------------------------------------------------------------------------
-- Rider A:       11111111-1111-4111-8111-111111111111  (id: pgtap-rider-a)
-- Rider B:       22222222-2222-4222-8222-222222222222  (id: pgtap-rider-b)
-- Driver A:      33333333-3333-4333-8333-333333333333  (id: pgtap-driver-a, approved, active)
-- Driver Frozen: 44444444-4444-4444-8444-444444444444  (id: pgtap-driver-frozen, approved, frozen)
-- Admin A:       55555555-5555-4555-8555-555555555555  (id: pgtap-admin-a)

-- ---------------------------------------------------------------------------
-- Role & JWT impersonation helpers.
-- Identity helpers in 20261210143000_initial_schema.sql:440-471 resolve
-- `auth.uid()`, which reads `request.jwt.claim.sub` / `request.jwt.claims`.
-- ---------------------------------------------------------------------------
create or replace function pg_temp.impersonate_anon()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'anon', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
end;
$$;

create or replace function pg_temp.impersonate_authenticated(p_auth_id uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_auth_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_auth_id::text, 'role', 'authenticated')::text,
    true
  );
  execute 'set local role authenticated';
end;
$$;

create or replace function pg_temp.impersonate_service_role()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  execute 'set local role service_role';
end;
$$;

create or replace function pg_temp.reset_role_and_jwt()
returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Fixture seeding inside the active test transaction.
-- Passes `role: 'fixture-skip'` in `auth.users.raw_user_meta_data` so the
-- `on_auth_user_created` trigger (20261210144000_auth.sql:13-55) does not
-- auto-create random rider rows; deterministic `pgtap-*` rows are inserted
-- explicitly right below.
--
-- UNVERIFIED ASSUMPTION: `auth.users` column set below reflects standard
-- Supabase GoTrue Postgres 17 schema. Verify on first live execution.
-- ---------------------------------------------------------------------------
create or replace function pg_temp.seed_fixtures()
returns void language plpgsql as $$
declare
  v_rider_a_auth uuid := '11111111-1111-4111-8111-111111111111';
  v_rider_b_auth uuid := '22222222-2222-4222-8222-222222222222';
  v_driver_a_auth uuid := '33333333-3333-4333-8333-333333333333';
  v_driver_f_auth uuid := '44444444-4444-4444-8444-444444444444';
  v_admin_a_auth uuid := '55555555-5555-4555-8555-555555555555';
begin
  perform pg_temp.reset_role_and_jwt();

  -- Auth users
  insert into auth.users (
    id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at
  ) values
    (v_rider_a_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'pgtap-rider-a@test.shuttlr.local', '{"role":"fixture-skip"}'::jsonb, now(), now()),
    (v_rider_b_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'pgtap-rider-b@test.shuttlr.local', '{"role":"fixture-skip"}'::jsonb, now(), now()),
    (v_driver_a_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'pgtap-driver-a@test.shuttlr.local', '{"role":"driver"}'::jsonb, now(), now()),
    (v_driver_f_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'pgtap-driver-frozen@test.shuttlr.local', '{"role":"driver"}'::jsonb, now(), now()),
    (v_admin_a_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'pgtap-admin-a@test.shuttlr.local', '{"role":"admin"}'::jsonb, now(), now())
  on conflict (id) do nothing;

  -- Reference route, fare_config, fare_rules
  insert into public.routes (id, label, from_stop, to_stop, direction, fare, status, stops)
  values
    ('pgtap-route-active', 'Main Gate → Campus Core (pgTAP)', 'Main Gate', 'Campus Core',
     'outbound', 100, 'active', '["Main Gate","Campus Core"]'::jsonb),
    ('pgtap-route-draft', 'Draft Route (pgTAP)', 'Library', 'Hostel',
     'inbound', 150, 'draft', '["Library","Hostel"]'::jsonb)
  on conflict (id) do nothing;

  insert into public.fare_config (id, base_ticket, bundles, changed_by)
  values (
    1, 100,
    '[{"qty":1,"label":"1 ticket"},{"qty":5,"label":"5 tickets"},{"qty":10,"label":"10 tickets"}]'::jsonb,
    'pgtap-seed'
  )
  on conflict (id) do nothing;

  insert into public.fare_rules (id, name, scope, amount, status)
  values
    ('pgtap-rule-active', 'Active rule', 'Campus', 100, 'active'),
    ('pgtap-rule-draft', 'Draft rule', 'Campus', 120, 'draft')
  on conflict (id) do nothing;

  -- Riders & wallets
  insert into public.riders (id, auth_id, full_name, username, email, phone, handle, status)
  values
    ('pgtap-rider-a', v_rider_a_auth, 'PgTap Rider A', 'pgtap_rider_a',
     'pgtap-rider-a@test.shuttlr.local', '+2348099900001', '@pgtap_rider_a', 'active'),
    ('pgtap-rider-b', v_rider_b_auth, 'PgTap Rider B', 'pgtap_rider_b',
     'pgtap-rider-b@test.shuttlr.local', '+2348099900002', '@pgtap_rider_b', 'active')
  on conflict (id) do nothing;

  insert into public.wallets (rider_id, balance, tickets)
  values
    ('pgtap-rider-a', 2000, 5),
    ('pgtap-rider-b', 1000, 3)
  on conflict (rider_id) do nothing;

  -- Drivers & buses
  insert into public.drivers (id, auth_id, full_name, phone, driver_id, verification, status)
  values
    ('pgtap-driver-a', v_driver_a_auth, 'PgTap Driver A', '+2348099900011',
     'DRV-PGTAP-1', 'approved', 'active'),
    ('pgtap-driver-frozen', v_driver_f_auth, 'PgTap Driver Frozen', '+2348099900012',
     'DRV-PGTAP-2', 'approved', 'frozen')
  on conflict (id) do nothing;

  insert into public.buses (id, label, capacity, route_id, driver_id, shift, status)
  values
    ('pgtap-bus-1', 'PGTAP-BUS-1', 32, 'pgtap-route-active', 'pgtap-driver-a', '07:00–14:00', 'assigned'),
    ('pgtap-bus-2', 'PGTAP-BUS-2', 24, 'pgtap-route-active', null, '14:00–20:00', 'available')
  on conflict (id) do nothing;

  update public.drivers set bus_id = 'pgtap-bus-1' where id = 'pgtap-driver-a';

  -- Admin
  insert into public.admins (id, auth_id, full_name, email, title)
  values
    ('pgtap-admin-a', v_admin_a_auth, 'PgTap Admin A', 'pgtap-admin-a@test.shuttlr.local', 'Ops Lead')
  on conflict (id) do nothing;

  -- Signing key fixture (public JWK only — synthetic placeholder, no private scalar `d`)
  insert into public.signing_keys (kid, public_key_jwk, status)
  values (
    'pgtap-key-1',
    '{"kty":"EC","crv":"P-256","x":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","y":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"}'::jsonb,
    'active'
  )
  on conflict (kid) do nothing;
end;
$$;

-- Helper to construct a valid v2 credential JSONB payload matching issue_ticket_signed checks
create or replace function pg_temp.make_ticket_payload(
  p_tid text,
  p_rider_id text,
  p_scope text default 'online',
  p_pax int default 1,
  p_ttl_ms bigint default 90000
)
returns jsonb language sql volatile as $$
  select jsonb_build_object(
    'version', 2,
    'kid', 'pgtap-key-1',
    'tid', p_tid,
    'sub', p_rider_id,
    'rid', 'pgtap-route-active',
    'from', 'Main Gate',
    'to', 'Campus Core',
    'pax', p_pax,
    'scope', p_scope,
    'iat', (extract(epoch from now()) * 1000)::bigint,
    'exp', (extract(epoch from now()) * 1000)::bigint + p_ttl_ms,
    'nonce', 'pgtapnonce123456'
  );
$$;
