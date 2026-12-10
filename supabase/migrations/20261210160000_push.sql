-- Shuttlr push dispatch scheduling (plan §8.9, Phase 9)
-- notify() already writes push_outbox rows in-txn (initial schema). This
-- job drains them every minute via pg_net -> push-dispatch Edge function.
-- Per-environment values live in Vault (never in migrations):
--   vault secret 'project_functions_url'   e.g. https://<ref>.supabase.co/functions/v1/push-dispatch
--   vault secret 'push_dispatch_bearer'    the service-role key (Edge also injects it)
-- Set them per project (dashboard SQL editor or `supabase db query -f`);
-- until then the job runs and pg_net records failed requests harmlessly.

select cron.schedule(
  'shuttlr-push-dispatch',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets
            where name = 'project_functions_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || coalesce(
        (select decrypted_secret from vault.decrypted_secrets
         where name = 'push_dispatch_bearer'), '')),
    body := '{}'::jsonb
  );
  $$
);
