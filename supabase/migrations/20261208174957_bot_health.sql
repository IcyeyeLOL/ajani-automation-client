create table public.bot_health_observations (
  host_id text primary key check (host_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  observed_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  expired_receipts integer not null check (expired_receipts >= 0),
  request_registered boolean,
  request_last_result bigint check (request_last_result between 0 and 4294967295),
  request_last_run_at timestamptz,
  request_next_run_at timestamptz,
  check_registered boolean,
  check_last_result bigint check (check_last_result between 0 and 4294967295),
  check_last_run_at timestamptz,
  check_next_run_at timestamptz,
  check (isfinite(observed_at) and observed_at <= received_at + interval '5 minutes')
);

create table public.bot_health_receipts (
  host_id text not null references public.bot_health_observations(host_id),
  id uuid not null,
  task text not null check (task in ('request', 'check')),
  started_at timestamptz not null check (isfinite(started_at)),
  finished_at timestamptz check (isfinite(finished_at) and finished_at >= started_at),
  outcome text not null check (outcome in (
    'running', 'requested', 'pending', 'downloaded', 'processed', 'already_processed',
    'action_required', 'ui_changed', 'idle', 'busy', 'error'
  )),
  archive_state text not null check (archive_state in (
    'unknown', 'idle', 'requesting', 'request_retry', 'requested', 'pending',
    'checking', 'downloaded', 'processing', 'processed', 'analysis_failed'
  )),
  launch_trigger text not null check (launch_trigger in ('scheduled', 'on_demand', 'unverified')),
  primary key (host_id, id),
  check ((finished_at is null) = (outcome = 'running'))
);

create index bot_health_receipts_recent_idx
  on public.bot_health_receipts (host_id, task, started_at desc, id desc);

alter table public.bot_health_observations enable row level security;
alter table public.bot_health_receipts enable row level security;
revoke all on public.bot_health_observations, public.bot_health_receipts from public, anon, authenticated, service_role;
grant select, insert, update on public.bot_health_observations, public.bot_health_receipts to service_role;

create function public.record_bot_health_heartbeat(
  p_host_id text,
  p_observed_at timestamptz,
  p_expired_receipts integer,
  p_tasks jsonb,
  p_receipts jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if jsonb_typeof(p_tasks -> 'request') is distinct from 'object'
    or jsonb_typeof(p_tasks -> 'check') is distinct from 'object'
    or jsonb_typeof(p_receipts) is distinct from 'array'
    or jsonb_array_length(p_receipts) > 48 then
    raise exception 'Invalid heartbeat';
  end if;

  -- The host row also serializes receipt updates for overlapping heartbeats.
  -- An older observation (or retry of the same one) cannot refresh the last received time.
  insert into public.bot_health_observations as current_observation (
    host_id, observed_at, expired_receipts,
    request_registered, request_last_result, request_last_run_at, request_next_run_at,
    check_registered, check_last_result, check_last_run_at, check_next_run_at
  ) values (
    p_host_id, p_observed_at, p_expired_receipts,
    (p_tasks #>> '{request,registered}')::boolean,
    (p_tasks #>> '{request,lastResult}')::bigint,
    (p_tasks #>> '{request,lastRunAt}')::timestamptz,
    (p_tasks #>> '{request,nextRunAt}')::timestamptz,
    (p_tasks #>> '{check,registered}')::boolean,
    (p_tasks #>> '{check,lastResult}')::bigint,
    (p_tasks #>> '{check,lastRunAt}')::timestamptz,
    (p_tasks #>> '{check,nextRunAt}')::timestamptz
  )
  on conflict (host_id) do update set
    observed_at = excluded.observed_at,
    received_at = excluded.received_at,
    expired_receipts = excluded.expired_receipts,
    request_registered = excluded.request_registered,
    request_last_result = excluded.request_last_result,
    request_last_run_at = excluded.request_last_run_at,
    request_next_run_at = excluded.request_next_run_at,
    check_registered = excluded.check_registered,
    check_last_result = excluded.check_last_result,
    check_last_run_at = excluded.check_last_run_at,
    check_next_run_at = excluded.check_next_run_at
  where excluded.observed_at > current_observation.observed_at;

  if exists (
    select 1
    from jsonb_to_recordset(p_receipts) as incoming(id uuid, task text, "startedAt" timestamptz)
    join public.bot_health_receipts as saved on saved.host_id = p_host_id and saved.id = incoming.id
    where incoming.task is distinct from saved.task or incoming."startedAt" is distinct from saved.started_at
  ) then
    raise exception 'Conflicting heartbeat receipt';
  end if;

  -- Receipts can advance even when the task observation is older than the one already stored.
  insert into public.bot_health_receipts as saved (
    host_id, id, task, started_at, finished_at, outcome, archive_state, launch_trigger
  )
  select p_host_id, incoming.id, incoming.task, incoming."startedAt", incoming."finishedAt",
    incoming.outcome, incoming."archiveState", incoming.trigger
  from jsonb_to_recordset(p_receipts) as incoming(
    id uuid, task text, "startedAt" timestamptz, "finishedAt" timestamptz,
    outcome text, "archiveState" text, trigger text
  )
  on conflict (host_id, id) do update set
    finished_at = coalesce(saved.finished_at, excluded.finished_at),
    outcome = case when saved.finished_at is null and excluded.finished_at is not null
      then excluded.outcome else saved.outcome end,
    archive_state = case when saved.finished_at is null and excluded.finished_at is not null
      then excluded.archive_state else saved.archive_state end,
    launch_trigger = case when saved.launch_trigger = 'unverified'
      then excluded.launch_trigger else saved.launch_trigger end
  where (saved.finished_at is null and excluded.finished_at is not null)
    or (saved.launch_trigger = 'unverified' and excluded.launch_trigger <> 'unverified');
end;
$$;

revoke all on function public.record_bot_health_heartbeat(text, timestamptz, integer, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.record_bot_health_heartbeat(text, timestamptz, integer, jsonb, jsonb)
  to service_role;
