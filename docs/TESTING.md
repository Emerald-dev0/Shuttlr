# Shuttlr Testing & CI Guide

> **Evidence convention:** Statements below are explicitly tagged as **Verified** (directly observed in repository source or local command output) or **Unverified** (live Supabase dashboard settings, vendor accounts, or remote database state not inspectable locally). Nothing here claims remote dashboard settings are active.

---

## 1. Test Inventory

**Verified** — Vitest `5.1.2` (`vite.config.ts:24-28`) runs `src/**/*.test.ts` and `tests/edge/**/*.test.ts` in the `node` environment with `src/test/storage.ts` as its setup file.

### Edge Shared-Module Harness Decision (Verified)

All 6 modules in `supabase/functions/_shared/` run directly under **Vitest in Node** (zero Deno runtime required, zero new dependencies, single `package-lock.json` preserved):

- `_shared/crypto.ts`, `_shared/errors.ts`, `_shared/novac.ts`, and `_shared/webpush.ts` have **zero** external imports and **zero** `Deno.*` globals (pure WebCrypto / `Response` / `fetch`).
- `_shared/supabase.ts` and `_shared/scan.ts` use `jsr:@supabase/supabase-js@2` and `Deno.env.get(...)`. `vite.config.ts` aliases `'jsr:@supabase/supabase-js@2'` to the already-installed `@supabase/supabase-js`, and tests stub `Deno.env` via `vi.stubGlobal('Deno', ...)` and mock the client via `vi.mock`.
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
| `src/test/helpers.ts` | — | helper | Deterministic fake-timer helper (`useMockFakeTimers`, `resolveWithFakeTimers`) and `resetMockBackend()` with non-colliding payment counter offsets. |
| `src/server/concurrency.test.ts` | 6 | 3 pass, 3 `it.fails` | Mock-mode `Promise.all` top-up confirms, confirm + out-of-band webhook settle race, `Promise.all` duplicate scans + flagging, plus 3 known-defect tests from `BACKEND_PLAN.md §2.2`. |
| `src/services/sync.test.ts` | 6 | 3 pass, 3 `it.fails` | `runSync` queue draining in order, kill-mid-sync abort & replay without double-apply, confirm-topup retry/drop after 4 failures, plus 3 known-defect tests in `src/services/sync.ts`. |
| `src/server/contract/golden-paths.contract.test.ts` | 14 | 8 pass, 1 `it.fails`, 5 skipped | Dual-mode golden-path contract suite (`@/server/*` interface: login, top-up credit once, bundle purchase, ticket issue + single redeem, rider→admin `UNAUTHORIZED`) with hard prod-ref guard; runs in mock mode by default, skips supabase mode until opted in. |
| `src/server/crypto-v2.test.ts` | 5 | 5 pass | Client-side v2 credential verification (`verifySerializedCredentialWithKeys`): key rotation (`kid`), `unknown-kid` rejection, non-v2 rejection, Postgres `jsonb` reordered-key canonical re-serialization, expired & tampered v2 checks. |
| `src/test/scan-dist-secrets.test.ts` | 3 | 3 pass | Self-check CLI tests for `scripts/scan-dist-secrets.mjs` against temporary directories (clean public bundle passes; planted private key / JWK `"d"` / secret env / `service_role` JWT patterns fail with exit 1 and redacted logs; missing dir exits 2). |

### Added in Section 13 Task 2 — Edge Shared Modules (39 tests across 5 files)

| File | Tests | Breakdown | One-Line Description |
|---|---:|---|---|
| `tests/edge/crypto.test.ts` | 9 | 8 pass, 1 `it.fails` | Edge `_shared/crypto.ts` v2 (`kid`) signing/verification, canonical JSON key-order stability, tamper/expiry/malformed/unknown-kid, key rotation, `SIGNING_PRIVATE_KEYS_JWK`-shaped env & no `d` in public keys, JSON-null defect pin, plus Edge-to-client interop against `src/server/crypto.ts`. |
| `tests/edge/novac.test.ts` | 7 | 7 pass | `_shared/novac.ts` `MockNovacAdapter` timing/outcomes, `resolveNovacAdapter` mode selection & fail-fast on missing real secrets, webhook HMAC-SHA256 verification (hex/`sha256=`/base64, tamper/wrong-secret/missing), and stubbed-`fetch` real-adapter request shaping (naira in/out; live contract unverified). |
| `tests/edge/webpush.test.ts` | 6 | 3 pass, 3 `it.fails` | Independent WebCrypto RFC 8291 (`aes128gcm`) reference receiver + sanity round-trip, `resolveVapidKeys`, invalid `p256dh` rejection, plus 3 `it.fails` pins for broken RFC 8291 encryption, legacy `WebPush` VAPID header, and `Content-Type: application/json` / `Crypto-Key` headers. |
| `tests/edge/errors.test.ts` | 7 | 4 pass, 2 `it.fails`, 1 `it.todo` | `_shared/errors.ts` `ERROR_HTTP_STATUS` map, `jsonResponse`, `errorResponse` (`ApiError` + 500 redaction), `it.todo` for 401 vs 403 wrong-role lead decision, and 2 `it.fails` pins for missing CORS headers and missing `OPTIONS` preflight helper. |
| `tests/edge/scan.test.ts` | 10 | 7 pass, 3 `it.fails` | `_shared/supabase.ts` (`unwrap` + SQLSTATE `23505` `it.fails`) and `_shared/scan.ts` (`flaggedRef`, `outcomeMessage`, `callerDriver` auth/approval checks, `loadPublicKeys`, `insertFlagged`, plus `it.fails` pins for missing `Africa/Lagos` timezone and ignored frozen driver status). |

---

## 2. Coverage & Target Invariants

**Verified** — Mapping of each suite to its target invariant in `BACKEND_PLAN.md` (§1, §13, §18) and `BACKEND_HANDOVER.md` (§1):

| Suite | Target Invariant |
|---|---|
| `src/server/flows.test.ts` | Payment truth (sequential mock confirm credits once), ticket truth (sequential single redemption), seeded auth. |
| `src/server/concurrency.test.ts` | Mock-level concurrency/idempotency: overlapping `Promise.all` confirms and confirm+webhook race credit once; overlapping `Promise.all` scans accept once and flag `already-used`. Also pins 3 mock-mode §2.2 defects via `it.fails`. |
| `src/services/sync.test.ts` | Offline honesty (§18 #5): ordered drain of offline scans + payment confirms; kill-mid-sync abort & replay creates no duplicate rides and flags duplicates once; poisoned confirm-topup drops after retry limit. Pins 3 `sync.ts` defects via `it.fails`. |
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
| `src/server/concurrency.test.ts` — `rejects online-scope credentials during offline redemption` | `it.fails` | Mock `redeemOfflineCredential` returns `{ outcome: 'accepted' }` for `scope: 'online'` instead of rejecting. | `src/server/client.mock.ts:935-939` | `BACKEND_PLAN.md §2.2 #10` / mock parity cleanup |
| `src/server/concurrency.test.ts` — `scopes wallet.transactions to the requested rider only` | `it.fails` | Mock `wallet.transactions(_userId)` ignores `_userId` and returns all riders' transactions. | `src/server/client.mock.ts:223-233` | `BACKEND_PLAN.md §2.2 #1` (fixed in Postgres RLS; mock remains unscoped) |
| `src/server/concurrency.test.ts` — `invalidates active session when auth.freezeAccount is called` | `it.fails` | Mock `auth.freezeAccount` flips `status='frozen'` without invalidating `state.sessions`, so `resumeSession()` still succeeds. | `src/server/client.mock.ts:176-190` | `BACKEND_PLAN.md §2.2 #6`, `HANDOVER §1 #7` |
| `src/services/sync.test.ts` — `matches syncOfflineScans results to queued actions by id, not array index` | `it.fails` | `runSync` records failed indices in `failedIds` by array position `i` instead of matching `r.id` to `action.id`, removing the wrong queued action on out-of-order responses. | `src/services/sync.ts:47-61` | Section 14 / Frontend offline-sync hardening |
| `src/services/sync.test.ts` — `removes invalid scans from every store (not left stuck in actions)` | `it.fails` | `runSync` deletes all scanned QRs (including invalid ones) from IDB `scans`, but leaves invalid scans stuck indefinitely in IDB `actions` with no retry cap. | `src/services/sync.ts:51-61` | Section 14 / Frontend offline-sync hardening |
| `src/services/sync.test.ts` — `drains queued mark-notifications-read actions on reconnect` | `it.fails` | `runSync` handles only `redeem-offline` and `confirm-topup`; `mark-notifications-read` actions enqueued by `src/state/notifications.ts:70` accumulate forever. | `src/services/sync.ts:36-78` | Section 14 / Frontend offline-sync hardening |
| `src/server/contract/golden-paths.contract.test.ts` — `[mock] admin endpoint rejects rider with UNAUTHORIZED (403 contract)` | `it.fails` | Mock `admin.*` methods do not inspect the persisted session role, allowing a logged-in rider to call `admin.overview()` despite the defence-in-depth comment. | `src/server/admin.mock.ts:4-5,24-78` | `BACKEND_PLAN.md §7.1` / mock authz parity (already gated by `is_admin()` in Postgres RPCs) |
| `tests/edge/crypto.test.ts` — `returns malformed (instead of throwing) when payload decodes to JSON null` | `it.fails` | `verifySerializedCredential` reads `payload.version` without checking `payload && typeof payload === 'object'`, throwing `TypeError` on JSON `null`. | `supabase/functions/_shared/crypto.ts:186-191` | Task 5 (Edge hardening) |
| `tests/edge/webpush.test.ts` — `encryptPushMessage output is decryptable by an independent RFC 8291 aes128gcm receiver` | `it.fails` | Uses `'WebPushInfo\0'` instead of `'WebPush: info\0'`, imports 32B IKM directly as AES-256-GCM instead of 16B HKDF AES-128-GCM CEK, and uses `'Content-Encoding: aes128gcm\0'` instead of `'Content-Encoding: nonce\0'` for IV. | `supabase/functions/_shared/webpush.ts:108-126` | Task 5 (Edge hardening) |
| `tests/edge/webpush.test.ts` — `vapidAuthorization emits an RFC 8292 vapid t=<jwt>, k=<key> header...` | `it.fails` | Emits legacy draft-02 `WebPush <jwt>` instead of RFC 8292 `vapid t=<jwt>, k=<pub>`. | `supabase/functions/_shared/webpush.ts:190` | Task 5 (Edge hardening) |
| `tests/edge/webpush.test.ts` — `sendPush sends RFC 8291/8292 headers...` | `it.fails` | Sends `Content-Type: application/json` and legacy `Crypto-Key` + `WebPush` Authorization instead of `application/octet-stream` and `vapid` scheme. | `supabase/functions/_shared/webpush.ts:220-223` | Task 5 (Edge hardening) |
| `tests/edge/errors.test.ts` — `includes CORS headers on JSON responses for allowlisted origins` | `it.fails` | `jsonResponse` sets only `content-type: application/json`; zero CORS headers emitted across all 10 Edge Functions. | `supabase/functions/_shared/errors.ts:42-47` | Task 5 (Edge hardening) |
| `tests/edge/errors.test.ts` — `provides an OPTIONS CORS preflight handler in _shared/errors.ts` | `it.fails` | No `OPTIONS` preflight handler exists in `_shared/errors.ts` or any Edge entrypoint. | `supabase/functions/_shared/errors.ts:1-60` | Task 5 (Edge hardening) |
| `tests/edge/errors.test.ts` — `wrong-role authorization errors return HTTP 403 with code UNAUTHORIZED...` | `it.todo` | Plan §7.2 (L330) & §11 (L808) state wrong-role/non-admin returns HTTP `403` with `UNAUTHORIZED`, while `ERROR_HTTP_STATUS.UNAUTHORIZED` maps strictly to `401`. | `supabase/functions/_shared/errors.ts:30` | Technical lead decision |
| `tests/edge/scan.test.ts` — `maps SQLSTATE 23505 unique violations to ApiError(CONFLICT)` | `it.fails` | `unwrap()` ignores `result.error.code` (SQLSTATE), falling back to `INVALID` instead of `CONFLICT` (`BACKEND_PLAN §7.2`). | `supabase/functions/_shared/supabase.ts:35-42` | Task 5 (Edge hardening) |
| `tests/edge/scan.test.ts` — `formats already-used timestamp explicitly in Africa/Lagos timezone` | `it.fails` | `outcomeMessage` omits `timeZone: 'Africa/Lagos'` in `toLocaleTimeString`, rendering UTC on Edge runtime (`BACKEND_PLAN §2.2 #14`). | `supabase/functions/_shared/scan.ts:101-106` | Task 5 (Edge hardening) |
| `tests/edge/scan.test.ts` — `callerDriver rejects a frozen approved driver with FROZEN` | `it.fails` | `callerDriver` neither selects nor checks `drivers.status === 'frozen'` (`BACKEND_PLAN §6.3, §8.1`). | `supabase/functions/_shared/scan.ts:26-36` | Task 5 (Edge hardening) |

---

## 5. Outstanding Tests (Not Yet Runnable Locally)

**Verified absent from repo** (`supabase/tests/` does not exist; no hosted-dev CI job is enabled; inline logic in `supabase/functions/*/index.ts` is coupled to `Deno.serve(...)`):

| Outstanding Test | Why It Matters (Invariant / Risk) | What It Needs | Current Status |
|---|---|---|---|
| **pgTAP RPC invariants** (`settle_payment`, `purchase_bundle`, `issue_ticket_signed`, `redeem_ticket`, `send_gift`, `freeze_account`, `otp_*`, `admin_*`) | Proves DB-layer financial, single-redemption, and privilege invariants directly in Postgres transactions (catches SQL bugs like `freeze_account` adjustment & `redeem_ticket` CHECK crash). | Hosted dev DB access (`SUPABASE_DB_URL`), `pgtap` extension enabled on dev project, `pg_prove`/`psql` in CI (or Docker for local stack, which `BACKEND_PLAN §4` excludes), Olly's confirmation dev is safe. | Missing |
| **pgTAP RLS policy matrix (30 tables × 4 roles)** | Proves deny-by-default isolation across `anon`, `authenticated` (owner), `authenticated` (other user), and `admin` (`BACKEND_PLAN §13, §14, §18 #7`). | Same as pgTAP RPC invariants above. | Missing |
| **Real Postgres concurrency tests** (`Promise.all` ×2 confirms, confirm + webhook race, ×2 scans, `otp_verify` race, `redeem_ticket` replay race) | Mock JS is single-threaded; only real multi-connection Postgres tests prove `FOR UPDATE` locks and conditional `UPDATE ... WHERE status='pending'` hold under real races. | Hosted dev project (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` for webhook/setup), deployed Edge Functions, Olly's confirmation dev is safe. | Missing |
| **Authz matrix against real RLS & RPC grants** | Verifies cross-user reads return empty/404, rider→admin RPC fails with `UNAUTHORIZED`, unapproved/frozen driver scan fails, frozen rider writes fail, and `authenticated` cannot call `settle_payment` or `public.notify()`. | Hosted dev project + test credentials + CI secrets. | Missing |
| **Inline Edge Function logic (`supabase/functions/*/index.ts`)** — `novac-webhook` status mapping (`includes('success')` matching `'unsuccessful'`) & non-atomic `webhook_events` insert (`:52-89`); `scan-verify` stale expired QR path (`:32-48`); `scan-sync` missing `scope: 'offline'` check, `[iat, exp]` window, `Date.toISOString()` crash (`:60-118`); `otp` single-provider dual-channel bug, missing prod guard on `OTP_DEV_RETURN_CODE`, missing IP pass-through, email hyphen stripping (`:54-117,149-162`); `payments` missing amount range check before `adapter.initiate()` (`:170-175`); `issue-credential` `lagosDayEndMs` & `refresh` missing frozen check (`:122-128,193-233`); `driver-provision` phone normalization, compensating `deleteUser`, `ban_duration: '0h'` (`:29-31,117-137,148`); `keys-current` ascending vs descending sort (`:23,31`); `push-subscribe` SSRF & `push-dispatch` outbox claim/retry (`:56-159`) | All of this business logic is inline inside `Deno.serve(...)` handlers and cannot be unit-tested without refactoring/extracting handler helpers. | **Needs extraction seam, scheduled in Task 5** (do not refactor during Task 2). | Missing (needs extraction seam in Task 5) |
| **Live Edge HTTP / JWT / CORS integration & real browser Web Push delivery** | Proves Supabase gateway `verify_jwt` behavior, browser CORS preflight (`OPTIONS`) against deployed functions, and end-to-end decryption by a real browser push service (FCM/Mozilla/Apple) once Task 5 fixes `_shared/webpush.ts`. | Hosted dev project with deployed Edge Functions, configured VAPID secrets & Vault cron, and real browser subscription test. | Missing |
| **Supabase-mode dual contract execution** (`golden-paths.contract.test.ts` supabase suite) | Proves `src/server/supabase.ts` row→DTO mapping and end-to-end UI transport contract match the mock (catches `initiateTopUp`/`cancelTopUp` double-mapping and `redeemOfflineCredential` offline bug). | Hosted dev project (`VITE_API_MODE=supabase`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SHUTTLR_CONTRACT_TARGET=dev`) + Olly's confirmation dev is safe. | Harness committed (skipped by default) |
| **Migration-from-empty gate** (`supabase db push` from scratch) | Proves all 15+ migrations apply cleanly in order on a fresh Postgres 17 instance without hidden manual dashboard state (`BACKEND_PLAN §11 Phase 1, §13`). | `SUPABASE_ACCESS_TOKEN` + disposable hosted Supabase project (or Docker, which is excluded by §4) + Supabase CLI. | Missing |
| **Edge cold-start latency measurement** (`scan-verify`) | Informs boarding-gate UX risk (`BACKEND_PLAN §11 Phase 0, §16`). **Note:** No specific numeric latency target is documented in `BACKEND_PLAN.md`; do not invent one without a team decision. | Hosted dev project with deployed `scan-verify` function and repeatable benchmark script. | Missing |

---

## 6. Limitations of the Mock Backend

**Verified** — What the local Vitest mock suite (`src/server/*.mock.ts`) **cannot** prove:

- **Postgres transactions & locking:** `mutateServer()` runs synchronously on one JS thread; it cannot prove `SELECT ... FOR UPDATE`, advisory locks, serialization conflicts, or multi-connection races.
- **Row Level Security (RLS) & grants:** The mock uses an in-memory `localStorage` JSON blob; it cannot verify Postgres RLS policies, `REVOKE ALL FROM PUBLIC`, `SECURITY DEFINER` privilege escalation, or `service_role`-only RPC boundaries.
- **SQL constraints, triggers & `pg_cron`:** Cannot catch `CHECK` constraint violations (e.g. `scans.result`), unique indexes, `handle_new_user` triggers, or `pg_cron`/`pg_net`/Vault jobs.
- **Edge Function runtime:** While all 6 `_shared/*.ts` modules are now unit-tested under Vitest in Node, local tests cannot verify deployed Deno HTTP routing, gateway `verify_jwt` enforcement, live CORS preflight, real browser push service decryption, or live Termii/Resend/Novac HTTP contracts.
- **`src/server/supabase.ts` transport mapping:** Mock-mode tests do not execute `src/server/supabase.ts` row→DTO mappers, error-code translation, or client-side `keys-current` caching.
- **Real IndexedDB:** `src/services/sync.test.ts` stubs `@/lib/idb` with a faithful cloning in-memory store rather than browser IndexedDB.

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
| `verify` | Yes | `npm ci` → `npm run typecheck` → `npm test` → `npm run build` | Verifies TypeScript, all Vitest suites (mock + `it.fails` defect pins + scanner self-test), and default mock-mode production build. |
| `build-supabase-mode` | Yes | `npm ci` → `npm run build` (with `VITE_API_MODE=supabase` and fake public placeholders) → `node scripts/scan-dist-secrets.mjs dist` | Smoke-tests the Supabase-mode bundle and verifies zero server secrets/private keys leaked into `dist/` (`BACKEND_PLAN §10, §13, §14, §18 #7`). |
| `dependency-audit` | **No** (`continue-on-error: true`) | `npm audit --audit-level=high` | Advisory dependency audit (`BACKEND_PLAN §14`) until any findings are triaged. |
| *(Commented placeholder)* `hosted-dev-integration` | **Not enabled** | Commented out in `.github/workflows/ci.yml` | Documents future hosted-dev pgTAP & Supabase contract job and its required secret NAMES (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_DEV_PROJECT_REF`, `SUPABASE_DEV_URL`, `SUPABASE_DEV_ANON_KEY`, `SUPABASE_DEV_DB_URL`). Intentionally absent until Olly's go-ahead and CI secrets are configured. |

No CI job currently deploys, pushes migrations, links Supabase projects, or touches any live service.

---

## 9. Documentation Discrepancies Observed (Verified)

- **`CONTRIBUTING.md` (`pnpm` vs `npm`):** `CONTRIBUTING.md:21,66` references `pnpm install` and `pnpm test`, while `BACKEND_PLAN.md §12` requires npm with a single root `package-lock.json` and no second package manager. (Policy text in `CONTRIBUTING.md` was intentionally left untouched in this task.)
- **`README.md`:** Still describes the repository as a browser-only mock demo without backend infrastructure, despite Phases 1–11 being committed on `backend`.
- **`docs/BACKEND_PLAN.md`:** Header (`L3`) still states `Draft for team review (plan only — no backend code scaffolded yet)`; §10/§14 state `verify_jwt=false` on 2 functions whereas `supabase/config.jsonc:475-485` sets `verify_jwt: false` on 3 functions (`otp`, `keys-current`, `novac-webhook`); §15 lists 3 environments (`dev`, `staging`, `prod`) whereas `docs/RUNBOOK.md:5-8` lists 2 (`dev`, `prod`).
- **Offline store path note:** The IndexedDB module is located at `src/lib/idb.ts` (not `src/services/idb.ts`).
