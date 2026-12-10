-- Shuttlr driver approval (plan §8.7, Phase 2 hardening)
-- The Edge driver-provision function creates the Auth user (service role),
-- then calls this RPC *as the admin* (user JWT) so is_admin() checks hold.
-- If this RPC fails, the Edge function deletes the just-created Auth user
-- as compensation.

create or replace function public.admin_review_application(
  p_application_id text,
  p_decision text,
  p_auth_id uuid default null,
  p_bus_id text default null
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin_id text := public.current_admin_id();
  v_app public.driver_applications;
  v_driver_id text;
begin
  if v_admin_id is null then
    perform public.fail('UNAUTHORIZED', 'Admins only');
  end if;
  if p_decision not in ('approved', 'rejected') then
    perform public.fail('INVALID', 'decision must be approved or rejected');
  end if;

  select * into v_app from public.driver_applications
  where id = p_application_id
  for update;

  if v_app.id is null then
    perform public.fail('NOT_FOUND', 'Application not found');
  end if;
  if v_app.status <> 'pending' then
    perform public.fail('CONFLICT', 'Application already reviewed');
  end if;

  select id into v_driver_id from public.drivers
  where phone = v_app.phone and driver_id = v_app.driver_id;

  if v_driver_id is null then
    perform public.fail('NOT_FOUND', 'Driver record not found for application');
  end if;

  if p_decision = 'approved' then
    if p_auth_id is null then
      perform public.fail('INVALID', 'Approval requires a provisioned auth user');
    end if;

    if p_bus_id is not null then
      if exists (
        select 1 from public.buses
        where id = p_bus_id and driver_id is not null and driver_id <> v_driver_id
      ) then
        perform public.fail('CONFLICT', 'Bus is already assigned to another driver');
      end if;
      update public.buses
      set driver_id = v_driver_id, status = 'assigned'
      where id = p_bus_id;
    end if;

    update public.drivers
    set verification = 'approved',
        auth_id = p_auth_id,
        bus_id = coalesce(p_bus_id, bus_id)
    where id = v_driver_id;
  else
    update public.drivers
    set verification = 'rejected'
    where id = v_driver_id;
  end if;

  update public.driver_applications
  set status = p_decision,
      bus_assignment_id = coalesce(p_bus_id, bus_assignment_id)
  where id = p_application_id;

  insert into public.admin_actions (admin_id, action, target, detail)
  values (
    v_admin_id,
    'review_application',
    p_application_id,
    jsonb_build_object(
      'decision', p_decision,
      'driver_id', v_driver_id,
      'bus_id', p_bus_id));

  perform public.notify(
    v_driver_id, 'driver',
    case when p_decision = 'approved'
      then 'Application approved'
      else 'Application rejected' end,
    case when p_decision = 'approved'
      then 'You can now sign in as a driver with the phone number you applied with.'
      else 'Your driver application was rejected. Contact operations for details.' end,
    '/driver');

  return jsonb_build_object(
    'application_id', p_application_id,
    'decision', p_decision,
    'driver_id', v_driver_id,
    'auth_id', p_auth_id);
end;
$$;

revoke all on function public.admin_review_application(text, text, uuid, text) from public;
grant execute on function public.admin_review_application(text, text, uuid, text)
  to authenticated;
