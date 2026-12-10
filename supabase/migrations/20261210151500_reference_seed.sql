-- Reference data (plan §6.4): routes, fare config/rules, buses.
-- Hosted-only workflow means no `db reset` seed step, so reference data
-- ships as an idempotent migration (ON CONFLICT DO NOTHING) — safe to
-- apply to dev/staging/prod alike. Demo *accounts* are NOT here; they are
-- created per-environment by scripts/seed-demo.mjs (dev/staging only).
-- Values ported from src/server/seed.ts.

insert into public.routes
  (id, label, from_stop, to_stop, direction, fare, status, stops, weekday_passengers)
values
  ('route-mg-cc', 'Main Gate → Campus Core', 'Main Gate', 'Campus Core',
   'outbound', 100, 'active',
   '["Main Gate", "SUB", "Library", "Campus Core"]'::jsonb, 1480),
  ('route-cc-mg', 'Campus Core → Main Gate', 'Campus Core', 'Main Gate',
   'inbound', 100, 'active',
   '["Campus Core", "Library", "SUB", "Main Gate"]'::jsonb, 1270),
  ('route-cc-res', 'Campus Core → Residence Zone', 'Campus Core', 'Residence Zone',
   'outbound', 100, 'draft',
   '["Campus Core", "Health Centre", "Residence Zone"]'::jsonb, 550)
on conflict (id) do nothing;

insert into public.fare_config (id, base_ticket, bundles, changed_by)
values (
  1, 100,
  '[{"qty": 1, "label": "1 ticket"}, {"qty": 5, "label": "5 tickets"}, {"qty": 10, "label": "10 tickets"}, {"qty": 20, "label": "20 tickets"}]'::jsonb,
  'Transport operations')
on conflict (id) do nothing;

insert into public.fare_rules (id, name, scope, amount, status)
values
  ('fare-base', 'Base ticket', 'Campus shuttle', 100, 'active'),
  ('fare-outbound', 'Outbound fare', 'Main Gate → Campus Core', 100, 'draft'),
  ('fare-inbound', 'Inbound fare', 'Campus Core → Main Gate', 100, 'draft')
on conflict (id) do nothing;

-- Buses start unassigned; scripts/seed-demo.mjs assigns demo drivers.
insert into public.buses (id, label, capacity, route_id, shift, status)
values
  ('OAU-014', 'OAU-014', 32, 'route-mg-cc', '07:00–14:00', 'available'),
  ('OAU-009', 'OAU-009', 32, NULL, NULL, 'available'),
  ('OAU-011', 'OAU-011', 24, 'route-cc-res', '09:00–16:00', 'available'),
  ('OAU-016', 'OAU-016', 24, NULL, NULL, 'pending')
on conflict (id) do nothing;
