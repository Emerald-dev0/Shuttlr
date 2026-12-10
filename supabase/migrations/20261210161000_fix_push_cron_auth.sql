-- Push dispatch auth, final form: verify_jwt=true at the gateway and the
-- cron sends the LEGACY service-role JWT (Vault 'push_dispatch_bearer')
-- as both apikey and Authorization Bearer. The gateway signature-verifies
-- the JWT; the function then requires role=service_role. (New-format
-- sb_secret_ keys are rejected by the gateway as Bearer tokens, and the
-- platform-injected env secret key differs from the Management-API-listed
-- one, so env comparison cannot work for external cron callers.)
-- Re-scheduling with the same job name updates the job in place.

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
         where name = 'push_dispatch_bearer'), ''),
      'Authorization', 'Bearer ' || coalesce(
        (select decrypted_secret from vault.decrypted_secrets
         where name = 'push_dispatch_bearer'), '')),
    body := '{}'::jsonb
  );
  $$
);
