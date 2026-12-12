# Pending Corrective SQL Fixes (Specification for Olly)

> **Purpose:** Engineering specification for the corrective additive migration (formerly planned as Task 4) covering every SQL defect verified in `supabase/migrations/*.sql`, all 17 pgTAP `todo_start` pins in `supabase/tests/database/*.test.sql`, and all SQL-dependent hardening items collected during Section 14 Edge hardening.  
> **Scope rule:** This document specifies **exact intended behavior** only — it intentionally contains **no migration SQL** and does not alter any file under `supabase/migrations/`.

---

## Mandatory Migration Rules (Non-Negotiable)

1. **Additive migration only (`BACKEND_PLAN.md §12`):** Never edit any of the 15 existing committed migrations in `supabase/migrations/`. Author one or more new timestamped additive migrations (e.g. `supabase/migrations/<timestamp>_hardening_fixes.sql`), apply to dev first via `supabase db push --remote --yes`, and verify all 8 pgTAP files pass before promoting to prod.
2. **Privilege & `SECURITY DEFINER` hygiene (`BACKEND_PLAN.md §14`):** Every new or replaced `SECURITY DEFINER` function must pin `search_path` (`public` / `pg_temp`), explicitly revoke default `EXECUTE` from `PUBLIC`, and grant `EXECUTE` only to the minimum required role (`service_role` or `authenticated`).
3. **Locked Freeze / Unfreeze Policy (`BACKEND_HANDOVER.md §1 #7 & §2`):**
   > *"Frozen accounts cannot board, gift, or spend. Freeze blocks sign-in, wallet ops and boarding; unfreeze is an admin/support operation after identity verification."*
   - Unfreeze must be **admin/support-only** (never executable by `authenticated` riders or drivers).
   - User-callable `freeze_account` must **never** accept or apply a balance adjustment parameter.
   - Frozen status (`status = 'frozen'`) must be enforced at the database layer in `redeem_ticket`, `attach_credential`, and every spend/gift/issue RPC.

---

## Severity-Ordered Specification

### CRITICAL

#### 1. `freeze_account` permits arbitrary wallet balance minting
- **Location (Verified):** `supabase/migrations/20261210144000_auth.sql:119-160`
- **Problem:** `public.freeze_account(p_adjustment int, p_adjustment_label text)` is granted to `authenticated` and adds any positive caller-supplied `p_adjustment` directly to `wallets.balance` while inserting a ledger entry — enabling any authenticated rider to mint unlimited funds.
- **Exact intended behavior:** Replace/supersede user-callable `freeze_account` with a zero-parameter (or non-financial) self-freeze RPC that only flips the caller's profile `status = 'frozen'` and writes an account notification. Remove any balance-adjustment capability from user-callable freeze. *(If admin balance adjustments are ever built later per §17 #5, they must live in a separate `is_admin()`-gated RPC writing an `admin_actions` audit row.)*
- **Current defensive guard:** `src/server/supabase.ts:522` passes `null` for `p_adjustment`, which does **not** protect against direct PostgREST RPC calls by a malicious client.
- **pgTAP test that flips green:** `supabase/tests/database/freeze_policy.test.sql` — `freeze_account called by a rider must never increase wallet balance` (`L145`).
- **Risk notes:** **Critical financial exploit** while unpatched in SQL. Changing function signature requires updating the client call in `src/server/supabase.ts` or keeping an ignored/rejected overload temporarily for backward compatibility during additive rollout (`BACKEND_PLAN.md §12`).

#### 2. `unfreeze_account()` granted to `authenticated` (violates locked policy)
- **Location (Verified):** `supabase/migrations/20261210144000_auth.sql:162-182`
- **Problem:** `public.unfreeze_account()` is granted to `authenticated`, allowing any frozen user (before JWT expiry or via direct PostgREST RPC) to unfreeze themselves and bypass admin/support identity verification.
- **Exact intended behavior:** Revoke `EXECUTE` on `public.unfreeze_account()` from `PUBLIC`, `anon`, and `authenticated` (leave only `service_role`, or drop/replace in favor of the existing `is_admin()`-gated `admin_set_account_status` RPC which writes an `admin_actions` audit row).
- **Current defensive guard:** Client `auth.unfreezeAccount` was removed from `src/server/supabase.ts` and `src/server/client.mock.ts`, and `driver-provision` (`unban-user`) enforces admin-only role checks (`_shared/auth.ts`, `tests/edge/auth-otp.test.ts`). Direct PostgREST RPC call remains open until SQL revoke lands.
- **pgTAP test that flips green:** `supabase/tests/database/freeze_policy.test.sql` — `authenticated riders must NOT have EXECUTE privilege on public.unfreeze_account()` (`L123`).
- **Risk notes:** Violates authoritative `BACKEND_HANDOVER.md §1 #7 & §2`.

#### 3. `public.notify(...)` `SECURITY DEFINER` lacks `REVOKE ALL FROM PUBLIC`
- **Location (Verified):** `supabase/migrations/20261210143000_initial_schema.sql:47-75`
- **Problem:** Postgres grants `EXECUTE` to `PUBLIC` by default on newly created functions. Because `public.notify(text, text, text, text, text)` is `SECURITY DEFINER` and inserts into both `notifications` and `push_outbox`, any `anon` or `authenticated` caller can inject arbitrary spoofed notifications and push payloads for any user ID.
- **Exact intended behavior:** Revoke `EXECUTE` on `public.notify(text, text, text, text, text)` from `PUBLIC`, `anon`, and `authenticated`; permit invocation only from internal `SECURITY DEFINER` RPCs / `service_role`.
- **Current defensive guard:** None at the PostgREST layer.
- **pgTAP tests that flip green:** `supabase/tests/database/grants_and_definer.test.sql` — `anon must not be able to EXECUTE SECURITY DEFINER public.notify` (`L87`) and the companion `authenticated` assertion.
- **Risk notes:** Enables cross-user phishing notifications and push-outbox flooding from an unauthenticated publishable key.

#### 4. `create_payment_intent` directly callable by `authenticated` with arbitrary gateway fields
- **Location (Verified):** `supabase/migrations/20261210152000_payments.sql:8-49`
- **Problem:** `public.create_payment_intent(int, text, text)` is granted to `authenticated` and accepts arbitrary `p_gateway_reference` and `p_authorization_url` directly from callers without going through `payments` Edge + `NovacAdapter.initiate()`.
- **Exact intended behavior:** Revoke `EXECUTE` from `PUBLIC`, `anon`, and `authenticated`, grant only to `service_role`, and update `payments` Edge (`action: 'initiate'`) to invoke it via `serviceClient()` passing the verified rider ID (so no client can forge `payments` rows pointing at an existing settled `gateway_reference`).
- **Current defensive guard:** `payments/index.ts:179-188` validates amount (`validateTopUpInput`) and calls `adapter.initiate()` before calling the RPC, but direct PostgREST calls bypass Edge.
- **pgTAP test that flips green:** `supabase/tests/database/grants_and_definer.test.sql` — `authenticated must not directly EXECUTE create_payment_intent with arbitrary gateway references` (`L101`).
- **Risk notes:** Coordinates with a small `payments/index.ts` follow-up once the grant shifts to `service_role` (keep migration + Edge deploy ordered so `initiate` never breaks).

---

### HIGH

#### 5. `scans.result` CHECK constraint omits `'rejected'` (crashes `redeem_ticket`)
- **Location (Verified):** `supabase/migrations/20261210143000_initial_schema.sql:332-334` and `supabase/migrations/20261210153000_scans.sql:114-118`
- **Problem:** `public.scans.result` CHECK allows only `('ok', 'duplicate', 'flagged')`, whereas `redeem_ticket` inserts `result = 'rejected'` when scanning a `gifted` or `rejected` ticket, raising SQLSTATE `23514` (`check_violation`).
- **Exact intended behavior:** Alter `public.scans` CHECK constraint (`scans_result_check`) to include `'rejected'` (alongside existing allowed values) so `redeem_ticket` returns a controlled `'rejected'` outcome without crashing.
- **Current defensive guard:** `supabase/functions/_shared/scan.ts` (`evaluateOnlineScan`) and `scan-sync/index.ts` intercept `gifted` / `rejected` tickets before calling `redeem_ticket` as a temporary stopgap (`tests/edge/scan.test.ts`).
- **pgTAP test that flips green:** `supabase/tests/database/tickets_redemption.test.sql` — `redeem_ticket on gifted ticket returns controlled outcome=rejected...` (`L155`).
- **Risk notes:** Safe additive constraint relaxation; unblocks direct `redeem_ticket` calls on gifted/rejected tickets.

#### 6. DB-level frozen checks, offline-scope check, and atomic nonce/expiry checks in `redeem_ticket` & `attach_credential`
- **Location (Verified):** `supabase/migrations/20261210153000_scans.sql:48-54, 137-144` and `supabase/migrations/20261210152500_tickets.sql:162-204`
- **Problem:**
  1. `redeem_ticket` checks `drivers.verification <> 'approved'` but never checks `drivers.status = 'frozen'` or the ticket owner's `riders.status = 'frozen'`.
  2. `attach_credential` does not check `riders.status = 'frozen'`.
  3. `redeem_ticket` with `p_offline = true` accepts tickets in `state = 'active'` (online scope) rather than rejecting them (`BACKEND_PLAN.md §2.2 #10`).
  4. `redeem_ticket` does not atomically compare a scanned credential's `nonce` / `exp` against the locked `tickets` row under `FOR UPDATE` (currently checked in Edge before the RPC).
- **Exact intended behavior:**
  - Reject with `fail('FROZEN', ...)` in `redeem_ticket` when `drivers.status = 'frozen'` or ticket owner's `riders.status = 'frozen'`, and in `attach_credential` when `riders.status = 'frozen'`.
  - In `redeem_ticket`, when `p_offline = true`, require `tickets.state = 'offline-ready'` (rejecting online-only `state = 'active'` with controlled `'rejected'` outcome) and enforce offline timestamp sanity bounds (`[iat, exp]`, not >5 min in future per §8.6).
  - Optionally accept `p_nonce` in `redeem_ticket` to atomically reject refreshed/stale credentials under the `FOR UPDATE` lock.
- **Current defensive guard:** `_shared/scan.ts` (`callerDriver` checks `drivers.status === 'frozen'`, `evaluateOnlineScan` checks stale nonce/expiry/scope, `classifyOfflineSyncScan` enforces `scope === 'offline'`) and `issue-credential/index.ts` (`assertRiderNotFrozen` on both `issue` and `refresh`) guard these at the Edge layer (`tests/edge/scan.test.ts`, `tests/edge/auth-otp.test.ts`).
- **pgTAP tests that flip green:**
  - `supabase/tests/database/freeze_policy.test.sql` — `attach_credential must block frozen rider` (`L68`)
  - `supabase/tests/database/freeze_policy.test.sql` — `frozen driver must not be allowed to redeem a ticket` (`L101`)
  - `supabase/tests/database/tickets_redemption.test.sql` — `redeem_ticket with p_offline=true must reject an online-scope credential` (`L178`)
  - `supabase/tests/database/tickets_redemption.test.sql` — `redeem_ticket must reject a frozen driver` (`L201`)
- **Risk notes:** Preserves DB-layer defence-in-depth (`BACKEND_PLAN.md §12`).

#### 7. *[RECOMMENDATION — for Olly's review]* Session/refresh-token revocation RPC for admin-initiated freeze
- **Location (Verified limitation):** `supabase/functions/driver-provision/index.ts:166-175` (GoTrue `auth.admin.signOut(jwt, 'global')` requires a user JWT, not a `userId`).
- **Problem:** When an admin freezes another user, `ban_duration: '876000h'` blocks refresh and re-login, but an already-issued access JWT remains syntactically valid until natural expiry (~1 hour). Edge and (once #6 lands) SQL `status = 'frozen'` checks restrict privileged writes, but RLS reads using only `auth.uid()` remain reachable during that window.
- **Recommended behavior *(RECOMMENDATION, not a documented decision)*:** Because touching Supabase's internal `auth` schema requires ops review, Olly should evaluate adding a `service_role`-only `SECURITY DEFINER` SQL helper (e.g. `revoke_user_sessions(p_auth_id uuid)`) that deletes rows for `p_auth_id` from `auth.sessions` and `auth.refresh_tokens`, called from `driver-provision` (`ban-user`).
- **Current defensive guard:** Self-freeze already calls `service.auth.admin.signOut(token, 'global')`; Edge/RPC frozen checks limit privileged operations during the window.
- **pgTAP test:** None authored yet (requires verifying permissions on `auth.sessions` on hosted Postgres 17).
- **Risk notes:** Touches Supabase-managed `auth` schema; verify compatibility with hosted Supabase Postgres privileges and GoTrue version before adopting.

#### 8. `otp_verify` concurrency lock & CSPRNG OTP generation
- **Location (Verified):** `supabase/migrations/20261210144000_auth.sql:190-285`
- **Problem:** `otp_verify` reads and updates `otp_challenges` without `SELECT ... FOR UPDATE`, allowing concurrent guesses to race past the 5-attempt lockout; `otp_create_challenge` generates 6-digit codes using non-cryptographic `random()` instead of `extensions.gen_random_bytes()`.
- **Exact intended behavior:** Lock the candidate `otp_challenges` row with `FOR UPDATE` inside `otp_verify` before checking/incrementing attempts and consuming the challenge; generate 6-digit codes in `otp_create_challenge` using cryptographically secure `gen_random_bytes()` (`pgcrypto`).
- **Current defensive guard:** Sequential 5-attempt lockout and 5-minute TTL work in single-session tests (`auth_otp.test.sql`).
- **pgTAP test:** Single-transaction pgTAP cannot prove `FOR UPDATE` concurrency (documented in `supabase/tests/README.md`); must be verified via multi-connection Vitest test on dev.
- **Risk notes:** Prevents brute-force bypass of 6-digit password-reset OTPs.

#### 9. Missing DB-backed rate limits (`scan-verify`, `otp` per-IP, `directory_search`, `username_available`)
- **Location (Verified):** `supabase/migrations/20261210144000_auth.sql:60-74, 190-242`, `supabase/migrations/20261210153000_scans.sql`, `supabase/migrations/20261210154000_gifts_support.sql:175-210`
- **Problem:** `BACKEND_PLAN.md §17 #8` requires: OTP 10/h/IP (`otp_challenges.ip` is stored but never counted), `directory_search` 30/min/user, `scan-verify` 60/min/driver, and `username_available` rate limiting. Only OTP 3/h/identifier is currently enforced in SQL.
- **Exact intended behavior:** Add a lightweight `api_rate_hits` (or equivalent sliding-window counter) table + internal helper function (non-public) enforced inside `otp_create_challenge` (10/h/IP), `redeem_ticket` (60/min/driver for online scans), `directory_search` (30/min/user), and `username_available` (per-IP/window), raising `fail('RATE_LIMITED', ...)` when exceeded.
- **Current defensive guard:** None for IP/driver/search/username limits beyond Supabase Auth built-in limits.
- **pgTAP test:** Add dedicated rate-limit assertions alongside `auth_otp.test.sql` / `admin_aggregates.test.sql` once implemented.
- **Risk notes:** Prevents SMS/email cost amplification, username enumeration, and scanner flooding.

#### 10. `driver_apply` returns existing pending applicant PII to anonymous callers
- **Location (Verified):** `supabase/migrations/20261210153000_scans.sql:207-213`
- **Problem:** When an anonymous caller submits a phone number that already has a pending driver application, `driver_apply` returns `to_jsonb(v_app)` verbatim — exposing `full_name`, `driver_id`, `notes`, and metadata of another person's application.
- **Exact intended behavior:** When deduplicating an existing pending application by phone, return only minimal non-PII status acknowledgement (e.g. `id`, `status: 'pending'`, `submitted_at` — omitting existing `full_name`, `driver_id`, `notes` or echoing only the caller's input without disclosing stored PII).
- **Current defensive guard:** None.
- **pgTAP test that flips green:** `supabase/tests/database/admin_aggregates.test.sql` — `driver_apply must not return existing pending applicant full_name to anonymous callers` (`L166`).
- **Risk notes:** Unauthenticated PII disclosure via phone-number probing.

---

### MEDIUM

#### 11. `buses_read` RLS policy exposes `driver_id` and `shift` to riders
- **Location (Verified):** `supabase/migrations/20261210143000_initial_schema.sql:526-527`
- **Problem:** `buses_read` grants `SELECT TO authenticated USING (true)` on all columns of `public.buses`, exposing driver assignment (`driver_id`) and `shift` schedules to ordinary riders who only need `(id, route_id, label, capacity, status)`.
- **Exact intended behavior:** Restrict `public.buses` direct `SELECT` to admins and assigned drivers, and expose a narrow public/rider read view (or column-level `GRANT SELECT (id, label, capacity, route_id, status)`) for `routesWithBuses()`.
- **Current defensive guard:** None.
- **pgTAP test that flips green:** `supabase/tests/database/rls_matrix.test.sql` — `rider A must not read driver_id or shift from public.buses` (`L292`).
- **Risk notes:** Confirm `src/server/supabase.ts:505` (`from('buses').select('id,route_id')`) continues to work for riders when column grants or a view is applied.

#### 12. `notifications_update_own` RLS policy permits mutating non-read columns
- **Location (Verified):** `supabase/migrations/20261210143000_initial_schema.sql:583-586`
- **Problem:** `notifications_update_own` allows an authenticated owner to `UPDATE` any column on their own `notifications` rows (e.g. spoofing `title`, `body`, `category`, `url`, or `at`), rather than only marking `read = true`.
- **Exact intended behavior:** Restrict direct `UPDATE` privilege on `public.notifications` for `authenticated` to column `(read)` only (or replace direct table `UPDATE` with a `mark_notification_read` RPC / trigger enforcing immutability of all non-`read` columns).
- **Current defensive guard:** `src/server/supabase.ts:1143-1155` only updates `{ read: true }`, which does not block direct PostgREST `PATCH` calls.
- **pgTAP test that flips green:** `supabase/tests/database/rls_matrix.test.sql` — `rider must not be able to mutate title/body/url on public.notifications` (`L304`).
- **Risk notes:** Column-level `REVOKE UPDATE` + `GRANT UPDATE (read)` keeps `supabase.ts:1146,1153` working unchanged.

#### 13. `directory_search` does not escape SQL `LIKE` wildcards
- **Location (Verified):** `supabase/migrations/20261210154000_gifts_support.sql:194-197`
- **Problem:** Raw query input `v_q` is interpolated into `LIKE '%' || v_q || '%'` without escaping `%`, `_`, or `\`, allowing a caller to pass `'%%'` or `'__'` to enumerate arbitrary riders.
- **Exact intended behavior:** Escape `\`, `%`, and `_` in `v_q` before constructing the `LIKE ... ESCAPE '\'` pattern, and enforce the minimum 2-character length after trimming/escaping.
- **Current defensive guard:** Minimal DTO (`id`, `full_name`, `username`, `handle`, no email/phone) limits per-row exposure, but wildcard enumeration still dumps handles.
- **pgTAP test that flips green:** `supabase/tests/database/admin_aggregates.test.sql` — `directory_search escapes SQL LIKE wildcards so %% does not dump arbitrary riders` (`L138`).
- **Risk notes:** Zero client breakage.

#### 14. `admin_demand` double-counts hour `h+1` (`peakShare` up to 200%)
- **Location (Verified):** `supabase/migrations/20261210155500_fix_admin_aggregates.sql:78-94`
- **Problem:** Inner subquery joins `(gs, gs+1)` and the outer window sums `CURRENT ROW AND 1 FOLLOWING`, double-counting hour `h+1` and allowing `peakShare` to exceed `100%`.
- **Exact intended behavior:** Compute per-hour counts once per hour bucket, then sum a 2-hour window cleanly without overlapping inner joins so `peakShare` is strictly bounded to `[0, 100]`.
- **Current defensive guard:** None (Admin Demand UI renders the value returned by `admin_demand()`).
- **pgTAP test that flips green:** `supabase/tests/database/admin_aggregates.test.sql` — `admin_demand peakShare must never exceed 100%` (`L88`).
- **Risk notes:** Visible analytics corruption on the Admin Demand screen once live rides exist.

#### 15. `idempotency_keys` primary key omits `operation`
- **Location (Verified):** `supabase/migrations/20261210143000_initial_schema.sql:428-435` and `supabase/migrations/20261210154000_gifts_support.sql:147`
- **Problem:** Primary key is `(user_id, key)` instead of `(user_id, operation, key)`. Reusing a client key across two different operations silently drops the second operation's replay record via `ON CONFLICT (user_id, key) DO NOTHING` or returns the wrong operation's cached payload.
- **Exact intended behavior:** Migrate primary key to `(user_id, operation, key)` and update `ON CONFLICT` / lookup clauses in `purchase_bundle`, `issue_ticket_signed`, and `send_gift` to key on `(user_id, operation, key)`.
- **Current defensive guard:** `supabase.ts` generates a fresh `crypto.randomUUID()` per call, reducing accidental collision risk, but server-side semantics still diverge from `BACKEND_PLAN.md §4 & §7.5`.
- **pgTAP test that flips green:** `supabase/tests/database/catalog_misc.test.sql` — `idempotency_keys stores separate entries per (user_id, operation, key)...` (`L52`).
- **Risk notes:** Additive PK swap on an empty/small dev table is straightforward; verify no duplicate `(user_id, operation, key)` rows exist first.

#### 16. `push_outbox` atomic row claiming (`FOR UPDATE SKIP LOCKED`)
- **Location (Verified):** `supabase/migrations/20261210143000_initial_schema.sql:381-389` and `supabase/migrations/20261210160000_push.sql`
- **Problem:** `push_outbox.status` CHECK allows only `('pending', 'sent', 'dead')` with no `'processing'` lease state or claim RPC, so overlapping `pg_cron` ticks can fetch the same pending rows.
- **Exact intended behavior:** Expand `push_outbox.status` CHECK to include `'processing'` (plus a `claimed_at` lease column so crashed workers recover after a timeout) and add a `service_role`-only `claim_push_outbox(p_limit int)` RPC using `FOR UPDATE SKIP LOCKED`.
- **Current defensive guard:** `supabase/functions/push-dispatch/index.ts` performs an optimistic conditional `UPDATE ... SET attempts = nextAttempts WHERE id = $1 AND status = 'pending' AND attempts = prevAttempts RETURNING id` before calling `sendPush`, reducing duplicate sends without requiring a schema change yet.
- **pgTAP test:** Add a claim-RPC assertion once the RPC is authored.
- **Risk notes:** Low urgency for hackathon traffic; required before high-volume production push traffic.

---

### LOW

#### 17. `rides_summary(p_days)` lacks an upper bound on `p_days`
- **Location (Verified):** `supabase/migrations/20261210154500_fix_rides_summary.sql:9`
- **Problem:** `greatest(coalesce(p_days, 7), 1)` accepts arbitrarily large `p_days` (e.g. `10000000`), causing an unbounded `generate_series` CPU/memory DoS by any authenticated rider.
- **Exact intended behavior:** Clamp `p_days` to `[1, 366]` (e.g. `least(greatest(coalesce(p_days, 7), 1), 366)`) or reject values `> 366` with `fail('INVALID', ...)`.
- **Current defensive guard:** `src/server/supabase.ts:723` only passes `p_days: 7`, which does not prevent direct PostgREST RPC calls.
- **pgTAP test that flips green:** `supabase/tests/database/admin_aggregates.test.sql` — `rides_summary caps or rejects oversized p_days (<= 366 days)` (`L108`).
- **Risk notes:** Zero client breakage.

#### 18. Missing `pg_cron` TTL cleanup sweeps
- **Location (Verified):** `supabase/migrations/20261210160000_push.sql` (only `shuttlr-push-dispatch` cron job exists; no expiry/cleanup sweeps).
- **Problem:** `idempotency_keys`, `otp_challenges`, `password_reset_grants`, completed/dead `push_outbox` rows, and future `api_rate_hits` rows grow unboundedly without scheduled pruning (`BACKEND_PLAN.md §1, §11`).
- **Exact intended behavior:** Schedule periodic `pg_cron` housekeeping jobs (e.g. hourly/daily) pruning expired `otp_challenges`, expired `password_reset_grants`, `idempotency_keys` older than 7–30 days, `push_outbox` rows in `('sent', 'dead')` older than 14 days, `webhook_events` older than 30 days (per `HANDOVER §4`), and stale rate-limit windows.
- **Current defensive guard:** Lazy expiry handles correctness on reads/scans; sweeps are storage hygiene.
- **pgTAP test:** N/A (cron scheduling verified on live Postgres via `cron.job`).
- **Risk notes:** Non-blocking for hackathon; important before sustained production volume.
