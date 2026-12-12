-- STATUS: AUTHORED, UNEXECUTED. Written without database access. Syntax and fixture assumptions are unverified; first execution may need fixes.
--
-- pgTAP Suite 2: RPC Grants & SECURITY DEFINER Hygiene
-- (BACKEND_PLAN §7.1, §13, §14).
-- Covers:
--   1) All 7 service-role-only RPCs: denied to anon & authenticated, granted to service_role (21 assertions)
--   2) Every SECURITY DEFINER function in `public` has `search_path` pinned in `proconfig` (1 assertion)
--   3) KNOWN DEFECT TODO pins: `public.notify()` publicly executable; `create_payment_intent` directly callable by authenticated (3 assertions)
-- Total plan: 25 assertions.

begin;
\ir ../helpers/pgtap_helpers.sql

select plan(25);

-- ---------------------------------------------------------------------------
-- 1) Service-role-only RPCs (7 functions x 3 role checks = 21 assertions)
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', f.sig, 'EXECUTE'),
  'anon cannot EXECUTE service-role RPC ' || f.sig
)
from (values
  ('public.settle_payment(text, text, text)'),
  ('public.issue_ticket_signed(text, text, jsonb, text, text, text)'),
  ('public.attach_credential(text, text, jsonb, text, text)'),
  ('public.redeem_ticket(text, text, timestamptz, boolean, text, int)'),
  ('public.otp_create_challenge(text, text, text)'),
  ('public.consume_reset_grant(text)'),
  ('public.admin_week_series()')
) as f(sig);

select ok(
  not has_function_privilege('authenticated', f.sig, 'EXECUTE'),
  'authenticated cannot EXECUTE service-role RPC ' || f.sig
)
from (values
  ('public.settle_payment(text, text, text)'),
  ('public.issue_ticket_signed(text, text, jsonb, text, text, text)'),
  ('public.attach_credential(text, text, jsonb, text, text)'),
  ('public.redeem_ticket(text, text, timestamptz, boolean, text, int)'),
  ('public.otp_create_challenge(text, text, text)'),
  ('public.consume_reset_grant(text)'),
  ('public.admin_week_series()')
) as f(sig);

select ok(
  has_function_privilege('service_role', f.sig, 'EXECUTE'),
  'service_role can EXECUTE service-role RPC ' || f.sig
)
from (values
  ('public.settle_payment(text, text, text)'),
  ('public.issue_ticket_signed(text, text, jsonb, text, text, text)'),
  ('public.attach_credential(text, text, jsonb, text, text)'),
  ('public.redeem_ticket(text, text, timestamptz, boolean, text, int)'),
  ('public.otp_create_challenge(text, text, text)'),
  ('public.consume_reset_grant(text)'),
  ('public.admin_week_series()')
) as f(sig);

-- ---------------------------------------------------------------------------
-- 2) Every SECURITY DEFINER function in public has search_path pinned (1 assertion)
-- ---------------------------------------------------------------------------
select is(
  (
    select count(*)::int
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef = true
      and not exists (
        select 1
        from unnest(coalesce(p.proconfig, '{}')) as cfg
        where cfg like 'search_path=%'
      )
  ),
  0,
  'all SECURITY DEFINER functions in public pin search_path in proconfig'
);

-- ---------------------------------------------------------------------------
-- 3) KNOWN DEFECT TODO pins (3 assertions)
-- ---------------------------------------------------------------------------
-- KNOWN DEFECT (20261210143000_initial_schema.sql:47-75, fixed by corrective migration in Task 4, needs Olly):
-- `public.notify(text, text, text, text, text)` is SECURITY DEFINER with NO `REVOKE ALL FROM PUBLIC`,
-- allowing anon and authenticated callers to invoke it directly via PostgREST.
select todo_start('KNOWN DEFECT: public.notify (20261210143000_initial_schema.sql:47-75) lacks REVOKE ALL FROM PUBLIC; fixed in Task 4');
select ok(
  not has_function_privilege('anon', 'public.notify(text, text, text, text, text)', 'EXECUTE'),
  'anon must not be able to EXECUTE SECURITY DEFINER public.notify'
);
select ok(
  not has_function_privilege('authenticated', 'public.notify(text, text, text, text, text)', 'EXECUTE'),
  'authenticated must not be able to EXECUTE SECURITY DEFINER public.notify'
);
select todo_end();

-- KNOWN DEFECT (20261210152000_payments.sql:8-49, fixed by corrective migration in Task 4, needs Olly):
-- `public.create_payment_intent(int, text, text)` is granted to `authenticated` with client-supplied
-- `p_gateway_reference` and `p_authorization_url`, allowing clients to bypass the Edge payments gateway.
select todo_start('KNOWN DEFECT: create_payment_intent (20261210152000_payments.sql:49) is granted to authenticated with arbitrary gateway args; fixed in Task 4');
select ok(
  not has_function_privilege('authenticated', 'public.create_payment_intent(int, text, text)', 'EXECUTE'),
  'authenticated must not directly EXECUTE create_payment_intent with arbitrary gateway references'
);
select todo_end();

select * from finish();
rollback;
