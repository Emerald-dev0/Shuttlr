-- STATUS: AUTHORED, UNEXECUTED. Written without database access. Syntax and fixture assumptions are unverified; first execution may need fixes.
--
-- pgTAP Suite 4: Payments Exactly-Once, Wallet Ledger Integrity & Bundle Server Pricing
-- (BACKEND_PLAN §8.3, §13, §18 #2; BACKEND_HANDOVER §1 #1 & §5).
--
-- CONCURRENCY LIMITATION: pgTAP runs inside a single PostgreSQL transaction.
-- Tests below verify sequential idempotency, state-transition gating, CHECK
-- constraints, and server-side pricing. True two-session races (`Promise.all`
-- confirms & confirm+webhook races) require multi-connection Vitest tests
-- against a live hosted dev database (see `docs/TESTING.md`).
-- Total plan: 13 assertions.

begin;
\ir ../helpers/pgtap_helpers.sql

select plan(13);

select pg_temp.seed_fixtures();

-- Seed two pending payment intents for Rider A (starting balance: 2000, tickets: 5)
insert into public.payments (id, rider_id, amount, status, internal_ref, gateway_reference)
values
  ('pgtap-pay-ok', 'pgtap-rider-a', 750, 'pending', 'TOP-98001', 'gw-pgtap-ok'),
  ('pgtap-pay-fail', 'pgtap-rider-a', 400, 'pending', 'TOP-98002', 'gw-pgtap-fail');

-- 1) settle_payment credits exactly once on first call, no-op on second call (5 assertions)
select pg_temp.impersonate_service_role();
select is(
  (public.settle_payment('pgtap-pay-ok', 'completed', null)).status,
  'completed',
  'first settle_payment transitions pending -> completed'
);

select pg_temp.reset_role_and_jwt();
select is(
  (select balance from public.wallets where rider_id = 'pgtap-rider-a'),
  2750,
  'wallet balance credited once (+750) on first settle_payment'
);

select pg_temp.impersonate_service_role();
select is(
  (public.settle_payment('pgtap-pay-ok', 'completed', null)).status,
  'completed',
  'second settle_payment returns completed without error'
);

select pg_temp.reset_role_and_jwt();
select is(
  (select balance from public.wallets where rider_id = 'pgtap-rider-a'),
  2750,
  'wallet balance unchanged after second settle_payment (no double-credit)'
);
select is(
  (select count(*)::int from public.wallet_transactions where payment_id = 'pgtap-pay-ok' and kind = 'topup'),
  1,
  'exactly one topup ledger row recorded for settled payment'
);

-- 2) Failed settlement leaves wallet untouched and terminal (2 assertions)
select pg_temp.impersonate_service_role();
select is(
  (public.settle_payment('pgtap-pay-fail', 'failed', 'Card declined')).status,
  'failed',
  'settle_payment(failed) marks intent failed'
);
select is(
  (public.settle_payment('pgtap-pay-fail', 'completed', null)).status,
  'failed',
  'subsequent settle_payment(completed) cannot resurrect a failed payment'
);

-- 3) wallets CHECK constraints reject negative balance and negative tickets (2 assertions)
select pg_temp.reset_role_and_jwt();
select throws_ok(
  $$update public.wallets set balance = -1 where rider_id = 'pgtap-rider-a'$$,
  '23514',
  null,
  'wallets CHECK constraint blocks negative balance'
);
select throws_ok(
  $$update public.wallets set tickets = -1 where rider_id = 'pgtap-rider-a'$$,
  '23514',
  null,
  'wallets CHECK constraint blocks negative tickets'
);

-- 4) purchase_bundle uses server-side fare_config pricing, enforces idempotency, and keeps ledger consistent (4 assertions)
select pg_temp.impersonate_authenticated('11111111-1111-4111-8111-111111111111');
select throws_ok(
  $$select public.purchase_bundle(7, 'pgtap-bad-qty')$$,
  'P0001',
  'Choose a valid bundle',
  'purchase_bundle rejects unlisted bundle qty'
);

select is(
  (public.purchase_bundle(5, 'pgtap-bundle-idem-1') -> 'wallet' ->> 'balance')::int,
  2250,
  'purchase_bundle(5) debits 5 * server base_ticket (500) -> balance 2250'
);

-- Replay with same idempotency key returns identical response without double-debiting
select is(
  (public.purchase_bundle(5, 'pgtap-bundle-idem-1') -> 'wallet' ->> 'balance')::int,
  2250,
  'purchase_bundle idempotency replay returns cached response without double-debit'
);

-- Balance delta matches sum of rider ledger amounts (+750 topup - 500 bundle = +250 over starting 2000)
select pg_temp.reset_role_and_jwt();
select is(
  (select balance from public.wallets where rider_id = 'pgtap-rider-a')
    - (2000 + coalesce((select sum(amount)::int from public.wallet_transactions where rider_id = 'pgtap-rider-a'), 0)),
  0,
  'wallet balance equals initial balance plus sum of wallet_transactions ledger rows'
);

select * from finish();
rollback;
