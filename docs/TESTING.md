# Shuttlr Testing & CI Guide

> **Evidence convention:** Statements below are explicitly tagged as **Verified** (directly observed in repository source or local command output) or **Unverified** (live Supabase dashboard settings, vendor accounts, or remote database state not inspectable locally). Nothing here claims remote dashboard settings are active.

---

## 1. Test Inventory

**Verified** — Vitest `5.1.2` (`vite.config.ts:24-28`) runs `src/**/*.test.ts` and `tests/edge/**/*.test.ts` in the `node` environment with `src/test/storage.ts` as its setup file.

### Edge Shared-Module Harness Decision (Verified)

All 6 modules in `supabase/functions/_shared/` run directly under **Vitest in Node** (zero Deno runtime required, zero new dependencies, single `package-lock.json` preserved):

- `_shared/crypto.ts`, `_shared/errors.ts`, `_shared/novac.ts`, and `_shared/webpush.ts` have **zero** external imports and **zero** `Deno.*` globals (pure WebCrypto / `Response` / `fetch`).
- `_shared/supabase.ts` and `_shared/scan.ts` use the pinned `jsr:@supabase/supabase-js@2.120.0` (matching `package-lock.json`) and `Deno.env.get(...)`. `vite.config.ts` aliases `'jsr:@supabase/supabase-js@2.120.0'` to the already-installed `@supabase/supabase-js`, and tests stub `Deno.env` via `vi.stubGlobal('Deno', ...)` and mock the client via `vi.mock`.
- **Test location (`tests/edge/`):** Placed outside `src/` (so `npm run typecheck` / `tsconfig.json` browser types are never polluted with a `Deno` global) and outside `supabase/functions/` (so `supabase functions deploy` bundles are unaffected), while automatically running under `npm test` and CI (`verify` job on Node 24) with no changes to `.github/workflows/ci.yml`.
- *(Correction to Task 1 note: the earlier assumption that `_shared/*` unit tests needed a Deno 2 runtime was disproved by direct import inspection.)*

### Pre-Existing Tests (10 tests across 2 files)

| File | Tests | One-Line Description |
|---|---:|---|
| `src/server/crypto.test.ts` | 5 | Browser v1 ECDSA P-256 credential round-trip, tampered payload, tampered signature, expired credential, and malformed input checks (`src/server/crypto.ts`). |
| `src/server/flows.test.ts` | 5 | Sequential mock-backend smoke checks: demo seed presence, rider/driver/admin login, wrong-password rejection, sequential top-up confirm idempotency (with real 1.3 s sleep), and sequential issue → scan → `already-used`. |

### Added in Section 13 Task 1 (34 tests across 5 files + 1 shared helper)

| File | Tests | Breakdown | One-Line Description |
|---|---:|---|---|
| `src/test/helpers.ts` | — | helper | Deterministic fake-timer helper (`useMockFakeTimers`, `resolveWithFakeTimers`) and `resetMockBackend()` (clears session + mock DB + mock Novac settlements via `resetServerState()`). |
| `src/server/concurrency.test.ts` | 9 | 9 pass | Mock-mode `Promise.all` top-up confirms, confirm + out-of-band webhook settle race, `Promise.all` duplicate scans + flagging, offline-scope enforcement, rider-scoped `wallet.transactions`, target-only `freezeAccount` session invalidation (preserving acting admin), seeded demo admin + authz checks across all `admin.*` screen APIs, and `resetServerState()` settlement reset. |
| `src/services/sync.test.ts` | 6 | 6 pass | `runSync` queue draining in order, kill-mid-sync abort & replay without double-apply, confirm-topup retry/drop after 4 failed attempts, ID-based scan result matching, invalid scan removal across all stores, and `mark-notifications-read` draining. |
| `src/server/contract/golden-paths.contract.test.ts` | 14 | 9 pass, 5 skipped | Dual-mode golden-path contract suite (`@/server/*` interface: login, top-up credit once, bundle purchase, ticket issue + single redeem, rider→admin `UNAUTHORIZED`) with hard prod-ref guard; runs in mock mode by default, skips supabase mode until opted in. |
| `src/server/crypto-v2.test.ts` | 5 | 5 pass | Client-side v2 credential verification (`verifySerializedCredentialWithKeys`): key rotation (`kid`), `unknown-kid` rejection, non-v2 rejection, Postgres `jsonb` reordered-key canonical re-serialization, expired & tampered v2 checks. |
| `src/test/scan-dist-secrets.test.ts` | 3 | 3 pass | Self-check CLI tests for `scripts/scan-dist-secrets.mjs` against temporary directories (clean public bundle passes; planted private key / JWK `"d"` / secret env / `service_role` JWT patterns fail with exit 1 and redacted logs; missing dir exits 2). |

### Added in Frontend Supabase-Mode Fixes (§9 & §18) (21 tests across 3 files)

| File | Tests | Breakdown | One-Line Description |
|---|---:|---|---|
| `src/server/supabase.test.ts` | 15 | 15 pass | Mocked `@supabase/supabase-js` unit seam verifying `supabase.ts` payment DTO mapping (`initiateTopUp`, `cancelTopUp`, `pendingTopUps`, `purchaseBundle`), offline `redeemOfflineCredential` + `keys-current` caching & stale-while-offline fallback, pre-response `OFFLINE` synthesis, offline-resilient `resumeSession`, server-side `admin.rideRecords` ordering/pagination, `saveSubscription` `durable` passthrough, `syncOfflineScans` ID mapping, and locked freeze/unfreeze policy (no client `unfreezeAccount`, frozen driver/rider blocked on login). |
| `src/state/session.test.ts` | 3 | 3 pass | Verifies `useSession.signUp` populates `profile` (`role: 'rider'`) so `/verify-phone` is not bounced to `/login`, session survives reload, frozen login rejects with `FROZEN`, and `unfreezeAccount` is absent from mock `auth` too. |
| `src/services/novac.test.ts` | 3 | 3 pass | Verifies `isExternalHostedCheckoutUrl` distinguishes real HTTPS hosted checkout URLs from `NOVAC_MODE=mock` placeholder URLs (`novac.example.com`, `mock_*` refs) and rejects non-HTTPS/malformed URLs. |

### Added in Section 13 Task 2 & Expanded in Section 14 — Edge Shared Modules (55 tests across 6 files)

| File | Tests | Breakdown | One-Line Description |
|---|---:|---|---|
| `tests/edge/crypto.test.ts` | 11 | 11 pass | Edge `_shared/crypto.ts` v2 (`kid`) signing/verification, canonical JSON key-order stability, tamper/expiry/malformed/JSON-null/prototype-kid/unknown-kid, key rotation, `selectPublishedKeys` newest-active ordering, `SIGNING_PRIVATE_KEYS_JWK`-shaped env & no `d` in public keys, plus Edge-to-client interop against `src/server/crypto.ts`. |
| `tests/edge/novac.test.ts` | 10 | 10 pass | `_shared/novac.ts` `MockNovacAdapter`, `resolveNovacAdapter` fail-fast, webhook HMAC-SHA256 verification, stubbed-`fetch` real-adapter request shaping (live contract unverified), `validateTopUpInput` (₦100–₦500,000, integer naira, `NGN`), exact webhook status allowlist (`unsuccessful` → `failed`), and `processNovacWebhook` ordering/retry-safety/deduplication. |
| `tests/edge/webpush.test.ts` | 8 | 8 pass | Independent WebCrypto RFC 8291 (`aes128gcm`) reference receiver decrypting production `encryptPushMessage` output, RFC 8292 `vapid t=..., k=...` ES256 verification, RFC 8291/8292 `sendPush` headers (`application/octet-stream`), `validatePushEndpoint` SSRF blocking, and `isServiceRoleDispatchBearer`. |
| `tests/edge/errors.test.ts` | 7 | 6 pass, 1 `it.todo` | `_shared/errors.ts` `ERROR_HTTP_STATUS` map, `jsonResponse`, `errorResponse` (`ApiError` + 500 redaction), allowlisted CORS reflection (`ALLOWED_ORIGINS`, `Vary: Origin`, never `*`) on success & error responses, `OPTIONS` `handleCorsPreflight` (204), and `it.todo` for 401 vs 403 wrong-role lead decision. |
| `tests/edge/scan.test.ts` | 13 | 13 pass | `_shared/supabase.ts` (`unwrap` + SQLSTATE `23505` → `CONFLICT`) and `_shared/scan.ts` (`flaggedRef`, `outcomeMessage` in `Africa/Lagos`, `callerDriver` frozen-driver rejection, `evaluateOnlineScan` stale-nonce/expired/scope guards, `parseSyncScans` cap=100 & null guard, `safeIsoTimestamp`, `classifyOfflineSyncScan` `scope=offline` enforcement). |
| `tests/edge/auth-otp.test.ts` | 6 | 6 pass | `_shared/auth.ts` (`authorizeProvisionAction` admin-only `unban-user`, `banDurationForAction` `'none'` vs `'876000h'`, `assertRiderNotFrozen`) and `_shared/otp.ts` (`shouldReturnDevOtpCode` prod project ref & `SHUTTLR_ENV=prod` guard, `normalizeResetIdentifier` hyphen-safe email & phone routing). |

### Added in Section 13 Task 3 — pgTAP Database Suites (`supabase/tests/`, AUTHORED, UNEXECUTED)

> **STATUS: AUTHORED, UNEXECUTED (Verified on disk; Unverified at runtime).** Written statically against the 15 committed SQL migrations without database access. First live execution against Postgres 17 may require fixture/syntax adjustments (e.g. GoTrue `auth.users` column defaults).

| File | Assertions (`plan(n)`) | TODO Pins | Target Invariants |
|---|---:|---:|---|
| `supabase/tests/README.md` | — | — | Layout, helper architecture, execution options (`pg_prove` / `supabase test db`), and single-transaction limitation. |
| `supabase/tests/helpers/pgtap_helpers.sql` | — | — | Guarded `create extension if not exists pgtap`, transaction-scoped `pg_temp` fixture seeding (deterministic UUIDs, `pgtap-*` prefix), and `anon`/`authenticated`/`service_role` JWT impersonation helpers. |
| `supabase/tests/database/rls_matrix.test.sql` | 186 | 2 | RLS enabled on all 30 `public` tables, data-driven 30×4 SELECT matrix, 24 write-denial/owner-write checks, cross-user isolation, driver PII protection, `buses` column exposure & `notifications` column-mutation TODO pins. |
| `supabase/tests/database/grants_and_definer.test.sql` | 25 | 3 | All 7 service-role-only RPCs revoked from `anon`/`authenticated` & granted to `service_role`; all `SECURITY DEFINER` functions pin `search_path`; `public.notify` and `create_payment_intent` grant TODO pins. |
| `supabase/tests/database/freeze_policy.test.sql` | 13 | 4 | Locked freeze/unfreeze policy: blocks top-up, bundle, issue, attach, gifting, and driver redeem; forbids rider self-unfreeze & balance minting via `freeze_account`; verifies audited admin unfreeze. |
| `supabase/tests/database/payments_exactly_once.test.sql` | 13 | 0 | Sequential `settle_payment` exactly-once credit & terminal failed state, `wallets` non-negative CHECK constraints, `purchase_bundle` server-side pricing & idempotency replay, wallet-vs-ledger sum consistency. |
| `supabase/tests/database/tickets_redemption.test.sql` | 14 | 3 | `issue_ticket_signed` single debit & idempotent replay, `redeem_ticket` single redemption + duplicate flagging + `client_scan_id` replay + lazy expiry, `scans.result` CHECK / online-offline scope / frozen-driver TODO pins. |
| `supabase/tests/database/auth_otp.test.sql` | 11 | 0 | OTP 6-digit creation, valid verify, single-use consumption, 5-attempt lockout, 5-minute TTL expiry, 3/hour per-identifier rate limit, single-use password-reset grants. |
| `supabase/tests/database/admin_aggregates.test.sql` | 22 | 4 | Admin RPC rejection of rider/driver callers, `admin_actions` audit rows on all 6 mutating admin RPCs, `directory_search` minimal DTO, plus TODO pins for `admin_demand` peak double-count, `rides_summary` cap, `directory_search` LIKE escape, and `driver_apply` PII leak. |
| `supabase/tests/database/catalog_misc.test.sql` | 5 | 1 | `admin_publish_fare_rule` atomic `fare_config.base_ticket` update for `'Base ticket'` only, plus `idempotency_keys` PK (`user_id, operation, key`) TODO pin. |

**Total authored pgTAP assertions:** **289** across 8 files (**17** `todo_start`/`todo_end` known-defect pins).

#### Locked Freeze / Unfreeze Policy (Verified from `BACKEND_HANDOVER.md §1 #7 & §2`)

> *"Frozen accounts cannot board, gift, or spend. Freeze blocks sign-in, wallet ops and boarding; unfreeze is an admin/support operation after identity verification."*

Accordingly, `freeze_policy.test.sql` asserts that **unfreeze is admin/support-only** (riders can never call `unfreeze_account()` on themselves or others) and that **user-callable freeze must never mint or adjust wallet balance**, wrapping current SQL violations as pgTAP TODOs pending Task 4.

#### How to Execute pgTAP Suites (Unverified — Not Yet Executed)

- **Hosted dev (matches `BACKEND_PLAN.md §4` hosted-only rule):** Requires (1) Olly's confirmation that dev (`bbbiwdawiojuujqqpzhp`) is safe, (2) `pgtap` extension installed on dev, (3) `pg_prove` / `psql`, and (4) `SUPABASE_DB_URL` env var pointing to dev (**never** prod `qdzpqokfczgpztvqnqzg`). Command: `pg_prove -d "$SUPABASE_DB_URL" supabase/tests/database/*.test.sql`.
- **Local Docker stack (optional developer-only alternative):** Requires Docker + Supabase CLI (`supabase start` then `supabase test db`).
- **Single-transaction concurrency limitation (Verified):** Every `*.test.sql` runs inside a single `begin; ... rollback;` transaction, so pgTAP cannot test two-session races (`settle_payment` + webhook race, concurrent `redeem_ticket` scans, `otp_verify` missing `FOR UPDATE` race, or `redeem_ticket` `client_scan_id` replay race). Those remain in the live-DB Vitest concurrency suite below.

---

## 2. Coverage & Target Invariants

**Verified** — Mapping of each suite to its target invariant in `BACKEND_PLAN.md` (§1, §13, §18) and `BACKEND_HANDOVER.md` (§1):

| Suite | Target Invariant |
|---|---|
| `src/server/flows.test.ts` | Payment truth (sequential mock confirm credits once), ticket truth (sequential single redemption), seeded auth. |
| `src/server/concurrency.test.ts` | Mock-level concurrency/idempotency & §2.2 parity: overlapping `Promise.all` confirms and confirm+webhook race credit once; overlapping `Promise.all` scans accept once and flag `already-used`; online-scope credentials rejected offline; `wallet.transactions` scoped per rider; `freezeAccount` invalidates target sessions only; `admin.*` requires admin session and works for seeded demo admin; `resetServerState` clears mock settlements. |
| `src/services/sync.test.ts` | Offline honesty (§18 #5): ordered drain of offline scans + payment confirms + `mark-notifications-read`; ID-based result matching; invalid scan cleanup; kill-mid-sync abort & replay creates no duplicate rides and flags duplicates once; poisoned confirm-topup drops after **4** failed attempts per `BACKEND_HANDOVER.md §7` (*"`confirm-topup` entries → settle per §5; drop from queue on success; `bumpAttempt` + drop after 4 failed attempts."*). |
| `src/server/supabase.test.ts` | Supabase client transport mapping & offline honesty (§9, §18 #1, #5, #6, #9): camelCase/snake_case DTO mapping, offline v2 verification with stale-while-offline key cache, pre-response `OFFLINE` synthesis, offline-resilient `resumeSession`, server-side `admin.rideRecords` pagination, and no client-callable `unfreezeAccount`. *(Client mapping only — does not prove live server/RLS.)* |
| `src/state/session.test.ts` & `src/services/novac.test.ts` | Signup → `/verify-phone` session continuity, frozen login rejection, and safe external vs mock Novac checkout URL routing. |
| `src/server/contract/golden-paths.contract.test.ts` | Dual-transport contract parity across `@/server/*` (`auth`, `wallet`, `tickets`, `drivers`, `admin`) and safety guard refusing the production project ref (`qdzpqokfczgpztvqnqzg`). |
| `src/server/crypto.test.ts` & `src/server/crypto-v2.test.ts` | Ticket credential authenticity, tamper/expiry/malformed rejection, v2 `kid` key rotation, `unknown-kid` rejection, and canonical JSON key-order invariance (§8.4, §18 #4). |
| `src/test/scan-dist-secrets.test.ts` & `scripts/scan-dist-secrets.mjs` | Bundle secret hygiene (§10, §14, §18 #7): zero server-only secrets, private JWK scalars, PEM keys, or `service_role` tokens in `dist/`. |
| `tests/edge/crypto.test.ts` | Server v2 (`kid`) signing/rotation, private-key isolation (no `d` in public JWKs), and Edge-to-client verifier interoperability (§8.4, §18 #4). |
| `tests/edge/novac.test.ts` | Payment adapter mode safety (fail-fast without real secrets), webhook HMAC-SHA256 signature verification, and naira request shaping (live contract unverified, §8.3). |
| `tests/edge/webpush.test.ts` | Independent RFC 8291 (`aes128gcm`) payload encryption and RFC 8292 (`vapid`) header compliance (§8.9, §18 #9). |
| `tests/edge/errors.test.ts` | Edge `{code, message}` error envelope, internal-error redaction, and browser CORS/preflight readiness (§7.2, §14). |
| `tests/edge/scan.test.ts` | Driver JWT/approval authorization, frozen-driver blocking, Lagos-timezone scan messaging, and PostgREST error unwrapping (§7.2, §8.6). |

---

## 3. How to Run

### Local Commands (Verified)

```bash
# Restore dependencies cleanly (single root package-lock.json)
npm ci

# Run all tests once (Vitest)
npm test

# Run a single test file (or all Edge shared-module tests)
npx vitest run src/services/sync.test.ts
npx vitest run tests/edge/

# Watch mode
npm run test:watch

# Typecheck
npm run typecheck

# Production build (mock mode default)
npm run build

# Supabase-mode production build smoke + dist/ secret scan (POSIX)
VITE_API_MODE=supabase \
VITE_SUPABASE_URL=https://placeholder-ci.supabase.co \
VITE_SUPABASE_ANON_KEY=sb_publishable_ci_placeholder_not_a_real_key \
npm run build && node scripts/scan-dist-secrets.mjs dist
```

On Windows PowerShell 5.1:

```powershell
$env:VITE_API_MODE='supabase'
$env:VITE_SUPABASE_URL='https://placeholder-ci.supabase.co'
$env:VITE_SUPABASE_ANON_KEY='sb_publishable_ci_placeholder_not_a_real_key'
npm run build; node scripts/scan-dist-secrets.mjs dist
Remove-Item Env:VITE_API_MODE, Env:VITE_SUPABASE_URL, Env:VITE_SUPABASE_ANON_KEY
```

### Running the Supabase-Mode Contract Suite (Once Dev Credentials & Approval Exist)

**Verified** (guard logic in `src/server/contract/golden-paths.contract.test.ts`) / **Unverified** (live execution against hosted dev has NOT been run):

1. Required environment variable **NAMES** (never commit values; configure locally in an uncommitted shell session or in GitHub Actions Repository Secrets per `BACKEND_PLAN.md §12`):
   - `VITE_API_MODE=supabase`
   - `VITE_SUPABASE_URL` (dev project URL only)
   - `VITE_SUPABASE_ANON_KEY` (dev project publishable/anon key only)
   - `SHUTTLR_CONTRACT_TARGET=dev` (explicit opt-in flag)
2. **Production safety guard (Verified):** `evaluateSupabaseContractGuard` inspects `VITE_SUPABASE_URL` and `SHUTTLR_CONTRACT_TARGET` before any test executes. Targeting the production project ref documented in `docs/RUNBOOK.md` (`qdzpqokfczgpztvqnqzg`) or setting `SHUTTLR_CONTRACT_TARGET=prod` throws immediately and aborts the run.
3. **Throwaway prefix & cleanup (Verified structure):** `makeContractRunPrefix()` generates a per-run `contract-<timestamp>-<rand>` identifier and registers `afterAll` cleanup hooks (`auth.logOut()` plus any registered cleanup tasks). Full server-side throwaway-user seeding/teardown will be wired once hosted-dev access is confirmed.
4. When the required env vars are absent, the 5 Supabase-mode contract tests are reported as `skipped` via `describe.skipIf` with zero network calls.

---

## 4. Known-Defect Tests (`it.fails` and `it.todo`)

**Verified** — `it.fails(...)` tests assert the **correct intended behavior** from `BACKEND_PLAN.md` / `BACKEND_HANDOVER.md` / RFCs so CI stays green while pinning each defect. When a defect is fixed, Vitest flags the test as unexpectedly passing so it can be promoted to `it(...)`. `it.todo(...)` marks behavior awaiting a technical lead decision.

| Test File & Name | Kind | Defect / Ambiguity Observed | Code Location | Planned Fix Task / Owner |
|---|---|---|---|---|
| `tests/edge/errors.test.ts` — `wrong-role authorization errors return HTTP 403 with code UNAUTHORIZED...` | `it.todo` | Plan §7.2 (L330) & §11 (L808) state wrong-role/non-admin returns HTTP `403` with `UNAUTHORIZED`, while `ERROR_HTTP_STATUS.UNAUTHORIZED` maps strictly to `401`. | `supabase/functions/_shared/errors.ts:30` | Technical lead decision |

*(Zero Vitest `it.fails` tests remain: all 9 Edge `it.fails` tests were flipped in Section 14 Edge hardening, all 3 `src/services/sync.test.ts` `it.fails` tests were flipped in Task 6, and all 4 mock-mode `it.fails` tests — offline online-scope rejection, rider-scoped `wallet.transactions`, target-only `freezeAccount` session invalidation, and `admin.*` role enforcement — were flipped in Task 6b.)*

#### Offline Sync Retry Limit Decision (Verified)

Per `docs/BACKEND_HANDOVER.md §7` (`L228-229`):
> *"`confirm-topup` entries → settle per §5; drop from queue on success; `bumpAttempt` + drop after 4 failed attempts."*

`src/services/sync.ts` previously checked `action.attempts >= 4` against the pre-increment snapshot (dropping on the 5th failed attempt). Fixed in Task 6b to check `action.attempts + 1 >= 4` so poisoned `confirm-topup` (and `mark-notifications-read`) entries drop after exactly **4** failed attempts, verified by `src/services/sync.test.ts`.

### pgTAP Known-Defect Pins (`todo_start` / `todo_end`, AUTHORED, UNEXECUTED)

**Verified against SQL migrations** — Each defect below was confirmed directly in `supabase/migrations/*.sql` and wrapped in pgTAP `todo_start(...)`/`todo_end()` pending a corrective additive migration in **Task 4 (needs Olly)**:

| pgTAP File & Assertion | Confirmed SQL Defect | Migration File:Line | Fix Owner |
|---|---|---|---|
| `rls_matrix.test.sql` — `rider A must not read driver_id or shift from public.buses` | `buses_read` grants `SELECT TO authenticated USING (true)` on all columns, exposing `driver_id` and `shift` to riders. | `20261210143000_initial_schema.sql:526-527` | Task 4 (needs Olly) |
| `rls_matrix.test.sql` — `rider must not be able to mutate title/body/url on public.notifications` | `notifications_update_own` allows updating any column on own notifications, not just `read`. | `20261210143000_initial_schema.sql:583-586` | Task 4 (needs Olly) |
| `grants_and_definer.test.sql` — `anon` & `authenticated` cannot EXECUTE `public.notify` (2 assertions) | `SECURITY DEFINER public.notify(...)` lacks `REVOKE ALL FROM PUBLIC`. | `20261210143000_initial_schema.sql:47-75` | Task 4 (needs Olly) |
| `grants_and_definer.test.sql` — `authenticated` cannot EXECUTE `create_payment_intent` | Granted directly to `authenticated` with client-supplied `p_gateway_reference` & `p_authorization_url`. | `20261210152000_payments.sql:8-49` | Task 4 (needs Olly) |
| `freeze_policy.test.sql` — `attach_credential must block frozen rider` | `attach_credential` does not check `riders.status = 'frozen'`. | `20261210152500_tickets.sql:162-204` | Task 4 (needs Olly) |
| `freeze_policy.test.sql` — `frozen driver must not be allowed to redeem a ticket` | `redeem_ticket` checks `verification <> 'approved'` but never checks `drivers.status = 'frozen'`. | `20261210153000_scans.sql:48-54` | Task 4 (needs Olly) |
| `freeze_policy.test.sql` — `authenticated riders must NOT have EXECUTE privilege on public.unfreeze_account()` | `unfreeze_account()` is granted to `authenticated`, enabling self-unfreeze and admin-freeze bypass. | `20261210144000_auth.sql:162-182` | Task 4 (needs Olly) |
| `freeze_policy.test.sql` — `freeze_account called by a rider must never increase wallet balance` | `freeze_account(p_adjustment, ...)` is granted to `authenticated` and adds arbitrary positive `p_adjustment` to `wallets.balance`. | `20261210144000_auth.sql:119-160` | Task 4 (needs Olly) |
| `tickets_redemption.test.sql` — `redeem_ticket on gifted ticket returns controlled outcome=rejected...` | Inserts `result = 'rejected'` into `public.scans`, crashing with SQLSTATE `23514` (`scans_result_check` omits `'rejected'`). | `20261210153000_scans.sql:114-118` & `20261210143000_initial_schema.sql:332-334` | Task 4 (needs Olly) |
| `tickets_redemption.test.sql` — `redeem_ticket with p_offline=true must reject an online-scope credential` | `redeem_ticket` redeems `state='active'` tickets even when `p_offline = true` (`BACKEND_PLAN §2.2 #10`). | `20261210153000_scans.sql:137-144` | Task 4 (needs Olly) |
| `tickets_redemption.test.sql` — `redeem_ticket must reject a frozen driver` | `redeem_ticket` ignores `drivers.status = 'frozen'`. | `20261210153000_scans.sql:48-54` | Task 4 (needs Olly) |
| `admin_aggregates.test.sql` — `admin_demand peakShare must never exceed 100%` | Inner subquery joins `(gs, gs+1)` then outer window sums `current row and 1 following`, double-counting hour `h+1` (up to 200%). | `20261210155500_fix_admin_aggregates.sql:78-94` | Task 4 (needs Olly) |
| `admin_aggregates.test.sql` — `rides_summary caps or rejects oversized p_days (<= 366 days)` | `greatest(coalesce(p_days, 7), 1)` has no upper bound on `generate_series`. | `20261210154500_fix_rides_summary.sql:9` | Task 4 (needs Olly) |
| `admin_aggregates.test.sql` — `directory_search escapes SQL LIKE wildcards so %% does not dump arbitrary riders` | Raw `v_q` interpolated into `LIKE '%' \|\| v_q \|\| '%'` without escaping `%` or `_`. | `20261210154000_gifts_support.sql:194-197` | Task 4 (needs Olly) |
| `admin_aggregates.test.sql` — `driver_apply must not return existing pending applicant full_name to anonymous callers` | Returns full `to_jsonb(v_app)` (including `full_name`, `driver_id`, `notes`) to anonymous callers querying an existing pending phone. | `20261210153000_scans.sql:207-213` | Task 4 (needs Olly) |
| `catalog_misc.test.sql` — `idempotency_keys stores separate entries per (user_id, operation, key)...` | PK is `(user_id, key)` instead of `(user_id, operation, key)`; `ON CONFLICT (user_id, key) DO NOTHING` silently drops second operation's replay entry. | `20261210143000_initial_schema.sql:434` & `20261210154000_gifts_support.sql:147` | Task 4 (needs Olly) |

---

## 5. Outstanding Tests (Not Yet Runnable Locally)

**Verified status** (`supabase/tests/database/*.test.sql` is authored but unexecuted; no hosted-dev CI job is enabled; live multi-session Postgres concurrency & gateway HTTP behavior cannot be verified locally):

| Outstanding Test | Why It Matters (Invariant / Risk) | What It Needs | Current Status |
|---|---|---|---|
| **pgTAP RPC invariants** (`settle_payment`, `purchase_bundle`, `issue_ticket_signed`, `redeem_ticket`, `send_gift`, `freeze_account`, `otp_*`, `admin_*`) | Proves DB-layer financial, single-redemption, and privilege invariants directly in Postgres transactions (catches SQL bugs like `freeze_account` adjustment & `redeem_ticket` CHECK crash). | Hosted dev DB access (`SUPABASE_DB_URL`), `pgtap` extension enabled on dev project, `pg_prove`/`psql` in CI (or Docker for local stack, which `BACKEND_PLAN §4` excludes), Olly's confirmation dev is safe. | **Authored, unexecuted** (`supabase/tests/database/*.test.sql`) |
| **pgTAP RLS policy matrix (30 tables × 4 roles)** | Proves deny-by-default isolation across `anon`, `authenticated` (owner), `authenticated` (other user), and `admin` (`BACKEND_PLAN §13, §14, §18 #7`). | Same as pgTAP RPC invariants above. | **Authored, unexecuted** (`supabase/tests/database/rls_matrix.test.sql`) |
| **Real Postgres concurrency tests** (`Promise.all` ×2 confirms, confirm + webhook race, ×2 scans, `otp_verify` race, `redeem_ticket` replay race) | Mock JS is single-threaded; only real multi-connection Postgres tests prove `FOR UPDATE` locks and conditional `UPDATE ... WHERE status='pending'` hold under real races. | Hosted dev project (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` for webhook/setup), deployed Edge Functions, Olly's confirmation dev is safe. | Missing |
| **Authz matrix against real RLS & RPC grants** | Verifies cross-user reads return empty/404, rider→admin RPC fails with `UNAUTHORIZED`, unapproved/frozen driver scan fails, frozen rider writes fail, and `authenticated` cannot call `settle_payment` or `public.notify()`. | Hosted dev project + test credentials + CI secrets. | Missing |
| **Live Edge HTTP / JWT / CORS integration & real browser Web Push delivery** | Verifies Supabase gateway `verify_jwt` behavior (specifically whether the gateway allows unauthenticated `OPTIONS` preflight through on `verify_jwt=true` functions — **UNVERIFIED locally**), live `push-dispatch` optimistic claiming, and end-to-end decryption by a real browser push service (FCM/Mozilla/Apple). | Hosted dev project with redeployed Edge Functions, `ALLOWED_ORIGINS` secret, VAPID secrets & Vault cron, and real browser subscription test. | Missing (pure logic unit-tested; live gateway behavior unverified) |
| **Supabase-mode dual contract execution** (`golden-paths.contract.test.ts` supabase suite) | Proves end-to-end UI transport contract against live hosted Supabase Auth, RLS, RPCs, and deployed Edge Functions (unit mapping is now covered by `src/server/supabase.test.ts`, which cannot test live server behavior). | Hosted dev project (`VITE_API_MODE=supabase`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SHUTTLR_CONTRACT_TARGET=dev`) + Olly's confirmation dev is safe. | Harness committed (skipped by default) |
| **Migration-from-empty gate** (`supabase db push` from scratch) | Proves all 15+ migrations apply cleanly in order on a fresh Postgres 17 instance without hidden manual dashboard state (`BACKEND_PLAN §11 Phase 1, §13`). | `SUPABASE_ACCESS_TOKEN` + disposable hosted Supabase project (or Docker, which is excluded by §4) + Supabase CLI. | Missing |
| **Edge cold-start latency measurement** (`scan-verify`) | Informs boarding-gate UX risk (`BACKEND_PLAN §11 Phase 0, §16`). **Note:** No specific numeric latency target is documented in `BACKEND_PLAN.md`; do not invent one without a team decision. | Hosted dev project with deployed `scan-verify` function and repeatable benchmark script. | Missing |

---

## 6. Limitations of the Mock Backend

**Verified** — What the local Vitest mock suite (`src/server/*.mock.ts`) **cannot** prove:

- **Postgres transactions & locking:** `mutateServer()` runs synchronously on one JS thread; it cannot prove `SELECT ... FOR UPDATE`, advisory locks, serialization conflicts, or multi-connection races.
- **Row Level Security (RLS) & grants:** The mock uses an in-memory `localStorage` JSON blob; it cannot verify Postgres RLS policies, `REVOKE ALL FROM PUBLIC`, `SECURITY DEFINER` privilege escalation, or `service_role`-only RPC boundaries.
- **SQL constraints, triggers & `pg_cron`:** Cannot catch `CHECK` constraint violations (e.g. `scans.result`), unique indexes, `handle_new_user` triggers, or `pg_cron`/`pg_net`/Vault jobs.
- **Edge Function runtime:** While all 6 `_shared/*.ts` modules are now unit-tested under Vitest in Node, local tests cannot verify deployed Deno HTTP routing, gateway `verify_jwt` enforcement, live CORS preflight, real browser push service decryption, or live Termii/Resend/Novac HTTP contracts.
- **`src/server/supabase.ts` live execution:** `src/server/supabase.test.ts` now verifies row→DTO mapping, offline key caching, and error synthesis against canned Edge/RPC shapes, but cannot prove live PostgREST filters, RLS, or deployed Edge responses without a hosted Supabase project.
- **Real IndexedDB:** `src/services/sync.test.ts` stubs `@/lib/idb` with a faithful cloning in-memory store rather than browser IndexedDB.

### Remaining Section 18 Item 1 Blockers (Verified)

Items still preventing full Section 18 item 1 sign-off ("All UI paths calling `@/server/*` work unchanged against Supabase mode"):

1. **Live Supabase-mode contract execution & gateway CORS check:** Has not yet been executed against hosted dev (`bbbiwdawiojuujqqpzhp`); requires Olly's confirmation, redeploy of all 10 hardened Edge Functions (with `ALLOWED_ORIGINS` set), and live verification that unauthenticated browser `OPTIONS` preflight reaches `verify_jwt=true` functions.
2. **Corrective SQL migration (Task 4, needs Olly):** Several SQL defects still affect live Supabase-mode UI paths until applied — notably `scans.result` CHECK missing `'rejected'`, `freeze_account` `p_adjustment` & `unfreeze_account` grant lockdown, `admin_demand` peak-window double-count, `buses_read` column exposure, and `idempotency_keys` PK.
3. **Email-confirmation signup UX (`BACKEND_PLAN §8.1`, Phase 11):** If Supabase Auth email confirmation is enabled in production, `auth.signUp()` returns no session (`status: 'pending-verification'`), so `/verify-phone` / `/profile-setup` API calls requiring a JWT will fail until the user confirms email and logs in (current dev/hackathon assumption has email confirmation off).
4. **Driver onboarding `tempPassword` handover (`BACKEND_PLAN §17 #13`):** Unresolved product decision — `driver-provision` returns `tempPassword` once, while `supabase.ts` intentionally discards it until the team decides on an out-of-band delivery or invite policy.
5. **External payment providers (`NOVAC_MODE=real`, SMS/email OTP, Web Push VAPID):** Under hackathon assumptions, `NOVAC_MODE` stays `mock`, OTP stays `console`, and VAPID is unset (UI honestly displays "Not available" / simulated checkout). Real Novac sandbox contract remains unverified until vendor docs/credentials arrive (`BACKEND_PLAN §16, §17 #3/#4/#12`).

---

## 7. Environment Strategy Note *(Working Assumption)*

> **Working assumption (not yet a formal documented decision in `BACKEND_PLAN.md`):**
> For the hackathon, automated Supabase-mode integration testing is intended to run against the **existing hosted dev project** (`bbbiwdawiojuujqqpzhp`, per `docs/RUNBOOK.md`) **only after Olly confirms it is safe** to run throwaway-prefixed tests against it. No new staging/test Supabase environments will be provisioned for now; `NOVAC_MODE` remains `mock` and `OTP_PROVIDER` remains `console` until vendor credentials land.

*(Unverified: current live configuration of `bbbiwdawiojuujqqpzhp` and `qdzpqokfczgpztvqnqzg` — including enabled extensions, Auth settings, and secrets — cannot be verified from the repository.)*

---

## 8. CI Workflow Description (`.github/workflows/ci.yml`)

**Verified** — Configured on `pull_request` and `push` to `main` and `backend`, with `permissions: contents: read` and Node.js `24` (Active LTS; satisfies `vite@8.4.2`, `vitest@5.1.2`, and `@supabase/supabase-js@2.120.0` `engines` constraints, since neither `package.json` nor `.nvmrc` declares a Node version).

| Job | Blocking? | Steps | Purpose |
|---|---|---|---|
| `verify` | Yes | `npm ci` → `npm run typecheck` → `npm test` → `npm run build` | Verifies TypeScript, all 123 Vitest tests (117 passing + 5 skipped Supabase contract + 1 `it.todo` + scanner self-test), and default mock-mode production build. |
| `build-supabase-mode` | Yes | `npm ci` → `npm run build` (with `VITE_API_MODE=supabase` and fake public placeholders) → `node scripts/scan-dist-secrets.mjs dist` | Smoke-tests the Supabase-mode bundle and verifies zero server secrets/private keys leaked into `dist/` (`BACKEND_PLAN §10, §13, §14, §18 #7`). |
| `dependency-audit` | **No** (`continue-on-error: true`) | `npm audit --audit-level=high` | Advisory dependency audit (`BACKEND_PLAN §14`) until any findings are triaged. |
| *(Commented placeholder)* `hosted-dev-integration` | **Not enabled** | Commented out in `.github/workflows/ci.yml` | Documents future hosted-dev pgTAP & Supabase contract job and its required secret NAMES (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_DEV_PROJECT_REF`, `SUPABASE_DEV_URL`, `SUPABASE_DEV_ANON_KEY`, `SUPABASE_DEV_DB_URL`). Intentionally absent until Olly's go-ahead and CI secrets are configured. |

No CI job currently deploys, pushes migrations, links Supabase projects, or touches any live service.

---

## 9. Documentation Reconciliation Status (Verified 2026-12-12)

- **`CONTRIBUTING.md` (`pnpm` → `npm`):** **Fixed** — updated to npm-only with single root `package-lock.json` and `npm ci` CI policy per `BACKEND_PLAN.md §12`.
- **`README.md`:** **Fixed** — now documents both Mock mode (default) and Supabase mode with links to [`TESTING.md`](./TESTING.md), [`RUNBOOK.md`](./RUNBOOK.md), [`DECISIONS.md`](./DECISIONS.md), [`DOD_TRACKER.md`](./DOD_TRACKER.md), [`PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md), and [`OLLY_ACTIONS.md`](./OLLY_ACTIONS.md).
- **`docs/BACKEND_PLAN.md`:** **Annotated** (original text preserved) for header status, §7.2 `401` vs `403` discrepancy, §7.3 Edge Function surface differences (`otp` `reset-complete`, `push-subscribe` `unsubscribe`, no `health` function), §10/§14 `verify_jwt=false` count (3 in `supabase/config.jsonc` vs 2 in plan text), and §15 two-environment reality (`dev`/`prod`, no staging).
- **Offline store path note:** The IndexedDB module is located at `src/lib/idb.ts` (not `src/services/idb.ts`).
