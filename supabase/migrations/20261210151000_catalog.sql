-- Shuttlr catalog & fares admin RPCs (plan §8.2, Phase 3)
-- Mirrors mock admin.setRouteStatus / publishFare (src/server/admin.ts):
-- publishing the "Base ticket" rule updates fare_config.base_ticket in the
-- same transaction.

create or replace function public.admin_set_route_status(
  p_route_id text,
  p_status text
)
returns public.routes language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin_id text := public.current_admin_id();
  v_row public.routes;
begin
  if v_admin_id is null then
    perform public.fail('UNAUTHORIZED', 'Admins only');
  end if;
  if p_status not in ('active', 'draft') then
    perform public.fail('INVALID', 'status must be active or draft');
  end if;

  update public.routes set status = p_status
  where id = p_route_id
  returning * into v_row;

  if v_row.id is null then
    perform public.fail('NOT_FOUND', 'Route not found');
  end if;

  insert into public.admin_actions (admin_id, action, target, detail)
  values (
    v_admin_id, 'set_route_status', p_route_id,
    jsonb_build_object('status', p_status));

  return v_row;
end;
$$;

revoke all on function public.admin_set_route_status(text, text) from public;
grant execute on function public.admin_set_route_status(text, text) to authenticated;

create or replace function public.admin_publish_fare_rule(p_rule_id text)
returns public.fare_rules language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin_id text := public.current_admin_id();
  v_row public.fare_rules;
begin
  if v_admin_id is null then
    perform public.fail('UNAUTHORIZED', 'Admins only');
  end if;

  select * into v_row from public.fare_rules
  where id = p_rule_id
  for update;

  if v_row.id is null then
    perform public.fail('NOT_FOUND', 'Fare rule not found');
  end if;

  update public.fare_rules set status = 'active'
  where id = p_rule_id
  returning * into v_row;

  if v_row.name = 'Base ticket' then
    update public.fare_config
    set base_ticket = v_row.amount
    where id = 1;
  end if;

  insert into public.admin_actions (admin_id, action, target, detail)
  values (
    v_admin_id, 'publish_fare_rule', p_rule_id,
    jsonb_build_object('name', v_row.name, 'amount', v_row.amount));

  return v_row;
end;
$$;

revoke all on function public.admin_publish_fare_rule(text) from public;
grant execute on function public.admin_publish_fare_rule(text) to authenticated;
