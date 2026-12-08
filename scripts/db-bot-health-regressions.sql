-- Synthetic checks for the heartbeat write path on isolated local Postgres.
begin;

do $$
declare
  rpc text := 'public.record_bot_health_heartbeat(text,timestamptz,integer,jsonb,jsonb)';
begin
  if has_function_privilege('anon', rpc, 'execute')
    or has_function_privilege('authenticated', rpc, 'execute')
    or has_table_privilege('anon', 'public.bot_health_observations', 'select')
    or has_table_privilege('authenticated', 'public.bot_health_receipts', 'select') then
    raise exception 'Bot Health is accessible through an unprivileged Data API role';
  end if;
end;
$$;

set local role service_role;
do $$
declare
  host constant text := 'synthetic-bot-health';
  observed constant timestamptz := '2026-01-01 12:10:00+00';
  start_time constant timestamptz := '2026-01-01 12:00:00+00';
  run_id constant uuid := 'a0000000-0000-4000-8000-000000000001';
  invalid_id constant uuid := 'a0000000-0000-4000-8000-000000000002';
  tasks jsonb := '{
    "request":{"registered":true,"lastResult":4294967295,"lastRunAt":null,"nextRunAt":null},
    "check":{"registered":null,"lastResult":null,"lastRunAt":null,"nextRunAt":null}
  }';
  running_receipt jsonb := jsonb_build_object(
    'id', run_id, 'task', 'request', 'startedAt', start_time, 'finishedAt', null,
    'outcome', 'running', 'archiveState', 'unknown', 'trigger', 'unverified'
  );
  finished_receipt jsonb := running_receipt || jsonb_build_object(
    'finishedAt', start_time + interval '1 minute', 'outcome', 'ui_changed',
    'archiveState', 'request_retry', 'trigger', 'unverified'
  );
  original_received_at timestamptz;
begin
  perform public.record_bot_health_heartbeat(host, observed, 4, tasks, jsonb_build_array(running_receipt));
  select received_at into strict original_received_at from public.bot_health_observations where host_id = host;

  perform public.record_bot_health_heartbeat(
    host, observed - interval '1 minute', 2, jsonb_set(tasks, '{request,lastResult}', '0'),
    jsonb_build_array(finished_receipt || '{"trigger":"scheduled"}'::jsonb)
  );
  perform public.record_bot_health_heartbeat(host, observed, 3, tasks, jsonb_build_array(running_receipt));
  if not exists (
    select 1 from public.bot_health_observations
    where host_id = host and observed_at = observed and received_at = original_received_at
      and expired_receipts = 4 and request_last_result = 4294967295 and check_registered is null
  ) then
    raise exception 'A stale or replayed observation overwrote the latest task status';
  end if;
  if not exists (
    select 1 from public.bot_health_receipts
    where host_id = host and id = run_id and task = 'request' and started_at = start_time
      and finished_at = start_time + interval '1 minute' and launch_trigger = 'scheduled'
      and outcome = 'ui_changed' and archive_state = 'request_retry'
  ) then
    raise exception 'A stale snapshot stranded a completed receipt or a replay regressed it';
  end if;

  begin
    perform public.record_bot_health_heartbeat(
      host, observed + interval '10 minutes', 5, tasks,
      jsonb_build_array(finished_receipt || jsonb_build_object('id', invalid_id),
        finished_receipt || '{"id":"invalid-uuid"}'::jsonb)
    );
    raise exception 'An invalid receipt was accepted';
  exception when invalid_text_representation or check_violation or invalid_parameter_value then
    null;
  end;
  if exists (select 1 from public.bot_health_receipts where host_id = host and id = invalid_id)
    or exists (select 1 from public.bot_health_observations where host_id = host and observed_at <> observed) then
    raise exception 'An invalid batch partially committed';
  end if;

  perform public.record_bot_health_heartbeat(host, observed + interval '10 minutes', 5, tasks,
    jsonb_build_array(finished_receipt));
  if (select count(*) from public.bot_health_receipts where host_id = host) <> 1
    or not exists (select 1 from public.bot_health_receipts where host_id = host and launch_trigger = 'scheduled')
    or not exists (select 1 from public.bot_health_observations
      where host_id = host and observed_at = observed + interval '10 minutes' and expired_receipts = 5) then
    raise exception 'A fresh heartbeat failed to update status or regressed verified trigger evidence';
  end if;
end;
$$;

rollback;