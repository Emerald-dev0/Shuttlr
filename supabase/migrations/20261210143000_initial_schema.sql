-- Shuttlr initial schema (plan §6.3)
-- Hosted Supabase Postgres 17. No local stack is used anywhere in this project:
-- this migration is applied with `supabase db push --linked` once the team
-- is ready (project creation/migration push are deliberately later steps).

create extension if not exists pgcrypto;
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------------------------------------------------------------------------
-- Human-readable ref sequences (TOP-#####, TCK-#####, ...)
-- ---------------------------------------------------------------------------
create sequence public.ref_top;
create sequence public.ref_tck;
create sequence public.ref_gft;
create sequence public.ref_scr;
create sequence public.ref_sup;

-- ---------------------------------------------------------------------------
-- Identity helpers are defined after the profile tables below (SQL-language
-- function bodies are validated against existing relations at CREATE time).
-- Identity is auth.uid() (Supabase Auth JWT) resolved to a profile row;
-- client-supplied user ids are never authority.
-- ---------------------------------------------------------------------------

-- Raise an application error the frontend transport maps back to an ApiError
-- code: exception message = human text, DETAIL = machine code (see plan §7.2).
create or replace function public.fail(p_code text, p_message text)
returns void language plpgsql volatile set search_path = ''
as $$
begin
  raise exception '%', p_message using detail = p_code, errcode = 'P0001';
end;
$$;

create or replace function public.touch_updated_at()
returns trigger language plpgsql volatile set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Insert an inbox notification (+ push outbox row) inside the caller's
-- transaction. Mirrors the mock's notify(): cap 80 per user, oldest dropped.
create or replace function public.notify(
  p_user_id text,
  p_category text,
  p_title text,
  p_body text,
  p_url text default null
)
returns void language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id text;
begin
  insert into public.notifications (id, user_id, category, title, body, url, read, at)
  values (gen_random_uuid()::text, p_user_id, p_category, p_title, p_body, p_url, false, now())
  returning id into v_id;

  insert into public.push_outbox (id, notification_id, user_id, status, attempts, created_at)
  values (gen_random_uuid()::text, v_id, p_user_id, 'pending', 0, now());

  delete from public.notifications
  where user_id = p_user_id
    and id in (
      select id from public.notifications
      where user_id = p_user_id
      order by at desc
      offset 80
    );
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.riders (
  id text primary key,
  auth_id uuid unique references auth.users (id) on delete set null,
  full_name text not null,
  username text not null unique check (username = lower(username)),
  email text not null unique check (email = lower(email)),
  phone text not null,
  handle text not null,
  status text not null default 'active'
    check (status in ('pending-verification', 'active', 'frozen')),
  phone_verified_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.drivers (
  id text primary key,
  auth_id uuid unique references auth.users (id) on delete set null,
  full_name text not null,
  phone text not null unique,
  driver_id text not null unique,
  verification text not null default 'pending'
    check (verification in ('pending', 'approved', 'rejected')),
  bus_id text,
  status text not null default 'active'
    check (status in ('pending-verification', 'active', 'frozen')),
  created_at timestamptz not null default now()
);

create table public.admins (
  id text primary key,
  auth_id uuid unique references auth.users (id) on delete set null,
  full_name text not null,
  email text not null unique,
  title text
);

create table public.otp_challenges (
  id text primary key default gen_random_uuid()::text,
  identifier text not null,
  channel text not null check (channel in ('phone', 'email')),
  purpose text not null default 'verify' check (purpose in ('verify', 'reset')),
  code_hash text not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index otp_challenges_identifier_created_idx
  on public.otp_challenges (identifier, created_at desc);

create table public.routes (
  id text primary key,
  label text not null,
  from_stop text not null,
  to_stop text not null,
  direction text not null check (direction in ('outbound', 'inbound')),
  fare int not null check (fare > 0),
  status text not null default 'active' check (status in ('active', 'draft')),
  stops jsonb,
  weekday_passengers int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.fare_config (
  id int primary key check (id = 1),
  base_ticket int not null check (base_ticket > 0),
  bundles jsonb not null,
  changed_by text,
  note text,
  updated_at timestamptz not null default now()
);

create table public.fare_rules (
  id text primary key,
  name text not null,
  scope text not null,
  amount int not null check (amount > 0),
  status text not null default 'draft' check (status in ('active', 'draft')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.buses (
  id text primary key,
  label text not null unique,
  capacity int not null check (capacity > 0),
  route_id text references public.routes (id) on delete set null,
  driver_id text unique references public.drivers (id) on delete set null,
  shift text,
  status text not null default 'available'
    check (status in ('assigned', 'available', 'pending'))
);

alter table public.drivers
  add constraint drivers_bus_id_fk
  foreign key (bus_id) references public.buses (id) on delete set null;

create table public.driver_applications (
  id text primary key,
  full_name text not null,
  phone text not null,
  driver_id text not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  submitted_at timestamptz not null default now(),
  bus_assignment_id text references public.buses (id) on delete set null,
  notes text
);
create unique index driver_applications_pending_phone_idx
  on public.driver_applications (phone) where status = 'pending';

create table public.wallets (
  rider_id text primary key references public.riders (id) on delete cascade,
  balance int not null default 0 check (balance >= 0),
  tickets int not null default 0 check (tickets >= 0)
);

create table public.payments (
  id text primary key,
  rider_id text not null references public.riders (id) on delete restrict,
  provider text not null default 'novac',
  purpose text not null default 'wallet-topup' check (purpose = 'wallet-topup'),
  amount int not null check (amount > 0),
  status text not null default 'pending'
    check (status in ('pending', 'completed', 'failed', 'cancelled')),
  internal_ref text not null unique,
  gateway_reference text unique,
  authorization_url text,
  failure_reason text,
  settled_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.wallet_transactions (
  id text primary key default gen_random_uuid()::text,
  rider_id text not null references public.riders (id) on delete restrict,
  kind text not null check (kind in (
    'topup', 'ticket-bundle', 'ride', 'gift-sent', 'gift-received',
    'gift-refund', 'ticket-recovery', 'freeze-adjustment')),
  status text not null default 'completed'
    check (status in ('pending', 'completed', 'failed', 'cancelled')),
  title text not null,
  detail text not null default '',
  amount int not null,
  balance_after int,
  ref text unique,
  payment_id text references public.payments (id) on delete set null,
  route_label text,
  passengers int,
  remaining_tickets int,
  at timestamptz not null default now()
);
create index wallet_transactions_rider_at_idx
  on public.wallet_transactions (rider_id, at desc);

create table public.webhook_events (
  provider text not null,
  gateway_reference text not null,
  payload jsonb not null,
  processed_at timestamptz not null default now(),
  primary key (provider, gateway_reference)
);

-- Staging-only durable stand-in for the mock Novac adapter's in-memory map.
create table public.dev_novac_settlements (
  gateway_reference text primary key,
  outcome text not null check (outcome in ('success', 'failed')),
  settled_at timestamptz not null default now()
);

create table public.ticket_credits (
  id text primary key default gen_random_uuid()::text,
  rider_id text not null references public.riders (id) on delete restrict,
  qty int not null,
  reason text not null check (reason in (
    'bundle-purchase', 'gift-received', 'ride-refund', 'initial')),
  ref text not null unique,
  at timestamptz not null default now()
);

create table public.tickets (
  id text primary key,
  rider_id text not null references public.riders (id) on delete restrict,
  route_id text not null references public.routes (id) on delete restrict,
  route_label text not null,
  from_stop text not null,
  to_stop text not null,
  fare_each int not null check (fare_each > 0),
  amount int not null check (amount > 0),
  passengers int not null check (passengers between 1 and 4),
  state text not null check (state in (
    'active', 'offline-ready', 'used', 'expired', 'rejected', 'gifted')),
  source text not null check (source in (
    'ride', 'bundle', 'gift-received', 'issued-offline')),
  credential_payload jsonb not null,
  signature text not null,
  kid text not null,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by_driver_id text,
  used_by_driver_name text,
  used_by_bus text,
  gift_from_name text
);
create index tickets_rider_issued_idx
  on public.tickets (rider_id, issued_at desc);

create table public.gifts (
  id text primary key,
  from_id text not null references public.riders (id) on delete restrict,
  to_id text not null references public.riders (id) on delete restrict,
  from_name text not null,
  to_name text not null,
  to_handle text not null,
  qty int not null check (qty > 0),
  unit_fare int not null check (unit_fare >= 0),
  ref text not null unique,
  status text not null default 'sent'
    check (status in ('sent', 'received', 'refunded')),
  at timestamptz not null default now(),
  check (from_id <> to_id)
);

create table public.rides (
  id text primary key default gen_random_uuid()::text,
  route_id text not null,
  route_label text not null,
  rider_id text not null references public.riders (id) on delete restrict,
  rider_name text not null,
  passengers int not null check (passengers between 1 and 4),
  fare_each int not null,
  amount int not null,
  driver_id text not null references public.drivers (id) on delete restrict,
  driver_name text not null,
  bus_id text,
  bus_label text not null default '',
  ticket_id text not null references public.tickets (id) on delete restrict,
  at timestamptz not null,
  receipt_ref text not null unique,
  verification text not null check (verification in ('online', 'offline')),
  reconciled boolean not null default false
);
create index rides_driver_at_idx on public.rides (driver_id, at desc);
create index rides_rider_at_idx on public.rides (rider_id, at desc);

create table public.scans (
  id text primary key default gen_random_uuid()::text,
  driver_id text not null references public.drivers (id) on delete restrict,
  ticket_id text,
  at timestamptz not null default now(),
  result text not null check (result in (
    'verified', 'already-used', 'expired', 'invalid',
    'duplicate-local', 'offline-verified')),
  passengers int not null default 0,
  offline boolean not null default false,
  client_scan_id text,
  unique (driver_id, client_scan_id)
);

create table public.signing_keys (
  kid text primary key,
  public_key_jwk jsonb not null,
  status text not null default 'active' check (status in ('active', 'retired')),
  created_at timestamptz not null default now()
);

create table public.notifications (
  id text primary key,
  user_id text not null,
  category text not null check (category in (
    'wallet', 'tickets', 'rides', 'account', 'driver', 'system')),
  title text not null,
  body text not null,
  url text,
  read boolean not null default false,
  at timestamptz not null default now()
);
create index notifications_user_at_idx
  on public.notifications (user_id, at desc);

create table public.notification_preferences (
  user_id text primary key,
  wallet boolean not null default true,
  tickets boolean not null default true,
  rides boolean not null default true,
  account boolean not null default true,
  driver boolean not null default true,
  system boolean not null default true,
  push_enabled boolean not null default false
);

create table public.push_subscriptions (
  id text primary key default gen_random_uuid()::text,
  user_id text not null,
  endpoint text not null unique,
  keys jsonb not null,
  created_at timestamptz not null default now()
);

create table public.push_outbox (
  id text primary key,
  notification_id text not null references public.notifications (id) on delete cascade,
  user_id text not null,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'dead')),
  attempts int not null default 0,
  created_at timestamptz not null default now()
);
create index push_outbox_pending_idx
  on public.push_outbox (created_at) where status = 'pending';

create table public.support_requests (
  id text primary key default gen_random_uuid()::text,
  user_id text not null references public.riders (id) on delete restrict,
  topic text not null,
  subject text not null,
  message text not null,
  ref text not null unique,
  status text not null default 'open'
    check (status in ('open', 'in-review', 'resolved')),
  at timestamptz not null default now()
);

create table public.flagged_tickets (
  id text primary key default gen_random_uuid()::text,
  ticket_ref text not null,
  ticket_id text references public.tickets (id) on delete set null,
  issue text not null check (issue in (
    'duplicate-redemption', 'offline-reconciliation',
    'expired-boarding', 'already-used')),
  bus text not null default '',
  driver text not null default '',
  status text not null default 'needs-review'
    check (status in ('needs-review', 'resolved', 'rejected')),
  raised_at timestamptz not null default now()
);

create table public.admin_actions (
  id text primary key default gen_random_uuid()::text,
  admin_id text not null,
  action text not null,
  target text not null,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);

create table public.idempotency_keys (
  user_id text not null,
  key text not null,
  operation text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- ---------------------------------------------------------------------------
-- Identity helpers (after profile tables; see note at top of file)
-- ---------------------------------------------------------------------------
create or replace function public.current_rider_id()
returns text language sql stable security definer set search_path = ''
as $$
  select id from public.riders where auth_id = auth.uid()
$$;

create or replace function public.current_driver_id()
returns text language sql stable security definer set search_path = ''
as $$
  select id from public.drivers where auth_id = auth.uid()
$$;

create or replace function public.current_admin_id()
returns text language sql stable security definer set search_path = ''
as $$
  select id from public.admins where auth_id = auth.uid()
$$;

create or replace function public.current_any_profile_id()
returns text language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select id from public.riders where auth_id = auth.uid()),
    (select id from public.drivers where auth_id = auth.uid()),
    (select id from public.admins where auth_id = auth.uid()))
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.admins where auth_id = auth.uid())
$$;

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create trigger routes_touch before update on public.routes
  for each row execute function public.touch_updated_at();
create trigger fare_config_touch before update on public.fare_config
  for each row execute function public.touch_updated_at();
create trigger fare_rules_touch before update on public.fare_rules
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security: deny-by-default. Reads are own-rows / public catalog /
-- admin; writes go through RPCs or Edge Functions (service role) except the
-- two owner-writable preference/subscription tables below.
-- ---------------------------------------------------------------------------
alter table public.riders enable row level security;
alter table public.drivers enable row level security;
alter table public.admins enable row level security;
alter table public.otp_challenges enable row level security;
alter table public.routes enable row level security;
alter table public.fare_config enable row level security;
alter table public.fare_rules enable row level security;
alter table public.buses enable row level security;
alter table public.driver_applications enable row level security;
alter table public.wallets enable row level security;
alter table public.payments enable row level security;
alter table public.wallet_transactions enable row level security;
alter table public.webhook_events enable row level security;
alter table public.dev_novac_settlements enable row level security;
alter table public.ticket_credits enable row level security;
alter table public.tickets enable row level security;
alter table public.gifts enable row level security;
alter table public.rides enable row level security;
alter table public.scans enable row level security;
alter table public.signing_keys enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.push_outbox enable row level security;
alter table public.support_requests enable row level security;
alter table public.flagged_tickets enable row level security;
alter table public.admin_actions enable row level security;
alter table public.idempotency_keys enable row level security;

-- Public catalog
create policy routes_read on public.routes
  for select to anon, authenticated
  using (status = 'active' or public.is_admin());
create policy fare_config_read on public.fare_config
  for select to anon, authenticated using (true);
create policy fare_rules_read on public.fare_rules
  for select to anon, authenticated
  using (status = 'active' or public.is_admin());
create policy buses_read on public.buses
  for select to authenticated using (true);
create policy signing_keys_read on public.signing_keys
  for select to anon, authenticated using (true);

-- Own profile
create policy riders_read_own on public.riders
  for select to authenticated
  using (id = public.current_rider_id() or public.is_admin());
create policy drivers_read_own on public.drivers
  for select to authenticated
  using (id = public.current_driver_id() or public.is_admin());
create policy admins_read_own on public.admins
  for select to authenticated
  using (auth_id = auth.uid());

-- Rider-owned data
create policy wallets_read_own on public.wallets
  for select to authenticated
  using (rider_id = public.current_rider_id() or public.is_admin());
create policy payments_read_own on public.payments
  for select to authenticated
  using (rider_id = public.current_rider_id() or public.is_admin());
create policy wallet_transactions_read_own on public.wallet_transactions
  for select to authenticated
  using (rider_id = public.current_rider_id() or public.is_admin());
create policy tickets_read_own on public.tickets
  for select to authenticated
  using (rider_id = public.current_rider_id() or public.is_admin());
create policy ticket_credits_read_own on public.ticket_credits
  for select to authenticated
  using (rider_id = public.current_rider_id() or public.is_admin());
create policy gifts_read_own on public.gifts
  for select to authenticated
  using (
    from_id = public.current_rider_id()
    or to_id = public.current_rider_id()
    or public.is_admin());
create policy support_read_own on public.support_requests
  for select to authenticated
  using (user_id = public.current_rider_id() or public.is_admin());

-- Rides/scans: rider sees own, driver sees own, admin sees all
create policy rides_read_own on public.rides
  for select to authenticated
  using (
    rider_id = public.current_rider_id()
    or driver_id = public.current_driver_id()
    or public.is_admin());
create policy scans_read_own on public.scans
  for select to authenticated
  using (driver_id = public.current_driver_id() or public.is_admin());

-- Per-user inbox data (profile ids across roles)
create policy notifications_read_own on public.notifications
  for select to authenticated
  using (user_id = public.current_any_profile_id() or public.is_admin());
create policy notifications_update_own on public.notifications
  for update to authenticated
  using (user_id = public.current_any_profile_id())
  with check (user_id = public.current_any_profile_id());
create policy notification_preferences_read_own on public.notification_preferences
  for select to authenticated
  using (user_id = public.current_any_profile_id() or public.is_admin());
create policy notification_preferences_write_own on public.notification_preferences
  for all to authenticated
  using (user_id = public.current_any_profile_id())
  with check (user_id = public.current_any_profile_id());
create policy push_subscriptions_write_own on public.push_subscriptions
  for all to authenticated
  using (user_id = public.current_any_profile_id())
  with check (user_id = public.current_any_profile_id());

-- Admin-only reads
create policy driver_applications_admin_read on public.driver_applications
  for select to authenticated using (public.is_admin());
create policy flagged_read_admin on public.flagged_tickets
  for select to authenticated using (public.is_admin());
create policy admin_actions_read_admin on public.admin_actions
  for select to authenticated using (public.is_admin());

-- otp_challenges, webhook_events, dev_novac_settlements, push_outbox and
-- idempotency_keys intentionally have NO policies: service-role/RPC only.

-- ---------------------------------------------------------------------------
-- Cron housekeeping (push outbox drain is wired in the push migration once
-- push-dispatch exists; these two are safe from day one).
-- ---------------------------------------------------------------------------
select cron.schedule(
  'shuttlr-prune-webhook-events',
  '0 3 * * *',
  $$delete from public.webhook_events where processed_at < now() - interval '30 days'$$
);
select cron.schedule(
  'shuttlr-expire-tickets',
  '0 * * * *',
  $$update public.tickets set state = 'expired'
    where state in ('active', 'offline-ready') and expires_at < now()$$
);
