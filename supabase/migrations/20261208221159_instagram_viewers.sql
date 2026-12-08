begin;

insert into public.analytics_metric_definitions (
  metric_key, source, category, label, description, unit, aggregation,
  numerator_key, denominator_key, entry_mode, higher_is_better, chartable, sort_order
)
values ('instagram.viewers', 'instagram', 'content', 'Instagram viewers',
  'Daily viewer count reported by Instagram. Period totals sum the daily counts, so an account can count on multiple days.',
  'count', 'sum', null, null, 'manual', true, true, 69)
on conflict (metric_key) do nothing;

commit;
