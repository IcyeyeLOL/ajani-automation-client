-- Trends arrows only claim what was recorded. Grouping keeps the exact requested
-- dates, both periods need real coverage, and each number's window ends on the
-- last day it was reported. No historical values are rewritten.
begin;

insert into public.analytics_metric_definitions (
  metric_key, source, category, label, description, unit, aggregation,
  numerator_key, denominator_key, entry_mode, higher_is_better, chartable, sort_order
)
values ('linkedin.new_followers', 'linkedin', 'content', 'LinkedIn new followers',
  'New followers reported for the day, separate from the total follower count.',
  'count', 'sum', null, null, 'manual', true, true, 78)
on conflict (metric_key) do nothing;

create or replace function public.load_analytics_series(
  p_metric_keys text[],
  p_grain text,
  p_from date,
  p_to date,
  p_dimension text default null
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'UTC')::date;
  step interval;
  bucket_origin date;
  range_from date;
  range_to date;
  previous_from date;
  previous_to date;
  bucket_count integer;
  requested text[];
  components text[];
  missing_key text;
  dimension text := nullif(lower(btrim(p_dimension)), '');
begin
  if p_grain is null or p_grain not in ('day', 'week', 'month', 'quarter', 'year') then
    raise exception 'Unsupported grain';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_from < date '2000-01-01' or p_to > today + 1 then
    raise exception 'Invalid date range';
  end if;
  if dimension is not null and dimension !~ '^[a-z0-9@][a-z0-9_.:@/-]{0,79}$' then
    raise exception 'Invalid dimension';
  end if;

  select array_agg(distinct key) into requested from unnest(p_metric_keys) key where key is not null;
  if coalesce(cardinality(requested), 0) not between 1 and 12 then
    raise exception 'Request between one and twelve metrics';
  end if;
  select key into missing_key from unnest(requested) key
  where not exists (select 1 from public.analytics_metric_definitions d where d.metric_key = key and d.active)
  limit 1;
  if missing_key is not null then
    raise exception 'Unknown metric %', missing_key;
  end if;

  step := case when p_grain = 'quarter' then interval '3 months' else ('1 ' || p_grain)::interval end;
  -- Grouping can clip the first bucket but must never move the comparison.
  range_from := p_from;
  bucket_origin := date_trunc(p_grain, p_from::timestamp)::date;
  range_to := p_to;
  select count(*) into bucket_count from generate_series(bucket_origin::timestamp, range_to::timestamp, step);
  if bucket_count > 732 then
    raise exception 'Too many periods; choose a larger grain';
  end if;
  -- Equal-length comparison window immediately before the selected range.
  previous_to := range_from - 1;
  previous_from := range_from - (range_to - range_from + 1);

  select array_agg(distinct component) into components from (
    select d.metric_key as component from public.analytics_metric_definitions d
    where d.metric_key = any(requested) and d.aggregation <> 'ratio'
    union select d.numerator_key from public.analytics_metric_definitions d
    where d.metric_key = any(requested) and d.aggregation = 'ratio'
    union select d.denominator_key from public.analytics_metric_definitions d
    where d.metric_key = any(requested) and d.aggregation = 'ratio'
  ) parts;

  return (
    with coverage as materialized (
      select coalesce((select (c.started_at at time zone 'UTC')::date from public.admin_analytics_coverage c), date '2000-01-01') as cohort_from
    ), defs as materialized (
      select d.metric_key, d.aggregation, d.entry_mode, d.social,
        -- Days before the first record are unknown, not quiet. Without this, the
        -- first weeks of tracking always look like growth. Daily social reports
        -- count their covered days instead (daily_coverage).
        case
          when d.metric_key in ('ajani.drafts_saved', 'ajani.cohort_submitted') then (select cohort_from from coverage)
          when d.source = 'outreach' then (select min(o.metric_date)
            from public.analytics_daily_values(array['outreach.touches'], date '2000-01-01', today + 1, dimension) o)
          when d.aggregation = 'sum' and d.entry_mode <> 'derived' and not d.social then (select min(v.metric_date)
            from public.analytics_metric_daily v where v.metric_key = d.metric_key and (dimension is null or v.dimension_key = dimension))
        end as available_from,
        -- Only derived flows are true zeros on quiet days, and only when the
        -- account/channel filter applies to them (outreach has channels).
        d.entry_mode = 'derived' and d.aggregation = 'sum' and (dimension is null or d.source = 'outreach') as zero_filled
      from (
        select x.metric_key, x.source, x.aggregation, x.entry_mode,
          x.source in ('instagram','linkedin','youtube','reddit') and x.metric_key not like 'reddit.dm%' as social
        from public.analytics_metric_definitions x where x.metric_key = any(components)
      ) d
    ), facts as materialized (
      select v.metric_key, v.metric_date, v.dimension_key, v.value, d.aggregation, d.entry_mode,
        v.metric_date >= range_from as is_current,
        date_trunc(p_grain, v.metric_date::timestamp)::date as bucket_start
      from public.analytics_daily_values(components, previous_from, range_to, dimension) v
      join defs d on d.metric_key = v.metric_key
    ), buckets as (
      select (row_number() over (order by b) - 1)::integer as idx, b::date as bucket_start,
        least((b + step)::date - 1, range_to) as bucket_end,
        b::date < range_from or (b + step)::date - 1 > range_to or (b + step)::date - 1 >= today as partial
      from generate_series(bucket_origin::timestamp, range_to::timestamp, step) b
    ), stock_seed as materialized (
      -- Stocks carry forward: each account's last value before the window
      -- still counts until a newer value replaces it.
      select distinct on (f.metric_key, f.dimension_key) f.metric_key, f.dimension_key, f.metric_date, f.value::numeric as value
      from public.analytics_metric_daily f
      join defs d on d.metric_key = f.metric_key and d.aggregation = 'last'
      where f.metric_date < previous_from and (dimension is null or f.dimension_key = dimension)
      order by f.metric_key, f.dimension_key, f.metric_date desc
    ), stock_observations as materialized (
      select f.metric_key, f.dimension_key, f.metric_date, f.value from facts f where f.aggregation = 'last'
      union all
      select s.metric_key, s.dimension_key, s.metric_date, s.value from stock_seed s
    ), stock_points as (
      -- Each account's last value inside each bucket; everything before the
      -- range collapses into one carry-in point (idx -1).
      select distinct on (o.metric_key, o.dimension_key, coalesce(b.idx, -1))
        o.metric_key, o.dimension_key, coalesce(b.idx, -1) as idx, o.value
      from stock_observations o
      left join buckets b on o.metric_date >= range_from
        and b.bucket_start = date_trunc(p_grain, o.metric_date::timestamp)::date
      order by o.metric_key, o.dimension_key, coalesce(b.idx, -1), o.metric_date desc
    ), stock_grid as (
      select accounts.metric_key, accounts.dimension_key, slots.idx, p.value,
        count(p.value) over (partition by accounts.metric_key, accounts.dimension_key order by slots.idx) as run
      from (select distinct o.metric_key, o.dimension_key from stock_observations o) accounts
      cross join (select -1 as idx union all select b.idx from buckets b) slots
      left join stock_points p on p.metric_key = accounts.metric_key and p.dimension_key = accounts.dimension_key and p.idx = slots.idx
    ), stock_buckets as (
      -- Value at the end of each bucket: latest value per account (carried
      -- forward in one linear pass), summed across accounts.
      select b.bucket_start, filled.metric_key, sum(filled.value) as value
      from (
        select g.metric_key, g.idx,
          first_value(g.value) over (partition by g.metric_key, g.dimension_key, g.run order by g.idx) as value
        from stock_grid g
      ) filled
      join buckets b on b.idx = filled.idx
      where filled.value is not null
      group by b.bucket_start, filled.metric_key
    ), component_buckets as (
      select f.metric_key, f.bucket_start, sum(f.value) as value
      from facts f where f.is_current and f.aggregation = 'sum'
      group by f.metric_key, f.bucket_start
      union all
      select s.metric_key, s.bucket_start, s.value from stock_buckets s
    ), stock_totals as (
      select latest.metric_key, latest.is_current, sum(latest.value) as value
      from (
        select distinct on (o.metric_key, o.dimension_key) o.metric_key, true as is_current, o.value
        from stock_observations o where o.metric_date <= range_to
        order by o.metric_key, o.dimension_key, o.metric_date desc
      ) latest
      group by latest.metric_key, latest.is_current
      union all
      select latest.metric_key, latest.is_current, sum(latest.value)
      from (
        select distinct on (o.metric_key, o.dimension_key) o.metric_key, false as is_current, o.value
        from stock_observations o where o.metric_date <= previous_to
        order by o.metric_key, o.dimension_key, o.metric_date desc
      ) latest
      group by latest.metric_key, latest.is_current
    ), component_totals as (
      select f.metric_key,
        sum(f.value) filter (where f.is_current) as current_value,
        sum(f.value) filter (where not f.is_current) as previous_value
      from facts f where f.aggregation = 'sum'
      group by f.metric_key
      union all
      select s.metric_key,
        sum(s.value) filter (where s.is_current),
        sum(s.value) filter (where not s.is_current)
      from stock_totals s
      group by s.metric_key
    ), filled as (
      -- Recorded metrics without a value, periods before tracking began and
      -- filters that do not apply stay null (unknown), never zero.
      select d.metric_key, b.idx, b.bucket_start,
        case when cb.value is not null then cb.value
          when d.zero_filled and (d.available_from is null or b.bucket_end >= d.available_from) then 0 end as value
      from defs d cross join buckets b
      left join component_buckets cb on cb.metric_key = d.metric_key and cb.bucket_start = b.bucket_start
    ), totals as (
      select d.metric_key,
        case when ct.current_value is not null then ct.current_value
          when d.zero_filled and (d.available_from is null or range_to >= d.available_from) then 0 end as current_value,
        -- A comparison window reaching before tracking began would be biased.
        case when d.available_from is not null and previous_from < d.available_from then null
          when ct.previous_value is not null then ct.previous_value
          when d.zero_filled then 0 end as previous_value
      from defs d left join component_totals ct on ct.metric_key = d.metric_key
    ), account_days as (
      -- Require every contributing account on the same dates. Two partial
      -- accounts whose rows happen to cover opposite days are still partial.
      select f.metric_key, f.metric_date, count(distinct f.dimension_key) as accounts
      from facts f join defs d using (metric_key)
      where d.social and d.aggregation = 'sum'
      group by f.metric_key, f.metric_date
    ), daily_coverage as (
      select d.metric_key,
        count(*) filter (where a.metric_date >= range_from and a.accounts = n.accounts) as current_days,
        count(*) filter (where a.metric_date < range_from and a.accounts = n.accounts) as previous_days
      from defs d left join account_days a using (metric_key)
      left join (select metric_key, count(distinct dimension_key) as accounts from facts group by metric_key) n using (metric_key)
      where d.social and d.aggregation = 'sum'
      group by d.metric_key
    ), stock_coverage as (
      -- Carrying a total forward is useful in a chart but does not prove that it
      -- stayed the same, so both periods need a recorded number. A sync reads
      -- every account, so one it has not seen did not exist yet. A typed or
      -- uploaded total says nothing about an account it leaves out.
      select a.metric_key, max(a.last_recorded) as last_recorded, max(a.previous_recorded) as previous_recorded,
        bool_and(a.in_current and a.in_previous)
          or (d.entry_mode = 'connector' and bool_or(a.in_current) and bool_or(a.in_previous)) as both_periods
      from (
        select s.metric_key, s.dimension_key, max(s.metric_date) as last_recorded,
          max(s.metric_date) filter (where s.metric_date <= previous_to) as previous_recorded,
          bool_or(s.metric_date >= range_from) as in_current,
          bool_or(s.metric_date between previous_from and previous_to) as in_previous
        from stock_observations s group by s.metric_key, s.dimension_key
      ) a join defs d using (metric_key)
      group by a.metric_key, d.entry_mode
    ), unmatched_call_buckets as materialized (
      -- A positive phone answer belongs to a dial on the same day and account.
      -- A different day's calls (or another outreach channel) cannot cover it.
      -- Dials without answers still count. Meetings and DM replies can arrive later.
      select distinct rate.metric_key, p.metric_date >= range_from as is_current,
        date_trunc(p_grain, p.metric_date::timestamp)::date as bucket_start
      from public.analytics_metric_daily p
      join unnest(requested) rate(metric_key) on
        (rate.metric_key = 'cold_calls.positive_rate' and (dimension is null or dimension = p.dimension_key))
        or (rate.metric_key in ('outreach.reply_rate','outreach.positive_reply_rate')
            and (dimension is null or dimension = 'phone/cold_call'))
      left join public.analytics_metric_daily calls
        on calls.metric_key = 'cold_calls.dials' and calls.metric_date = p.metric_date and calls.dimension_key = p.dimension_key
      where p.metric_key = 'cold_calls.positive_replies' and p.metric_date between previous_from and range_to
        and p.value > coalesce(calls.value, 0)
    ), dripify_sync as materialized (
      -- Each synced night holds everything since the sync before it. A period is
      -- exact only when a sync ran on its last day and on the day before it began.
      select count(*) > 0 and (max(s.day) < range_to
          or count(*) filter (where s.day = previous_to) = 0
          or coalesce(max(s.day) filter (where s.day < previous_from) < previous_from - 1, false)) as missed
      from (
        select distinct v.metric_date as day
        from public.analytics_metric_daily v
        join public.analytics_metric_definitions o on o.metric_key = v.metric_key
        where o.source = 'dripify' and o.entry_mode = 'connector' and v.metric_date <= range_to
          -- A sync started by hand leaves today unfinished until the nightly one at 22:00 UTC.
          and (v.metric_date < today or (now() at time zone 'UTC')::time >= time '22:00')
      ) s
    ), series as (
      select r.metric_key,
        jsonb_build_object(
          'metric_key', r.metric_key,
          'values', jsonb_agg(
            case when r.aggregation = 'ratio' then
              case when gap.metric_key is null and den.value > 0 and num.value is not null then round(num.value / den.value, 6) end
            else own.value end
            order by own.idx),
          'numerators', case when r.aggregation = 'ratio' then jsonb_agg(num.value order by own.idx) end,
          'denominators', case when r.aggregation = 'ratio' then jsonb_agg(den.value order by own.idx) end
        ) as payload
      from public.analytics_metric_definitions r
      join filled own on own.metric_key = case when r.aggregation = 'ratio' then r.denominator_key else r.metric_key end
      left join filled num on num.metric_key = r.numerator_key and num.idx = own.idx
      left join filled den on den.metric_key = r.denominator_key and den.idx = own.idx
      left join unmatched_call_buckets gap on gap.metric_key = r.metric_key and gap.is_current and gap.bucket_start = own.bucket_start
      where r.metric_key = any(requested)
      group by r.metric_key, r.aggregation
    ), summaries as (
      select r.metric_key,
        jsonb_build_object(
          'current_days', dc.current_days, 'previous_days', dc.previous_days,
          'last_recorded', sc.last_recorded, 'previous_recorded', sc.previous_recorded,
          'sync_gap', sync.missed,
          'comparable', not sync.missed and (case
            when dc.metric_key is not null then dc.current_days = range_to - range_from + 1
              and dc.previous_days = range_to - range_from + 1
            when r.aggregation = 'last' then coalesce(sc.both_periods, false)
            when r.aggregation = 'ratio' then coalesce(
              gap.metric_key is null and dt.current_value > 0 and dt.previous_value > 0
              and nt.current_value is not null and nt.previous_value is not null
              and (ns.metric_key is null or ns.both_periods)
              and (ds.metric_key is null or ds.both_periods), false)
            else ot.current_value is not null and ot.previous_value is not null end),
          'coverage_from', (select max(c.available_from) from defs c where c.metric_key in (r.metric_key, r.numerator_key, r.denominator_key)),
          'current', case when r.aggregation = 'ratio' then
              case when gap.in_current is not true and dt.current_value > 0 and nt.current_value is not null then round(nt.current_value / dt.current_value, 6) end
            else ot.current_value end,
          'previous', case when r.aggregation = 'ratio' then
              case when gap.in_previous is not true and dt.previous_value > 0 and nt.previous_value is not null then round(nt.previous_value / dt.previous_value, 6) end
            else ot.previous_value end,
          'current_numerator', nt.current_value,
          'current_denominator', dt.current_value,
          'previous_numerator', nt.previous_value,
          'previous_denominator', dt.previous_value
        ) as payload
      from public.analytics_metric_definitions r
      left join daily_coverage dc on dc.metric_key = r.metric_key
      left join stock_coverage sc on sc.metric_key = r.metric_key
      left join stock_coverage ns on ns.metric_key = r.numerator_key
      left join stock_coverage ds on ds.metric_key = r.denominator_key
      left join (
        select metric_key, bool_or(is_current) as in_current, bool_or(not is_current) as in_previous
        from unmatched_call_buckets group by metric_key
      ) gap on gap.metric_key = r.metric_key
      left join totals ot on ot.metric_key = r.metric_key
      left join totals nt on nt.metric_key = r.numerator_key
      left join totals dt on dt.metric_key = r.denominator_key
      cross join lateral (
        -- Only the numbers that count a sync's gains. Typed results have their own dates.
        select (select d.missed from dripify_sync d) and exists (
          select 1 from public.analytics_metric_definitions p
          where p.metric_key in (r.metric_key, r.numerator_key, r.denominator_key)
            and (p.source = 'dripify' and p.entry_mode = 'connector' and p.aggregation = 'sum'
              or p.metric_key in ('outreach.touches', 'outreach.connection_requests', 'outreach.connections_accepted',
                  'outreach.replies', 'outreach.reply_base')
                and coalesce(dimension, 'linkedin/dripify') = 'linkedin/dripify')) as missed
      ) sync
      where r.metric_key = any(requested)
    )
    select jsonb_build_object(
      'grain', p_grain,
      'from', range_from,
      'to', range_to,
      'previous_from', previous_from,
      'previous_to', previous_to,
      'today', today,
      'dimension', dimension,
      'buckets', (select jsonb_agg(jsonb_build_object('start', greatest(b.bucket_start, range_from), 'end', b.bucket_end, 'partial', b.partial) order by b.idx) from buckets b),
      'series', coalesce((select jsonb_agg(s.payload || m.payload order by s.metric_key)
        from series s join summaries m on m.metric_key = s.metric_key), '[]'::jsonb)
    )
  );
end;
$$;

-- Trends only; other callers of load_analytics_series keep their explicit dates.
-- Exports and nightly syncs arrive late, so a window ending today would compare a
-- short period with a full one. Each number's window ends on its last reported day:
--   * social activity: the platform's last full day (today is still filling up);
--   * follower counts and other social totals: the last day they were logged;
--   * Dripify and outreach: yesterday, until today's sync (or an outreach entry).
-- When the page's numbers share that day, the page ends there; otherwise it ends on
-- the requested day. (A platform's running totals follow its activity in that choice.)
-- own_windows returns every number that ends on another day, with its own dates.
create or replace function public.load_trend_series(
  p_metric_keys text[], p_grain text, p_from date, p_to date, p_dimension text default null
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  today date := (now() at time zone 'UTC')::date;
  target text := nullif(lower(btrim(p_dimension)), '');
  page_end date := p_to;
  own_windows jsonb;
begin
  -- An invalid request goes straight to load_analytics_series, which explains it.
  if p_from >= date '2000-01-01' and p_from <= p_to and p_to <= today + 1
    and cardinality(p_metric_keys) between 1 and 12 then
    with chosen as (
      select d.metric_key, d.source, d.aggregation, d.metric_key like '%published' as published,
        d.source in ('instagram','linkedin','youtube','reddit') and d.metric_key not like 'reddit.dm%' as social
      from public.analytics_metric_definitions d where d.metric_key = any(p_metric_keys)
    ), recorded as (
      select c.metric_key, max(v.metric_date) as last_day,
        max(v.metric_date) filter (where v.metric_date < today) as last_full_day
      from chosen c join public.analytics_metric_daily v using (metric_key)
      where c.social and v.metric_date <= p_to and (target is null or v.dimension_key = target)
      group by c.metric_key
    ), platforms as (
      -- Publication counts and running totals only decide when nothing else can.
      select c.source, coalesce(
        max(r.last_full_day) filter (where c.aggregation = 'sum' and not c.published),
        max(r.last_full_day) filter (where c.aggregation = 'sum'),
        max(r.last_day)) as ends_on
      from chosen c join recorded r using (metric_key) group by c.source
    ), ends as (
      select c.metric_key, r.last_day, c.social and c.aggregation = 'last' as snapshot,
        case
          when c.social then coalesce(p.ends_on, p_to)
          when c.source in ('dripify','outreach') and p_to >= today and not exists (
            select 1 from public.analytics_metric_daily v join public.analytics_metric_definitions o using (metric_key)
            where v.metric_date = p_to and (o.source = 'dripify' and o.entry_mode = 'connector'
              -- A typed Dripify result shows at once, on its own card and in the same outreach number.
              or o.metric_key = replace(c.metric_key, 'outreach.', 'dripify.')
              or c.source = 'outreach' and (o.source = 'cold_calls' or o.metric_key like 'reddit.dm%'))) then p_to - 1
          else p_to end as ends_on
      from chosen c left join platforms p using (source) left join recorded r using (metric_key)
    ), page as (
      select case when count(distinct e.ends_on) = 1 then min(e.ends_on) else p_to end as ends_on from ends e
    ), windows as (
      select w.ends_on, array_agg(w.metric_key) as keys
      from (
        select e.metric_key, case when e.snapshot then coalesce(e.last_day, page.ends_on) else e.ends_on end as ends_on
        from ends e cross join page
      ) w group by w.ends_on
    )
    select page.ends_on, (
      select jsonb_agg(public.load_analytics_series(w.keys, p_grain, p_from - (p_to - w.ends_on), w.ends_on, p_dimension))
      from windows w where w.ends_on <> page.ends_on)
    into page_end, own_windows from page;
  end if;
  return public.load_analytics_series(p_metric_keys, p_grain, p_from - (p_to - page_end), page_end, p_dimension)
    || jsonb_build_object('own_windows', coalesce(own_windows, '[]'::jsonb));
end;
$$;

revoke all on function public.load_trend_series(text[],text,date,date,text) from public, anon, authenticated;
grant execute on function public.load_trend_series(text[],text,date,date,text) to service_role;

commit;
