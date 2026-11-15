-- A published workspace link follows its build's existing organization access.
alter table public.build_requests
  add column workspace_url text,
  add constraint build_requests_workspace_url_https check (
    workspace_url is null or (
      char_length(workspace_url) <= 2000
      and workspace_url ~ '^https://[^/?#@[:space:]]+([/?#]|$)'
    )
  );

create function public.register_live_build(
  p_build_id uuid,
  p_client_id text,
  p_organization_id uuid,
  p_clerk_organization_id text,
  p_email text,
  p_title text,
  p_scope text,
  p_workspace_url text,
  p_actor text
) returns uuid
language plpgsql
set search_path = ''
as $$
declare
  client_id text;
begin
  select p.id into strict client_id
  from public.profiles p
  join public.organization_members m on m.user_id = p.id
  join public.organizations o on o.id = m.organization_id
  where o.id = p_organization_id and o.clerk_organization_id = p_clerk_organization_id
    and p.id = p_client_id
    and lower(p.email) = lower(p_email)
    and o.archived_at is null and m.deleted_at is null and p.deleted_at is null
  for share of o, m, p;

  insert into public.build_requests (id, organization_id, created_by, title, status, plain_language_scope, workspace_url)
    values (p_build_id, p_organization_id, client_id, p_title, 'live', nullif(p_scope, ''), p_workspace_url)
    on conflict (id) do nothing;
  if found then
    insert into public.build_events (build_request_id, event_type, payload)
      values (p_build_id, 'build_live', jsonb_build_object('actor_user_id', p_actor));
  elsif not exists (
    select 1 from public.build_requests
    where id = p_build_id and organization_id = p_organization_id and created_by = client_id
  ) then
    raise exception 'build_id_conflict';
  end if;
  return p_build_id;
exception when no_data_found or too_many_rows then
  raise exception 'client_workspace_not_found';
end;
$$;

revoke all on function public.register_live_build(uuid, text, uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_live_build(uuid, text, uuid, text, text, text, text, text, text) to service_role;
