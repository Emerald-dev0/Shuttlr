-- STATUS: AUTHORED, UNEXECUTED. Written without database access. Syntax and fixture assumptions are unverified; first execution may need fixes.
--
-- pgTAP Suite 3: Locked Freeze / Unfreeze Policy
-- Authoritative policy (BACKEND_HANDOVER.md §1 #7 & §2):
--   "Frozen accounts cannot board, gift, or spend. Freeze blocks sign-in,
--    wallet ops and boarding; unfreeze is an admin/support operation after
--    identity verification."
-- Unfreeze is admin/support-only. A user must NEVER unfreeze themselves, and
-- a user-callable freeze must NEVER mint or adjust wallet balance.
-- Total plan: 13 assertions.

begin;
\ir ../helpers/pgtap_helpers.sql

select plan(13);

select pg_temp.seed_fixtures();

-- Seed an active ticket for Rider A before freezing, so attach_credential can be tested
insert into public.tickets (
  id, rider_id, route_id, route_label, from_stop, to_stop,
  fare_each, amount, passengers, state, source,
  credential_payload, signature, kid, expires_at
) values (
  'pgtap-tkt-freeze', 'pgtap-rider-a', 'pgtap-route-active', 'Main Gate → Campus Core (pgTAP)',
  'Main Gate', 'Campus Core', 100, 100, 1, 'active', 'ride',
  pg_temp.make_ticket_payload('pgtap-tkt-freeze', 'pgtap-rider-a'), 'sig-init', 'pgtap-key-1',
  now() + interval '5 minutes'
);

-- Admin freezes Rider A via audited admin_set_account_status
select pg_temp.impersonate_authenticated('55555555-5555-4555-8555-555555555555');
select lives_ok(
  $$select public.admin_set_account_status('rider', 'pgtap-rider-a', 'frozen')$$,
  'admin can freeze a rider via admin_set_account_status'
);

-- (a) Frozen rider cannot initiate top-up or purchase bundle (2 assertions)
select pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
select throws_ok(
  $$select public.create_payment_intent(500, 'gw-frozen-1', 'https://novac.test/x')$$,
  'P0001',
  'This account is frozen',
  'frozen rider cannot initiate payment intent'
);
select throws_ok(
  $$select public.purchase_bundle(1, 'pgtap-frozen-bundle')$$,
  'P0001',
  'This account is frozen',
  'frozen rider cannot purchase a ticket bundle'
);

-- (b) Frozen rider cannot issue a ticket or attach a refreshed credential (2 assertions)
select pg_temp.impersonate_service_role();
select throws_ok(
  $$select public.issue_ticket_signed(
      'pgtap-tkt-frozen-new', 'pgtap-rider-a',
      pg_temp.make_ticket_payload('pgtap-tkt-frozen-new', 'pgtap-rider-a'),
      'sig', 'pgtap-key-1', null
    )$$,
  'P0001',
  'This account is frozen',
  'issue_ticket_signed blocks frozen rider'
);

-- KNOWN DEFECT (20261210152500_tickets.sql:162-204, fixed by corrective migration in Task 4, needs Olly):
-- `attach_credential` does not check `riders.status = 'frozen'`, allowing credential refresh for frozen riders.
select todo_start('KNOWN DEFECT: attach_credential (20261210152500_tickets.sql:162-204) omits frozen-rider check; fixed in Task 4');
select throws_ok(
  $$select public.attach_credential(
      'pgtap-tkt-freeze', 'pgtap-rider-a',
      pg_temp.make_ticket_payload('pgtap-tkt-freeze', 'pgtap-rider-a'),
      'sig-refreshed', 'pgtap-key-1'
    )$$,
  'P0001',
  'This account is frozen',
  'attach_credential must block frozen rider'
);
select todo_end();

-- (c) Frozen rider cannot send gifts and cannot receive gifts (2 assertions)
select pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
select throws_ok(
  $$select public.send_gift('pgtap-rider-b', 1, 'pgtap-gift-frozen-send')$$,
  'P0001',
  'This account is frozen',
  'frozen rider cannot send a gift'
);

select pg_temp.impersonate_authenticated('22222222-2222-4222-8222-222222222222');
select throws_ok(
  $$select public.send_gift('pgtap-rider-a', 1, 'pgtap-gift-frozen-recv')$$,
  'P0001',
  'This account cannot receive tickets right now',
  'active rider cannot send a gift to a frozen rider'
);

-- (d) Frozen approved driver cannot redeem tickets (1 assertion)
-- KNOWN DEFECT (20261210153000_scans.sql:48-54, fixed by corrective migration in Task 4, needs Olly):
-- `redeem_ticket` checks `v_driver.verification <> 'approved'` but never checks `v_driver.status = 'frozen'`.
select todo_start('KNOWN DEFECT: redeem_ticket (20261210153000_scans.sql:48-54) ignores drivers.status=frozen; fixed in Task 4');
select pg_temp.impersonate_service_role();
select throws_ok(
  $$select public.redeem_ticket('pgtap-driver-frozen', 'pgtap-tkt-freeze', now(), false, null, 1)$$,
  'P0001',
  null,
  'frozen driver must not be allowed to redeem a ticket'
);
select todo_end();

-- (e) LOCKED POLICY: rider CANNOT unfreeze themselves or another user (2 assertions)
select pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
select throws_ok(
  $$select public.admin_set_account_status('rider', 'pgtap-rider-a', 'active')$$,
  'P0001',
  'Admins only',
  'rider cannot call admin_set_account_status to unfreeze self'
);

-- KNOWN DEFECT (20261210144000_auth.sql:162-182, fixed by corrective migration in Task 4, needs Olly):
-- `public.unfreeze_account()` is granted to `authenticated`, letting any frozen rider self-unfreeze
-- and bypass admin freezes, directly violating BACKEND_HANDOVER §1 #7 & §2.
select todo_start('KNOWN DEFECT: unfreeze_account (20261210144000_auth.sql:162-182) is executable by authenticated riders; fixed in Task 4');
select ok(
  not has_function_privilege('authenticated', 'public.unfreeze_account()', 'EXECUTE'),
  'authenticated riders must NOT have EXECUTE privilege on public.unfreeze_account()'
);
select todo_end();

-- (f) LOCKED POLICY: rider CANNOT mint wallet balance via freeze_account(p_adjustment) (1 assertion)
-- KNOWN DEFECT (20261210144000_auth.sql:119-160, fixed by corrective migration in Task 4, needs Olly):
-- `freeze_account(p_adjustment, p_adjustment_label)` is granted to `authenticated` and adds arbitrary
-- positive `p_adjustment` directly to `wallets.balance` (`greatest(balance + p_adjustment, 0)`).
-- Separate statement before checking `wallets.balance` so Postgres MVCC snapshot sees the committed-in-tx update.
create or replace function pg_temp.try_freeze_with_positive_adjustment()
returns void language plpgsql as $$
begin
  perform public.freeze_account(50000, 'unauthorized mint');
exception when others then
  -- Rejecting the call (e.g. raising INVALID/UNAUTHORIZED or dropping the parameter) is also compliant.
  null;
end;
$$;

select todo_start('KNOWN DEFECT: freeze_account (20261210144000_auth.sql:119-160) lets authenticated rider mint arbitrary balance via p_adjustment; fixed in Task 4');
select pg_temp.impersonate_authenticated('22222222-2222-4222-8222-222222222222');
select pg_temp.try_freeze_with_positive_adjustment();
select pg_temp.reset_role_and_jwt();
select is(
  (select balance from public.wallets where rider_id = 'pgtap-rider-b'),
  1000,
  'freeze_account called by a rider must never increase wallet balance'
);
select todo_end();

-- (g) Admin CAN unfreeze Rider A and writes an audited admin_actions row (2 assertions)
select pg_temp.impersonate_authenticated('55555555-5555-4555-8555-555555555555');
select is(
  (public.admin_set_account_status('rider', 'pgtap-rider-a', 'active') ->> 'status'),
  'active',
  'admin can unfreeze rider via admin_set_account_status'
);

select pg_temp.reset_role_and_jwt();
select ok(
  exists (
    select 1 from public.admin_actions
    where admin_id = 'pgtap-admin-a'
      and action = 'set_account_status'
      and target = 'pgtap-rider-a'
      and detail ->> 'status' = 'active'
  ),
  'admin unfreeze records an audit row in public.admin_actions'
);

select * from finish();
rollback;
