# Shuttlr

**Never miss a ride because of a ticket.** Shuttlr digitises campus shuttle ticketing at OAU — buy tickets, top up your wallet, gift tickets to a friend, and board with a QR that keeps working when the network drops.

> **Repository status (2026-12-12, Verified):** Shuttlr supports **two runtime modes** behind a single `@/server/*` frontend contract:
> 1. **Mock mode (`VITE_API_MODE=mock`, default):** runs completely in the browser (`localStorage` + IndexedDB) with zero credentials or external services — used for local evaluation and offline-safe demos.
> 2. **Supabase mode (`VITE_API_MODE=supabase`):** connects to a hosted Supabase backend (15 SQL migrations in `supabase/migrations/`, 10 Deno Edge Functions in `supabase/functions/`, and client transport in `src/server/supabase.ts`). Live deployment, corrective SQL migration, and hosted-dev integration tests are pending ops hand-off (see [docs/OLLY_ACTIONS.md](./docs/OLLY_ACTIONS.md) and [docs/DOD_TRACKER.md](./docs/DOD_TRACKER.md)).

---

## Quick start

### 1. Mock mode (default — no credentials required)

Use **npm** with the single root `package-lock.json` (see [CONTRIBUTING.md](./CONTRIBUTING.md)):

```bash
npm ci
npm run dev        # http://localhost:5173 (VITE_API_MODE=mock by default)
```

### 2. Supabase mode (requires hosted Supabase dev/prod env vars)

Copy `.env.example` to an untracked `.env.local` (never commit `.env*` files) and populate only the **public** client variables (`VITE_API_MODE=supabase`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and optionally `VITE_VAPID_PUBLIC_KEY`):

```bash
VITE_API_MODE=supabase \
VITE_SUPABASE_URL=https://<project-ref>.supabase.co \
VITE_SUPABASE_ANON_KEY=<publishable-anon-key> \
npm run dev
```

*(Production/staging builds must never embed service-role or signing keys; verify every `dist/` build with `node scripts/scan-dist-secrets.mjs dist`.)*

### Build, typecheck, and test

```bash
npm run typecheck                     # tsc --noEmit
npm test                              # Vitest (123 tests across 16 files: mock, supabase.ts, sync, Edge _shared, contract)
npm run build                         # tsc -b && vite build -> dist/
node scripts/scan-dist-secrets.mjs dist  # fail if private keys or server secrets appear in dist/
```

---

## Documentation index

| Document | Purpose |
|---|---|
| [docs/BACKEND_HANDOVER.md](./docs/BACKEND_HANDOVER.md) | Authoritative product intent, non-negotiable invariants, and API contract |
| [docs/BACKEND_PLAN.md](./docs/BACKEND_PLAN.md) | Phased Supabase backend architecture & roadmap (with dated status annotations) |
| [docs/TESTING.md](./docs/TESTING.md) | Complete test inventory, CI workflow, known defects, and how to run suites |
| [docs/RUNBOOK.md](./docs/RUNBOOK.md) | Operations runbook: deploy, secrets, key rotation, hackathon assumptions, and live checks |
| [docs/DECISIONS.md](./docs/DECISIONS.md) | Section 17 Open Decisions Register status (code reality vs defaults) |
| [docs/DOD_TRACKER.md](./docs/DOD_TRACKER.md) | Section 18 Definition of Done release-gate tracker by blocker category |
| [docs/PENDING_SQL_FIXES.md](./docs/PENDING_SQL_FIXES.md) | Severity-ordered corrective migration specification for Olly |
| [docs/OLLY_ACTIONS.md](./docs/OLLY_ACTIONS.md) | Consolidated checklist of ops actions, env var names, and live verifications |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | Conventional Commits, npm-only lockfile policy, and PR checks |

---

### Demo accounts (mock mode / seeded dev)

Password for seeded demo accounts: `demo1234` (mock mode; configurable via `DEMO_PASSWORD` in `scripts/seed-demo.mjs` for dev). Mock OTP code: `123456`.

| Role  | Credential                      | Lands on  |
|-------|---------------------------------|-----------|
| Rider | `adaeze@shuttle.campus`         | `/app`    |
| Rider | `tomi@shuttle.campus`           | `/app`    |
| Driver| `+2348035560490` (Babatunde)    | `/driver` |
| Driver| `+2348057712290` (Sade — approved, alternate) | `/driver` |
| Admin | `ops@shuttlr.ng`                | `/admin`  |

New riders can sign up end-to-end (signup → verify → profile → board). New drivers can apply at `/driver/register` — their application appears in the admin console under **Driver approval**. In Supabase mode, login demo quick-fill buttons and sample-data labels are automatically hidden.

---

## What Shuttlr does

**Rider** — signup with profile, wallet with Novac top-up, ticket bundles (1/5/10/20 × ₦100), group rides of 1–4, QR boarding pass with 60-second sliding online credential, offline-ready tickets for end-of-day use, gifting, ride history + receipts, freeze-account recovery for lost phones (unfreeze is admin/support-only).

**Driver** — registration with credential check (admin-approved before first scan), dashboard with current assignment, trips and earnings, camera QR scanner (jsQR) with server-side verification, offline redemption against cached public keys and on-device consumed-set with automatic reconciliation and duplicate flagging.

**Admin** — operations console: overview (needs-attention queue, route popularity), revenue and demand analytics, route draft/publish workflow, fare management (base ₦100 + draft rules), driver approval, bus assignments, ride-records ledger, flagged-ticket exceptions queue.

---

## Architecture

```text
src/
  types.ts                 one domain model for rider / driver / admin
  server/                  mode-switched transport boundary — the only door UI imports
    client.ts              switches client.mock.ts vs supabase.ts by VITE_API_MODE
    admin.ts               switches admin.mock.ts vs supabase.ts
    catalog.ts             switches catalog.mock.ts vs supabase.ts
    notifications.ts       switches notifications.mock.ts vs supabase.ts
    supabase.ts            Supabase transport (Auth, PostgREST+RLS, RPCs, Edge Functions)
    *.mock.ts, db.ts, seed.ts  in-browser demo backend (excluded from Supabase builds)
    crypto.ts              v1 mock signing + v2 WebCrypto public-key verifier
  services/
    novac.ts               Novac payment adapter (mock settlement + external URL guard)
    sync.ts                IndexedDB queue drained on reconnect / boot / SW message
  lib/idb.ts               offline store: tickets, consumed-set, queue, caches, key meta
  state/                   zustand stores (session, wallet, notifications)
  features/                onboarding, auth, rider/, driver/, admin/ screens
  components/              design system (ui/, routing/, brand/)
supabase/
  config.jsonc             Supabase project & Edge Function JWT config
  migrations/              15 committed SQL migrations (schema, RLS, RPCs, push cron)
  functions/               10 Deno Edge Functions + _shared/ modules (crypto, novac, webpush, scan, auth, otp, errors, supabase)
  tests/                   authored-but-unexecuted pgTAP RLS/RPC test suites
tests/edge/                Vitest unit tests for supabase/functions/_shared/*
scripts/
  seed-demo.mjs            dev/staging-only demo account seeder (refuses prod)
  scan-dist-secrets.mjs    CI & local bundle secret scanner for dist/
```

### The three doctrines Shuttlr honours

1. **Payment truth.** A wallet is credited in exactly one place — `wallet.confirmTopUp` / `settle_payment` RPC (verify-then-fulfil). The checkout page and callback never credit anything; pending stays pending until trusted confirmation lands.
2. **Ticket truth.** The QR carries a compact signed credential (base64url payload + ECDSA-P256 signature; `version: 2` + `kid` in Supabase mode). Online credentials rotate every ~90s; offline credentials are pre-authorised for the service day. Private signing keys never ship to the browser in Supabase mode.
3. **Offline honesty.** Offline scans verify on-device against cached public keys and a local consumed-set, require `scope: 'offline'`, queue in IndexedDB, and reconcile on sync. Duplicates are **flagged**, never silently accepted. Push notifications never claim durable delivery unless the server reports `durable: true`.

---

## Mode comparison (Mock vs Supabase)

| Area | Mock mode (`VITE_API_MODE=mock`) | Supabase mode (`VITE_API_MODE=supabase`) |
|---|---|---|
| Payment | In-browser Novac mock (`1.2 s` delay); no card details requested | `payments` + `novac-webhook` Edge Functions (`NOVAC_MODE=mock` for hackathon; `real` post-hackathon) |
| Signing key | Browser sessionStorage ECDSA pair (v1) | Server-held Edge secret `SIGNING_PRIVATE_KEYS_JWK` (v2 + `kid`); browser caches public keys via `keys-current` |
| Backend | In-browser modules + `localStorage` | Hosted Supabase Postgres (RLS + RPCs) + Auth + 10 Edge Functions |
| Analytics | Seeded baseline mixed with live activity — labelled *Sample data* | Live SQL aggregates (`admin_overview`/`admin_revenue`/`admin_demand`); honest empty states |
| Push | Local delivery while app is open; clearly labelled | `push-subscribe` + `push-dispatch` (RFC 8291/8292 VAPID); honest "not available" / "local delivery only" when unconfigured |
| Driver credential upload | Metadata/filename preview only | Metadata-only in v1 (Storage upload deferred per `BACKEND_PLAN.md §17 #13`) |

Brand note: the onboarding style guide specifies brand yellow `#F7B500`. The reference build's blue (`#10386B`) was not adopted.

---

## PWA

Installable (manifest + maskable icons, generated by `scripts/generate-icons.mjs`), offline shell via `public/sw.js`, update prompt via `useAppUpdate`, safe-area aware layouts, `theme-color` matches the light cream surface.

---

## Project scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Vite dev server (`http://localhost:5173`) |
| `npm run build` | `tsc -b && vite build` |
| `npm run preview` | Serve `dist/` locally |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest suite (123 tests across 16 files) |
| `npm run test:watch` | Vitest in watch mode |
| `npm run icons` | Regenerate PWA icons from the SVG mark |
