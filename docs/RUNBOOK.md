# Shuttlr Operations Runbook

Environments (project refs are public identifiers, not secrets):

| Env | Project | Ref | URL |
|---|---|---|---|
| dev | `shuttlr` | `bbbiwdawiojuujqqpzhp` | https://bbbiwdawiojuujqqpzhp.supabase.co |
| prod | `shuttlr-prod` | `qdzpqokfczgpztvqnqzg` | https://qdzpqokfczgpztvqnqzg.supabase.co |

Hosted-only: no Docker/local stack anywhere. Every command below targets a linked
project (`supabase link --project-ref <ref>` switches the local link; `.temp` is gitignored).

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

## Secrets (Edge, per project — set via `supabase secrets set --env-file …`)

`SIGNING_PRIVATE_KEYS_JWK`, `NOVAC_MODE` (+ `NOVAC_BASE/SECRET_KEY/WEBHOOK_SECRET/PUBLIC_KEY`
when real), `VAPID_PUBLIC_KEY/PRIVATE_KEY/SUBJECT`, `OTP_PROVIDER`
(`console`|`sms`|`email`), `TERMII_API_KEY`, `TERMII_SENDER_ID`, `RESEND_API_KEY`,
`OTP_FROM_EMAIL`. `OTP_DEV_RETURN_CODE=1` is **dev-only** — never set it on prod.
Prod currently runs `NOVAC_MODE=mock`, `OTP_PROVIDER=console` (codes log server-side).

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
