# Backend Handover — Shuttlr

**Audience:** the backend team replacing the in-browser demo backend with a production service.
**Source of truth:** the frontend against which this doc was written is the merged demo implementation:
`src/server/*` (the mock backend), `src/services/*` (payment adapter + sync engine), `src/lib/idb.ts`
(offline store) and `src/types.ts` (domain model). Where this doc and the mock disagree, the mock
is authoritative for *behaviour*; this doc is authoritative for *intent*.

The demo is a real, end-to-end application with every screen wired. Your job is to make the
contract it relies on real: a secured API, durable Postgres, real Novac collections, real push —
**without changing the UI semantics below.**

> **Implementation plan:** [`BACKEND_PLAN.md`](./BACKEND_PLAN.md) — phased roadmap, Supabase schema,
> API mapping, and frontend cutover steps for this handover.

---

## 1. Non-negotiable invariants

If the production backend breaks any of these, the app is broken in ways the UI cannot paper over.

1. **The wallet is credited in exactly one place: `wallet.confirmTopUp` (verify-then-fulfil).**
   Novac callbacks/webhooks *flip the payment intent*; only a trusted verification of the
   gateway's record settles the wallet. The client checkout page never credits anything.
   Top-ups are idempotent: re-confirming an already-completed intent is a no-op.
2. **Tickets are single-use.** Boarding marks a ticket `used` exactly once; concurrent duplicate
   scans collapse to the same `already-used` outcome. **Duplicates are flagged for review
   (`state.flagged`), never silently accepted.**
3. **Inventory is debited at issue time**, not at the gate. Issuing a credential consumes N
   tickets from the wallet (1–4 per credential). Failed/expired-but-never-scanned tickets are
   *not* auto-refunded — see §11 (open decisions).
4. **Offline honesty.** Offline scans verify on-device against the credential and a local
   consumed-set, queue in IndexedDB, and reconcile on sync. Sync reconciles *and flags*;
   it never silently drops, double-applies, or trusts the device blindly.
5. **The browser never possesses the ticket signing key in production.** The demo signs in the
   browser (ECDSA pair per profile, `sessionStorage`) purely so the QR is real. Production signs
   server-side; the client ships only the public key.
6. **Payment callback semantics.** The demo models Novac with three outcomes —
   `payment.successful`, `payment.failed`, `payment.pending`. Preserve these three; the UI depends on them.
7. **Frozen accounts cannot board, gift, or spend.** Freeze blocks sign-in, wallet ops and
   boarding; unfreeze is an admin/support operation after identity verification.
8. **No fake push.** Push without provider/permission must surface as "local delivery" in the UI.
   Never silently succeed.

---

## 2. Auth & sessions

- **Login identifier** can be email (rider/admin) or phone (rider/driver); passwords are
  SHA-256 with a static demo salt (`shuttlr-demo-salt:`) in the demo — replace with
  bcrypt/argon2 and per-user salt in production.
- **OTP** (signup / password reset): mock always accepts `123456`. Production: 6-digit,
  5-minute TTL, max 5 attempts, rate-limited per identifier and per IP; delivered via SMS
  (Termii/Twilio-class) and email.
- **Sessions**: opaque token (`sess-*.*`), stored server-side with 30-day expiry, rolling
  issuance window. Client keeps `{ token, userId, role, issuedAt, expiresAt }` and sends the
  token on every call. Suggested transport: `Authorization: Bearer <token>`.
- **Roles**: `rider | driver | admin`. Admin endpoints must re-check role server-side on every
  call (defence-in-depth), not just behind a route guard.
- **Freeze**: `auth.freezeAccount` flips `riders|drivers.status = 'frozen'`, signs the user out
  everywhere (invalidate sessions) and blocks further issuance. Unfreeze: support-verified.

---

## 3. Ticket credentials (the QR format)

A credential **is** the payload inside the QR: `base64url(JSON TicketCredential) + "." + base64url(signature)`.

```ts
interface TicketCredential {         // @/types.ts → TicketCredential
  version: 1                         // bump on payload change; verifiers must reject unknown versions
  tid: string                        // ticket id ('tkt-…')
  sub: string                        // rider id
  rid: string                        // route id
  from: string; to: string           // human-readable stops (denormalised for offline display)
  pax: number                        // 1–4 passengers on this credential
  scope: 'online' | 'offline'
  iat: number; exp: number           // ms epoch; exp drives all expiry checks
  nonce: string                      // 12 random bytes, base64url — replay entropy
}
```

- **Signature**: ECDSA P-256 over `SHA-256(base64url(payload))`, serialized `r‖s` (WebCrypto
  `ECDSA`/`SHA-256`). Base64url, no padding. Verify must be constant-time-ish (WebCrypto does this).
- **TTLs**
  - `scope: 'online'` — `exp = iat + 90s`. The rider UI re-fetches/refreshes a fresh credential
    every 60s (`tickets.refreshOnlineCredential`); a QR older than ~90s is refused as stale.
  - `scope: 'offline'` — `exp = end of service day` (demo: local midnight). Fare locked at issuance.
- **Redemption state machine** (per ticket): `active | offline-ready → used` (+ terminal
  `expired | rejected | gifted`). Transition to `used` is the single atomic op that matters.
  Store `usedAt`, `usedByDriverId`, `usedByDriverName`, `usedByBus` on the ticket.
- **Verification** (both online and offline paths) must, in order: verify signature → load
  ticket → enforce state machine → if `used`, return `already-used` + previous scan time and
  `flagTicket(..., 'already-used')` → if `expiresAt < now`, mark `expired` → else mark `used`,
  append `rides` + `scans`, notify rider (receipt), return accepted + passenger count.
- **Offline redemption** (pre-authorised offline credentials only): verify signature → check the
  device consumed-set → accept/reject locally, queue, reconcile on sync. On reconcile, duplicates
  across devices → `flagTicket(..., 'offline-reconciliation' | 'duplicate-redemption')`.

---

## 4. Payment integration (Novac) — the exact contract

Adapter boundary: `src/services/novac.ts`. Demo reference implementation
`novac-mock`; production class must satisfy the same behaviour:

```ts
// Initiate a collection (never credits the wallet by itself).
POST {NOVAC_BASE}/v1/collections/initiate
  { amount /* naira, integer */, purpose: 'wallet-topup' }
  → { reference, authorizationUrl, accessCode }

// Webhook — the only legal path to `completed`.
POST /api/webhooks/novac
  → verify signature → idempotency check on reference
  → transition PaymentIntent pending → completed | failed
  → enqueue wallet settlement (see §5 single credit path)

// Server-side confirm (what the app polls; mirrors verify endpoint).
GET {NOVAC_BASE}/v1/transactions/verify/{reference}
  → { status: 'pending' | 'completed' | 'failed', failureReason? }
```

Rules the UI relies on:

- Minimum ₦100 / maximum ₦500,000 per intent; `purpose: 'wallet-topup'` only today.
- Amounts are **naira** in the demo (integer `number`). Keep naira integer or move to kobo
  (`integer`) consistently — do not mix. Wallet balance in demo is naira; ledger `WalletTransaction.amount`
  is signed (positive credit / negative debit).
- `confirmTopUp(userId, paymentId)` must apply settlement **at most once** (see
  `src/server/flows.test.ts` — it asserts double-confirm does not double-credit).
- Webhook must be idempotent on `reference` (Novac retries); store processed refs, TTL ≥ 30 days.
- The demo marks the merchant as clearly-labelled demo and echoes `NOVAC_CHECKOUT_URL` as display
  only. Production: real `authorizationUrl`, never reuse the demo string.
- Failed payments: wallet untouched; surface `failureReason`; the pending intent is marked `failed`.
- Pending: the UI shows a "waiting for confirmation" screen and polls `confirmTopUp` — do not
  fail fast on "no immediate settlement"; banks actually settle asynchronously.
- Test cards (production only) under Novac's sandbox contract — never collect card PAN in our app.

Env (production): `NOVAC_BASE`, `NOVAC_SECRET_KEY`, `NOVAC_WEBHOOK_SECRET`, `NOVAC_PUBLIC_KEY`.
None of these may ever ship to the client bundle.

---

## 5. One credit path

`wallet.confirmTopUp(userId, paymentId)`:

1. Load intent; if already `completed`, return `{ confirmed: true, … }` without re-crediting.
2. Verify against Novac (webhook state or verify endpoint).
3. On `completed`: atomically `wallet.balance += amount`, `transactions.unshift({ kind: 'topup', amount: +amount, balanceAfter })`, set `intent.status='completed'`, `settledAt`, notify rider (`categories: 'wallet'`), write counter `ref` as `TOP-#####`.
4. On `failed`: mark `intent.status='failed'`, notify, no credit.
5. On exception: leave pending; the rider UI keeps polling/retrying (offline queue also retries confirms on reconnect — see §7).

Bundle purchase (`wallet.purchaseBundle`) deliberately does **not** touch Novac at all — it is an
internal transfer from wallet to ticket inventory, guarded by `INSUFFICIENT`.

---

## 6. API surface (mock → production mapping)

Mock modules and their intended production counterparts. All demo calls go through these objects —
the UI imports **only** from `@/server/*` (never fetches directly), so you can swap the transport
behind the same interface.

| Mock (file) | Suggested REST | Notes |
|---|---|---|
| `auth.signUp` (`server/client.ts`) | `POST /v1/auth/signup` | conflict on email/username → 409 |
| `auth.logIn` | `POST /v1/auth/login` | uniform error for bad id/password |
| `auth.requestOtp` / `auth.verifyOtp` | `POST /v1/auth/otp/request` · `/verify` | rate-limit |
| `auth.resetPassword` | `POST /v1/auth/password/reset` | OTP-gated |
| `auth.freezeAccount` | `POST /v1/account/freeze` | signs out everywhere |
| `auth.completeProfile` | `PATCH /v1/riders/me/profile` | username availability pre-check |
| `resumeSession` | `GET /v1/session` | from bearer token |
| `routes.listActive` / `catalog.routes.listActive` (`server/catalog.ts`) | `GET /v1/routes?status=active` | cached client-side for offline |
| `wallet.get` / `wallet.transactions` | `GET /v1/wallet` · `GET /v1/wallet/transactions?kind=` | |
| `wallet.initiateTopUp` | `POST /v1/payments/novac/initiate` | see §4 |
| `wallet.confirmTopUp` | `POST /v1/payments/novac/confirm` | §5 |
| `wallet.cancelTopUp` | `POST /v1/payments/novac/cancel` | marks intent `cancelled` |
| `wallet.pendingTopUps` | `GET /v1/payments/novac/pending` | for badge/renew prompt |
| `wallet.fareConfig` / `wallet.purchaseBundle` | `GET /v1/fare-config` · `POST /v1/ticket-bundles` | atomic balance→inventory |
| `tickets.listForRider` / `tickets.get` | `GET /v1/tickets` · `GET /v1/tickets/:id` | authz: owner only |
| `tickets.issueRideCredential` | `POST /v1/tickets/issue` | debits inventory atomically |
| `tickets.refreshOnlineCredential` | `POST /v1/tickets/:id/credential` | rotates online-scope credential |
| `gifts.findRecipient` / `gifts.send` | `GET /v1/directory?q=` · `POST /v1/gifts` | same rules as mock: no self-gift, recipient not frozen, atomic debit/credit |
| `rides.list` / `rides.weeklySummary` / `rides.receipt` | `GET /v1/rides` · `GET /v1/rides/summary?days=7` · `GET /v1/rides/:ticketId/receipt` | |
| `drivers.register` | `POST /v1/drivers/apply` | public endpoint; admin approval required |
| `drivers.dashboard` / `drivers.dailyTrips` / `drivers.rideHistory` / `drivers.scanHistory` | `GET /v1/driver/dashboard` · … | role=driver |
| `drivers.verifyOnline` | `POST /v1/scan/verify` | idempotency by `tid`; see §3 |
| `drivers.redeemOfflineCredential` (optional server-side pre-check) | `POST /v1/scan/redeem-offline` | local-first; server reconciles |
| `drivers.syncOfflineScans` | `POST /v1/scan/sync` | authoritative reconciliation; flags duplicates |
| `admin.*` (`server/admin.ts`) | `GET /v1/admin/*` | role=admin |
| `admin.reviewApplication` | `POST /v1/admin/applications/:id/review` | approve/reject + optional busId; notifies driver |
| `admin.assignBus` | `POST /v1/admin/buses/:id/assign` | verified drivers only |
| `admin.publishFare` | `POST /v1/admin/fare-rules/:id/publish` | activates rule; updates `fareConfig.baseTicket` for base rule |
| `admin.setRouteStatus` | `POST /v1/admin/routes/:id/status` | draft⇄active |
| `admin.flagged` / `admin.resolveFlag` | `GET /v1/admin/flagged?status=` · `POST /v1/admin/flagged/:id/resolve` | |
| `notifications.*` | `GET/PATCH /v1/notifications`, `PUT /v1/notifications/preferences` | preference-gated writes |
| `notifications.saveSubscription` | `POST /v1/push/subscribe` | VAPID; `durable:true` in prod |
| `support.submit` (`catalog.ts`) | `POST /v1/support` | |
| `directory.checkUsername` | `GET /v1/username-check?q=` | signup helper |

**Error contract** (`ApiError` in `server/shared.ts`), carried as `{ code, message }` in responses:
`OFFLINE | INVALID | UNAUTHORIZED | NOT_FOUND | CONFLICT | FROZEN | INSUFFICIENT | EXPIRED | RATE_LIMITED`.
Map to HTTP statuses: 401, 404, 409, 403 (frozen), 402/422 (insufficient), 429, 400.
The UI branch on these codes — keep them stable or provide aliases + a migration window.

---

## 7. Offline sync protocol (client contract)

The app queues actions in IndexedDB (`shuttlr` db, stores `actions`, `scans`, `consumed`, `tickets`,
`transactions`, `routes`, `notifications`) and drains them via `runSync(driverId?)` on
boot/`online`/SW `RUN_SYNC`/manual refresh.

Queued `actions` kinds:

```ts
{ kind: 'redeem-offline', qr: string, driverId: string, at: number }
{ kind: 'confirm-topup', paymentId: string, userId: string }
```

Sync order (see `src/services/sync.ts` — replicate, don't weaken):

1. `redeem-offline` batch → `drivers.syncOfflineScans` → server must re-verify each QR, apply the
   ticket state machine, count `synced/duplicates`, flag `already-used` tickets, append rides+scans
   with `verification: 'offline'`, `at = client scan time`, notify rider.
2. `confirm-topup` entries → settle per §5; drop from queue on success; `bumpAttempt` + drop after
   4 failed attempts.
3. Notifications read-state is a separate write path (`mark-notifications-read`) — safe to batch.

**IndexedDB is cache + queue, never source of truth.** On conflict, server wins; the UI already
renders "Saved/offline" affordances and the connectivity ribbon off `useConnectivity()`.

Also required client-side (already implemented — do not regress): service-worker app-shell caching
with offline fallback for navigations; SW push + notificationclick deep links; working SW update
prompt (`SKIP_WAITING` flow in `pwa/register.ts`).

---

## 8. Notifications

- Categories: `wallet | tickets | rides | account | driver | system`. Preferences gate every
  delivery (`DEFAULT_PREFS` in `server/notifications.ts`).
- Storage: `notifications` table keyed by user, capped at 80/user (mock behaviour — keep or document divergence).
- Channels: inbox (durable), push (best-effort). The demo's push is **local delivery only**
  (`deliverLocal`) and the UI says so. Production: VAPID web-push to the stored subscription;
  if permission missing/subscription stale → tell the truth in UI (return `durable: false`).
- Deep links: every notification carries `url` (`/app/...`); SW `notificationclick` posts a
  `shuttlr:notification-click` message the router consumes. Keep the paths stable.

---

## 9. Data model → tables

Mock state lives in one persisted blob (`server/db.ts` + `server/seed.ts`). Suggested schema
(see `@/types.ts` for exact field semantics):

`riders`, `drivers` (incl. `verification: pending|approved|rejected`, `driverId` natural key,
`busId?`), `admins`, `sessions` (server-side, TTL), `routes` (fare, direction, stops[],
weekdayPassengers, status active|draft), `fare_config` (singleton: baseTicket ₦100),
`fare_rules`, `buses` (capacity, routeId?, driverId?, shift, status), `driver_applications`,
`wallets` (balance, tickets), `transactions` (kind/status/signed amount/balanceAfter/ref),
`payments` (intents), `tickets` (state machine + credential fields — store `payload` JSON + signature,
**not** the serialized QR, re-serialize on demand), `rides`, `scans`, `gifts`, `notifications`,
`notification_preferences`, `push_subscriptions`, `support_requests`, `flagged_tickets`,
`meta(counters)`.

Notes:
- `meta.counters` backs human refs: `TOP-#####`, `TCK-#####`, `GFT-#####`, `SCR-#####`
  (receipts). Use DB sequences or a table; refs appear in receipts and support tickets.
- Tickets reference route denormalised (`routeLabel`, `from`, `to`, `fareEach`) — snapshots at
  issue time; do **not** join live route for historical rendering.
- `dailySeriesPoint` analytics (admin) currently seeded with a ~2,860-ride baseline mixed into
  live counters; the admin UI labels this **Sample data**. Decide: keep clearly-labelled demo
  analytics or wire to a real warehouse. Do not silently present seeded zeros.

---

## 10. Configuration & environments

Demo (current): everything in-memory/localStorage; no env vars needed.
Client-exposed (production): `VITE_VAPID_PUBLIC_KEY` (push), `VITE_DISABLE_SW` (dev escape hatch).
**Server-only (never to the client):** `NOVAC_SECRET_KEY`, `NOVAC_WEBHOOK_SECRET`,
`DATABASE_URL`, SMS/email provider keys, credential-signing key material (KMS reference only).

---

## 11. Open decisions for the backend team

1. **Refunds** — expired/never-scanned issued tickets: refund, credit-expire, or ride-credit?
   (Currently: no automatic refund; ticket inventory is final at issue.)
2. **Offline scope** — who may purchase offline credentials, and should they be restricted to
   pre-declared routes? (Pre-authorised, service-day expiry is the current rule.)
3. **Idempotency keys** — required for top-up confirm and ticket issue at minimum. Adopt
   `Idempotency-Key` header or a client-generated nonce stored per operation.
4. **Rate limits** — login, OTP, directory search, gift send, scan verify (per driver), and
   `confirmTopUp` polling (client polls aggressively; coalesce server-side).
5. **Analytics** — see §9; choose warehouse vs. in-app aggregates.
6. **Currency precision** — naira vs kobo end-to-end (pick one).
7. **Key custody** — authority ECDSA key in KMS; rotation story (key id in credential `version`).

---

## 12. Definition of done for the backend cutover

- All UI code paths that call `@/server/*` work unchanged against the real API (same interfaces).
- `src/server/flows.test.ts` doctrines hold as integration tests against staging:
  top-up credited exactly once; boarding redeems at most once; duplicates flagged.
- `src/server/crypto.test.ts` equivalents pass for the authority keypair (sign/verify/expiry/tamper).
- Offline queue drains on reconnect with no data loss or double-apply (kill client mid-sync test).
- No secrets in the client bundle (`grep` for the Novac secret in `dist/` must come up empty).
- Seeded demo data is either removed or explicitly behind a `SEED_DEMO=1` flag.
- Admin console analytics empty-state honesty: no "sample data" labels left pointing at zeros.

Questions to the frontend team: file them against the PR titled *Backend handover* — every method in
`src/server/*.ts` has a doc-comment describing its current demo semantics.
