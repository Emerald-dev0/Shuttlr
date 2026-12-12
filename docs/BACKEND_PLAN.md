# Backend Implementation Plan — Shuttlr (Supabase)

**Status:** Draft for team review (plan only — no backend code scaffolded yet)
**Date:** 2026-12-10
> **Status annotation (2026-12-12, Verified):** Phases 1–11 backend code (15 SQL migrations in `supabase/migrations/`, 10 Edge Functions in `supabase/functions/`, and `src/server/supabase.ts`) plus Section 13–14 test foundation, CI workflow, pgTAP suites (authored, unexecuted), Edge hardening, and frontend Supabase-mode parity fixes are implemented on branch `backend`. Original plan text below is preserved verbatim; see dated status annotations in §§7, 10, 13–19 and companion trackers ([`TESTING.md`](./TESTING.md), [`DECISIONS.md`](./DECISIONS.md), [`DOD_TRACKER.md`](./DOD_TRACKER.md), [`PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md), [`OLLY_ACTIONS.md`](./OLLY_ACTIONS.md)).
**Decisions taken for this draft:** TypeScript throughout · **Supabase is the only backend
host** (Postgres + Auth + Edge Functions + cron; no separate API server/container platform) ·
logic lives in Postgres RPCs, Edge Functions only where Postgres cannot (signing, Novac,
push) · no real Novac credentials yet (mock adapter until keys exist)
**Companion docs:** [`BACKEND_HANDOVER.md`](./BACKEND_HANDOVER.md) is authoritative for *intent*
and invariants; the mock code in `src/server/*` is authoritative for *behaviour*. This plan is
the engineering route from the demo to production behind the same interfaces. It supersedes an
earlier draft built around a separately-hosted Node API service and an external Postgres
provider — both are replaced by Supabase below.

> **How to use this doc:** review §4 (stack) and §17 (open decisions) first. Defaults are
> recorded for the three decisions that change the design (auth model, logic placement,
> provider readiness) — flag disagreement there before Phase 0 starts. Nothing in §11 starts
> until the Phase 0 spike validates the Supabase choices.

---

## 1. Summary

Replace the in-browser mock backend (localStorage blob, browser-signed credentials, demo
payment settlement) with **Supabase as the sole backend platform**:

- **Postgres** is the only source of truth — SQL migrations, Row Level Security deny-by-default,
  and `SECURITY DEFINER` RPC functions that own every multi-write transaction.
- **Supabase Auth** owns identities, password hashing and sessions (JWT); profile tables
  (`riders` / `drivers` / `admins`) linked to `auth.users` carry role and domain status.
- **Edge Functions** (Deno/TypeScript, part of the Supabase project — not a separate host)
  handle only what Postgres cannot: ECDSA credential signing (WebCrypto), the Novac adapter
  (initiate/verify/webhook, secrets), and VAPID push dispatch.
- **pg_cron** handles sweeps (ticket expiry housekeeping, webhook-event TTL, push outbox drain).
- A **frontend transport switch** (`VITE_API_MODE=mock|supabase`) so every screen keeps calling
  `@/server/*` unchanged, with the mock remaining the default until cutover. The frontend
  itself is a static build; there is no backend server to deploy, scale, or keep awake.

The three doctrines from the demo are preserved as database-level guarantees, not conventions:

1. **Payment truth** — wallet credited in exactly one RPC (`settle_payment`), guarded by a
   conditional `UPDATE … WHERE status='pending'`, callable only by the service role from the
   Novac adapter after gateway verification. Concurrent confirm + webhook credit at most once.
2. **Ticket truth** — redemption is one atomic conditional update
   (`… SET state='used' WHERE state IN ('active','offline-ready')`); duplicates flag, never pass.
3. **Offline honesty** — sync re-verifies every QR server-side, is idempotent per client scan id,
   and flags duplicates instead of dropping or double-applying them.

---

## 2. Ground truth from the codebase (what the plan must fit)

### 2.1 Current shape

| Piece | File | Role today |
|---|---|---|
| Domain model | `src/types.ts` | Single source of truth; **no imports** — shared with Edge Functions and used to shape RPC/DTO returns |
| Rider/driver API | `src/server/client.ts` | `auth`, `wallet`, `tickets`, `gifts`, `rides`, `drivers` |
| Admin API | `src/server/admin.ts` | `admin.*` incl. seeded analytics |
| Catalog | `src/server/catalog.ts` | `routes`, `support`, `directory` |
| Notifications | `src/server/notifications.ts` | Inbox, prefs, local-only "push" |
| Crypto | `src/server/crypto.ts` | Browser ECDSA sign/verify (sessionStorage keypair) — ports almost verbatim to Edge (Deno has the same WebCrypto) |
| Mock DB + seed | `src/server/db.ts`, `seed.ts` (ServerState, ~25 collections) | localStorage `shuttlr:server:state:v3` |
| Payment adapter | `src/services/novac.ts` | `PaymentGateway` interface + mock settlement map |
| Sync engine | `src/services/sync.ts` + `src/lib/idb.ts` | IndexedDB queues: `redeem-offline`, `confirm-topup`, `mark-notifications-read` |
| Session store | `src/state/session.ts`, `src/server/shared.ts` | Persisted `{token, userId, role, expiresAt}`; store calls `auth.logIn/signUp`, `resumeSession()` |
| Tests | `flows.test.ts` (top-up exactly-once, boarding lifecycle), `crypto.test.ts` (credential tests) | Become contract/integration tests (§13) |

UI code imports **only** from `@/server/*` — plus two demo-only exceptions the cutover must gate:
`serializeCredential` in `BoardingPass.tsx` (pure serialization, stays client-side) and
`resetServerState` in `Settings.tsx` (mock-only, hide in supabase mode). Driver registration
today collects **no password or email** (`drivers.register` = name/phone/driverId) and applied
drivers get no login credential in the mock — production approval must provision one (§8.7).

### 2.2 Mock behaviours that must NOT be ported (fix in production)

| # | Mock behaviour | Production fix |
|---|---|---|
| 1 | `wallet.transactions(userId)` ignores `userId`, returns everyone's ledger (`client.ts`) | `wallet_transactions.rider_id` NOT NULL; RLS + RPCs scope to the JWT user |
| 2 | `support.list(userId)` ignores `userId`, returns all requests (`catalog.ts`) | Own-rows RLS policy; admins get a separate admin RPC |
| 3 | `purchaseBundle(userId, qty, fareConfig)` trusts a **client-supplied** fare config | RPC loads the `fare_config` row itself; client sends only `qty` |
| 4 | `admin.overview` adds a hardcoded `+2860` rides baseline and fake needs-attention items; `revenue`/`demand` read a seeded analytics blob (`admin.ts`) | Real SQL aggregates over `rides`/`scans`/`payments`; sample-data labelling removed only when real data exists (§8.8/§18) |
| 5 | `drivers.dashboard` hardcodes Babatunde to 12 trips / ₦1200; `dailyTrips` falls back to a fake roster | Pure aggregates (`COUNT/SUM` by driver, today = `Africa/Lagos` day) |
| 6 | `auth.freezeAccount` does **not** invalidate existing sessions | Freeze sets status + bans the Auth user (Edge, service role) in the same operation; RPCs also re-check frozen status on every privileged call |
| 7 | `notifications.saveSubscription` returns `{durable:true}` unconditionally | `durable` = subscription stored **and** VAPID configured; otherwise `false` (no fake push) |
| 8 | Password = SHA-256(static salt); session token contains `Math.random()` | Supabase Auth (bcrypt at rest, managed sessions/JWT, refresh + revocation) |
| 9 | Expired QR in `verifyOnline` returns early **before** marking the ticket expired | Classifying a scan always runs the state machine: mark `expired` via conditional update |
| 10 | `redeemOfflineCredential` accepts `scope:'online'` credentials offline | Offline redemption requires `scope:'offline'`; online-scope QRs seen offline are rejected with a clear outcome |
| 11 | Identity is a client-supplied `userId` argument everywhere; admin actor params (`_adminEmail`) are unused | Identity comes **only** from the JWT (`auth.uid()` → profile helpers); supplied ids are ignored/cross-checked; non-owner reads → empty/404 |
| 12 | `gifts.findRecipient` returns full `RiderProfile[]` incl. email/phone | Minimal DTO `{id, fullName, username, handle}` — never email/phone |
| 13 | `PaymentIntent` and `WalletTransaction` types have no `userId` (`pushTx` discards it) | Internal `rider_id` columns (not exposed beyond the caller) |
| 14 | Day boundaries use the **device's** local midnight | `Africa/Lagos` service day computed in SQL; timestamps `timestamptz` (UTC) |

---

## 3. Target architecture

```
┌────────────────────────────── Browser (PWA, static Vite/React build) ──────────────────┐
│  features/*  →  state/* (zustand)  →  @/server/*  (same imports as today)               │
│                                            │                                            │
│                              mode switch: VITE_API_MODE=mock │ supabase                 │
│                                            │                                            │
│        mock:     src/server/*.mock.ts (existing code, localStorage)                     │
│        supabase: src/server/supabase.ts ── @supabase/supabase-js                        │
│                      reads  → PostgREST (.from) under RLS                               │
│                      writes → .rpc(...) Postgres functions (auth.uid() identity)        │
│                      privileged HTTP → .functions.invoke(...) Edge Functions            │
│                  offline verify (published public key) stays on-device                  │
└─────────────────────────────────────────────┬──────────────────────────────────────────┘
                                              │ HTTPS (publishable key + user JWT)
┌────────────────────────────── Supabase project (per environment) ──────────────────────┐
│  Auth: users, JWT sessions, bans                                                        │
│  Postgres: tables + RLS + views + SECURITY DEFINER RPCs (all transactions live here)    │
│  Edge Functions (Deno/TS): issue-credential · scan-verify · scan-sync                   │
│                            payments (initiate/confirm) · novac-webhook                  │
│                            keys-current · push-dispatch · driver-provision · freeze     │
│  pg_cron: expire sweep · webhook_events TTL · push outbox drain (pg_net → Edge)         │
│  Storage: (driver credential docs — deferred from v1)                                   │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

Design rules:

- **RPCs own transactions; routes/clients never chain writes.** Every multi-write operation
  (payment settlement, bundle purchase, ticket issue, gift, redemption, freeze) is **one**
  Postgres function. The one deliberate split is ticket issuance (§8.4): the Edge function
  signs first, then spends exactly one RPC to debit + insert — signing is the only step that
  cannot be transactional in SQL.
- **The client never supplies prices, balances, owners, or times that matter.** Amounts come
  from `fare_config`/route rows inside RPCs; owners from `auth.uid()`; `at` for offline scans
  is client-supplied but sanity-checked server-side (§8.6).
- **Notifications are written in the same transaction as the event** (`notify()` helper inside
  RPCs, as the mock does); push delivery is a post-commit outbox drain, preference-gated.
- **RLS is deny-by-default on every table.** Direct client table access is read-only and
  own-rows (or public catalog); there are no permissive INSERT/UPDATE policies for money or
  ticket tables — writes go through RPCs. `service_role` is used only inside Edge Functions.

---

## 4. Stack decisions

| Area | Decision | Rationale / alternative |
|---|---|---|
| Language | TypeScript (strict) everywhere: frontend, Edge Functions (Deno), shared `src/types.ts` | One language; Edge has the same WebCrypto as the browser, so `crypto.ts` ports directly |
| Database | **Supabase Postgres** (one project per environment: staging, prod) | The constraint. PITR/backups per project plan; region = closest available to NG users at creation |
| Schema/migrations | **SQL migrations** in `supabase/migrations/` via Supabase CLI (`supabase db push`); generated TS types via `supabase gen types` | Migrations are reviewable SQL — the same artefact the RPC-heavy design needs anyway. No ORM: PostgREST + RPCs are the data API |
| Reads | PostgREST `.from(...)` selects/views under RLS | Zero-code reads for wallet/tickets/rides/notifications/catalog; admin aggregates as views/RPCs returning DTO-shaped JSON |
| Writes | **PL/pgSQL RPCs** (`SECURITY DEFINER`, pinned `search_path`), role/ownership checks via profile helpers on `auth.uid()` | Invariants enforced in the database even if a client or Edge bug tries to bypass them; one function = one transaction (§8) |
| Edge Functions | Deno/TS in `supabase/functions/`; JWT verified by platform (`verify_jwt`) except `novac-webhook` and `keys-current`; shared code in `functions/_shared/` | Only for signing, Novac HTTP, push, and Auth-admin operations RPCs cannot perform. No separate host/container to run |
| Auth | **Supabase Auth**: riders/admins email+password; drivers phone+password (provisioned at approval, §8.7); profile rows keyed by `auth_id UNIQUE → auth.users(id)` | Managed hashing/sessions/reset/ban. Accepted cost: the single login box branches by identifier shape (§8.1) and rider phone+password login is dropped in v1 (phone remains the OTP/contact field) |
| OTP (phone verify, password reset) | Existing UI flows keep their shape: `otp_challenges` table (hashed codes, TTL/attempts), Edge `OtpProvider` sends (console in dev/staging → SMS/email in prod) | Supabase Auth's built-in OTP is channel-shaped differently from the mock UI; the table+Edge pair preserves semantics in all modes |
| Signing | Node/Deno-standard ECDSA P-256 via WebCrypto in Edge; private keys in **Edge secrets** (never in DB); public keys published from a `signing_keys` table; payload `version: 2` + `kid` (§8.4) | pgcrypto cannot do ECDSA signing; free to add `kid` before any real QR exists |
| Payments | `NovacAdapter` in Edge (`_shared/novac.ts`): `mock` persisted in a dev table, `real` stub until credentials arrive; settlement only via service-role RPC | Preserves demo UX in staging http-mode; real adapter is a config flip |
| Push | VAPID `web-push` from `push-dispatch` Edge function draining `push_outbox`; pg_cron + pg_net triggers it | Existing SW + settings UI already speak this protocol; honest `durable` (§8.9) |
| Scheduling | pg_cron jobs in migrations | No worker service: lazy expiry on read/scan is primary; cron is housekeeping only |
| Storage | Supabase Storage deferred (driver credential upload out of v1, §17) | When it lands: private bucket + signed URLs + RLS, no AV-scan claims until a scanner exists |
| Local dev | **Hosted dev/staging project**, linked via CLI (`supabase link`) — migrations by `db push`, Edge by `functions deploy`. **No Docker and no local stack** (team decision: the CLI local stack is not used anywhere) | Slower loop than local, accepted: one shared dev project, disciplined seed scripts, never prod. Integration tests (§13) run against the dedicated dev project, not localhost |
| Hosting | Staging/prod Supabase projects; frontend = static build (`VITE_API_MODE=supabase`) | Deploy = `db push` + `functions deploy` + static upload. No container platform anywhere |

---

## 5. Repository layout

The frontend root package (npm, `package-lock.json`) gains exactly one dependency
(`@supabase/supabase-js`). No workspaces, no second lockfile — Edge Functions resolve their
imports at deploy time. Backend artefacts live alongside the frontend:

```
supabase/
  config.jsonc                # project config: auth settings, per-function verify_jwt
  migrations/                 # timestamped SQL: tables, RLS, helpers, RPCs, views, cron
                              # reference data (routes, fares, buses) ships as an idempotent migration — see §6.4
  functions/
    _shared/                  # crypto.ts (ported from src/server/crypto.ts, +kid), novac.ts
                              #   adapter, auth.ts (JWT → profile resolution), errors.ts
    issue-credential/         # sign (online/offline) → rpc issue_ticket_signed / attach
    scan-verify/              # driver JWT → verify signature → rpc redeem_ticket
    scan-sync/                # per-scan loop → rpc redeem_ticket (clientScanId idempotent)
    payments/                 # initiate / confirm (Novac secrets; rpc via service role)
    novac-webhook/            # verify_jwt=false; signature → rpc settle_payment
    keys-current/             # public signing keys (kid, active/retired)
    push-dispatch/            # drains push_outbox, VAPID send, prunes dead subscriptions
    driver-provision/         # admin-only: create/ban Auth users (approval, freeze)
  tests/                      # pgTAP database tests (supabase test db)
scripts/
  seed-demo.mjs               # staging demo accounts via Auth Admin API (service role, local/CI only)
src/
  server/
    *.mock.ts                 # existing mock modules (git mv, history preserved)
    supabase.ts               # transport: same exported objects, supabase-js underneath (§9)
    client.ts / admin.ts / catalog.ts / notifications.ts   # thin mode-selected re-exports
  types.ts                    # + DTO interfaces extracted from mock modules (§9)
```

Frontend changes are confined to the cutover phase (§9): a mode switch, one transport module,
DTO extraction, and gating three demo-only UI affordances. No feature-component logic changes.

---

## 6. Database (Supabase Postgres)

### 6.1 Project specifics

- **Environments:** one Supabase project per environment (`dev`, `staging`, `prod`). Development
  and integration testing happen against hosted projects via `supabase link` — **no Docker, no
  CLI local stack** (`supabase start` is never used; team decision). PR preview branches are
  optional (paid-plan feature) and not assumed; disposable projects are created/deleted around
  test runs instead (§13).
- **Extensions:** `pg_cron` (sweeps/outbox), `pg_net` (cron → Edge push dispatch), `pgcrypto`
  (hashing helpers). Migrations enable them explicitly.
- **Region:** pick the region closest to the NG user base available at project creation; Edge
  Functions deploy to the project region, keeping scan-verify latency local.
- **Backups:** Supabase PITR/physical backups per project plan; restore drill in Phase 11. No
  manual dump/restore story is built in v1.
- **Roles:** app code never connects to Postgres directly. Clients use PostgREST with the
  publishable key + user JWT (`authenticated`/`anon` roles); Edge Functions use the service
  role for the few privileged RPCs. `SUPABASE_SERVICE_ROLE_KEY` is an Edge secret and must
  never reach the client bundle.

### 6.2 Conventions

- IDs: existing human string IDs for seeded entities (`rider-adaeze`, `route-mg-cc`, bus labels)
  so demo accounts/flows keep working in staging; new IDs generated server-side (`gen_random_uuid()`
  or the mock's prefixes — pick one per table and document it in the migration).
- Profile linkage: `riders/drivers/admins.auth_id uuid UNIQUE → auth.users(id)`, nullable while
  an application is unprovisioned (drivers). Role helpers `current_rider_id()`, `current_driver_id()`,
  `is_admin()` are `SECURITY DEFINER`/`STABLE` functions over `auth.uid()` — every RPC and RLS
  policy resolves identity through them, never from client arguments.
- Timestamps: `timestamptz` columns; mappers/RPC returns emit ms-epoch numbers (UI types unchanged).
- Money: **integer naira end-to-end in v1** (matches demo types). If Novac's contract turns out
  to speak kobo, conversion happens inside the real adapter only. (§17)
- Human refs (`TOP-#####`, `TCK-#####`, `GFT-#####`, `SCR-#####`, `SUP-#####`): Postgres
  **sequences** (one per prefix), formatted at write time — replaces the mock's `meta.counters`.
- Every table: `created_at timestamptz NOT NULL DEFAULT now()`. Mutable entities also
  `updated_at`. Deletes are physical; money/ticket history is never deleted.

### 6.3 Tables

Derived from `ServerState` (`seed.ts`) + internal columns the mock lacked (§2.2 #13). Passwords
and sessions are **not** tables here — they live in Supabase Auth.

| Table | Key columns / constraints |
|---|---|
| `riders` | `id` PK, `auth_id` UNIQUE FK→`auth.users` NULL→set at signup, `full_name`, `username` UNIQUE (lowercased), `email` UNIQUE (lowercased), `phone`, `handle`, `status` (`pending-verification\|active\|frozen`), `phone_verified_at` NULL, `created_at` |
| `drivers` | `id` PK, `auth_id` UNIQUE FK NULL (set at approval/provisioning), `full_name`, `phone` UNIQUE, `driver_id` UNIQUE (natural key, e.g. `DRV-0061`), `verification` (`pending\|approved\|rejected`), `bus_id` FK→buses (nullable), `status` (freeze, mirrors rider), `created_at` |
| `admins` | `id` PK, `auth_id` UNIQUE FK, `full_name`, `email` UNIQUE, `title` |
| `otp_challenges` | `id`, `identifier`, `channel`, `code_hash`, `attempts`, `expires_at`, `consumed_at` NULL, `created_at`; index `(identifier, created_at)` for rate limits (§8.1) |
| `routes` | `id` PK, `label`, `from_stop`, `to_stop`, `direction`, `fare` (naira int > 0), `status` (`active\|draft`), `stops jsonb`, `weekday_passengers`, `updated_at` (bus ids derived by join in the read view/mapper) |
| `fare_config` | singleton row (`id=1`): `base_ticket`, `bundles jsonb`, `changed_by`, `note`, `updated_at` |
| `fare_rules` | `id`, `name`, `scope`, `amount`, `status`, `updated_at` |
| `buses` | `id` PK, `label` UNIQUE (`OAU-014`), `capacity`, `route_id` FK NULL, `driver_id` FK NULL (unique — one bus per driver in v1), `shift`, `status` (`assigned\|available\|pending`) |
| `driver_applications` | `id`, `full_name`, `phone`, `driver_id`, `status`, `submitted_at`, `bus_assignment_id`, `notes`; partial unique index on `phone` where `status='pending'` (mock dedupes pending applications) |
| `wallets` | `rider_id` PK/FK, `balance` int ≥ 0 CHECK, `tickets` int ≥ 0 CHECK |
| `wallet_transactions` | `id`, `rider_id` FK NOT NULL, `kind`, `status`, `title`, `detail`, `amount` (signed), `balance_after`, `ref` UNIQUE, `payment_id` FK NULL, `route_label`, `passengers`, `remaining_tickets`, `at` |
| `payments` | `id`, `rider_id` FK NOT NULL, `provider`, `purpose='wallet-topup'`, `amount`, `status` (`pending\|completed\|failed\|cancelled`), `internal_ref` UNIQUE (`TOP-#####`), `gateway_reference` UNIQUE NULL (Novac's), `authorization_url`, `failure_reason`, `settled_at`, `created_at` |
| `webhook_events` | `provider`, `gateway_reference` UNIQUE, `payload jsonb`, `processed_at` — idempotency ledger for Novac retries (TTL ≥ 30 days, pruned by cron) |
| `dev_novac_settlements` | **Staging-only:** `gateway_reference` PK, `outcome`, `settled_at` — durable stand-in for the mock adapter's in-memory map (Edge instances are ephemeral). Never enabled in prod (`NOVAC_MODE=real`) |
| `tickets` | `id` PK, `rider_id` FK, `route_id` FK, denormalised snapshots (`route_label`, `from_stop`, `to_stop`, `fare_each`, `amount`, `passengers`), `state`, `source`, `credential_payload jsonb` + `signature` + `kid` (**not** the serialized QR), `issued_at`, `expires_at`, `used_at`, `used_by_driver_id`, `used_by_driver_name`, `used_by_bus`; index `(rider_id, issued_at DESC)` |
| `ticket_credits` | Inventory ledger: `id`, `rider_id`, `qty` (signed), `reason`, `ref` UNIQUE, `at` — explains every `wallets.tickets` movement (bundle, gift, refund/recovery) |
| `gifts` | `id`, `from_id`/`to_id` FK→riders, denormalised names/handle, `qty`, `unit_fare`, `ref` UNIQUE, `status`, `at` |
| `rides` | `id`, route/rider/driver/bus snapshots (as mock), `passengers`, `fare_each`, `amount`, `ticket_id` FK, `at`, `receipt_ref` UNIQUE, `verification` (`online\|offline`), `reconciled`; index `(driver_id, at)`, `(rider_id, at)` |
| `scans` | `id`, `driver_id`, `ticket_id`, `at`, `result` (mock enum), `passengers`, `offline bool`, `client_scan_id` + UNIQUE `(driver_id, client_scan_id)` for sync replay safety (§8.6); NULL for online scans |
| `notifications` | `id`, `user_id` (any role), `category`, `title`, `body`, `url`, `read`, `at`; index `(user_id, at DESC)`; cap 80/user enforced in `notify()` |
| `notification_preferences` | `user_id` PK, category bools ×6, `push_enabled` |
| `push_subscriptions` | `id`, `user_id`, `endpoint` UNIQUE, `keys jsonb`, `created_at` (multiple devices per user — mock stored one) |
| `push_outbox` | `id`, `notification_id` FK, `user_id`, `status` (`pending\|sent\|dead`), `attempts`, `created_at` — written in-txn by `notify()`, drained by cron→Edge |
| `support_requests` | `id`, `user_id` FK NOT NULL (internal), `topic`, `subject`, `message`, `ref` UNIQUE, `status`, `at` |
| `flagged_tickets` | `id`, `ticket_ref`, `ticket_id` FK NULL (mock flags synthetic refs too), `issue` enum, `bus`, `driver`, `status`, `raised_at` |
| `admin_actions` | Append-only audit: `id`, `admin_id`, `action`, `target`, `detail jsonb`, `at` |
| `signing_keys` | `kid` PK, `public_key_jwk jsonb`, `status` (`active\|retired`), `created_at` — public halves only; private halves exist solely as Edge secrets |
| `idempotency_keys` | `(user_id, key)` PK, `operation`, `response jsonb`, `created_at` — adopted for confirm/issue/gift in Phase 4 (§7.5); pruned by cron after 24h+ |

Plus the RPC/view surface of §7 (helpers `current_rider_id()` etc., `notify()`, `fail()`,
and one function per write operation / admin aggregate).

### 6.4 Seed

Two layers, deliberately separate:

- **Reference data as migration**: routes, fare config/rules, and buses ship in an idempotent
  migration (`20261210151500_reference_seed.sql`, `ON CONFLICT DO NOTHING`) because the
  hosted-only workflow has no `db reset` seed step — the same migration seeds dev, staging,
  and prod identically. Contains no credentials. (Bus→driver assignments are demo-account
  data and are set by the script below, not the migration.)
- **`scripts/seed-demo.mjs`** (dev/staging projects only, service-role key from env, never CI-prod):
  creates the Auth users for demo accounts (`adaeze@…`, drivers by phone, `ops@shuttlr.ng`,
  password `demo1234`) and their profile/wallet rows, mirroring `src/server/seed.ts` shapes.
  The seeded analytics blob is **not** ported — admin aggregates compute from real rows (§8.8);
  the mock keeps its blob for demo mode. Prod bootstrap creates only routes/fares/buses + the
  first admin (Auth user created by hand in the dashboard, profile row by SQL).

---

## 7. API surface (transport contract)

There is no bespoke HTTP API to design — the contract is PostgREST reads + named RPCs + five
Edge functions. The frontend transport (§9) presents the mock's exported objects unchanged, so
the mapping below is an implementation contract for `src/server/supabase.ts` and the tests,
not something UI code ever sees.

### 7.1 Identity & authorisation model

- Identity is `auth.uid()` from the user JWT. RPC helpers resolve it to a rider/driver/admin
  profile; **no RPC accepts a user id as authority** (ids in args are cross-checked or ignored).
- Direct reads: RLS policies — own-rows for rider/driver tables, `status='active'` (plus
  `fare_config`) readable by `anon`/`authenticated` for the public catalog, admin-readable
  tables gated by `is_admin()`.
- Writes: RPCs check role/ownership/frozen/approved inside the function. Service-role-only
  RPCs (`settle_payment`, `issue_ticket_signed`, `redeem_ticket`, …) are `REVOKE`d from
  `anon`/`authenticated` and reachable **only** from Edge Functions after they have
  authenticated the caller and (where applicable) verified the credential/gateway result.
- Frozen riders: profile `status='frozen'` + Auth ban on freeze; RPCs re-check status, so a
  still-valid JWT cannot spend. Unapproved drivers may log in and see pending state, but
  scan/sync RPC paths via Edge reject (`UNAUTHORIZED`) — "approved before first scan".
- Admin RPCs re-check `is_admin()` on every call and write an `admin_actions` row for mutations.

### 7.2 Error contract

Same `ApiError` codes the UI branches on (`src/server/shared.ts`). One mapping point per transport:

- **Edge functions** return `{code, message}` with the HTTP status of the table below.
- **RPCs** raise via a `fail(code, message)` helper (`RAISE EXCEPTION … USING DETAIL = code`);
  the transport reads the PostgREST error's `details` as the code, falling back to a SQLSTATE
  map (e.g. `23505` unique-violation → `CONFLICT`). Contract tests assert this mapping.

| Code | HTTP (Edge) | Used for |
|---|---|---|
| `INVALID` | 400 | Validation, bad bundle qty, self-gift, amount out of range |
| `UNAUTHORIZED` | 401 (unauthenticated) / 403 (wrong role) | Bad credentials, missing/expired token, unapproved driver scanning |
| `FROZEN` | 403 | Frozen account login/use |
| `NOT_FOUND` | 404 | Missing or **not-owned** resources |
| `CONFLICT` | 409 | Duplicate email/username/phone, already-reviewed application |
| `INSUFFICIENT` | 402 | Wallet/ticket balance too low (UI only checks the code) |
| `EXPIRED` | 410 | OTP/credential responses where the UI distinguishes expiry (scan outcomes stay in-body, §7.4) |
| `RATE_LIMITED` | 429 | Login/OTP/search abuse (§8.1 thresholds). Auth-endpoint limits are Supabase Auth's built-in; RPC/OTP limits are enforced in-function via `otp_challenges` counts / rate-limit rows |
| `OFFLINE` | — (client-side only) | The supabase transport synthesises `OFFLINE` when `navigator.onLine === false` or fetch fails pre-response, preserving mock `simulate()` semantics the UI relies on |

Success shape: the resource itself (mock functions return bare values; RPCs return DTO-shaped
`jsonb`/composite rows; keep that). Errors: `{code, message}`.

> **Status annotation (2026-12-12, Verified):** In `supabase/functions/_shared/errors.ts:30`, `ERROR_HTTP_STATUS.UNAUTHORIZED` currently maps strictly to HTTP `401` (not `403` for wrong-role callers as listed above and in §11 Phase 8). Tracked as an `it.todo` in `tests/edge/errors.test.ts` pending a technical lead decision.

### 7.3 Surface by module (mock → Supabase)

| Mock surface | Supabase surface | Auth | Notes |
|---|---|---|---|
| `auth.signUp` | Auth `signUp` (email) + trigger → rider profile + wallet | anon | Username/email pre-checked by `username_available` RPC (rate-limited); unique constraints are the backstop, mapped to `CONFLICT` (§8.1) |
| `auth.logIn` | Auth `signInWithPassword` — email shape → riders/admins, phone shape → drivers | anon | Transport branches on identifier shape; then fetches the profile DTO; frozen → `FROZEN` + signOut |
| `auth.requestOtp` / `verifyOtp` | `otp_request` / `otp_verify` RPCs (+ Edge send via `OtpProvider`) | anon | Hashed codes, 5-min TTL, 5 attempts; dev console provider returns `demoCode` only when explicitly enabled (§8.1) |
| `auth.resetPassword` | `otp_verify(purpose='reset')` → Edge `auth-admin/reset-password` (service role `updateUserById`) | anon→service | Unknown identifiers handled silently (enumeration-safe, as mock) |
| `auth.freezeAccount` / `unfreezeAccount` | RPC `freeze_account` (self) / admin RPC + Edge `driver-provision` ban/unban | self or admin | Status + ban (§8.1) |
| `auth.completeProfile` | RPC `complete_profile` | rider (self) | Username conflict → `CONFLICT` |
| `auth.logOut` | Auth `signOut` | any | |
| `resumeSession` | Auth session + profile fetch by `auth.uid()` | any | No/invalid session → transport clears + returns null (store unchanged) |
| `routes.listActive` | `.from('routes').select()` where `status='active'` (+ bus ids via view/RPC join) | public read | Client caches in IndexedDB as today |
| `wallet.get` / `transactions` | `.from('wallets')` / `.from('wallet_transactions')` own-rows selects | rider | Scoped by RLS (§2.2 #1); limit 60 as mock |
| `wallet.initiateTopUp` | Edge `payments` (action=initiate) → RPC `create_payment_intent` | rider | ₦100–₦500,000; adapter call; **never credits** |
| `wallet.confirmTopUp` | Edge `payments` (action=confirm) → adapter verify → RPC `settle_payment` (service role) | rider (owner) | Shared single credit path (§8.3); idempotent |
| `wallet.cancelTopUp` | RPC `cancel_payment` | rider (owner) | Pending → cancelled |
| `wallet.pendingTopUps` | `.from('payments')` own pending select, max 5 | rider | |
| webhook | Edge `novac-webhook` (`verify_jwt=false`) → RPC `settle_payment` | signature | §8.3 flow; idempotency on gateway reference |
| `wallet.fareConfig` | `.from('fare_config')` singleton read | public read | |
| `wallet.purchaseBundle` | RPC `purchase_bundle(qty)` (service-role? no — authenticated, own wallet) | rider | Server-priced; atomic debit+credit+ledger (§8.3) |
| `tickets.listForRider` / `get` | `.from('tickets')` own-rows (+ lazy-expire RPC touch on read path, §8.4) | rider (owner) | |
| `tickets.issueRideCredential` | Edge `issue-credential` (sign) → RPC `issue_ticket_signed` (service role) | rider | §8.4 transaction |
| `tickets.refreshOnlineCredential` | Edge `issue-credential` (action=refresh) → RPC `attach_credential` | rider (owner) | §8.4 |
| `gifts.findRecipient` | RPC `directory_search(q)` | rider | Minimal DTO (§2.2 #12), min length 2, max 6, rate-limited |
| `gifts.send` | RPC `send_gift(toId, qty, idempotencyKey)` | rider | Atomic inventory move; recipient frozen → `INVALID` |
| `rides.list` / `weeklySummary` / `receipt` | `.from('rides')` own-rows; RPC `rides_summary(days)`; own-rows receipt select | rider (owner) | As mock shapes |
| `drivers.register` | RPC `driver_apply` (anon-executable, dedupes pending by phone) | public | Credential **file** upload out of scope v1 (§17) |
| `drivers.dashboard` / `dailyTrips` / `rideHistory` / `scanHistory` | RPC aggregates + own-rows selects | driver (self) | Real aggregates (§2.2 #5), Lagos-day boundaries |
| `drivers.verifyOnline` | Edge `scan-verify` → RPC `redeem_ticket` (service role) | approved driver | §8.6; outcomes in-body (§7.4) |
| `drivers.redeemOfflineCredential` | *(client-local in supabase mode)* | — | No server call: device verifies with published public key (§8.6) |
| `drivers.syncOfflineScans` | Edge `scan-sync` → per-scan RPC `redeem_ticket` | approved driver | §8.6 reconciliation |
| `drivers.issuePreviewCredential` | — | — | **Demo fixture only; no endpoint.** UI hides preview buttons in supabase mode (§9) |
| `admin.*` reads | Admin RPCs/views (`is_admin()`-gated): overview, revenue, demand, routes, fare-rules, applications, drivers, buses, ride-records, flagged | admin | §8.8 definitions |
| `admin.setRouteStatus` | RPC `admin_set_route_status` | admin | draft⇄active |
| `admin.publishFare` | RPC `admin_publish_fare_rule` | admin | Activates rule; "Base ticket" rule updates `fare_config.base_ticket` in same txn |
| `admin.reviewApplication` | Edge `driver-provision` (approve: Auth user + temp credential) → RPC `admin_review_application` | admin | §8.7 |
| `admin.assignBus` | RPC `admin_assign_bus` | admin | Verified drivers only (mock rule kept) |
| `admin.resolveFlag` | RPC `admin_resolve_flag` | admin | As mock |
| `admin.recordRide` | — | — | **No surface.** Rides are created only by scan/sync; the mock method exists for seeding convenience |
| `notifications.list/unreadCount/markRead/markAllRead/preferences/setPreferences` | `.from('notifications')` own-rows; RPCs or RLS-checked updates for prefs/read | owner | Cap/ordering as mock |
| `notifications.saveSubscription/removeSubscription` | Edge `push-subscribe` / `push-unsubscribe` (store via service role; honest `durable`) | owner | §8.9 |
| `support.submit/list` | RPC `support_submit` / `.from('support_requests')` own-rows | rider | §2.2 #2 fix |
| `directory.checkUsername` | RPC `username_available(q, exceptMe)` | public | Rate-limited |
| signing public keys | Edge `keys-current` (table-backed) | public | `{kid, algorithm, publicKeyJwk, version}`; cached by client (§8.4) |
| health | Edge `health` (shallow) or PostgREST ping | public | `{status:'ok', db:true}` |

> **Status annotation (2026-12-12, Verified):** Actual implemented Edge Function surface (`supabase/functions/`, 10 functions) differs from the table above in four places: (1) `auth.resetPassword` is handled by `otp` (`action: 'reset-complete'`), not a separate `auth-admin/reset-password` function; (2) `notifications.removeSubscription` is handled by `push-subscribe` (`action: 'unsubscribe'`), not a separate `push-unsubscribe` function; (3) no standalone `health` Edge Function exists (`keys-current` / PostgREST ping are used instead); (4) `auth.unfreezeAccount` was removed from the client transport (`src/server/supabase.ts`, `src/server/client.mock.ts`) per the locked `BACKEND_HANDOVER.md §1 #7 & §2` admin/support-only unfreeze policy.

### 7.4 Scan outcomes stay in-body

`scan-verify` and `scan-sync` return **200** with the mock's outcome unions
(`accepted | already-used | expired | rejected | invalid`, per-scan results for sync) rather than
HTTP errors — the driver UI branches on outcome strings, and `already-used` is a normal business
result (which also flags the ticket), not a transport failure.

### 7.5 Idempotency

Natural keys first: gateway reference (webhook + confirm), `(driver_id, client_scan_id)` (sync),
conditional status updates (payment settle, ticket redeem, application review, flag resolve).
Additionally, `purchase_bundle` / `issue_ticket_signed` / `send_gift` / confirm accept an
idempotency key (client-generated per operation; sync already reuses the IndexedDB action id):
the RPC records `(user_id, key, response)` in `idempotency_keys` inside the same transaction and
replays the recorded response on retry — making double-submits with the same key safe even if
the payload differs (adopt in Phase 4; §17).

---

## 8. Domain modules

(Same module boundaries as the mock. "RPC" below = Postgres function in `supabase/migrations/`;
"Edge" = `supabase/functions/`.)

### 8.1 Auth, sessions, OTP, freeze

- **Identities:** Supabase Auth stores password hashes (bcrypt) and sessions. Riders/admins are
  email identities; drivers are phone identities. Riders' phone numbers live on the profile
  (contact/OTP field), **not** as a password-login identity in v1 — the login transport branches
  on identifier shape (`@` → `signInWithPassword({email})`, otherwise `{phone}`), so rider
  phone+password login is the one mock behaviour deliberately dropped (login copy updated at
  cutover, §9). Uniform bad-credential errors either way.
- **Signup:** transport pre-checks username/email availability (rate-limited RPC), calls Auth
  `signUp({email, password, options.data:{fullName, username, phone}})`, and a `handle_new_user`
  trigger on `auth.users` creates the `riders` + `wallets` rows from metadata. Unique
  constraints backstop races and map to `CONFLICT`. Email confirmation is **off in staging**
  (dashboard setting), on in prod — with it on, the trigger still creates the profile row and
  login simply fails until confirmed; documented in the runbook, spike to confirm UX fit.
- **Profiles/session resume:** `resumeSession` = current Auth session → profile row by
  `auth_id` → DTO. The zustand session store's external behaviour is unchanged; only the
  transport's internals change (§9). Frozen profile → transport signs out + surfaces `FROZEN`.
- **OTP (signup phone-verify, password reset):** 6 digits, 5-min TTL, **max 5 attempts**, stored
  hashed in `otp_challenges`; rate limits per identifier (3 requests/hour) and per IP (10/hour)
  enforced in the RPCs. The sending Edge `OtpProvider` is `ConsoleOtpProvider` in dev/staging —
  it returns the code to the caller **only** when `OTP_DEV_RETURN_CODE=1` and the project is not
  prod — which is what keeps the existing VerifyPhone/ForgotPassword demo-code UI working in
  staging supabase mode (they already render it conditionally). Prod providers (SMS: Termii-class
  for NG; email: TBD) throw `NOT_CONFIGURED` until accounts exist — flows then fail loudly.
  **Never** ship a code path that accepts `123456` in production. Reset completion calls the
  Auth Admin API (`updateUserById`) from an Edge function after code verification — the client
  never touches another user's password.
- **Freeze:** RPC sets `status='frozen'`, writes any `freeze-adjustment` transaction, notifies —
  **and** an Edge `driver-provision`/admin call bans the Auth user (`ban_duration`) so the JWT
  dies too. RPCs re-check status regardless (defence in depth). Unfreeze reverses both.
  Frozen users cannot issue/gift/spend (checked in those RPCs, not just login).

### 8.2 Catalog & fares

`routes` (active) and `fare_config` are public-read via RLS; the client caches in IndexedDB as
today. Admin writes are RPCs (§7.3). Publishing the "Base ticket" rule updates the singleton
`fare_config.base_ticket` **in the same transaction** (mock semantics) — a bundle price change
must never be half-visible.

### 8.3 Wallet, payments, Novac

**Adapter contract** (mirrors `src/services/novac.ts`, lives in `functions/_shared/novac.ts`):

```ts
interface NovacAdapter {
  initiate(amountNaira: number, purpose: 'wallet-topup'):
    Promise<{ gatewayReference: string; authorizationUrl: string }>
  verify(gatewayReference: string):
    Promise<{ status: 'pending'|'completed'|'failed'; failureReason?: string }>
  verifyWebhookSignature(rawBody: string, headers): Promise<boolean>  // real adapter only
}
```

- `MockNovacAdapter`: demo settlement behaviour (1.2s delay, success/failed) persisted in
  `dev_novac_settlements` (Edge is stateless — an in-memory map would lose settlements between
  instances), plus a dev-only Edge route `payments` (action=`dev-settle`) registered only when
  `NOVAC_MODE=mock`, so the existing mock checkout page can drive staging supabase mode
  end-to-end. The frontend never calls it in prod mode.
- `RealNovacAdapter`: implemented from Novac's published contract when credentials/docs arrive;
  until then `initiate`/`verify` throw `ApiError('INVALID', 'Payments not configured')` and the
  Edge config refuses `NOVAC_MODE=real` without the §10 secrets. Webhook signature scheme is
  confirmed against Novac docs at that time — the one unknown that can change the webhook
  handler's shape, nothing else.

**Single credit path** — RPC `settle_payment(p_payment_id, p_verified_status, p_failure_reason)`,
granted to `service_role` only:

1. Edge (confirm or webhook) obtains the trusted gateway status **outside** any DB transaction
   (adapter `verify()` or signature-checked webhook payload).
2. The RPC conditionally updates
   `UPDATE payments SET status=…, settled_at=now() WHERE id=$1 AND status='pending'` RETURNING.
   **0 rows ⇒ someone (poll or webhook) already settled it — return current state, credit nothing.**
   This one statement is the exactly-once guarantee under concurrency.
3. On the winning update only: lock the wallet row, `balance += amount`, insert
   `wallet_transactions` (`kind='topup'`, signed `+amount`, `balance_after`, ref = internal
   `TOP-#####` from sequence), insert notification — all in the same transaction.
4. `failed` path: conditional update to `failed` + failure reason + notify; wallet untouched.
   `pending`: leave the row untouched (client keeps polling; offline queue retries confirms,
   dropping after 4 attempts — existing client semantics).

**Webhook** `novac-webhook`: verify signature → insert into `webhook_events`
(`UNIQUE(provider, gateway_reference)`; conflict ⇒ duplicate delivery, ack 200, do nothing) →
map event to `completed|failed` → call the same `settle_payment`. The webhook never credits
directly; it only supplies verified status to the one path.

**Initiate** (Edge `payments`, rider JWT): validate amount ₦100–₦500,000 → adapter
`initiate()` → RPC `create_payment_intent` (pending row, internal ref) → return intent DTO.
Owner checks happen in Edge against the JWT profile before any service-role RPC call.

**Bundle purchase** (`purchase_bundle(qty)` RPC, authenticated rider): one transaction — load
`fare_config` (server-side, §2.2 #3), validate qty against configured bundles, lock wallet row,
check balance, debit balance, credit `tickets`, insert transaction + `ticket_credits` row,
notify. `INSUFFICIENT` on shortfall. No Novac involvement (internal transfer, as today).

### 8.4 Tickets & credentials (crypto v2)

**Format change (do it now, before any real QR exists):** payload gains `kid` and `version` bumps
to `2`; verifiers reject unknown versions. Serialized form is unchanged:
`base64url(JSON payload) + "." + base64url(ECDSA-P256-SHA256 signature)` — with one refinement
found by the Phase 5 smoke test: the payload JSON is **canonical (sorted keys)** before signing,
because Postgres `jsonb` (where the payload is stored) does not preserve key order, so a client
re-serializing a stored payload with plain `JSON.stringify` would sign-verify against different
bytes. The Edge signer (`_shared/crypto.ts`) and the browser serializer (`src/server/crypto.ts`)
share the canonical encoder; verifiers check the signature over the presented bytes as-is.

```ts
interface TicketCredentialV2 {           // version: 2
  version: 2; kid: string;               // signing key id — enables rotation
  tid: string; sub: string; rid: string;
  from: string; to: string; pax: number; // 1–4
  scope: 'online' | 'offline';
  iat: number; exp: number; nonce: string;
}
```

- **Keys:** private keys live **only** as Edge secrets
  (`SIGNING_PRIVATE_KEYS_JWK` = `{kid: jwk}` JSON) — never in the DB, never in the client.
  `signing_keys` table holds the publishable halves (`kid`, `public_key_jwk`, `active|retired`);
  Edge `keys-current` serves them (retired keys stay published so in-flight offline credentials
  within the service-day TTL still verify on-device). Rotation runbook: add key (secret + row) →
  publish → flip active → drop secret after max offline TTL (24h) + buffer → retire row.
- **Issue** (`issue-credential` Edge + `issue_ticket_signed` RPC): Edge loads the route and the
  rider's wallet ticket count (RLS reads as the user), rejects frozen/passenger overruns early,
  builds the v2 payload (ticket id generated by RPC? No — Edge generates the ticket UUID up
  front so it can sign it; the RPC re-derives identity from the JWT and checks the payload's
  `sub` matches), signs it, then calls the service-role RPC which in **one transaction**:
  re-validates route `active` + snapshots (`from/to/fare`) match the signed payload, locks the
  wallet, verifies not frozen and `tickets >= passengers`, debits inventory, inserts the ticket
  row (`credential_payload`, `signature`, `kid` — never the serialized QR), inserts the
  `ticket_credits` debit + `wallet_transactions` ride row (`balance_after` = wallet **balance** —
  mock parity, note the ledger mixes cash and ticket-count movements: keep the mock's fields, do
  not "fix" semantics the UI displays), and notifies. Online TTL 90s; offline TTL to end of the
  `Africa/Lagos` service day. If the Edge function crashes before the RPC, nothing was debited —
  this ordering is the atomicity story; there is no unsigned-ticket state to compensate.
- **Refresh online credential:** Edge reads the ticket (owner, `state='active'`), signs a fresh
  payload (new `iat/exp/nonce`), RPC `attach_credential` conditional-updates payload+signature
  only if the ticket is still active. (Mock allows refresh after the previous credential's exp
  while still unscanned — the 60s UI beat makes this the normal path; keep.)
- **Expiry:** lazy — ticket reads and scans transition `active|offline-ready` → `expired` when
  `expires_at < now` via conditional update inside the calling RPC; a pg_cron sweep tidies
  leftovers hourly (display hygiene only, never load-bearing).
- **Client verification (offline):** supabase-mode `redeemOfflineCredential` is **local code**
  (§8.6): import published public key(s) via WebCrypto, verify signature + `exp` + `kid` known,
  check device consumed-set. The private-key code path (`getOrCreateMockKeyPair`) exists only in
  mock mode. `serializeCredential` remains the single client-side serializer.

### 8.5 Gifts

RPC `send_gift(to_id, qty, idempotency_key)`, authenticated rider: one transaction — validate
sender ≠ recipient, recipient exists + not frozen, sender not frozen; lock both wallet rows
(ordered by id to avoid deadlocks); check + move `tickets` qty; insert `gifts` row + two
`ticket_credits` + two transaction rows (`gift-sent`/`gift-received`, amount 0 — mock parity) +
two notifications. Directory search is the minimal-DTO RPC (§7.3).

### 8.6 Scans & offline sync

**Online verify** (Edge `scan-verify`, approved driver JWT):
1. Edge resolves the driver profile, verifies signature with the published key for the payload's
   `kid` (unknown kid/version → `invalid`), and classifies expiry.
2. Edge calls service-role RPC `redeem_ticket(driverId, qrPayload, signatureVerified=true, at)`:
   conditional redeem
   `UPDATE tickets SET state='used', used_at=…, used_by_driver_id=…, used_by_bus=…
    WHERE id=$tid AND state IN ('active','offline-ready') AND expires_at >= now()` RETURNING.
   - 1 row → insert `rides` (`verification='online'`, receipt ref from sequence) + `scans`
     (`verified`), notify rider, return `accepted` + passengers.
   - 0 rows → classify in the same transaction: already `used` ⇒ insert scan (`already-used`),
     `flagTicket(…, 'already-used')`, return previous ride time; `expires_at < now` ⇒ conditional
     update to `expired` (§2.2 #9 fix), scan `expired`; `gifted|rejected` ⇒ `rejected`;
     unknown tid ⇒ `invalid`. Concurrent duplicate scans collapse exactly as the mock promises —
     one wins the UPDATE, the rest classify as already-used.

   (Postgres cannot verify ECDSA, so signature truth enters via the Edge call — which is why
   `redeem_ticket` is service-role-only and the Edge function is thin and auditable.)

**Offline redemption (device-local, no endpoint):** in supabase mode the transport verifies the
QR on-device with the public key, requires `scope='offline'` (§2.2 #10) and `exp` in the future
per device clock, checks the IndexedDB consumed-set, then queues `{kind:'redeem-offline', qr,
driverId, at}` exactly as today. Device clock skew is inherent: server re-checks everything at
sync (below) and flags anomalies; the QR's signature + service-day expiry bound the damage.

**Sync reconciliation** (Edge `scan-sync`, approved driver JWT; replaces mock loop):
- Input scans carry the IndexedDB action id as `clientScanId` — already stable across retries
  until the client removes the action, so it doubles as the idempotency key:
  `UNIQUE(driver_id, client_scan_id)` on `scans`. A replayed scan returns its **recorded**
  outcome without re-applying anything.
- Per scan, Edge verifies signature/kid/exp, then calls `redeem_ticket` (own transaction per
  scan — one bad scan must not roll back the batch; the client removes only non-`invalid`
  actions, existing `sync.ts` semantics): conditional redeem as above with `at = client scan
  time` (sanity: within credential `[iat, exp]`, not >5 min in the future — violations ⇒
  `invalid` + flag `offline-reconciliation`) → insert ride (`verification='offline'`,
  `reconciled=true`) + scan (`offline-verified`) → notify rider.
- Already-redeemed ticket ⇒ outcome `already-used`, **insert a `flagged_tickets` row**
  (`duplicate-redemption`), count as duplicate. Never silently drop.
- Response: `{synced, duplicates, results:[{clientScanId, outcome}]}` — same shape as the mock
  (ids are strings; the client maps by index/id, update in §9).

`confirm-topup` queue entries keep working against Edge `payments` (action=confirm) unchanged.

### 8.7 Drivers, buses, applications

`driver_apply` RPC (anon) dedupes pending applications by phone and creates the pending driver
record (`auth_id` NULL). **Approval is an Edge-mediated two-step** because only the service role
can create Auth users: admin JWT → Edge `driver-provision` (action=approve) creates the phone
Auth user with a temporary password (communicated out-of-band; the driver is prompted to change
it via the normal reset flow — the mock never defined this, §17) → RPC
`admin_review_application` flips application + driver `verification`, stores `auth_id`,
optionally assigns a bus (transaction; bus must not already have a driver — FK/unique), notifies.
If the RPC fails after user creation, the orphan Auth user is disabled by the same Edge function
(compensating call) — documented, and covered by a test double. `assignBus` requires
`verification='approved'`. `dashboard`/`dailyTrips`/`rideHistory`/`scanHistory` are
JWT-scoped aggregates. **Credential document upload** (Storage bucket + AV scan) is explicitly
out of v1 scope — applications carry metadata/notes as today, labelled honestly in UI; see §17
for the launch decision this forces.

### 8.8 Admin & analytics (real definitions)

All `admin.*` reads are aggregates over real tables; the seeded blob and hardcoded baselines
(§2.2 #4) disappear. Implemented as `is_admin()`-gated RPCs/views returning the mock DTO shapes:

| Surface | Definition |
|---|---|
| `overview.rides` | `COUNT(rides WHERE at >= startOfDay(now-7d, Lagos))` |
| `overview.revenue` | `SUM(amount)` over `wallet_transactions` topups completed in window (fall back to rides `amount` if the team prefers gross fare value — pick one, document in contract test) |
| `overview.week` | Per-day rides+revenue for last 7 Lagos days, zero-filled |
| `overview.topRoutes` | `GROUP BY route_label ORDER BY count DESC LIMIT 5` |
| `overview.activeVehicles/totalVehicles` | buses `status='assigned'` / all buses |
| `overview.flagged/pendingApplications` | open flags / pending applications counts |
| `overview.needsAttention` | Generated from real rows only: open flags (severity danger), pending applications (warning), unsynced-but-reconciled-today count (info) — no hardcoded refs |
| `revenue.*` | From `wallet_transactions`/`rides` grouped by route + day; `fareByRoute` = rides-per-route × current `base_ticket` (labelled as derived) |
| `demand.*` | Rides/passengers sums; `peakHours` from `EXTRACT(HOUR FROM at)` over rides; `peakWindow/peakShare` computed from peak buckets instead of the mock constants |
| `rides` records / `flagged` | Paginated selects (limit param kept; cursor pagination is a later optimisation) |

**Empty-state honesty:** a fresh staging DB shows zeros — the UI's "Sample data" labels point at
the seeded baseline, so cutover acceptance (§18) requires either seeding staging with
clearly-flagged demo data (`scripts/seed-demo.mjs`, labels stay) or removing the labels in the
same release that points the admin UI at the real backend. No silent zeros presented as real
analytics.

### 8.9 Notifications & push

- `notify()` (SQL helper) inserts the inbox row (cap 80/user) inside the caller's transaction
  **and** a `push_outbox` row; after commit, pg_cron (every minute, `pg_net`) invokes
  `push-dispatch`, which checks prefs (`push_enabled` + category) and sends VAPID to each
  subscription; dead endpoints (404/410) are deleted; failures mark the outbox row `dead` after
  retries and never surface as fake success.
- `push-subscribe` Edge validates + stores the subscription (service role) and returns
  `{durable: vapidConfigured && stored}` (§2.2 #7); when `false`, the existing UI copy ("local
  delivery") remains correct. Subscriptions are otherwise readable/writable by their owner via RLS.
- Deep links (`url` on every notification) and the SW `notificationclick` flow are unchanged.

### 8.10 Support & directory

Submit: authenticated rider, server-stamped ref (`SUP-#####`), stored with `user_id = auth rider`.
List: own rows via RLS. Username check: public RPC, rate-limited, normalised comparison.

---

## 9. Frontend cutover (the only frontend changes)

All behind `VITE_API_MODE` (`mock` default until staging cutover). `VITE_SUPABASE_URL` +
`VITE_SUPABASE_ANON_KEY` required in supabase mode. One new dependency: `@supabase/supabase-js`.

1. **Transport module** `src/server/supabase.ts`: a supabase-js client implementing `auth`,
   `wallet`, `tickets`, `gifts`, `rides`, `drivers`, `admin`, `notifications`, `routes`,
   `support`, `directory` with the **same exported objects/signatures** as the mock modules.
   Internally: Auth calls for login/signup/logout; `.from(...)` own-rows/public reads;
   `.rpc(...)` for every write; `.functions.invoke(...)` for Edge paths (issue, scan-verify,
   scan-sync, payments, webhook-driven confirm, push subscribe). Error mapping per §7.2
   (RPC `details` → code; SQLSTATE fallback; `OFFLINE` synthesis when `navigator.onLine === false`
   or fetch fails pre-response). Client-supplied identity args are accepted and ignored (§7.1);
   `purchaseBundle` sends only `{qty}`. Row→DTO mappers (snake_case/timestamptz → the UI's
   camelCase/ms-epoch) live here and nowhere else.
2. **Mode switch:** move existing mock modules to `*.mock.ts` (git mv, history preserved);
   `client.ts`/`admin.ts`/`catalog.ts`/`notifications.ts` become thin mode-selected re-exports.
   Mock tests keep passing by importing the `.mock` modules (their behaviour is the reference).
   The session persistence shape differs by mode (Auth owns its storage in supabase mode);
   `readPersistedSession`/`resumeSession` keep their signatures so `state/session.ts` is
   untouched — internals branch on mode.
3. **DTO extraction:** move `WalletSnapshot`, `DriverDashboard`, `OverviewSnapshot` interfaces
   from the mock modules into `src/types.ts`; mock modules re-export them during transition.
   (Independently mergeable before any backend work — do it in Phase 0.)
4. **Offline verify localises:** supabase-mode `drivers.redeemOfflineCredential` runs the §8.6
   device check with the fetched public key (`keys-current`, cached in IndexedDB/localStorage,
   refreshed on login + bootstrap). `issueCredential`/private key code is mock-mode only.
5. **Gate demo affordances in supabase mode:** driver scanner preview buttons
   (`issuePreviewCredential`, `Scan.tsx`), settings "reset demo" (`resetServerState`,
   `Settings.tsx`) hidden; OTP demo-code display already conditional — supabase mode returns no
   `demoCode` (except the dev console provider, §8.1) and the type becomes optional; login copy
   adjusted for the identifier-shape branch (§8.1).
6. **Novac checkout:** in supabase mode, `NovacCheckout` redirects to the intent's
   `authorizationUrl` (real mode). In staging mock mode, the checkout page calls the Edge
   `dev-settle` action instead of the in-browser mock map. The return/callback route polls
   `confirmTopUp` as today — no UI semantics change.
7. **Sync:** `syncOfflineScans` scans gain `clientScanId` (= existing action id); result mapping
   updates to string ids. Queue kinds, retry/drop rules (drop confirm-topup after 4 attempts)
   unchanged.

`.env.example` documents only public values: `VITE_API_MODE=mock`, `VITE_SUPABASE_URL=`,
`VITE_SUPABASE_ANON_KEY=`, `VITE_VAPID_PUBLIC_KEY=`, `VITE_DISABLE_SW=`.

---

## 10. Configuration

**Client** (`.env.example`, safe to publish): §9 list only. The publishable/anon key is safe
*only* because RLS is deny-by-default (§14) — the CI gate checks for the service-role key and
signing material in `dist/`, not the anon key.

**Supabase/Edge secrets** (dashboard/CLI `secrets set`; never in git):

| Secret | Purpose |
|---|---|
| `SIGNING_PRIVATE_KEYS_JWK` | `{kid: privateJwk}` map for active keys (§8.4). **Most sensitive secret in the system** |
| `NOVAC_MODE` | `mock` (default) \| `real` |
| `NOVAC_BASE`, `NOVAC_SECRET_KEY`, `NOVAC_WEBHOOK_SECRET`, `NOVAC_PUBLIC_KEY` | Real adapter only; Edge config fails fast if `real` is selected without them |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web-push; private half secret-only |
| `OTP_PROVIDER`, `OTP_DEV_RETURN_CODE` | `console`\|`sms`\|`email`; dev-return-code gated (§8.1) — must be unset in prod project |
| `TERMII_API_KEY`, `TERMII_SENDER_ID` | SMS OTP delivery (§8.1) when `OTP_PROVIDER=sms` |
| `RESEND_API_KEY`, `OTP_FROM_EMAIL` | Email OTP delivery when `OTP_PROVIDER=email` |

**Project config** (`supabase/config.jsonc` + dashboard): email confirmation on/off per env,
Auth rate limits, per-function `verify_jwt` (false only for `novac-webhook` and
`keys-current`), CORS origin = deployed frontend origin (no wildcard in prod).
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` are auto-injected into Edge
Functions — the service-role key is never copied into frontend env or repo files.

> **Status annotation (2026-12-12, Verified):** `supabase/config.jsonc:472-490` configures `verify_jwt: false` on **three** functions (`otp`, `keys-current`, `novac-webhook`) rather than two, because pre-auth signup/reset OTP flows run before a user holds a JWT; `push-dispatch` explicitly sets `verify_jwt: true`. Section 14 Edge hardening also introduced two new Edge env vars (`ALLOWED_ORIGINS`, `SHUTTLR_ENV`) — see [`RUNBOOK.md`](./RUNBOOK.md) and [`OLLY_ACTIONS.md`](./OLLY_ACTIONS.md).

---

## 11. Phased roadmap

Sizes are rough dev-day ranges for one developer per workstream stream, assuming the other two
review — re-estimate after the Phase 0 spike. Phases 2–5 are the critical path; 7–9 can parallelise.

### Phase 0 — Decisions & scaffolding spike (~2–3 days)
- Team confirms §17 defaults (auth model §8.1, RPC-first §4, staging provider stubbing).
- Create the hosted dev/staging Supabase project and `supabase link` to it (no local stack is
  used anywhere in this plan); spike: one migration (profile + RLS + helper) pushed with
  `db push` → one RPC → one Edge function deployed (ported `crypto.ts` sign/verify round-trip)
  → supabase-js call from the app. Measure Edge cold-start latency (scan-verify budget).
- Confirm shared-type import from `functions/_shared` to `src/types.ts` works under
  `functions deploy`; confirm email-confirmation UX for signup (§8.1).
- Frontend-prep PR (independent, mergeable immediately): §9.3 DTO extraction.
- **Gate:** spike report confirms or revises §4 choices (auth shape-branch, RPC granularity, function list).

### Phase 1 — Persistence foundation (~3–4 days)
- Full §6.3 schema + RLS policies + helpers (`current_*`, `fail()`, `notify()`) + reference
  seed; sequences for refs; gen'd TS DB types wired into the transport skeleton.
- **Accept:** full migration set applies cleanly to a freshly-created disposable project
  (`db push` from empty — verified at the phase gate on a throwaway hosted project, since there
  is no local stack); pgTAP tests pass against the dev project (own-rows isolation, public
  catalog, deny-by-default writes).

### Phase 2 — Auth & sessions (~3–5 days)
- Signup trigger + profile creation, shape-branched login, OTP request/verify (console
  provider + rate limits), reset via Edge admin API, logout, resume, freeze (status + ban),
  completeProfile (§8.1).
- **Accept:** contract tests for §13 auth rows pass; frozen user loses access immediately
  (ban + RPC status check) and gets `FROZEN` on re-login; bad-credential errors uniform;
  rider phone-login absence is the only documented behaviour delta.

### Phase 3 — Catalog, fares, routes (~2 days)
- Public reads (routes view incl. bus ids, fare config) + admin RPC writes (§8.2) incl.
  publish-fare transaction.
- **Accept:** active-route list matches seed; publishing "Base ticket" changes `fare_config` atomically.

### Phase 4 — Wallet & payments (~5–7 days)  ← highest-risk phase
- Own-rows wallet/transaction reads, `purchase_bundle` RPC, Edge `payments` (mock adapter +
  persisted settlements + dev-settle), `create_payment_intent`, service-role
  `settle_payment`, confirm/cancel/pending, `novac-webhook` with signature verification,
  `idempotency_keys` (§7.5).
- **Accept:** §13 exactly-once tests pass **including concurrent confirms and webhook+poll races**
  against the disposable test project; double-confirm never double-credits (the `flows.test.ts`
  doctrine, now under real concurrency).

### Phase 5 — Tickets & credentials (~4–6 days)
- `signing_keys` + `keys-current`, `_shared/crypto.ts` v2 (`kid`), Edge pre-sign +
  `issue_ticket_signed`/`attach_credential` RPCs, inventory ledger, lazy expiry (§8.4).
- **Accept:** server-issued QR verifies against the published public key in a browser (WebCrypto);
  tamper/expiry/unknown-kid rejected; issue debits inventory exactly once under concurrent calls;
  a killed Edge call between sign and RPC leaves no debit (test the ordering).

### Phase 6 — Driver scans & offline sync (~4–6 days)
- Edge `scan-verify`/`scan-sync` + `redeem_ticket` RPC (atomic redeem + flagging, §8.6);
  driver dashboard/history aggregates (§8.7); `driver_apply` + approval provisioning (§8.7).
- **Accept:** double-scan (online×2, online+offline, offline×2 devices) ⇒ one rider receipt,
  duplicates flagged; sync replay after client crash mid-batch applies nothing twice (§13).

### Phase 7 — Gifts, rides/receipts, support, directory (~3–4 days)
- §8.5/§8.10 RPCs; minimal-DTO directory; scoped transactions/support via RLS.
- **Accept:** gift moves inventory atomically and notifies both sides; cross-user reads return empty/404.

### Phase 8 — Admin console APIs (~4–5 days)
- All `admin.*` per §7.3/§8.8 (overview/revenue/demand aggregates, applications review with bus
  assignment, fare publish, route status, flagged resolve), `admin_actions` audit rows in every
  admin RPC.
- **Accept:** every admin number recomputes from raw tables in tests; non-admin JWT ⇒ 403 code
  `UNAUTHORIZED`; analytics honesty gate (§8.8) satisfied for staging.

### Phase 9 — Notifications & push (~3–4 days)
- Inbox/prefs (RLS reads + RPC writes), `notify()` + outbox in every earlier phase's RPCs,
  `push-subscribe`/`push-dispatch`, pg_cron drain, honest `durable`.
- **Accept:** category prefs gate delivery; push to a real browser subscription arrives; without
  VAPID configured the API reports `durable:false` and UI copy stays truthful.

### Phase 10 — Frontend transport switch & staging cutover (~4–6 days)
- §9 in full; contract suite runs against **both** transports; dogfood staging (staging project
  + `seed-demo.mjs` + `NOVAC_MODE=mock` + console OTP) through rider/driver/admin golden paths.
- **Accept:** §18 DoD checklist passes on staging; kill-mid-sync test green; no service-role
  key or signing material in `dist/`; rollback = flip `VITE_API_MODE` back to a mock build.

### Phase 11 — Hardening & production launch (ongoing, ~1 week to first prod)
- Real Novac adapter + sandbox verification (when credentials/docs land), SMS/email OTP provider,
  rate-limit tuning from staging logs, key-rotation runbook rehearsal, PITR restore drill,
  uptime/error monitoring (Supabase logs + Edge analytics), prod project creation, Auth email
  confirmation + CORS lock-down, `VITE_API_MODE=supabase` release. Rollback stays the mock build.

**Suggested split for three devs** (rotate reviewers; nobody owns a phase solo end-to-end):
A — platform: Phases 0–2, 9, 11 · B — money & tickets: Phases 4–6 · C — API surface & frontend:
Phases 3, 7, 8, 10. Pair on Phase 4/6 concurrency tests.

---

## 12. Working agreement

- One lockfile: the root `package-lock.json` (now incl. `@supabase/supabase-js`). Edge
  Functions pin their imports in code; no second package manager anywhere.
- Migrations are PR-reviewed like code; never edit a merged migration — add a new one.
  `supabase db push` to staging happens from `main` only, as a deploy step *before* the new
  frontend build; schema must stay backward-compatible during rollout (additive migrations).
- Every RPC/Edge change ships with its §13 tests in the same PR. Domain invariants
  (exactly-once, single-redemption) live in RPC transactions — never in client or route code.
- Secrets via dashboard/CLI only; `.env` files for Edge secrets are git-ignored and never committed.

---

## 13. Testing & CI

| Layer | What / where |
|---|---|
| Existing doctrines → integration | `flows.test.ts`: seeded-login, top-up exactly-once, issue→scan→already-used. `crypto.test.ts`: round-trip, tampered payload/signature, expired, malformed. Ported to (a) pgTAP tests for RPC invariants and (b) vitest contract scenarios against a dedicated hosted dev project (linked via CLI; functions deployed to it — there is no local stack), with a per-run throwaway user/data prefix and cleanup, **plus concurrency duplicates** (`Promise.all` ×2 confirms; ×2 scans; confirm+webhook race) the single-threaded mock could not express |
| Contract suite | One scenario list (golden paths per module) executed against mock mode and supabase mode; differences allowed only where §9 documents them (preview fixture, demoCode, reset-demo, rider phone-login) |
| Offline | Kill-mid-sync: enqueue scans, abort sync response mid-batch, re-run ⇒ no double-apply, duplicates flagged once |
| Authz | Cross-user ticket/wallet/support reads ⇒ empty/404; rider JWT on admin RPCs ⇒ 403; unapproved driver scan ⇒ `UNAUTHORIZED`; frozen rider writes ⇒ `FROZEN`; direct `settle_payment` call as `authenticated` ⇒ permission denied |
| RLS | pgTAP: publishable key alone reads nothing sensitive; each table's policy matrix (anon/authenticated-owner/other-user/admin) asserted per table |
| CI | typecheck · unit · pgTAP + contract vs the dedicated dev project (management token as CI secret; **never** prod, never the shared demo staging data) · migration-from-empty verified at phase gates on a disposable project · `dist/` secret scan (§10) · frontend vitest (mock) unchanged + supabase-mode build smoke added at Phase 10 |

> **Status annotation (2026-12-12, Verified):** **Partial (local & CI code done; hosted-dev execution blocked on Olly).** Vitest runs **123 tests across 16 files** (`117 passed | 0 expected fail | 5 skipped | 1 todo`) covering mock flows/concurrency, `supabase.ts` mocked transport mapping, offline sync, Edge `_shared/*` modules, and `scripts/scan-dist-secrets.mjs`. `.github/workflows/ci.yml` (Node 24) runs `verify`, `build-supabase-mode` (with `dist/` secret scan), and advisory `dependency-audit`. pgTAP suites (`supabase/tests/database/*.test.sql`, 289 assertions, 17 TODO defect pins) are **authored but UNEXECUTED**, and the 5 Supabase-mode contract tests + live Postgres concurrency tests remain skipped/outstanding until Olly approves dev access and deploys Edge/SQL fixes. See [`TESTING.md`](./TESTING.md).

---

## 14. Security checklist

Supabase Auth passwords (no custom hashing) · JWT-only identity via profile helpers ·
**RLS deny-by-default with a pgTAP policy matrix per table** · `SECURITY DEFINER` functions
with pinned `search_path`, execute revoked from `anon` unless intentionally public ·
service-role RPCs unreachable from clients · Edge secrets server-only + `dist/` grep gate
(service-role key, signing JWK patterns) · webhook signature verified before any state change,
`verify_jwt=false` on exactly two functions · admin audit log (`admin_actions`) ·
phone/email minimisation in directory DTOs · Auth built-in rate limits + in-RPC OTP/search
limits · CORS allowlist (project setting, no wildcard in prod) · key rotation runbook (§8.4) ·
dependency audit in CI.

> **Status annotation (2026-12-12, Verified):** **Partial (Edge & client hardening complete; SQL fixes & live verification pending Olly).** Note discrepancy: `supabase/config.jsonc:472-490` has `verify_jwt: false` on **three** functions (`otp`, `keys-current`, `novac-webhook`), not two. Edge hardening (`ALLOWED_ORIGINS` CORS allowlist, pinned `jsr:@supabase/supabase-js@2.120.0`, webhook status allowlist & settle-before-record, amount validation, stale-nonce/expired/offline-scope scan checks, frozen checks, RFC 8291/8292 Web Push, push SSRF allowlist, `SHUTTLR_ENV`/prod-ref OTP guard, key ordering) is complete in code and unit-tested, awaiting redeploy of all 10 functions. SQL-layer hardening items (grants, `freeze_account`/`unfreeze_account`, `scans.result` CHECK, rate limits, `push_outbox` claim RPC, RLS tightening) are specified in [`PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md). Live dashboard & gateway `OPTIONS` checks remain **Unverified** (see [`OLLY_ACTIONS.md`](./OLLY_ACTIONS.md)).

---

## 15. Deployment & environments

| Env | Frontend | Backend | Database |
|---|---|---|---|
| dev | `npm run dev` (mock default) | hosted dev project via `supabase link`: `db push` + `functions deploy` (no Docker/local stack) | dev project Postgres |
| staging | static build `VITE_API_MODE=supabase` | staging Supabase project: `db push` + `functions deploy`, `NOVAC_MODE=mock`, console OTP | staging project (+ `seed-demo.mjs`) |
| prod | static build `VITE_API_MODE=supabase` | prod Supabase project: `NOVAC_MODE=real` (Phase 11), real OTP provider | prod project, PITR on |

Deploy order per release: migrations (`supabase db push --linked`) → `functions deploy` →
static frontend. Rollback: redeploy previous frontend build (mode flip to mock as last resort),
redeploy previous functions, additive-only migrations (no down-migration dependency). Health:
`keys-current`/PostgREST ping + Supabase project health checks; Edge errors surface in project logs.

> **Status annotation (2026-12-12, Verified):** **Environment reality differs from the 3-row table above:** only **two** Supabase projects exist per [`RUNBOOK.md`](./RUNBOOK.md) — `dev` (`shuttlr`, `bbbiwdawiojuujqqpzhp`) and `prod` (`shuttlr-prod`, `qdzpqokfczgpztvqnqzg`). There is **no staging project** and **no hosted frontend** during the hackathon; see the "Hackathon environment (Working Assumptions)" section in [`RUNBOOK.md`](./RUNBOOK.md).

---

## 16. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Novac's real contract (signature scheme, kobo vs naira, callback fields) unknown until credentials/docs arrive | Adapter isolation in `_shared/novac.ts` (§8.3); mock parity meanwhile; Phase 11 gated on docs+keys — nothing else depends on Novac internals |
| Concurrency bugs in money/ticket paths (the demo's single-threaded `mutateServer` hid all races) | Conditional-update RPC pattern (§8.3/§8.6) + mandatory concurrency tests (§13) before Phase 4/6 are "done" |
| Edge cold starts add latency to driver scan-verify | Phase 0 spike measures; functions kept slim (shared code inlined, no heavy imports); project region closest to NG; RPC-first design means most calls never touch Edge |
| PL/pgSQL is a new skill surface vs. TS domain code | RPCs kept small and single-purpose; pgTAP coverage per function (§13); spike in Phase 0 validates team velocity before committing all phases |
| Auth shape-branch loses rider phone+password login (§8.1) | Accepted, documented behaviour delta; phone login returns if/when riders link a phone identity via OTP — a transport change, not a schema change |
| Supabase project free-tier pausing/limits surprise in staging demos | Staging on a paid-quota project or accept pause latency for demos only; prod sizing decided at Phase 11 (compute/PITR plan) |
| Offline double-spend is inherent (two devices, same QR) | By design: flag + review (§8.6), short online TTL keeps the window small; never auto-accept duplicates |
| Demo-data honesty regresses (seeded numbers presented as real) | §8.8 gate in DoD; seed only via `seed-demo.mjs` on staging; staging labels stay until real aggregates verified |
| Scope creep into driver-doc upload / warehouse analytics | Explicitly deferred (§17); v1 applications are metadata-only, analytics are in-DB aggregates |

> **Status annotation (2026-12-12, Verified):** All §16 risks remain tracked. Real Novac contract remains **Unverified** live; multi-connection Postgres concurrency tests are unexecuted pending dev access; Edge cold-start latency has **no recorded measurement** and no documented numeric target. Additional known limitations (admin-freeze token window, `push-dispatch` gateway JWT reliance, offline stale-key window, open DB `unfreeze_account` grant) are recorded in [`DECISIONS.md`](./DECISIONS.md) and [`DOD_TRACKER.md`](./DOD_TRACKER.md).

---

## 17. Open decisions register

Defaults below are the recommendations this draft is written against — confirm or overturn in review.

| # | Decision | Default in this plan | Needed by |
|---|---|---|---|
| 1 | Logic placement: RPC-first vs Edge-owned transactions | **RPC-first** (§4): invariants in Postgres, Edge only for signing/Novac/push/Auth-admin | Phase 0 |
| 2 | Auth model: Supabase Auth (shape-branched login, rider phone-login dropped v1) vs custom opaque sessions | **Supabase Auth** (§8.1) | Phase 0 |
| 3 | Provider readiness: stubbed mock staging vs real Novac/SMS now | **Stubbed parity** (§8.3/§8.1) until credentials land | Phase 4 (mock), Phase 11 (real) |
| 4 | Currency unit | Integer naira end-to-end v1; adapter converts if Novac demands kobo | Phase 4 (confirm when Novac docs land) |
| 5 | Refunds for expired/never-scanned issued tickets | No auto-refund v1 (demo parity); support grants manual inventory credit via admin adjustment (audited) | Phase 5 (policy), Phase 8 (tooling) |
| 6 | Offline credential eligibility | Any active rider/route, service-day expiry (demo parity); revisit with fraud data | Phase 5 |
| 7 | Idempotency keys | Adopt `idempotency_keys` on confirm/issue/gift/purchase in Phase 4 (§7.5) alongside natural keys | Phase 4 |
| 8 | Rate limits | Supabase Auth built-ins for auth endpoints; in-RPC: OTP 3/h/identifier + 10/h/IP, 5 attempts; directory 30/min/user; scan-verify 60/min/driver — tune from staging logs | Phase 2, tune Phase 11 |
| 9 | Session renewal | Supabase Auth defaults (refresh rotation, platform expiry) — no custom sliding logic v1 | Phase 2 |
| 10 | Analytics home | In-DB aggregates v1 (§8.8); warehouse later if volume demands | Phase 8 |
| 11 | Signing-key custody | Edge-secret JWKs v1 + rotation runbook (§8.4); dedicated KMS-style service only if/when a second platform appears | Phase 5 |
| 12 | OTP providers | SMS: Termii (NG-first) proposed; email: TBD (Resend/SES-class). Console provider is dev-only | Phase 11 (provider accounts) |
| 13 | Driver initial credential + credential-doc upload | Approval provisions phone Auth user with out-of-band temp password (§8.7); document upload deferred from v1. **Launch implication:** real driver onboarding stays semi-manual until both land | Product call before public launch |
| 14 | `fareByRoute`/revenue definitions (§8.8) | Top-up cash-in for revenue headline; document the choice in contract tests | Phase 8 |
| 15 | Rider phone identity (restoring phone+password login) | Deferred; revisit when SMS OTP exists to link identities | Post-launch |

> **Status annotation (2026-12-12, Verified):** A full decision-by-decision reconciliation of #1–#15 (comparing each default against actual code, recording the authoritative admin/support-only unfreeze policy from `BACKEND_HANDOVER.md §1 #7 & §2`, and listing owners) lives in [`DECISIONS.md`](./DECISIONS.md).

---

## 18. Definition of done (per release gate, adapted from handover §12)

- [ ] All UI paths calling `@/server/*` work unchanged against Supabase mode (same interfaces),
      with only the §9 enumerated exceptions (incl. §8.1 login shape-branch).
- [ ] Top-up credited **exactly once** under concurrent confirm + webhook (integration test).
- [ ] Boarding redeems at most once; concurrent/duplicate scans flagged, never accepted.
- [ ] Credential sign/verify/expiry/tamper/unknown-kid tests pass against the authority keys;
      client bundle contains no private key material (grep-verified).
- [ ] Offline queue drains on reconnect with no loss or double-apply, including kill-mid-sync.
- [ ] Frozen accounts cannot log in, spend, gift, or board; sessions revoked/banned at freeze.
- [ ] No service-role key or signing secret in `dist/`; publishable key only, RLS deny-by-default
      asserted per table in pgTAP.
- [ ] Demo seeding only via `scripts/seed-demo.mjs` on staging/local; admin analytics either real
      or labelled sample — never silent zeros.
- [ ] Push without provider/permission reports `durable:false`; UI never claims delivery it
      didn't achieve.

> **Status annotation (2026-12-12, Verified):** Live item-by-item status for all 9 checkboxes — with code/test evidence and blocker categories (`code-only done`, `needs SQL migration`, `needs live Supabase`, `needs vendor`) — is maintained in [`DOD_TRACKER.md`](./DOD_TRACKER.md).

---

## 19. Immediate next steps (Sprint 1, after team review)

1. Confirm §17 #1–#3 defaults (or overturn them — they reshape Phases 0–6). Create dev +
   staging + prod Supabase projects (hosted-only — no Docker/local stack anywhere); share
   **secret names** (never values) via the dashboard/CLI.
2. Phase 0 spike PR: `supabase/` skeleton (config, first migration, one RPC, ported-crypto
   Edge function) + pgTAP harness + cold-start measurement. Report back on §4 choices.
3. Frontend-prep PR (independent, mergeable immediately): extract §9.3 DTOs into `src/types.ts`;
   no behaviour change.
4. Book Novac: request sandbox credentials + API/webhook documentation — unblocks Phase 11's
   real adapter and settles §17 #4.
5. OTP provider shortlist decision (§17 #12) so Phase 11 isn't blocked on account verification.

> **Status annotation (2026-12-12, Verified):** Sprint 1 steps 1–3 are complete (hosted dev & prod projects exist; Phases 1–11 + Section 13–14 code/tests are implemented). Current operational next steps for Olly are tracked in [`OLLY_ACTIONS.md`](./OLLY_ACTIONS.md) and [`PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md); vendor activation steps 4–5 (real Novac, Termii/Resend OTP) are deferred post-hackathon.
