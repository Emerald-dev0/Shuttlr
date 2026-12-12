# Shuttlr Decisions & Policy Register (Section 17 Reconciliation)

> **Evidence convention:** Every code claim below is **Verified** directly from the repository as of **2026-12-12**; live hosted settings or vendor contracts not inspectable in the repo are marked **Unverified**. Original defaults in [`BACKEND_PLAN.md §17`](./BACKEND_PLAN.md) remain intact there; this document reconciles each item against actual code and records locked policies, working assumptions, and known limitations.

---

## 1. Locked Authoritative Policy (Non-Negotiable)

### Account Freeze & Unfreeze (`BACKEND_HANDOVER.md §1 #7` & `§2`)

> *"Frozen accounts cannot board, gift, or spend. Freeze blocks sign-in, wallet ops and boarding; unfreeze is an admin/support operation after identity verification."*

- **Status:** **Authoritative (Locked)** — derived directly from [`BACKEND_HANDOVER.md`](./BACKEND_HANDOVER.md#L40-L41) and [`BACKEND_HANDOVER.md §2`](./BACKEND_HANDOVER.md#L60-L61).
- **Client reality (Verified):** No UI path and no client transport method allows a rider or driver to unfreeze themselves (`auth.unfreezeAccount` was removed from both `src/server/supabase.ts` and `src/server/client.mock.ts`, verified by `src/server/supabase.test.ts` and `src/state/session.test.ts`). `supabase/functions/driver-provision/index.ts` restricts `unban-user` strictly to admins (`_shared/auth.ts`).
- **Database gap (Verified):** `supabase/migrations/20261210144000_auth.sql:119-182` still grants `unfreeze_account()` to `authenticated` and still allows `freeze_account(p_adjustment, ...)` to adjust wallet balance. Both are queued for Olly's corrective migration ([`PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md)).

---

## 2. Section 17 Open Decisions Register — Code vs Plan

| # | Decision | Documented Default (`BACKEND_PLAN.md §17`) | What the Code Actually Does *(Verified)* | Status | Who Decides |
|---|---|---|---|---|---|
| 1 | Logic placement: RPC-first vs Edge-owned transactions | **RPC-first** (§4): invariants in Postgres, Edge only for signing/Novac/push/Auth-admin | Implemented RPC-first across 15 SQL migrations (`supabase/migrations/`) and 10 thin Edge Functions (`supabase/functions/`). | **Confirmed in code** | Engineering team (done) |
| 2 | Auth model: Supabase Auth (shape-branched) vs custom sessions | **Supabase Auth** (§8.1); rider phone+password login dropped in v1 | Implemented in `src/server/supabase.ts:378-415` (`@` → email login for riders/admins; otherwise phone login for drivers). Login UI copy updated (`src/features/auth/Login.tsx`). | **Confirmed in code** | Engineering team (done) |
| 3 | Provider readiness: stubbed mock staging vs real Novac/SMS now | **Stubbed parity** (§8.3/§8.1) until credentials land | `NOVAC_MODE=mock` (`MockNovacAdapter` backed by `dev_novac_settlements`) and `OTP_PROVIDER=console` are default. `RealNovacAdapter` and Termii/Resend adapters exist in code (`_shared/novac.ts`, `otp/index.ts`) but are **Unverified** against live vendors. | **Working assumption** *(hackathon: stay mock/console)* | Product / Ops (post-hackathon) |
| 4 | Currency unit | Integer naira end-to-end v1; adapter converts if Novac demands kobo | Integer naira enforced across schema, `validateTopUpInput` (`_shared/novac.ts:229-254`, ₦100–₦500,000), and UI. Real Novac kobo vs naira requirement is **Unverified** until sandbox docs arrive. | **Working assumption** *(unverified with vendor)* | Product + Novac docs (Phase 11) |
| 5 | Refunds for expired/never-scanned issued tickets | No auto-refund v1 (demo parity); support grants manual inventory credit via admin adjustment (audited) | No automated refund exists (matches demo & `BACKEND_HANDOVER.md §1 #3`). Audited admin manual inventory adjustment RPC/UI is **not built**. **Verified in repo:** no rider, driver, or admin screen or test in the app requires refunds or manual adjustments; whether an external hackathon demo script asks for one is **Unresolved** from the repo alone. | **Unresolved** *(default confirmed for no auto-refund; manual adjustment unbuilt)* | Product / Hackathon lead |
| 6 | Offline credential eligibility | Any active rider/route, service-day expiry (demo parity); revisit with fraud data | Any active rider can issue `scope: 'offline'` credentials expiring at end of service day (`issue-credential/index.ts`). Both `supabase.ts`, `client.mock.ts`, and `scan-sync` reject `scope: 'online'` credentials offline (`§2.2 #10`); DB-level `redeem_ticket` enforcement is queued in [`PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md). | **Confirmed in code** *(SQL backstop pending)* | Product (post-launch fraud review) |
| 7 | Idempotency keys | Adopt `idempotency_keys` on confirm/issue/gift/purchase in Phase 4 alongside natural keys | `idempotency_keys` table exists (`20261210143000_initial_schema.sql:428-435`) and is used by `purchase_bundle`, `issue_ticket_signed`, and `send_gift`. **Defect verified:** PK is `(user_id, key)` instead of `(user_id, operation, key)` — queued in [`PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md). | **Confirmed in code** *(PK fix pending SQL migration)* | Olly (migration) |
| 8 | Rate limits | Auth built-ins; in-RPC: OTP 3/h/identifier + 10/h/IP, 5 attempts; directory 30/min/user; scan-verify 60/min/driver | **Partial:** `otp_create_challenge` enforces 3/h/identifier and `otp_verify` enforces 5 attempts (`20261210144000_auth.sql`). **Missing in SQL:** OTP 10/h/IP (`otp_challenges.ip` is stored but uncounted), `directory_search` 30/min/user, `scan-verify` 60/min/driver, and `username_available` rate limits — all queued in [`PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md). Auth built-in limits are **Unverified** (dashboard). | **Unresolved** *(partial in code; remaining limits need SQL migration & dashboard tuning)* | Olly + Engineering team |
| 9 | Session renewal | Supabase Auth defaults (refresh rotation, platform expiry) — no custom sliding logic v1 | `src/server/supabase.ts:49` uses `createClient(..., { auth: { persistSession: true, autoRefreshToken: true } })` with offline-resilient `resumeSession()`. | **Confirmed in code** | Engineering team (done) |
| 10 | Analytics home | In-DB aggregates v1 (§8.8); warehouse later if volume demands | Implemented as SQL RPCs (`admin_overview`, `admin_revenue`, `admin_demand`, `admin_week_series`). **Defect verified:** `admin_demand` double-counts hour `h+1` (`peakShare` can exceed 100%) — queued in [`PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md). | **Confirmed in code** *(SQL bug fix pending)* | Engineering team / Olly |
| 11 | Signing-key custody | Edge-secret JWKs v1 + rotation runbook (§8.4); KMS only if second platform appears | Private JWKs read from Edge secret `SIGNING_PRIVATE_KEYS_JWK` (`_shared/crypto.ts`, `issue-credential/index.ts`); public halves published from `signing_keys` via `keys-current` (newest-active ordering aligned with `issue-credential`). Rotation runbook documented in [`RUNBOOK.md`](./RUNBOOK.md). | **Confirmed in code** | Security / Ops |
| 12 | OTP providers | SMS: Termii (NG-first) proposed; email: Resend/SES-class. Console provider is dev-only | `otp/index.ts` implements `console`, `sms` (Termii), and `email` (Resend) globally via `OTP_PROVIDER` (no per-channel split yet). **Hackathon working assumption:** keep `OTP_PROVIDER=console` (`OTP_DEV_RETURN_CODE` dev-only, blocked on prod by `_shared/otp.ts`). | **Working assumption** *(real providers deferred post-hackathon)* | Product / Ops (Phase 11) |
| 13 | Driver initial credential + credential-doc upload | Approval provisions phone Auth user with out-of-band temp password (§8.7); doc upload deferred from v1 | **Verified in code:** `driver-provision/index.ts:139-149` creates the Auth user with a generated `tempPassword` and returns it once in the HTTP JSON body; `src/server/supabase.ts:1022-1050` intentionally discards `tempPassword` (never stored, displayed, or logged); `src/features/admin/Approvals.tsx` has no password-display or invite UI. Credential doc upload is deferred (metadata-only). | **Needs product decision** *(unresolved before public launch)* | Product / Operations |
| 14 | `fareByRoute` / revenue definitions (§8.8) | Top-up cash-in for revenue headline; document choice in contract tests | `admin_revenue` (`20261210155500_fix_admin_aggregates.sql`) computes top-up cash-in for headline revenue and derives `fareByRoute` from rides × base fare; `Demand.tsx` labels derived route value explicitly in Supabase mode. | **Confirmed in code** | Product / Engineering |
| 15 | Rider phone identity (restoring phone+password login) | Deferred; revisit when SMS OTP exists to link identities | Not implemented in v1 (deliberate delta documented in `BACKEND_PLAN.md §8.1` and `Login.tsx` hint copy). | **Confirmed in code** *(deferred post-launch)* | Product (post-launch) |

---

## 3. Additional Open Items & Measurements

### HTTP Status for Wrong-Role `UNAUTHORIZED` (`401` vs `403`)
- **Discrepancy (Verified):** `BACKEND_PLAN.md §7.2` (`L330`) and `§11 Phase 8` (`L808`) state wrong-role/non-admin callers should receive HTTP `403` with `{ code: 'UNAUTHORIZED' }`, whereas `supabase/functions/_shared/errors.ts:30` maps `UNAUTHORIZED` strictly to HTTP `401`.
- **Status:** **Unresolved** — pinned as `it.todo` in `tests/edge/errors.test.ts`; awaiting technical lead decision (split into a `FORBIDDEN` code vs status override on `ApiError`).

### Edge Function Cold-Start Latency (`scan-verify`)
- **Status:** **Unmeasured / No target documented (Verified).**
- **Repo reality:** No cold-start benchmark script or measurement exists in the repository, and `BACKEND_PLAN.md` defines **no numeric latency target**. Do not invent a target; measure `scan-verify` cold- and warm-start latency against the hosted dev project once Olly grants approved access (see [`OLLY_ACTIONS.md`](./OLLY_ACTIONS.md)).

### Hackathon Working Assumptions *(Not Formal Product Decisions)*
- Mock mode (`VITE_API_MODE=mock`) remains the default and likely hackathon demo path.
- Integration testing targets the existing hosted dev project (`bbbiwdawiojuujqqpzhp`) **only after Olly confirms it is safe**; no staging project and no hosted frontend are provisioned.
- `NOVAC_MODE` stays `mock`; `OTP_PROVIDER` stays `console` (`OTP_DEV_RETURN_CODE` dev-only, never prod).

---

## 4. Known Architectural Limitations *(Verified)*

1. **Admin-initiated freeze access-token window (Item 6 of DoD):**
   - `driver-provision/index.ts:166-175` sets `ban_duration: '876000h'` on `ban-user` and calls `service.auth.admin.signOut(token, 'global')` on self-freeze. Because GoTrue's `auth.admin.signOut(jwt, scope)` accepts a user JWT rather than a `userId` (verified in `node_modules/@supabase/auth-js/dist/module/GoTrueAdminApi.d.ts:61`), an **admin-initiated** freeze of another user cannot call `admin.signOut` for them; the target's already-issued access JWT remains syntactically valid until its expiry (typically ~1 hour), while refresh/re-login are blocked by `ban_duration` and Edge/SQL `status = 'frozen'` checks restrict what the user can do during that window.
   - **RECOMMENDATION *(not a documented decision — flagged for Olly's review because it touches the `auth` schema)*:** Add a `service_role`-only `SECURITY DEFINER` SQL function that deletes the target user's rows in `auth.sessions` / `auth.refresh_tokens` (or calls GoTrue's internal revocation path if supported) and invoke it from the freeze path. Tracked in [`PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md).
2. **`push-dispatch` gateway JWT reliance:**
   - `supabase/functions/_shared/webpush.ts:84-108` (`isServiceRoleDispatchBearer`) checks the Bearer token's decoded JWT `role === 'service_role'` claim without re-verifying the cryptographic JWT signature, because the legacy service-role JWT stored in Vault differs from the platform-injected `SUPABASE_SERVICE_ROLE_KEY` secret (see [`RUNBOOK.md`](./RUNBOOK.md#L52-L57)). Security therefore depends on `push-dispatch` keeping `verify_jwt: true` at the Supabase gateway (never deploy with `--no-verify-jwt`).
3. **Offline verification stale-key window:**
   - `src/server/supabase.ts` caches `keys-current` public keys in `localStorage` + IndexedDB `meta` and intentionally uses a stale-while-offline fallback past the 1-hour TTL so offline boarding does not fail mid-shift. Consequently, a signing-key rotation is not seen by an offline driver handset until it reconnects online (retired keys remain published in `keys-current` to preserve validity of in-flight credentials during rotation).
4. **Open database grant on `unfreeze_account()`:**
   - Although `auth.unfreezeAccount` has been removed from the client transports (`src/server/supabase.ts` and `src/server/client.mock.ts`), `public.unfreeze_account()` remains `GRANT EXECUTE ... TO authenticated` in Postgres (`20261210144000_auth.sql:182`) until Olly applies the corrective migration in [`PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md).
