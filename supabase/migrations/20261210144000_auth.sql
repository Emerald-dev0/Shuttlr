-- Shuttlr auth layer (plan §8.1, Phase 2)
-- Supabase Auth owns passwords/sessions. This migration adds:
--   * signup trigger: auth.users -> riders + wallets profile creation
--   * OTP challenges + password-reset grants (hashed, rate-limited)
--   * username availability, complete_profile, freeze/unfreeze RPCs
-- Password *changes* (reset completion) go through the Edge Auth Admin API,
-- never through SQL touching auth.users.

-- ---------------------------------------------------------------------------
-- Signup trigger: riders only. Drivers/admins are provisioned explicitly
-- (metadata role='driver'/'admin' skips rider creation).
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_role text := coalesce(nullif(v_meta ->> 'role', ''), 'rider');
  v_username text;
  v_rider_id text;
begin
  if v_role <> 'rider' or new.email is null then
    return new;
  end if;

  v_username := lower(coalesce(
    nullif(v_meta ->> 'username', ''),
    split_part(lower(new.email), '@', 1)));
  v_rider_id := 'rider-' || gen_random_uuid()::text;

  insert into public.riders (
    id, auth_id, full_name, username, email, phone, handle, status)
  values (
    v_rider_id,
    new.id,
    coalesce(nullif(v_meta ->> 'full_name', ''), ''),
    v_username,
    lower(new.email),
    coalesce(nullif(v_meta ->> 'phone', ''), ''),
    '@' || v_username,
    'active')
  on conflict (auth_id) do nothing;

  insert into public.wallets (rider_id, balance, tickets)
  select id, 0, 0 from public.riders where auth_id = new.id
  on conflict (rider_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Username availability (signup helper; public, cheap enumeration-safe bool)
-- ---------------------------------------------------------------------------
create or replace function public.username_available(p_username text)
returns boolean language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_name text := lower(trim(p_username));
begin
  if length(v_name) < 3 then
    return false;
  end if;
  return not exists (select 1 from public.riders where username = v_name);
end;
$$;

revoke all on function public.username_available(text) from public;
grant execute on function public.username_available(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Complete profile (rider updates own name/username)
-- ---------------------------------------------------------------------------
create or replace function public.complete_profile(
  p_full_name text,
  p_username text
)
returns public.riders language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rider_id text := public.current_rider_id();
  v_name text := lower(trim(p_username));
  v_row public.riders;
begin
  if v_rider_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in');
  end if;
  if exists (
    select 1 from public.riders
    where username = v_name and id <> v_rider_id
  ) then
    perform public.fail('CONFLICT', 'That username is taken');
  end if;

  update public.riders
  set full_name = trim(p_full_name),
      username = v_name,
      handle = '@' || v_name
  where id = v_rider_id
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.complete_profile(text, text) from public;
grant execute on function public.complete_profile(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Freeze / unfreeze. Sets profile status + audit notification in-txn.
-- The matching Auth ban/unban happens in Edge (service role); RPCs re-check
-- status on every privileged call regardless (plan §8.1).
-- ---------------------------------------------------------------------------
create or replace function public.freeze_account(
  p_adjustment int default null,
  p_adjustment_label text default null
)
returns void language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rider_id text := public.current_rider_id();
  v_balance int;
begin
  if v_rider_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in');
  end if;

  update public.riders set status = 'frozen'
  where id = v_rider_id and status <> 'frozen';

  if p_adjustment is not null and p_adjustment <> 0 then
    select balance into v_balance from public.wallets
    where rider_id = v_rider_id for update;
    update public.wallets
    set balance = greatest(balance + p_adjustment, 0)
    where rider_id = v_rider_id
    returning balance into v_balance;
    insert into public.wallet_transactions (
      rider_id, kind, status, title, detail, amount, balance_after)
    values (
      v_rider_id, 'freeze-adjustment', 'completed',
      coalesce(nullif(p_adjustment_label, ''), 'Account frozen'),
      'Adjustment applied when the account was frozen',
      p_adjustment, v_balance);
  end if;

  perform public.notify(
    v_rider_id, 'account', 'Account frozen',
    'Your wallet and tickets are locked. We have emailed recovery steps.',
    null);
end;
$$;

revoke all on function public.freeze_account(int, text) from public;
grant execute on function public.freeze_account(int, text) to authenticated;

create or replace function public.unfreeze_account()
returns void language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rider_id text := public.current_rider_id();
begin
  if v_rider_id is null then
    perform public.fail('UNAUTHORIZED', 'Not signed in');
  end if;

  update public.riders set status = 'active'
  where id = v_rider_id and status = 'frozen';

  perform public.notify(
    v_rider_id, 'account', 'Account restored',
    'Your account is active again.', null);
end;
$$;

revoke all on function public.unfreeze_account() from public;
grant execute on function public.unfreeze_account() to authenticated;

-- ---------------------------------------------------------------------------
-- OTP challenges. Codes are 6 digits, hashed with pgcrypto bcrypt at rest.
-- otp_create_challenge is service-role only (called by the Edge otp function,
-- which alone may see the plaintext code for delivery). otp_verify is
-- callable by anon/authenticated and never reveals account existence.
-- ---------------------------------------------------------------------------
alter table public.otp_challenges add column if not exists ip text;

create table public.password_reset_grants (
  id text primary key default gen_random_uuid()::text,
  identifier text not null,
  token_hash text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.password_reset_grants enable row level security;

create or replace function public.otp_create_challenge(
  p_identifier text,
  p_channel text,
  p_purpose text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_identifier text := lower(trim(p_identifier));
  v_code text;
  v_id text;
  v_recent int;
begin
  if p_channel not in ('phone', 'email') then
    perform public.fail('INVALID', 'Unknown OTP channel');
  end if;
  if p_purpose not in ('verify', 'reset') then
    perform public.fail('INVALID', 'Unknown OTP purpose');
  end if;

  select count(*) into v_recent from public.otp_challenges
  where identifier = v_identifier
    and created_at > now() - interval '1 hour';
  if v_recent >= 3 then
    perform public.fail('RATE_LIMITED', 'Too many codes requested for this identifier');
  end if;

  v_code := lpad(floor(random() * 900000 + 100000)::int::text, 6, '0');
  v_id := gen_random_uuid()::text;

  insert into public.otp_challenges
    (id, identifier, channel, purpose, code_hash, attempts, expires_at)
  values (
    v_id, v_identifier, p_channel, p_purpose,
    extensions.crypt(v_code, extensions.gen_salt('bf')),
    0, now() + interval '5 minutes');

  -- Service-role callers (Edge) receive the plaintext for delivery only.
  return jsonb_build_object('challenge_id', v_id, 'code', v_code);
end;
$$;

revoke all on function public.otp_create_challenge(text, text, text) from public;
grant execute on function public.otp_create_challenge(text, text, text) to service_role;

create or replace function public.otp_verify(
  p_identifier text,
  p_channel text,
  p_purpose text,
  p_code text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_identifier text := lower(trim(p_identifier));
  v_row public.otp_challenges;
  v_grant_token text;
  v_grant_id text;
begin
  select * into v_row from public.otp_challenges
  where identifier = v_identifier
    and channel = p_channel
    and purpose = p_purpose
    and consumed_at is null
  order by created_at desc
  limit 1;

  if v_row.id is null or v_row.expires_at < now() or v_row.attempts >= 5 then
    return jsonb_build_object('verified', false);
  end if;

  if extensions.crypt(trim(p_code), v_row.code_hash) <> v_row.code_hash then
    update public.otp_challenges
    set attempts = attempts + 1,
        consumed_at = case when attempts + 1 >= 5 then now() else consumed_at end
    where id = v_row.id;
    return jsonb_build_object('verified', false);
  end if;

  update public.otp_challenges set consumed_at = now() where id = v_row.id;

  if p_purpose = 'reset' then
    v_grant_token := gen_random_uuid()::text || gen_random_uuid()::text;
    v_grant_id := gen_random_uuid()::text;
    insert into public.password_reset_grants
      (id, identifier, token_hash, expires_at)
    values (
      v_grant_id, v_identifier,
      encode(extensions.digest(v_grant_token, 'sha256'), 'hex'),
      now() + interval '10 minutes');
    return jsonb_build_object(
      'verified', true, 'grant_token', v_grant_token);
  end if;

  return jsonb_build_object('verified', true);
end;
$$;

revoke all on function public.otp_verify(text, text, text, text) from public;
grant execute on function public.otp_verify(text, text, text, text)
  to anon, authenticated, service_role;

-- Consume a reset grant (service role only, called by Edge before the
-- Auth Admin password update). Returns the verified identifier.
create or replace function public.consume_reset_grant(p_token text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_hash text := encode(extensions.digest(p_token, 'sha256'), 'hex');
  v_row public.password_reset_grants;
begin
  select * into v_row from public.password_reset_grants
  where token_hash = v_hash and consumed_at is null
  for update;

  if v_row.id is null or v_row.expires_at < now() then
    perform public.fail('UNAUTHORIZED', 'Reset link expired or already used');
  end if;

  update public.password_reset_grants
  set consumed_at = now() where id = v_row.id;

  return jsonb_build_object('identifier', v_row.identifier);
end;
$$;

revoke all on function public.consume_reset_grant(text) from public;
grant execute on function public.consume_reset_grant(text) to service_role;
