# Shuttlr pgTAP Database Test Suite

> **STATUS: AUTHORED, UNEXECUTED.** All SQL test files under `supabase/tests/database/` were written statically without database access. Syntax, `auth.users` column defaults, and pgTAP fixture assumptions have NOT been executed yet; first execution against Postgres 17 may require small adjustments.

---

## Layout

```text
supabase/tests/
  README.md                               # This guide
  helpers/
    pgtap_helpers.sql                     # Transaction-scoped pg_temp fixtures & JWT/role impersonation
  database/
    rls_matrix.test.sql                   # All 30 public tables: RLS enabled, 4-actor CRUD matrix, cross-user isolation
    grants_and_definer.test.sql           # Service-role RPC grants, SECURITY DEFINER search_path, notify/create_payment_intent pins
    freeze_policy.test.sql                # Locked HANDOVER freeze/unfreeze policy & balance-minting prohibition
    payments_exactly_once.test.sql        # settle_payment exactly-once, ledger consistency, CHECK constraints, bundle pricing/idempotency
    tickets_redemption.test.sql           # issue_ticket_signed, redeem_ticket state machine, replay, duplicate flagging, CHECK/scope/frozen pins
    auth_otp.test.sql                     # OTP create/verify/expiry/attempts/rate-limit (3/h) and single-use reset grants
    admin_aggregates.test.sql             # Admin role gates, admin_actions audit, demand/rides_summary/directory_search/driver_apply pins
    catalog_misc.test.sql                 # admin_publish_fare_rule atomicity and idempotency_keys PK semantics
```

Every `*.test.sql` file:
- Runs inside a single transaction (`begin; ... select * from finish(); rollback;`) and leaves **zero persistent state**.
- Loads `../helpers/pgtap_helpers.sql` via `psql`'s `\ir` directive (resolved relative to the test file, defining all helpers in `pg_temp`).
- Wraps assertions that current migrations violate in pgTAP `todo_start('KNOWN DEFECT: ...')` / `todo_end()` blocks referencing the exact migration file and line numbers (scheduled for a corrective migration in Task 4).

---

## Prerequisites & How to Execute (Future Runner)

> **NEVER run these tests against production (`qdzpqokfczgpztvqnqzg`).**
> Remember `BACKEND_PLAN.md §4` / `AGENTS.md`: this repo's team workflow is hosted-only (no local Docker stack in normal dev), so confirm with **Olly** before running against the hosted dev project (`bbbiwdawiojuujqqpzhp`).

### Option A — Against Hosted Dev Postgres via `pg_prove` (after Olly confirms dev is safe)

Requires:
1. The `pgtap` extension installed on the target database (enabled once by a DB admin if the runner role cannot run `create extension if not exists pgtap;`).
2. `pg_prove` (from Perl `TAP::Parser::SourceHandler::pgTAP`) and `psql` installed on the runner.
3. Environment variable (NAME only — never commit values):
   - `SUPABASE_DB_URL` (direct Postgres connection string for the **dev** database only).

```bash
pg_prove -d "$SUPABASE_DB_URL" supabase/tests/database/*.test.sql
```

Or run a single file with `psql`:

```bash
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/database/rls_matrix.test.sql
```

### Option B — Against a Local Supabase Stack (only if a developer opts to run Docker locally)

```bash
supabase start
supabase test db
```

*(Note: `supabase/tests/helpers/pgtap_helpers.sql` lives outside `supabase/tests/database/` specifically so `supabase test db` / `pg_prove` does not try to treat the helper script as a standalone TAP file.)*

---

## Single-Transaction Limitation

Because each pgTAP file runs inside one `begin; ... rollback;` transaction, these tests **cannot** prove true multi-session concurrency:
- Concurrent `settle_payment` + webhook races
- Concurrent `redeem_ticket` duplicate-scan races
- Concurrent `otp_verify` races (missing `FOR UPDATE` at `20261210144000_auth.sql:261-267`)
- Concurrent `redeem_ticket` `client_scan_id` replay races (`20261210153000_scans.sql:30-46`)

Those require multi-connection Vitest integration tests against a live hosted dev database (see `docs/TESTING.md`).
