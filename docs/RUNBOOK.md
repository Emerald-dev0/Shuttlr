# Shuttlr Operations Runbook

Environments (project refs are public identifiers, not secrets):

| Env | Project | Ref | URL |
|---|---|---|---|
| dev | `shuttlr` | `bbbiwdawiojuujqqpzhp` | https://bbbiwdawiojuujqqpzhp.supabase.co |
| prod | `shuttlr-prod` | `qdzpqokfczgpztvqnqzg` | https://qdzpqokfczgpztvqnqzg.supabase.co |

Hosted-only: no Docker/local stack anywhere. Every command below targets a linked
project (`supabase link --project-ref <ref>` switches the local link; `.temp` is gitignored).
**Environment note (Verified):** Only two hosted projects exist (`dev` and `prod`); there is no separate `staging` Supabase project (diverging from the 3-environment table in `BACKEND_PLAN.md §15`).

## Hackathon environment *(Working Assumptions — not formal product decisions)*

> The points below are **working assumptions** for the hackathon phase rather than permanent product decisions:
> - **Dev project for integration testing:** `shuttlr` (`bbbiwdawiojuujqqpzhp`) is intended for pgTAP and Supabase-mode contract tests **only after Olly confirms it is safe** for throwaway-prefixed test data (`contract-*` / `pgtap-*`). Tests must **never** target `shuttlr-prod` (`qdzpqokfczgpztvqnqzg`).
> - **No new environments:** No staging Supabase project and no hosted frontend deployment are being provisioned for the hackathon.
> - **Providers:** `NOVAC_MODE=mock` stays active; `OTP_PROVIDER=console` stays active with `OTP_DEV_RETURN_CODE` permitted on **dev only** and **never on prod** (enforced in code by `supabase/functions/_shared/otp.ts`, which suppresses dev codes whenever `SHUTTLR_ENV=prod|production` OR `SUPABASE_URL` contains `qdzpqokfczgpztvqnqzg`).

## Documented expected configuration vs live dashboard verification

### Documented expected configuration *(Verified in repository files)*

- `supabase/config.jsonc:472-490`: `verify_jwt: false` on **three** functions (`otp`, `keys-current`, `novac-webhook`); `verify_jwt: true` on `push-dispatch` and the remaining 6 JWT-authenticated functions (`driver-provision`, `issue-credential`, `payments`, `push-subscribe`, `scan-sync`, `scan-verify`). *(Note: `BACKEND_PLAN.md §10/§14` text mentions two `verify_jwt=false` functions; `config.jsonc` is authoritative for the three pre-auth/public endpoints.)*
- `supabase/functions/_shared/errors.ts`: CORS reflects only exact origins in `ALLOWED_ORIGINS` (never `*`, always sets `Vary: Origin`), defaulting to `http://localhost:5173,http://127.0.0.1:5173` when unset.
- `supabase/functions/_shared/otp.ts`: `OTP_DEV_RETURN_CODE` is ignored when `SHUTTLR_ENV=prod|production` or when `SUPABASE_URL` references prod (`qdzpqokfczgpztvqnqzg`).
- `scripts/seed-demo.mjs`: Refuses to run unless `SHUTTLR_SEED_TARGET` is `dev` or `staging` (never `prod`).

### Requires live dashboard verification *(Unverified — Olly must confirm on hosted projects)*

Nothing in this repository proves remote Supabase dashboard settings are active. Before integration tests or live traffic, verify directly in the Supabase dashboard / CLI:

1. **Auth email confirmation (dev & prod):** Whether email confirmation is currently off on dev and on/off on prod. *(Note: if email confirmation is turned ON, `auth.signUp()` returns no session and the signup → `/verify-phone` flow stalls until email confirmation + login.)*
2. **Auth Site URL, redirect URLs, and API CORS settings:** Match the real frontend origin(s); no wildcard in prod.
3. **Gateway `OPTIONS` preflight on `verify_jwt=true` functions:** Whether Supabase's hosted Edge gateway permits unauthenticated browser `OPTIONS` requests to reach the 7 `verify_jwt=true` functions (cannot be verified locally without a hosted deploy).
4. **Database backups / PITR and billing tier:** Confirm PITR schedule, retention window, and whether free-tier pausing applies on `shuttlr` / `shuttlr-prod`.
5. **`pgtap` extension on dev:** Confirm `pgtap` is installed/enabled on `bbbiwdawiojuujqqpzhp` before running `supabase/tests/database/*.test.sql`.
6. **Edge & Vault secrets present:** Confirm `SIGNING_PRIVATE_KEYS_JWK`, `ALLOWED_ORIGINS`, `SHUTTLR_ENV` (prod), `NOVAC_MODE`, `OTP_PROVIDER`, `OTP_DEV_RETURN_CODE` (dev only, unset on prod), VAPID keys (if enabled), and Vault secrets (`project_functions_url`, `push_dispatch_bearer`) are set on the intended project.
7. **Dev project safety for automated test runs:** Confirm `bbbiwdawiojuujqqpzhp` has no irreplaceable demo state that throwaway-prefixed tests could disturb.

## Deploy

```bash
supabase link --project-ref <ref>
supabase db push --remote --yes          # migrations (additive only; never edit applied ones)
supabase functions deploy --yes          # all Edge functions
```

Frontend (pick publishable key per env via dashboard or
`supabase projects api-keys --project-ref <ref>` — the `sb_publishable_…` entry):

```bash
VITE_API_MODE=supabase \
VITE_SUPABASE_URL=https://<ref>.supabase.co \
VITE_SUPABASE_ANON_KEY=sb_publishable_… \
VITE_VAPID_PUBLIC_KEY=<env public key> \
npm run build                            # static dist/ — host anywhere static
```

Rollback: redeploy the previous frontend build (or a mock-mode build as last resort),
redeploy functions from the previous git ref, keep schema backward-compatible
(additive migrations only).

## Per-environment configuration (do NOT blind `config push`)

`supabase/config.jsonc` holds dev-flavoured auth defaults (email confirmations **off**,
localhost site URL). Before prod traffic, set per-env in the dashboard
(Settings → Auth / API): email confirmations **on**, Site URL + redirect URLs = the
deployed frontend origin, CORS origins likewise. `supabase config diff` previews exactly
what a push would change — review it first; pooler settings are dashboard-only.

## Secrets & script env vars (names only — never commit values)

### Edge Function secrets (per project — set via `supabase secrets set --env-file …`)

`SIGNING_PRIVATE_KEYS_JWK`, `ALLOWED_ORIGINS` (defaults to `http://localhost:5173,http://127.0.0.1:5173`), `SHUTTLR_ENV` (`prod` on `shuttlr-prod`), `NOVAC_MODE` (+ `NOVAC_BASE`, `NOVAC_SECRET_KEY`, `NOVAC_WEBHOOK_SECRET`, `NOVAC_PUBLIC_KEY` when real), `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `OTP_PROVIDER` (`console`|`sms`|`email`), `TERMII_API_KEY`, `TERMII_SENDER_ID`, `RESEND_API_KEY`, `OTP_FROM_EMAIL`. `OTP_DEV_RETURN_CODE=1` is **dev-only** — never set it on prod (and `_shared/otp.ts` suppresses it on prod ref or `SHUTTLR_ENV=prod`).
*(Unverified live: expected prod settings are `NOVAC_MODE=mock`, `OTP_PROVIDER=console` until vendor activation.)*

### Demo seeding script (`scripts/seed-demo.mjs` — dev/staging only, never prod)

Verified in `scripts/seed-demo.mjs:23-35`: the seeder reads server-only env vars from the invoking shell (never `.env` client files; commented value-less names are also noted in `.env.example` for discoverability only):

- `SHUTTLR_SEED_TARGET`: required; must be `dev` or `staging` (exits `1` for any other value, refusing `prod`).
- `SUPABASE_URL`: target dev Supabase URL.
- `SUPABASE_SERVICE_ROLE_KEY`: target dev service-role key (server-only, never in client builds or git).
- `DEMO_PASSWORD`: optional password applied to seeded demo accounts (defaults to `demo1234` when unset).

Vault secrets for the push cron (per project, via `supabase db query --remote -f`):
`project_functions_url`, `push_dispatch_bearer` (legacy `service_role` JWT from
`projects api-keys` — **not** the `sb_secret_…` key; the gateway rejects new-format
keys as Bearer tokens, and the platform-injected env secret differs from the
Management-API-listed one, which is why dispatch trusts gateway JWT verification
plus the `service_role` claim instead of env comparison).

## Signing-key rotation (rehearsed on dev, Phase 11)

1. Generate a new ECDSA P-256 pair (see `_shared/crypto.ts: generateKeyPairJwk`).
2. Insert the public half: `signing_keys {kid, public_key_jwk, status:'active'}` (service role).
3. Retire the old row (`status='retired'`) — retired keys stay published so in-flight
   offline credentials (≤ service-day TTL) still verify on drivers' devices.
4. Set `SIGNING_PRIVATE_KEYS_JWK` secret to `{new_kid: privateJwk}` (old private half
   is no longer needed once retired: refreshes re-sign with the active kid).
5. Redeploy `issue-credential`; issue a test ticket and confirm its `kid` is the new one;
   confirm an old ticket still verifies via `keys-current`.

## Backups & PITR

Supabase PITR is plan-dependent — confirm a backup/PITR schedule exists for prod in the
dashboard (Settings → Backups) and note the retention window here once enabled.
Restore drill (do quarterly, and before first real-money traffic): dashboard →
Database → Backups → restore to a point in time into a **new** project, link a scratch
checkout to it, run `supabase migration list --remote` + `supabase gen types` to confirm
schema, spot-check counts (`admin_counts` RPC as admin). Never restore over prod directly.

## Debugging quick paths

- **Push not draining:** `cron.job_run_details` (schedule `shuttlr-push-dispatch`),
  `net._http_response` (last statuses), Vault secret names
  (`select name from vault.secrets`), then manual invoke:
  `POST /functions/v1/push-dispatch` with `apikey` + `Authorization: Bearer <legacy service JWT>`.
- **Payments stuck pending:** `payments` row status + `dev_novac_settlements` (mock) /
  `webhook_events` (real). The wallet credits only via `settle_payment` — never patch balances by hand; use admin account-status/adjustment paths.
- **Duplicate scans:** `flagged_tickets` queue (admin UI) — duplicates flag, never auto-accept.
- **Frozen user:** `admin_set_account_status` (status) + `driver-provision` ban-user/unban-user (Auth ban) for riders/drivers via an admin session.

## Provider activation (when credentials land)

- **Novac real:** set `NOVAC_MODE=real` + the four `NOVAC_*` secrets on the target project,
  redeploy `payments`/`novac-webhook`, run one sandbox initiate→pay→confirm and one webhook
  delivery; confirm the adapter's field names against the live contract
  (`_shared/novac.ts` is implemented per HANDOVER §4, unverified live) and the webhook
  HMAC scheme. Convert kobo↔naira inside the adapter only if Novac demands kobo.
- **SMS OTP:** `OTP_PROVIDER=sms` + `TERMII_API_KEY`/`TERMII_SENDER_ID`. **Email OTP:**
  `OTP_PROVIDER=email` + `RESEND_API_KEY`/`OTP_FROM_EMAIL`. Note the provider is global:
  per-channel routing (SMS for phone, email for email) is a follow-up in the `otp` function.
- After SMS/email are live, enable email confirmations in prod Auth settings (above).

## Known limitations (accepted, documented in BACKEND_PLAN §17)

Rider phone+password login dropped (email primary; drivers phone). Driver credential
document upload deferred (metadata-only applications). Home wallet widget may flash ₦0
before first refresh lands. Prod `OTP_PROVIDER=console` means OTP codes are only in
server logs until a real provider is activated.

## Edge hardening changelog & deployment notes (Section 14)

- **New Edge environment variables (set via `supabase secrets set` by Olly per project — never committed):**
  - `ALLOWED_ORIGINS`: comma-separated browser origins allowed by Edge CORS (never `*`; emits `Vary: Origin`). When unset, defaults to local Vite dev origins only (`http://localhost:5173,http://127.0.0.1:5173`). Must be set to the deployed frontend origin(s) before browser traffic hits Edge Functions.
  - `SHUTTLR_ENV`: set to `prod` on `shuttlr-prod` as an explicit guard (in addition to the built-in prod project-ref check) ensuring `OTP_DEV_RETURN_CODE` can never echo OTP codes in production.
- **Push endpoint SSRF allowlist:** `push-subscribe` restricts endpoints to HTTPS port 443 on `ALLOWED_PUSH_HOST_SUFFIXES` in `supabase/functions/_shared/webpush.ts` (FCM, Mozilla autopush, Windows WNS, Apple Web Push). Add new push providers only to that constant.
- **Unverified gateway behavior (check live after deploy):** Whether Supabase's Edge gateway permits unauthenticated `OPTIONS` preflight requests through on `verify_jwt=true` functions is **UNVERIFIED** locally and must be tested against the hosted dev project after deploy.
- **Functions requiring redeploy once Olly authorizes:** **All 10 Edge Functions** (`driver-provision`, `issue-credential`, `keys-current`, `novac-webhook`, `otp`, `payments`, `push-dispatch`, `push-subscribe`, `scan-sync`, `scan-verify`) — every function was updated directly or imports the hardened `_shared/errors.ts` / pinned `_shared/supabase.ts` (`jsr:@supabase/supabase-js@2.120.0`). Keep `--no-verify-jwt` ONLY for `otp`, `keys-current`, and `novac-webhook`; `push-dispatch` must stay `verify_jwt=true` (never deploy with `--no-verify-jwt`).
- **Full hand-off checklist:** See [`docs/OLLY_ACTIONS.md`](./OLLY_ACTIONS.md) and [`docs/PENDING_SQL_FIXES.md`](./PENDING_SQL_FIXES.md).
