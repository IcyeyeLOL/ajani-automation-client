alter table public.build_requests
  add column delivery_percent integer check (delivery_percent between 0 and 100),
  add column delivery_summary text check (char_length(delivery_summary) between 1 and 1000);

create function public.publish_build_progress(p_build uuid, p_percent integer, p_summary text)
returns boolean language plpgsql set search_path = '' as $$
declare
  build public.build_requests%rowtype;
begin
  if p_percent is null or p_percent not between 0 and 100
    or nullif(btrim(p_summary), '') is null or char_length(p_summary) > 1000 then return false; end if;

  select * into build from public.build_requests where id = p_build for update;
  if not found or build.status not in ('paid', 'in_review', 'in_progress', 'needs_attention')
    then return false; end if;
  if build.delivery_percent = p_percent and build.delivery_summary = p_summary then return true; end if;

  update public.build_requests set delivery_percent = p_percent, delivery_summary = p_summary where id = p_build;
  insert into public.build_events (build_request_id, event_type, payload)
    values (p_build, 'delivery_progress', jsonb_build_object('percent', p_percent, 'summary', p_summary));
  return true;
end;
$$;

revoke all on function public.publish_build_progress(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.publish_build_progress(uuid, integer, text) to service_role;
