-- Synthetic, transactional fixtures for cold-call tracking. Root harness runs
-- only in isolated local Postgres.
begin;
do $$
declare
  today date := (now() at time zone 'UTC')::date;
  payload jsonb; failed boolean;
  series jsonb;
begin
  ---------------------------------------------------------------------------
  -- The six logged numbers exist, are outreach, and are typed in by hand.
  ---------------------------------------------------------------------------
  if (select count(*) from public.analytics_metric_definitions
      where source = 'cold_calls' and entry_mode = 'manual' and category = 'outreach' and unit = 'count' and aggregation = 'sum' and active) <> 6 then
    raise exception 'cold calls need six hand-logged daily counts';
  end if;
  if (select higher_is_better from public.analytics_metric_definitions where metric_key = 'cold_calls.negative_replies') then
    raise exception 'fewer negative replies is better';
  end if;

  ---------------------------------------------------------------------------
  -- Rates are per call made and computed, never written.
  ---------------------------------------------------------------------------
  perform public.upsert_analytics_metric_values(jsonb_build_array(
    jsonb_build_object('metricKey', 'cold_calls.dials', 'date', today - 2, 'value', 30),
    jsonb_build_object('metricKey', 'cold_calls.dials', 'date', today - 1, 'value', 50),
    jsonb_build_object('metricKey', 'cold_calls.positive_replies', 'date', today - 1, 'value', 4),
    jsonb_build_object('metricKey', 'cold_calls.neutral_replies', 'date', today - 1, 'value', 3),
    jsonb_build_object('metricKey', 'cold_calls.negative_replies', 'date', today - 1, 'value', 5),
    jsonb_build_object('metricKey', 'cold_calls.follow_ups', 'date', today - 1, 'value', 3),
    jsonb_build_object('metricKey', 'cold_calls.meetings_booked', 'date', today, 'value', 2)
  ), 'manual', 'admin');
  payload := public.load_analytics_series(array['cold_calls.positive_rate', 'cold_calls.meeting_rate', 'cold_calls.dials'], 'day', today - 6, today);
  series := payload -> 'series';
  if (select (s ->> 'current')::numeric from jsonb_array_elements(series) s where s ->> 'metric_key' = 'cold_calls.positive_rate') <> 0.05 then
    raise exception 'positive reply rate must be positive replies over calls made, got %', series;
  end if;
  if (select (s ->> 'current')::numeric from jsonb_array_elements(series) s where s ->> 'metric_key' = 'cold_calls.meeting_rate') <> 0.025 then
    raise exception 'meeting rate must be meetings booked over calls made, got %', series;
  end if;
  if (select (s ->> 'current')::numeric from jsonb_array_elements(series) s where s ->> 'metric_key' = 'cold_calls.dials') <> 80 then
    raise exception 'calls made must add up over the range, got %', series;
  end if;
  begin
    perform public.upsert_analytics_metric_values(jsonb_build_array(jsonb_build_object('metricKey', 'cold_calls.meeting_rate', 'date', today, 'value', 0.5)), 'manual', 'admin');
    failed := false;
  exception when others then failed := true;
  end;
  if not failed then raise exception 'cold-call rates must never be written directly'; end if;
  begin
    perform public.upsert_analytics_metric_values(jsonb_build_array(jsonb_build_object('metricKey', 'cold_calls.dials', 'date', today, 'value', 2.5)), 'manual', 'admin');
    failed := false;
  exception when others then failed := true;
  end;
  if not failed then raise exception 'calls made must be whole numbers'; end if;

  raise notice 'cold-call regressions passed: definitions, per-call rates, whole counts';
end;
$$;

-- A partial import can arrive before its dials. Preserve the individual counts
-- but withhold the affected rates until those same-day calls are known.
do $$
declare
  monday date := date_trunc('week', now() at time zone 'UTC')::date - 21;
  rates text[] := array['cold_calls.positive_rate','outreach.reply_rate','outreach.positive_reply_rate'];
  item jsonb;
begin
  perform public.upsert_analytics_metric_values(jsonb_build_array(
    jsonb_build_object('metricKey','cold_calls.dials','date',monday - 7,'value',5),
    jsonb_build_object('metricKey','cold_calls.positive_replies','date',monday - 7,'value',1),
    jsonb_build_object('metricKey','cold_calls.dials','date',monday,'value',1),
    jsonb_build_object('metricKey','cold_calls.positive_replies','date',monday,'value',0),
    jsonb_build_object('metricKey','cold_calls.positive_replies','date',monday + 1,'value',3),
    jsonb_build_object('metricKey','cold_calls.meetings_booked','date',monday + 2,'value',1),
    jsonb_build_object('metricKey','cold_calls.dials','date',monday + 7,'value',4),
    jsonb_build_object('metricKey','cold_calls.positive_replies','date',monday + 7,'value',2)
  ), 'manual', 'admin');
  for item in select value from jsonb_array_elements(public.load_analytics_series(rates, 'week', monday, monday + 6)->'series') loop
    if not (item @> '{"previous":0.2,"current":null,"values":[null],"comparable":false,"current_numerator":3,"current_denominator":1}') then
      raise exception 'a missing dial day must not become a 300%% rate: %', item;
    end if;
  end loop;
  item := public.load_analytics_series(array['cold_calls.positive_rate'],'day',monday,monday+6) #> '{series,0}';
  if item->'values' <> '[0,null,null,null,null,null,null]'::jsonb then
    raise exception 'valid daily zeros must survive a gap: %', item;
  end if;
  item := public.load_analytics_series(array['cold_calls.meeting_rate'],'week',monday,monday+6) #> '{series,0}';
  if not (item @> '{"current":1}') then raise exception 'a later meeting still counts: %', item; end if;
  item := public.load_analytics_series(array['cold_calls.positive_rate'],'week',monday+7,monday+13) #> '{series,0}';
  if not (item @> '{"previous":null,"current":0.5,"comparable":false}') then
    raise exception 'a missing prior dial day must not be a baseline: %', item;
  end if;
  perform public.upsert_analytics_metric_values(jsonb_build_array(
    jsonb_build_object('metricKey','cold_calls.dials','date',monday + 1,'value',20,'dimension','other'),
    jsonb_build_object('metricKey','cold_calls.positive_replies','date',monday + 1,'value',2,'dimension','other')
  ), 'manual', 'admin');
  item := public.load_analytics_series(array['cold_calls.positive_rate'],'week',monday,monday+6) #> '{series,0}';
  if not (item @> '{"current":null}') then raise exception 'unrelated dials must not mask missing ones: %', item; end if;
  item := public.load_analytics_series(array['cold_calls.positive_rate'],'week',monday,monday+6,'other') #> '{series,0}';
  if not (item @> '{"current":0.1}') then raise exception 'unrelated gaps must not suppress a complete account: %', item; end if;
  perform public.upsert_analytics_metric_values(jsonb_build_array(
    jsonb_build_object('metricKey','cold_calls.dials','date',monday + 1,'value',4)
  ), 'manual', 'admin');
  for item in select value from jsonb_array_elements(public.load_analytics_series(rates, 'week', monday, monday + 6)->'series') loop
    if not (item @> '{"previous":0.2,"current":0.2,"values":[0.2],"comparable":true}') then
      raise exception 'the rate must recover when the missing calls arrive: %', item;
    end if;
  end loop;
end;
$$;
rollback;
