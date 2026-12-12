-- STATUS: AUTHORED, UNEXECUTED. Written without database access. Syntax and fixture assumptions are unverified; first execution may need fixes.
--
-- pgTAP Suite 6: OTP Challenges & Password-Reset Grants
-- (BACKEND_PLAN §8.1, §13; 20261210144000_auth.sql:190-329).
--
-- Notes:
--  - DB TTL is 5 minutes (20261210144000_auth.sql:237). `src/features/auth/VerifyPhone.tsx:101`
--    displays "10 minutes" — that is a UI/doc discrepancy, not a DB defect.
--  - CONCURRENCY LIMITATION: `otp_verify` (20261210144000_auth.sql:261-267) lacks `FOR UPDATE`,
--    so concurrent multi-session verification races cannot be proven inside a single pgTAP
--    transaction; tracked as an outstanding live-DB concurrency test in `docs/TESTING.md`.
-- Total plan: 11 assertions.

begin;
\ir ../helpers/pgtap_helpers.sql

select plan(11);

-- 1) Happy path: create challenge (service_role) -> verify once (anon) -> second verify fails (3 assertions)
select pg_temp.impersonate_service_role();
create temp table pg_temp.otp_vars (
  k text primary key,
  val text
);

insert into pg_temp.otp_vars (k, val)
select 'code1', public.otp_create_challenge('pgtap-otp-happy@test.local', 'email', 'verify') ->> 'code';

select ok(
  (select val ~ '^[0-9]{6}$' from pg_temp.otp_vars where k = 'code1'),
  'otp_create_challenge generates a 6-digit numeric code'
);

select pg_temp.impersonate_anon();
select is(
  (public.otp_verify(
    'pgtap-otp-happy@test.local', 'email', 'verify',
    (select val from pg_temp.otp_vars where k = 'code1')
  ) ->> 'verified')::boolean,
  true,
  'otp_verify succeeds on valid code'
);
select is(
  (public.otp_verify(
    'pgtap-otp-happy@test.local', 'email', 'verify',
    (select val from pg_temp.otp_vars where k = 'code1')
  ) ->> 'verified')::boolean,
  false,
  'otp_verify enforces single-use consumption (replay returns verified=false)'
);

-- 2) Wrong code increments attempts and locks out at 5 attempts (3 assertions)
select pg_temp.impersonate_service_role();
insert into pg_temp.otp_vars (k, val)
select 'code2', public.otp_create_challenge('pgtap-otp-attempts@test.local', 'phone', 'verify') ->> 'code';

select pg_temp.impersonate_anon();
select is(
  (public.otp_verify('pgtap-otp-attempts@test.local', 'phone', 'verify', '000000') ->> 'verified')::boolean,
  false,
  'wrong OTP code returns verified=false'
);

select pg_temp.reset_role_and_jwt();
select is(
  (select attempts from public.otp_challenges where identifier = 'pgtap-otp-attempts@test.local' order by created_at desc limit 1),
  1,
  'wrong OTP attempt increments otp_challenges.attempts to 1'
);

-- 4 more wrong attempts (total 5) consume the challenge so even the real code fails
select pg_temp.impersonate_anon();
select public.otp_verify('pgtap-otp-attempts@test.local', 'phone', 'verify', '000000');
select public.otp_verify('pgtap-otp-attempts@test.local', 'phone', 'verify', '000000');
select public.otp_verify('pgtap-otp-attempts@test.local', 'phone', 'verify', '000000');
select public.otp_verify('pgtap-otp-attempts@test.local', 'phone', 'verify', '000000');
select is(
  (public.otp_verify(
    'pgtap-otp-attempts@test.local', 'phone', 'verify',
    (select val from pg_temp.otp_vars where k = 'code2')
  ) ->> 'verified')::boolean,
  false,
  'after 5 failed attempts, even the correct OTP code is rejected'
);

-- 3) Expired challenge (> 5 min TTL) rejected (1 assertion)
select pg_temp.impersonate_service_role();
insert into pg_temp.otp_vars (k, val)
select 'code_exp', public.otp_create_challenge('pgtap-otp-expired@test.local', 'email', 'verify') ->> 'code';

select pg_temp.reset_role_and_jwt();
update public.otp_challenges
set expires_at = now() - interval '1 second'
where identifier = 'pgtap-otp-expired@test.local';

select pg_temp.impersonate_anon();
select is(
  (public.otp_verify(
    'pgtap-otp-expired@test.local', 'email', 'verify',
    (select val from pg_temp.otp_vars where k = 'code_exp')
  ) ->> 'verified')::boolean,
  false,
  'expired OTP challenge (past 5-minute TTL) is rejected'
);

-- 4) Per-identifier rate limit: 3/hour allowed, 4th raises RATE_LIMITED (1 assertion)
select pg_temp.impersonate_service_role();
select public.otp_create_challenge('pgtap-otp-rl@test.local', 'email', 'verify');
select public.otp_create_challenge('pgtap-otp-rl@test.local', 'email', 'verify');
select public.otp_create_challenge('pgtap-otp-rl@test.local', 'email', 'verify');
select throws_ok(
  $$select public.otp_create_challenge('pgtap-otp-rl@test.local', 'email', 'verify')$$,
  'P0001',
  'Too many codes requested for this identifier',
  '4th OTP challenge for same identifier within 1 hour raises RATE_LIMITED'
);

-- 5) Password reset grant: issued on reset verify, single-use in consume_reset_grant (3 assertions)
select pg_temp.impersonate_service_role();
insert into pg_temp.otp_vars (k, val)
select 'code_reset', public.otp_create_challenge('pgtap-otp-reset@test.local', 'email', 'reset') ->> 'code';

select pg_temp.impersonate_anon();
insert into pg_temp.otp_vars (k, val)
select 'grant_tok', public.otp_verify(
  'pgtap-otp-reset@test.local', 'email', 'reset',
  (select val from pg_temp.otp_vars where k = 'code_reset')
) ->> 'grant_token';

select ok(
  (select val is not null and length(val) >= 32 from pg_temp.otp_vars where k = 'grant_tok'),
  'otp_verify(purpose=reset) returns a reset grant_token'
);

select pg_temp.impersonate_service_role();
select is(
  public.consume_reset_grant((select val from pg_temp.otp_vars where k = 'grant_tok')) ->> 'identifier',
  'pgtap-otp-reset@test.local',
  'consume_reset_grant succeeds once and returns verified identifier'
);
select throws_ok(
  $$select public.consume_reset_grant((select val from pg_temp.otp_vars where k = 'grant_tok'))$$,
  'P0001',
  'Reset link expired or already used',
  'consume_reset_grant rejects replay of already-consumed grant token'
);

select pg_temp.reset_role_and_jwt();
select * from finish();
rollback;
