# Shuttlr — agent notes

- **Commits:** Conventional Commits are enforced by `.githooks/commit-msg`
  (see `CONTRIBUTING.md`). Format: `<type>[scope][!]: <description>`, subject ≤ 100 chars.
  Never use `--no-verify`. Squash-merged PR titles must also follow it.
- **Branching:** don't commit directly to `main`; use a short-lived branch
  (`backend` is the current long-lived backend branch). Commit/push only when asked.
- **Backend:** Supabase-only (Postgres + Auth + Edge Functions), hosted projects —
  **no Docker, no CLI local stack** (`supabase start` is never used), no separate API host.
  Plan: `docs/BACKEND_PLAN.md`; intent/invariants: `docs/BACKEND_HANDOVER.md`.
- **Migrations:** committed SQL in `supabase/migrations/`; never edit a merged migration —
  add a new one. Apply with `supabase db push --remote --yes` to the linked dev project.
- **Frontend:** the UI imports only from `@/server/*`; keep that boundary. Run
  `npm test` / `npm run typecheck` / `npm run build` before claiming done.
- Mock mode (`src/server/*.mock.ts` after cutover) stays the default until Phase 10.
