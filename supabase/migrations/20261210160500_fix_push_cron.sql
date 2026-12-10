-- Fix push dispatch cron transport: send the project secret key as the
-- `apikey` header instead of an Authorization Bearer. The gateway rejects
-- new-format (sb_secret_...) keys presented as Bearer JWTs before the
-- function runs; the apikey header routes correctly and push-dispatch
-- compares it against its injected service key. Re-scheduling with the
-- same job name updates the existing job in place.

select cron.schedule(
  'shuttlr-push-dispatch',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets
            where name = 'project_functions_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', coalesce(
        (select decrypted_secret from vault.decrypted_secrets
         where name = 'push_dispatch_bearer'), '')),
    body := '{}'::jsonb
  );
  $$
);
