# Shuttlr

**Never miss a ride because of a ticket.** Shuttlr digitises campus shuttle ticketing at OAU — buy tickets, top up your wallet, gift tickets to a friend, and board with a QR that keeps working when the network drops.

This repository is a **fully working demo**: every screen is real, every button is wired, and the backend is simulated in the browser so the whole product can be evaluated without infrastructure. The docs below explain exactly where the demo ends and production begins.

---

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

Build and test:

```bash
npm run build      # type-check + production bundle in dist/
npm test           # vitest — signing, auth, top-up, boarding, concurrency, sync, contract
npm run typecheck  # tsc --noEmit
```

See [docs/TESTING.md](./docs/TESTING.md) for the full test inventory, CI gates, known-defect pins, and how to run the opt-in Supabase-mode contract suite.

### Demo accounts

Password for all demo accounts: `demo1234`. OTP code: `123456`.

| Role  | Credential                      | Lands on  |
|-------|---------------------------------|-----------|
| Rider | `adaeze@shuttle.campus`         | `/app`    |
| Rider | `tomi@shuttle.campus`           | `/app`    |
| Driver| `+2348035560490` (Babatunde)    | `/driver` |
| Driver| `+2348057712290` (Sade — approved, alternate) | `/driver` |
| Admin | `ops@shuttlr.ng`                | `/admin`  |

New riders can sign up end-to-end (signup → verify → profile → board). New drivers can apply at `/driver/register` — their application appears in the admin console under **Driver approval**.

---

## What Shuttlr does

**Rider** — signup with profile, wallet with Novac top-up, ticket bundles (1/5/10/20 × ₦100), group rides of 1–4, QR boarding pass with 60-second sliding online credential, offline-ready tickets for end-of-day use, gifting, ride history + receipts, freeze-account recovery for lost phones.

**Driver** — registration with credential check (admin-approved before first scan), dashboard with current assignment, trips and earnings, camera QR scanner (jsQR) with server-side verification, offline redemption against the on-device consumed-set with automatic reconciliation and duplicate flagging.

**Admin** — operations console: overview (needs-attention queue, route popularity), revenue and demand analytics, route draft/publish workflow, fare management (base ₦100 + draft rules), driver approval, bus assignments, ride-records ledger, flagged-ticket exceptions queue.

---

## Architecture

```
src/
  types.ts            one domain model for rider / driver / admin
  server/             simulated backend — the only door to data
    crypto.ts         ECDSA-P256 credential signing + verification (WebCrypto)
    client.ts         rider/driver API: auth, wallet, tickets, gifts, sync
    admin.ts          admin API: overview, fares, drivers, buses, flagged
    db.ts             persistence (localStorage) + seeded demo state
    notifications.ts  inbox + preferences + (mock) delivery
    catalog.ts        directory search, support intake
    novac.ts (services/)  Novac payment adapter — verify-then-fulfil
  services/sync.ts    IndexedDB queue drained on reconnect / boot / message
  lib/idb.ts          offline store: tickets, consumed-set, queue, caches
  state/              zustand stores (session, wallet, notifications)
  features/           onboarding, auth, rider/, driver/, admin/ screens
  components/         design system (ui/, routing/, brand/)
```

### The three doctrines the demo honours

1. **Payment truth.** A wallet is credited in exactly one place — `wallet.confirmTopUp`, which mirrors Novac's verify-then-fulfil flow against the gateway mock. The checkout page and callback never credit anything; pending stays pending until the trusted confirmation lands. Covered by tests (`src/server/flows.test.ts`).
2. **Ticket truth.** The QR carries a compact signed credential (base64url payload + ECDSA-P256 signature). Online credentials rotate every ~90s; offline credentials are pre-authorised at purchase and locked to the service day. The browser bundle never acts as the authority in production — see "Demo boundaries".
3. **Offline honesty.** Offline scans verify on-device against the credential and a local consumed-set, are queued in IndexedDB, and reconcile on sync. Duplicates are **flagged**, never silently accepted. Push notifications are delivered locally and labelled as such; the app never fakes a remote push.

---

## Demo boundaries (read before judging)

| Area | Demo does | Production does |
|---|---|---|
| Payment | Novac mock with `payment.successful/failed` events; 1.2 s bank-like delay; no card details are ever requested | Real Novac collections + webhook signature verification |
| Signing key | ECDSA pair generated per browser profile (sessionStorage) | Server-held authority key (KMS); only the public key ships |
| Backend | In-browser modules + localStorage | Real API + PostgreSQL; the UI talks to it unchanged |
| Analytics | ~2,860-ride seeded baseline mixed into live "rides" figure — labelled *Sample data* everywhere in the admin console | Real event stream |
| Push | Local delivery while the demo tab/app is open; clearly labelled | FCM/APNs via the push service |
| Driver credential upload | File name preview only; nothing leaves the device | Secure upload + virus scan + operator review |

Brand note: the onboarding style guide specifies brand yellow `#F7B500`. The reference build's blue (`#10386B`) was not adopted.

---

## PWA

Installable (manifest + maskable icons, generated by `scripts/generate-icons.mjs`), offline shell via `public/sw.js`, update prompt via `useAppUpdate`, safe-area aware layouts, `theme-color` matches the light cream surface.

---

## Project scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Vite dev server (allows the e2b preview hosts) |
| `npm run build` | `tsc -b && vite build` |
| `npm run preview` | Serve `dist/` locally |
| `npm test` | Vitest: credential crypto, seeded auth, top-up exactly-once, boarding state machine |
| `npm run icons` | Regenerate PWA icons from the SVG mark |
