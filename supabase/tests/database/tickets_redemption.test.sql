-- STATUS: AUTHORED, UNEXECUTED. Written without database access. Syntax and fixture assumptions are unverified; first execution may need fixes.
--
-- pgTAP Suite 5: Ticket Issuance, Single Redemption, Duplicate Flagging & State Machine
-- (BACKEND_PLAN §8.4, §8.6, §13, §18 #3; BACKEND_HANDOVER §1 #2-#3).
--
-- Note on ticket states: `public.tickets.state` CHECK (20261210143000_initial_schema.sql:271-272)
-- allows only ('active', 'offline-ready', 'used', 'expired', 'rejected', 'gifted').
-- There is NO 'refunded' ticket state in the schema (only gifts.status has 'refunded').
-- Total plan: 14 assertions.

begin;
\ir ../helpers/pgtap_helpers.sql

select plan(14);

select pg_temp.seed_fixtures();

-- 1) issue_ticket_signed debits inventory exactly once & replays idempotently (4 assertions)
select pg_temp.impersonate_service_role();
select is(
  public.issue_ticket_signed(
    'pgtap-tkt-1', 'pgtap-rider-a',
    pg_temp.make_ticket_payload('pgtap-tkt-1', 'pgtap-rider-a', 'online', 2, 90000),
    'sig-tkt-1', 'pgtap-key-1', 'pgtap-issue-idem-1'
  ) ->> 'state',
  'active',
  'issue_ticket_signed inserts an active ticket for online scope'
);

select pg_temp.reset_role_and_jwt();
select is(
  (select tickets from public.wallets where rider_id = 'pgtap-rider-a'),
  3,
  'issue_ticket_signed debited ticket inventory by pax (5 -> 3)'
);

select pg_temp.impersonate_service_role();
select is(
  (
    with replay as (
      select public.issue_ticket_signed(
        'pgtap-tkt-1', 'pgtap-rider-a',
        pg_temp.make_ticket_payload('pgtap-tkt-1', 'pgtap-rider-a', 'online', 2, 90000),
        'sig-tkt-1', 'pgtap-key-1', 'pgtap-issue-idem-1'
      ) as resp
    )
    select resp ->> 'id' from replay
  ),
  'pgtap-tkt-1',
  'issue_ticket_signed idempotency replay returns same ticket id'
);

select pg_temp.reset_role_and_jwt();
select is(
  (select tickets from public.wallets where rider_id = 'pgtap-rider-a'),
  3,
  'issue_ticket_signed replay did not debit ticket inventory twice'
);

-- 2) redeem_ticket succeeds once, then flags duplicate on second scan (4 assertions)
select pg_temp.impersonate_service_role();
select is(
  public.redeem_ticket('pgtap-driver-a', 'pgtap-tkt-1', now(), false, null, 2) ->> 'outcome',
  'accepted',
  'first redeem_ticket on active ticket returns accepted'
);
select is(
  public.redeem_ticket('pgtap-driver-a', 'pgtap-tkt-1', now(), false, null, 2) ->> 'outcome',
  'already-used',
  'second redeem_ticket on same ticket returns already-used'
);

select pg_temp.reset_role_and_jwt();
select is(
  (select count(*)::int from public.rides where ticket_id = 'pgtap-tkt-1'),
  1,
  'only one ride record exists for redeemed ticket'
);
select is(
  (select count(*)::int from public.flagged_tickets where ticket_id = 'pgtap-tkt-1' and issue = 'already-used'),
  1,
  'duplicate scan created one flagged_tickets row with issue=already-used'
);

-- 3) client_scan_id idempotent replay for offline sync (1 assertion)
select pg_temp.impersonate_service_role();
select public.issue_ticket_signed(
  'pgtap-tkt-off', 'pgtap-rider-a',
  pg_temp.make_ticket_payload('pgtap-tkt-off', 'pgtap-rider-a', 'offline', 1, 3600000),
  'sig-tkt-off', 'pgtap-key-1', null
);
select public.redeem_ticket('pgtap-driver-a', 'pgtap-tkt-off', now(), true, 'scan-client-1', 1);
select is(
  (public.redeem_ticket('pgtap-driver-a', 'pgtap-tkt-off', now(), true, 'scan-client-1', 1) ->> 'replayed')::boolean,
  true,
  'redeem_ticket with duplicate (driver_id, client_scan_id) returns replayed=true'
);

-- 4) Expired ticket transitions state -> expired and returns expired (2 assertions)
select pg_temp.reset_role_and_jwt();
insert into public.tickets (
  id, rider_id, route_id, route_label, from_stop, to_stop,
  fare_each, amount, passengers, state, source,
  credential_payload, signature, kid, expires_at
) values (
  'pgtap-tkt-exp', 'pgtap-rider-a', 'pgtap-route-active', 'Main Gate → Campus Core (pgTAP)',
  'Main Gate', 'Campus Core', 100, 100, 1, 'active', 'ride',
  pg_temp.make_ticket_payload('pgtap-tkt-exp', 'pgtap-rider-a'), 'sig-exp', 'pgtap-key-1',
  now() - interval '5 minutes'
);

select pg_temp.impersonate_service_role();
select is(
  public.redeem_ticket('pgtap-driver-a', 'pgtap-tkt-exp', now(), false, null, 1) ->> 'outcome',
  'expired',
  'redeem_ticket returns expired for past-expiry ticket'
);

select pg_temp.reset_role_and_jwt();
select is(
  (select state from public.tickets where id = 'pgtap-tkt-exp'),
  'expired',
  'redeem_ticket transitions expired ticket state to expired (BACKEND_PLAN §2.2 #9)'
);

-- 5) KNOWN DEFECT: redeem_ticket on gifted/rejected ticket crashes with CHECK violation (1 assertion)
-- (20261210153000_scans.sql:113-123 inserts result='rejected' into public.scans, violating
--  scans_result_check at 20261210143000_initial_schema.sql:332-334; fixed in Task 4, needs Olly.)
insert into public.tickets (
  id, rider_id, route_id, route_label, from_stop, to_stop,
  fare_each, amount, passengers, state, source,
  credential_payload, signature, kid, expires_at
) values (
  'pgtap-tkt-gifted', 'pgtap-rider-a', 'pgtap-route-active', 'Main Gate → Campus Core (pgTAP)',
  'Main Gate', 'Campus Core', 100, 100, 1, 'gifted', 'ride',
  pg_temp.make_ticket_payload('pgtap-tkt-gifted', 'pgtap-rider-a'), 'sig-gift', 'pgtap-key-1',
  now() + interval '5 minutes'
);

-- Safe wrapper so SQLSTATE 23514 inside a TODO test does not abort the pgTAP transaction.
create or replace function pg_temp.safe_redeem_outcome(
  p_driver_id text,
  p_ticket_id text,
  p_offline boolean,
  p_client_scan_id text default null
)
returns text language plpgsql as $$
begin
  return public.redeem_ticket(p_driver_id, p_ticket_id, now(), p_offline, p_client_scan_id, 1) ->> 'outcome';
exception when others then
  return 'ERROR:' || sqlstate;
end;
$$;

select todo_start('KNOWN DEFECT: redeem_ticket (20261210153000_scans.sql:114-118) inserts result=rejected violating scans.result CHECK (initial_schema.sql:332-334); fixed in Task 4');
select pg_temp.impersonate_service_role();
select is(
  pg_temp.safe_redeem_outcome('pgtap-driver-a', 'pgtap-tkt-gifted', false, null),
  'rejected',
  'redeem_ticket on gifted ticket returns controlled outcome=rejected without raising SQLSTATE 23514'
);
select todo_end();

-- 6) KNOWN DEFECT: offline redemption of an online-scope ticket is not rejected in DB (1 assertion)
-- (20261210153000_scans.sql:137-144 redeems state='active' even when p_offline=true; BACKEND_PLAN §2.2 #10; fixed in Task 4.)
select pg_temp.reset_role_and_jwt();
insert into public.tickets (
  id, rider_id, route_id, route_label, from_stop, to_stop,
  fare_each, amount, passengers, state, source,
  credential_payload, signature, kid, expires_at
) values (
  'pgtap-tkt-online-only', 'pgtap-rider-a', 'pgtap-route-active', 'Main Gate → Campus Core (pgTAP)',
  'Main Gate', 'Campus Core', 100, 100, 1, 'active', 'ride',
  pg_temp.make_ticket_payload('pgtap-tkt-online-only', 'pgtap-rider-a', 'online', 1, 90000),
  'sig-onl', 'pgtap-key-1', now() + interval '5 minutes'
);

select todo_start('KNOWN DEFECT: redeem_ticket (20261210153000_scans.sql:137-144) allows p_offline=true on online-scope ticket; fixed in Task 4');
select pg_temp.impersonate_service_role();
select is(
  pg_temp.safe_redeem_outcome('pgtap-driver-a', 'pgtap-tkt-online-only', true, 'scan-online-offline'),
  'rejected',
  'redeem_ticket with p_offline=true must reject an online-scope credential'
);
select todo_end();

-- 7) KNOWN DEFECT: frozen approved driver cannot redeem a ticket (1 assertion)
-- (20261210153000_scans.sql:48-54 checks verification<>approved but ignores status='frozen'; fixed in Task 4.)
select pg_temp.reset_role_and_jwt();
insert into public.tickets (
  id, rider_id, route_id, route_label, from_stop, to_stop,
  fare_each, amount, passengers, state, source,
  credential_payload, signature, kid, expires_at
) values (
  'pgtap-tkt-fdrv', 'pgtap-rider-a', 'pgtap-route-active', 'Main Gate → Campus Core (pgTAP)',
  'Main Gate', 'Campus Core', 100, 100, 1, 'active', 'ride',
  pg_temp.make_ticket_payload('pgtap-tkt-fdrv', 'pgtap-rider-a'), 'sig-fdrv', 'pgtap-key-1',
  now() + interval '5 minutes'
);

select todo_start('KNOWN DEFECT: redeem_ticket (20261210153000_scans.sql:48-54) allows frozen approved driver to redeem; fixed in Task 4');
select pg_temp.impersonate_service_role();
select throws_ok(
  $$select public.redeem_ticket('pgtap-driver-frozen', 'pgtap-tkt-fdrv', now(), false, null, 1)$$,
  'P0001',
  null,
  'redeem_ticket must reject a frozen driver'
);
select todo_end();

select pg_temp.reset_role_and_jwt();
select * from finish();
rollback;
