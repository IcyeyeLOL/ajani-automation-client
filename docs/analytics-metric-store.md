# Analytics metric store

The control desk's **Trends** section charts every number the business runs on, from Ajani Flow's own funnel to outreach, content platforms and revenue, at day, week, month, quarter or year grain. This document describes how the numbers are stored and how to add new ones.

Migrations: `supabase/migrations/20261016000000_outreach_measurement_accuracy.sql` and `20261016010000_analytics_metric_store.sql`. Regression suite: `scripts/db-metrics-regressions.sql` (run by `npm run test:database`).

## Model

| Piece | Role |
|---|---|
| `analytics_metric_definitions` | The catalog: key (`source.name`), label, unit, **aggregation**, entry mode. |
| `analytics_metric_daily` | Manual and connector values: one row per metric, UTC day and account (`dimension_key`, `''` = main account). |
| `analytics_daily_values()` | Internal union of stored values and **live-derived** Ajani metrics (drafts, builds, workspaces, outreach). |
| `load_analytics_series()` | Rolls daily values up to the requested grain and compares with the previous equal-length window. |
| `load_trend_series()` | Trends only. Ends each number's window on the last day it was reported, then calls `load_analytics_series()` with exact dates. |
| `load_analytics_catalog()` | Definitions, coverage dates, the 50 most recently recorded accounts/channels per metric, account display labels, recent manual entries. |
| `upsert_analytics_metric_values()` / `delete_analytics_metric_value()` | The only write paths. Validating and audited in `admin_activity_log`. |
| `analytics_dimension_labels` / `upsert_analytics_dimension_labels()` | Display names for connector accounts (Dripify campaign names). Display only; written by connectors. |

The server calls the reporting functions as `service_role`. The new Trends wrapper uses `security invoker` and is revoked from `public`, `anon` and `authenticated`. The role can read the metric tables and writes through validating RPCs.

### How Trends compares periods

Apply `20261223033233_trend_comparison_coverage.sql` **before** deploying the Trends route that calls `load_trend_series()`; without it every chart fails to load. The code it replaces also works on the migrated database. The migration adds the daily LinkedIn gains metric and `load_trend_series()`, and changes `load_analytics_series()`. It leaves historical entries untouched. Reimport an existing file to populate explicitly reported new followers. Identical values are skipped.

One rule decides every arrow: **a number's window ends on the last day it was reported, and it gets an arrow only when both periods were really covered.** Otherwise the card keeps the number and says why there is no comparison.

- **Windows** are the last 7, 30, 90, 180 or 365 days, 7 by default. Grouping by week or month never moves the dates; it only clips the first and last bars.
- **Last reported day.** Exports and nightly syncs arrive late, so a window ending today would compare a short period with a full one.

  | Number | Its window ends |
  |---|---|
  | Social activity (views, impressions, likes…) | on the platform's last full day of daily activity among the chosen metrics. Today never counts: it is still filling up. Publication counts, then running totals, only decide when nothing else can. |
  | Followers, subscribers, karma | on the last day they were logged |
  | Dripify and outreach | yesterday, until today's sync. A cold call or Reddit DM logged today moves every outreach number to today. A Dripify result typed today moves its own card and the same outreach number. |
  | Sales, revenue, cold calls, Reddit DMs, website | today |

  When every number on the page shares a day, the page ends there. Followers and other running totals don't count in that choice; they follow their platform's activity. Otherwise the page ends on the requested day, normally today. The response's `own_windows` holds every number that ends on another day, as a complete result with its own dates. `seriesWindows()` picks the right one for each card, and every card prints its dates. The table view keeps the page's dates.
- **Daily social totals** need every day of both periods. `current_days` and `previous_days` count the days on which every contributing account has a value, including explicit zeroes.
- **Running totals** need a number logged in each period, for every account. A carried-forward value alone cannot establish that a number stayed flat. A connector reads all its accounts, so one it has not seen before is new, and its totals compare as soon as each period has a sync. That holds for Dripify up to about 48 campaigns; above that its sync takes turns, and a campaign read for the first time looks new. `last_recorded` and `previous_recorded` are the two days compared.
- **Sales, cold calls and Reddit DMs** are logged only when something happens, so quiet days are fine. A comparison that starts before the first record is not: `previous` is then null and `coverage_from` says when counting began. Without this the first weeks of tracking always look like growth. Outreach follows the same rule.
- **Dripify's synced counts** are different: each night holds everything since the sync before it, zeroes included, so a missing night means no sync ran.
  - They compare only when a sync ran on the last day of each period and on the day before each period began. Otherwise one period holds part of the other's activity, `sync_gap` is true and the card says a sync is missing or still due. A night missed inside a period does no harm.
  - The rule covers `dripify.new_contacted`, `new_accepted` and `new_replies`, plus `outreach.touches`, `connection_requests`, `connections_accepted`, `replies` and `reply_base`, and every rate built on them. It does not cover typed results (positive replies, calls booked) or the Reddit and phone channel filters.
  - After a cold call or Reddit DM is logged, Outreach ends today, so these numbers have no arrow until that evening's sync. The same goes for "Sync now" during the day: today counts as synced only from 22:00 UTC.
  - Limits: runs aren't logged, so a night that was only partly read looks complete, and a daytime sync followed by a failed nightly one still counts.
- **Rates** compare percentage points and need both parts in both periods. When a count rises from zero, the card shows the absolute gain.
- **Known limits.** One number typed for a later day moves its platform's window, and the days between then count as missing. An old report keeps its old dates, which the card prints. After a missed Dripify sync, the next one records those days as one lump, so the daily bars can't show which day it happened.
- A 14-day file ending on a Monday can compare Tuesday through Monday against the prior Tuesday through Monday. The import summary compares the two halves of the submitted data. The chart uses the selected dates and includes existing saved history.

### Aggregation decides how a metric rolls up

- **`sum` (flows):** views, touches, cash collected. Bucket value = sum of its days. Derived flows are zero on quiet days. Recorded flows stay **null (unknown)** when nothing was entered, never zero.
- **`last` (stocks):** followers, MRR, active clients. Bucket value = each account's latest value on or before the bucket end, **carried forward** until a newer value is recorded, summed across accounts.
- **`ratio` (rates):** always `sum/last(numerator) ÷ sum/last(denominator)` over the bucket. Never an average of daily rates. The numerator and denominator are returned with every point so the UI can show "12 of 340".

**Unknown is never zero.** Three cases are returned as null and shown as "—":
- cohort metrics (briefs saved, brief → build) before cohort tracking began, because earlier rows only include drafts that survived retention, plus any comparison window reaching back before that date;
- recorded metrics with nothing entered;
- built-in metrics under an account or channel filter that does not apply to them.

Outreach breakdown keys are `channel/method` slugs, for example `linkedin/dripify`.

Weeks start on Monday (ISO). Days are UTC calendar days, matching the existing cohort and outreach analytics. The current period is flagged `partial` and compared like-for-like: the comparison window is the same number of days immediately before the range.

### Idempotent writes

`(metric_key, metric_date, dimension_key)` is the primary key. A write **replaces** that day's value, so a re-sync never double counts. Writing an identical value is a no-op and is not audited again.

Log numbers reads the day first, because calls, DMs and replies are logged per session. When a `sum` metric in the save already has a non-zero value for that day and account, nothing is saved: the form asks **Add to them** or **Replace them** and sends `onExisting`. "Add" adds to those `sum` metrics. `last` metrics such as followers are always replaced, since the newest total is the right one. Cold-call answers are checked against calls made on the day's final totals, after the add or replace. The read and the write are separate calls, so two saves within milliseconds can still race; closing that needs an atomic RPC (a migration).

## Measurement accuracy fixes (same release)

- **Reply rate cannot exceed 100%.** `outreach_batch_metrics.reply_base` records the exposure that replies are measured against: unique initial DMs for batch rows, and sends at the tested step for experiment entries. Aggregate reply rate = `replies ÷ reply_base`. Historical rows are backfilled; experiment entries are identified through their `experiment_metric_snapshot` audit rows.
- **Corrections are voids.** `void_outreach_batch` keeps the row for audit but removes it from every total, list, count and derived trend. Entries remain additive by design: each entry is new activity.
- **Database validation restored.** `create_outreach_batch` again rejects inconsistent counts, foreign variants and inactive experiments at the database layer, not only in Zod.
- **Failed saves no longer inflate saved briefs.** When a request save fails before its capability is returned, `discard_unpublished_request_draft` removes the draft *and* its cohort contribution. Retention deletes still never change cohort counts.

## Adding a metric

1. Insert a definition in a new migration. Pick the aggregation by asking: does it add up over time (`sum`), is it a level (`last`), or is it a rate (`ratio` with numerator/denominator keys)?
2. Manual metrics (`entry_mode = 'manual'`) appear automatically in the "Log platform numbers" form for their source. To give a new source its own tab, add it to `entryGroups` in `src/components/admin/metric-trends.tsx`; a tab shows only while its source has active manual metrics. To retire a metric, set `active = false`: its data is kept, and it leaves the catalog, the form and the charts.
3. A derived metric needs a block in `analytics_daily_values()`, guarded by `p_keys` so it only runs when requested.

## Writing a connector (Dripify, YouTube, TikTok, Stripe…)

A connector is a scheduled server job that calls `upsert_analytics_metric_values(values, 'connector', 'connector:<name>')` with one item per metric, day and account: `{ "metricKey": "dripify.leads_contacted", "date": "2026-10-16", "dimension": "<campaign-id>", "value": 412 }`.

- Use `entry_mode = 'connector'` for metrics only the integration may write. Manual entry is then refused.
- Store platform **cumulative stats as `last`** metrics (most APIs return current totals rather than history) and let the store build the history from daily snapshots.
- For platform-reported rates, store the numerator and denominator as separate `last` or `sum` metrics and define the rate as a `ratio`. Never store a percentage.
- Re-running a sync for the same day is safe, because the write is an upsert.
- Daily schedules fit the current Vercel Hobby cron limits.
- Give accounts a stable key (an ID, never a name) and send the display name through `upsert_analytics_dimension_labels(labels, actor)` with items `{ "dimension": "dripify:12345", "label": "Insurance owners TX" }`. The catalog returns `dimension_labels` for accounts that have data, and the Trends filter shows the name. A renamed account keeps one history; if the name were the key, the old key's last value would carry forward next to the new one and be counted twice.

## Dripify connector

Migration: `supabase/migrations/20261016020000_dripify_connector.sql`. Code: `src/lib/connectors/dripify.ts`. Schedule: `/api/cron/sync-dripify` at 22:00 UTC daily (Vercel Hobby fires within the hour, so a run always lands on the same UTC day, near its end). The control desk's **Dripify sync** panel runs the same job on demand and explains a rejected key or plan in plain language.

| Metric | Aggregation | From Dripify's `GET /campaigns/{id}/statistics` |
|---|---|---|
| `dripify.leads_total` | `last` per campaign | `totalLeads` |
| `dripify.leads_contacted` | `last` per campaign | `contactedLeads` |
| `dripify.leads_accepted` | `last` per campaign | `acceptanceRateLeads` (leads who accepted) |
| `dripify.leads_replied` | `last` per campaign | `replyRateLeads` (leads who replied) |
| `dripify.acceptance_rate` | `ratio` | accepted ÷ contacted |
| `dripify.reply_rate` | `ratio` | replied ÷ contacted |

- **Exact counts only.** Dripify's `acceptanceRate` and `replyRate` are percentages rounded to one decimal, which cannot be added up across campaigns. The rates here are recomputed from the exact counts against leads contacted. That is the base Dripify itself uses, even though its API docs describe the rates as "of sent connection requests" and "of sent messages": on the live account on 2026-10-16, 120 accepted and 30 replied of 694 contacted were reported as 17.3% and 4.3%. The charts therefore match Dripify's screen, and they add up exactly across campaigns.
- **Rates are lifetime rates.** Each snapshot is a campaign's running total, so a bucket's rate is the campaign lifetime rate at the bucket's end. Growth in a period is the change in the totals.
- **Account key** `dripify:<campaign id>`, labelled with the campaign name. Draft campaigns are skipped. Paused and finished campaigns are still read, because replies keep arriving after a sequence ends. A deleted campaign keeps its last snapshot, so all-time totals still include the people it contacted.
- **Rate limits.** Dripify allows 60 requests a minute and 5,000 a day. One run makes at most 50 requests, active campaigns first. When there are more campaigns than that, the rest rotate in on later days and keep their last snapshot meanwhile; the run still counts as synced. A 429 pauses every request until `Retry-After`; a longer wait ends the run as partial.
- **Outcomes.** The cron returns 200 when synced or when no key is configured yet, and 503 when partial or rejected (bad key: 401, plan without the Open API: 403, Open API switched off: 404). A missing or malformed count is never stored as zero. The three counts the rates use (contacted, accepted, replied) are stored together or not at all: if one is missing or malformed, none are stored that day and the campaign counts as failed, so a rate never pairs a new count with a carried-forward one. Leads loaded feeds no rate and is stored whenever it is valid.
- **Privacy.** Only aggregate counts and campaign names are stored. No lead, prospect or message data is read.
- **In Outreach.** Since `20261018020000`, Outreach's Dripify channel (`linkedin/dripify`) reads the sync's new activity plus the positive replies and calls booked logged in Log numbers. Logged Dripify batches feed only the A/B tests. See "Outreach totals".

### Dripify dashboard parity (`20261016050000`)

Dripify's own dashboard (help center, 2026-10-16) shows activity in a period next to lifetime rates, a progress bar of leads entered per campaign, lead statuses, and unread inbox messages. The connector now records all of it from the same official Open API calls, plus one `GET /teams` request per run:

| Metric | Aggregation | Source |
|---|---|---|
| `dripify.new_contacted`, `new_accepted`, `new_replies` | `sum` per campaign | change in the running total since the campaign's previous sync |
| `dripify.period_acceptance_rate`, `period_reply_rate` | `ratio` | new accepted or new replies ÷ new contacted in the range |
| `dripify.leads_remaining` | `last` per campaign | `totalLeads − contactedLeads` (Dripify's progress bar) |
| `dripify.leads_in_progress`, `leads_finished`, `leads_failed` | `last` per campaign | `leadStatusBreakdown` |
| `dripify.unread_messages`, `active_campaigns` | `last` per team (`dripify-team:<id>`) | `GET /teams` → `statistics` |

- **New activity** is today's running total minus the latest total recorded before today (`load_analytics_latest_values(keys, before)`, indexed by metric, account and newest day), written on the sync day. The three are written together or not at all, so a period rate never pairs new acceptances with missing contacts. Re-syncing the same day recomputes from the same starting point. A campaign's first sync, any total that went down, or an unreadable history stays unknown; nothing is guessed. Limitation: once written, a day's figure stays if a later same-day sync finds a total went down (the next day starts fresh). A campaign deferred by the request budget gets several days' activity on the day it is next read, so period totals stay exact while single days can lump.
- **Gone campaigns and teams.** "Right now" counts (`leads_in_progress`, `leads_remaining`, `unread_messages`, `active_campaigns`) are set to 0 once, after a complete listing no longer has the campaign or team, so Trends stops carrying them forward. Lifetime totals keep their last snapshot on purpose. A campaign repeated across listing pages is read once.
- **Period rates** are cohort-free: acceptances and replies arrive days after the invite, so a short range can read high or low. The lifetime rates remain the reference.
- **Control desk.** Connections → Dripify shows the latest sync day, unread messages, active campaigns, and campaigns still sending (in progress > 0) with fewer than 40 leads not yet contacted. Campaigns that last synced more than a week before the newest sync are ignored. Before the migration it says the sync status is unavailable instead of "not synced".
- **Not available through the API**, so not tracked: per-step sends (invites, messages, follow-ups, InMails, endorsements, profile views) per day. Dripify's per-lead activity endpoint has them, but reading it per lead does not fit 60 requests a minute inside one Vercel Hobby run, and it returns lead details the store must not keep.

## Platform connectors (`20261016040000`)

Code: `src/lib/connectors/` (`provider-http.ts`, `youtube.ts`, `instagram.ts`, `credential-vault.ts`, `registry.ts`, `ingest.ts`). Schedule: `/api/cron/sync-platforms` at 22:30 UTC daily. The control desk's **Connections** section (07) shows each connector's settings by name (set, missing or wrong format, never values), its last run, and a Sync now button. Each run is logged in `analytics_connector_runs` as a status and a fixed reason token, pruned after 90 days.

- **YouTube.** `YOUTUBE_API_KEY` + `YOUTUBE_CHANNEL_ID` (a `UC…` ID or `@handle`) give public numbers: `youtube.subscribers` (YouTube rounds to three significant figures), `youtube.total_views`, and `youtube.videos_published` per day for the last 14 days. Adding `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` and `YOUTUBE_REFRESH_TOKEN` (scopes `yt-analytics.readonly` and `youtube.readonly`, app set to "In production" so the refresh token does not lapse after 7 days) adds YouTube Analytics for the last 7 complete days: views, watch hours, likes, comments, shares, subscribers gained and lost, and Shorts views. A lapsed sign-in falls back to the public numbers and reports `token_expired`. Impressions and click-through rate are only in the Reporting API's bulk files and are not read.
- **Instagram.** `INSTAGRAM_ACCESS_TOKEN` (Instagram API with Instagram Login, professional account, `instagram_business_basic` + `instagram_business_manage_insights`) gives followers, posts per day (14 days), and per-UTC-day insights for the 3 days before today: reach, views, interactions, likes, comments, shares, saves and link taps. A metric the account cannot report is learned on the first day and skipped after; a day refused outright costs later days one combined request each, not eight single ones. Tokens last 60 days: with `CONNECTOR_ENCRYPTION_KEY` (64 hex characters) the connector renews within 20 days of expiry and keeps the new token sealed (AES-256-GCM, connector name as associated data) in `analytics_connector_credentials`. A token pasted into the setting later always wins. Profile visits left the API in 2025 and stay manual.
- **Reddit.** Reddit stops approving API access after 2026-10-31 and retires the public API; chat (where DMs live) has no API, and post views are not exposed. Reddit is manual: views, posts, upvotes, comments and karma, plus outreach `reddit.dms_sent`, `reddit.dm_replies`, `reddit.dm_calls_booked` and the derived `reddit.dm_reply_rate`.
- **Unknown stays unknown.** Hidden, missing or malformed counts are skipped. A listing (uploads, posts) records zero days only when read in full; when cut short, only days after the oldest item seen count. A response without its list is a failed read. Shorts views are zero only for days the content-type report covers.
- **Writes** go through `upsert_analytics_metric_values(..., 'connector', 'connector:<name>')` for the owner's main account (dimension `''`), so a synced day replaces a typed one. A store refusal is reported as `save_failed`.

### Private ingest endpoint

`POST /api/metrics/ingest` with `Authorization: Bearer <AJANI_METRICS_INGEST_KEY>` (at least 32 characters; otherwise the route answers 404) lets the owner's own automations send daily totals: `{"values":[{"metricKey":"reddit.dms_sent","date":"2026-10-15","value":12}]}`. Least privilege: YouTube, Instagram, Reddit and LinkedIn metrics only; the main account only (an account name could carry a prospect's handle); the last 35 UTC days; at most 200 values and 64 KB; strict fields. Values are written as **manual** entries (actor `connector:ingest`), so the store refuses connector-only metrics and every row shows under recent entries and can be deleted. Errors never echo submitted values or database text.

### Security model

- Provider calls go through one client: HTTPS to an exact host allowlist (pagination links included), `redirect: "error"`, a request budget, a deadline with write time held back, response bodies capped while streaming (2 MB, error bodies 20 KB), Retry-After capped at 15 s, and errors reduced to a status and a short code token.
- Keys travel in headers (`x-goog-api-key`, `Authorization`) except Instagram's, which Meta's Graph API takes as `access_token` in the query string; no URL is ever logged or returned.
- Tables are RLS-on with all grants revoked; security-definer RPCs with `search_path = ''` are granted to `service_role` only. Browser-facing code receives setting names, booleans, counts and fixed messages.

## Cold calls (`20261017000000`)

Trends has a **Cold calls** view and a Cold calls tab in Log numbers, with no account picker: calls belong to the business, like sales. The view's **Log today's calls** button opens that tab. Whoever made the calls logs the day's numbers. They are counts only, with no prospect names or phone numbers:

| Metric | Aggregation | Meaning |
|---|---|---|
| `cold_calls.dials` | `sum` | Calls dialled, answered or not |
| `cold_calls.positive_replies` | `sum` | Picked up and interested |
| `cold_calls.neutral_replies` | `sum` | Picked up, neither interested nor against |
| `cold_calls.negative_replies` | `sum` | Picked up and said no (`higher_is_better = false`) |
| `cold_calls.follow_ups` | `sum` | Asked to be called or messaged back; also counted in their reply type |
| `cold_calls.meetings_booked` | `sum` | Meetings set up from a call, once Calendly confirms |
| `cold_calls.positive_rate` | `ratio` | Positive replies ÷ calls made |
| `cold_calls.meeting_rate` | `ratio` | Meetings booked ÷ calls made |

- **Rates are per call made.** Picked-up calls are not logged separately, so the rates are measured against all dials.
- **Imports.** A cold-call spreadsheet imports through Import numbers. The headers `dials`, `positive`, `neutral`, `negative`, `follow-ups`/`callbacks` and `meetings booked` all match. A sheet with one row per caller per day is added up per day, and a "Total" row is checked against that sum. A dialer export with one row per call is counted with the AI agent's rules, which pick the outcome values that count. Prospects' names and numbers are never read.
- **Part of Outreach.** Since `20261018010000`, cold calls count toward the Outreach totals as the channel `phone/cold_call`, with only positive answers as replies since `20261018020000` (see "Outreach totals").

The migration is additive (definitions only). It was applied to the live database on 2026-10-18.

## TikTok retired (`20261018000000`)

The owner asked for the TikTok section to be removed on 2026-10-18. Like X, its seven definitions are set inactive and any logged numbers are kept, so setting `active` back to true restores the section with its history.

- **Gone from the desk.** The Trends view, the Log numbers tab, the "Add a chart" list, Import numbers, the ingest endpoint, the Outreach channel lists and sample data. The store refuses new TikTok numbers, and `load_analytics_series` refuses to chart them.
- **Import guard.** The spreadsheet reader still recognises "tiktok" in a file name or title, so a TikTok export is left out ("TikTok numbers aren't tracked") rather than read as another platform's. Without TikTok, "profile views" only matches LinkedIn and "videos" only YouTube. A bare header that only one platform has is now never put on a different platform the file names; it goes to the AI reader instead.
- **Live.** Needs the usual backup, rehearsal and apply, each with the owner's approval.

## Outreach totals (`20261018010000`, narrowed by `20261018020000`)

The owner reaches people three ways: Dripify, Reddit DMs and cold calls. Nobody hand-logs LinkedIn, Instagram, Reddit or YouTube outreach batches, so since `20261018020000` Outreach adds up only those three channels. `outreach.touches`, `replies`, `reply_base` ("People reached"), `positive_replies` and `calls_booked`, and every rate built on them, come from `analytics_daily_values`. Each channel is a Channel-filter option:

| Channel (dimension) | Touches | Replies | People reached | Positive | Calls booked |
|---|---|---|---|---|---|
| Dripify (`linkedin/dripify`) | `dripify.new_contacted` (also connection requests; `dripify.new_accepted` is accepted) | `dripify.new_replies` | `dripify.new_contacted` | `dripify.positive_replies` (Log numbers) | `dripify.calls_booked` (Log numbers) |
| Reddit DMs (`reddit/dm`) | `reddit.dms_sent` | `reddit.dm_replies` | `reddit.dms_sent` | none | `reddit.dm_calls_booked` |
| Cold calls (`phone/cold_call`) | `cold_calls.dials` | `cold_calls.positive_replies` only | `cold_calls.dials` | `cold_calls.positive_replies` | `cold_calls.meetings_booked` |

- **Cold calls count only a positive answer as a reply.** The owner asked for this on 2026-10-18: everyone who picks up gives some answer, so counting neutral and negative answers inflated the reply rate. The per-call rates on the Cold calls view are unchanged.
- **Dripify outcomes.** Dripify's API reports leads contacted, acceptances and replies, but not interest or bookings. The owner logs `dripify.positive_replies` and `dripify.calls_booked` in Log numbers (Dripify tab, manual).
- **Acceptance.** Dripify reports leads contacted, not invites, and its own acceptance rate is accepted ÷ contacted. A Dripify lead is therefore one touch and one connection request, so `outreach.acceptance_rate` matches Dripify's screen.
- **Logged batches are not a channel.** `outreach_batches` still feed the Experiments page (A/B tests) and the batch funnel in `load_admin_analytics` (`outreach`, `recent_batches`, `experiment_metrics`), but not Outreach. Nothing can be counted twice.
- **Retired.** `outreach.follow_ups` and `outreach.initial_dms` are inactive, because nothing the owner uses feeds them. `analytics_daily_values` still returns them for `load_admin_analytics`.
- **Rates can read above 100% over short ranges.** Dripify and Reddit replies, and Dripify acceptances, are counted on the day they arrive, against that day's new sends.
- **Positive reply rate.** Reddit DMs don't record positive replies, so they lower the combined positive reply rate.
- **Overview.** The "Outreach touches" and "Replies" cards and the 90-day trend in `load_admin_analytics` read the same totals, so they agree with Trends.
- **Where replies came from.** The "Outreach activity" chart (Overview and Outreach) splits each replies bar by channel, colour-coded, with the split in the tooltip and each channel's total in the legend. The split comes from three `load_analytics_series` calls, one per channel, for `outreach.replies` over the trend's 90 days (`outreachReplySourceQueries`). If any of them fails, the bars show replies unsplit. Any replies the channels don't account for keep the plain replies colour, so a bar always matches the total.
- **Catalog.** The Channel filter lists `linkedin/dripify`, `reddit/dm` and `phone/cold_call` once they have numbers. `channelLabel` shows them as "LinkedIn · Dripify", "Reddit · DMs" and "Phone · Cold calls".
- **History.** `20261018010000` first added logged batches as a fourth channel, with rules that stopped Dripify and Reddit batches from double counting. It was applied live on 2026-10-18, then narrowed the same day.
- **Checks.**
  - `scripts/db-outreach-totals-regressions.sql` covers the three-channel totals, cold calls counting positive answers only, the Dripify Log numbers outcomes, per-channel filters, batches not counting, the retired metrics, the catalog and the overview.
  - `db-metrics-regressions.sql` checks that logged batches stay out of the overview totals.
  - Sample data mirrors all of it (`buildOutreachTotals`).

## Import numbers (any platform)

Code: `src/lib/admin/report-table.ts` (the reader), `report-import.ts` (the agent, checks and save rules), `report-merge.ts` (several files and the owner's answers), `report-diff.ts` (what a save changes), `report-summary.ts` (the breakdown and conclusion), `report-saved.ts` (saved numbers), the routes in `src/app/admin/reports/` (`read`, `saved`, `conclude`), `saveReportValuesAction` in `src/app/admin/actions.ts`, and `src/components/admin/report-import.tsx`.

**Import numbers** sits at the top of Trends. It takes Muse reports, platform exports, cold-call logs, screenshots, and sales or revenue sheets: PDF, CSV/TSV, Markdown or text, PNG, JPEG or WEBP, up to 10 files at a time, 4 MB each. Every hand-logged number can be filled: Instagram, YouTube, LinkedIn and Reddit, cold calls, sales and revenue (`entry_mode = 'manual'`, units count, hours or money). Nothing is saved until the owner reviews the rows and presses Save.

**Instagram Viewers** tracks the account-level Viewers count reported by Instagram Insights for a single day. Use a dated `viewers` column. Reach and Views have their own columns. Period Viewers totals do not go in a daily row. Trends adds up the daily counts for longer periods, so a person who viewed on two days can count twice.

**Why it was rebuilt (2026-10-18).** The owner's `social-analytics-combined-2026-09-18_to_2026-10-17.csv` holds Instagram and LinkedIn rows in one table with a `platform` column. The old reader picked one platform per table, using columns only Instagram has, and ignored the `platform` column. As a result:

- LinkedIn's follower counts were saved as `instagram.followers` (2,362–2,533, Sep 18 – Oct 17).
- Days where the two platforms' numbers differed were dropped.

That file is now the regression fixture (`src/lib/admin/testing/social-combined.ts`).

**The AI understands, code copies.** Code reads every cell and does every count and sum. The AI agent is asked only what code can't settle, and it never sees a spreadsheet's file, only a short description of what is unclear. Every number that reaches the review comes from a cell, or from a count code made with the agent's rule.

### The reader (no AI)

Known daily columns work without an Anthropic key. The reader keeps CSV and TSV files local to the server even if the header is unreadable. A malformed spreadsheet never falls through to the prose reader.

**What it finds:**

- tables with a header row and a date column;
- long tables (date, metric, value);
- sections under a platform heading;
- totals tables keyed by a window column (reported, never charted).

**Which platform each row belongs to.** In order:

1. the row's own platform cell: `platform`, `network`…, or a `channel`/`source` column. Beside sales, revenue or calls, `source` usually says where a lead came from, so there it counts only when every value names a platform or log. On a table of social numbers only, one such value is enough;
2. a heading above the table;
3. the file name;
4. for a single series only, columns only one platform has. This also adds a check telling the owner to untick the rows if the guess is wrong.

**Rows left out, with a reason:** TikTok, Facebook, X, "Total" and unknown labels. Dripify rows too, because its sync fills those numbers.

**Where a table ends.** At the next header or platform heading. Also after a blank line, unless a day or the table's own total follows, and at a row of plain words after the first day, unless its platform cell names a source. This keeps a weekly table under the daily one from being read as days. The review names the row where reading stopped.

**Columns.** Each platform's columns are resolved separately.

- A number named for one platform (`instagram_reach`) is never put on another platform's rows.
- LinkedIn's own words (`impressions`, `engagements`) are exact.
- `views` and `interactions` on LinkedIn rows become questions for the owner.
- `members_reached`, `unique_views`, `reposts` and `clicks` aren't tracked.
- Instagram has no impressions on the charts.
- YouTube's daily "Subscribers" is a net change.

**Guards:**

- **Repeated days.** Identical daily rows collapse. Distinct rows on a day without a caller, rep or session column become a list for counting. Event logs keep separate calls and payments even when their outcomes match, and so do rows on one day in a sheet that names people.
- **Totals split by platform.** Sales, revenue and calls need one total for the day. When a table gives a day's amount on more than one platform row, that column is left out with a note, because each row is only part of the day. Under a looser heading such as `source`, only the split days are left out. In a list of calls or payments a source is where the lead came from, never the platform.
- **File size.** A file that exceeds the 2,000-value review limit is set aside with a message asking for smaller files. The reader never saves a truncated series.
- **Numbers.** Extra fields such as an unquoted thousands separator cannot shift a row into other metrics; empty ones from a trailing comma are ignored. `1.000` is refused, because it means a thousand in some countries and one in others. Duplicate headings that disagree leave the disputed day out. Counts must be whole and nonnegative. Money and hours allow up to two decimal places. Each operand is checked before addition.
- **Conflicting column.** A column that gives two different numbers for the same day on two or more days is dropped whole. A single such day drops just that day.
- **Daily gains.** The LinkedIn `new_followers` column fills `linkedin.new_followers` when the catalog supports it. Signed or net changes stay out of this count, and a value typed as `+3` is never a running total. The reader also compares daily changes with successive total follower counts. It never infers new followers by subtraction.
- **Period checks.** Date ranges, explicit period totals and per-post lifetime values are excluded from daily activity. A missing amount leaves a sum incomplete. The importer rejects conflicting dates and units in document evidence where detectable. The owner still needs to check the original document.
- **Callers.** In a cold-call log with one row per caller per day, the callers are added up. A "Total" row is checked against that sum, never added to it.
- **Phone reply rates.** Positive phone replies require at least that many dials for the same account and date. Missing or insufficient dials suppress the affected rates in Trends, including the two outreach rates that use phone replies. Bookings and direct-message replies can occur later.
- **Rates and percentages** are left out.
- **Time zones** are reported per platform.
- **Blank cells** are unknown, never zero.
- **People.** Columns with names, emails or phones, and cells with contact details, are never read. Text values are handed on only from columns that sort rows into kinds, such as outcome, status or type. A name typed inside such a cell, or used as a column heading, can still reach the agent.

### Questions for the owner

A column with a few possible meanings becomes a question, with its cells attached. The owner picks the metric or "Don't use them", and Save waits until every question has an answer, so a column is never left out unnoticed. Code copies the cells (`answeredRows`) and checks them like any other row. They replace a doubtful reading (one from a PDF, say) but never a number a file already gives for certain, and a day on which two answers disagree is dropped.

### The agent

**When it runs.** Only for a spreadsheet with an unfamiliar number column or a list to count, and for PDFs, screenshots and prose.

**Spreadsheet task.** The agent receives the filename's recognised words (platforms, calls, payments and the like), metric catalog, platform summaries, unresolved headers and sample numbers. For lists it receives column descriptions and short category values with counts. The reader filters known contact fields and notes before building this request.

- It answers questions. Its pick is a suggestion; only a "certain" pick starts selected.
- It gives counting rules for lists, and `countLog` counts them exactly.
- Rules it marks "likely" give rows that start unticked.
- **Money that may not have arrived.** Cash is never dropped over a status; it starts unticked. A day's cash is doubted when its row has money on it and any column uses words such as "outstanding", or a payment column says anything that doesn't clearly mean paid. Such a row (`owed`) still counts as a certain reading when files are combined, so another file's number never replaces it. The doubt follows the day when the owner or the AI names an unknown amount column as cash. A list's cash total is doubted unless the rule keeps only paid rows. The AI is told the headings of text columns it wasn't shown (`hiddenColumns`), and money it names beside one starts unticked, day by day.
- A named log can fill only its own source. Conflicting rules, invalid filters and missing amounts cannot produce a partial daily count. A missing outcome blocks a filtered count for that day, while the unfiltered call count can still be used.

**Document task.** For PDFs, images and prose, the agent extracts exact single-day numbers with evidence and a confidence.

- Every document reading starts unticked. The reviewer checks the original before selecting it. The app drops "unsure" readings and reports the omission. Unverified readings cannot justify removing a saved value.
- It never splits 7-, 30- or 90-day totals, never reads bar heights, and never treats a post's lifetime likes as daily activity.
- It counts posts per day only from a complete post list.
- Money is given in dollars and converted to cents in code.
- It never names other people.

The file summary uses the rows validated by the app. The model's free-form description is never displayed.

**Model and limits:**

- Direct Anthropic first when `AI_PRIMARY_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` is set (`REPORT_IMPORT_ANTHROPIC_MODEL`, default `claude-opus-5-5`). Otherwise the AI Gateway (`REPORT_IMPORT_MODEL`, default `anthropic/claude-opus-5.5`, Anthropic only, prompt training disallowed). Each provider requires valid credentials and model access.
- Effort `medium` (`low` for conclusions), `maxRetries: 0`.
- One deadline per request: 55 s of the route's 60 s. A second provider is tried only with 15 s or more left.
- Prompt versions are `report-import-v7` and `report-conclusion-v3`. Logs record the task, timings and token counts, never values.

**Without a working key:**

- Spreadsheets are still read in full, and questions still go to the owner.
- Lists are listed as needing the agent.
- PDFs and screenshots fail with a clear message.

### The review

After reading, the browser asks `/admin/reports/saved` for the saved main-account numbers for the import's metrics, plus same-named metrics on other platforms, within 35 days either side. It never receives who saved a number, only whether a sync wrote it.

**What each row will do** (`planImport`): new, same as saved, or replaces. A replaced number shows the saved value, and whether a nightly sync wrote it. Rows that are the same as saved are folded away under "Already saved".

**Flags.** Flagged rows start unticked, and "Tick all" ticks them together. A row is flagged when:

- a running total is at least 3× and at least 50 ($50) away from the nearest saved value within 35 days;
- it replaces a saved number at least 3× different;
- the same number appears under one name on two platforms on 3 or more days (values of 10 or more);
- the agent was unsure.

**Removal proposals.** A saved number is proposed for removal only when every one of these holds:

- it was not written by a sync;
- the import covers that platform that day, but leaves this number blank;
- it equals another platform's same-named number in the import;
- that happens on 3 or more days, with values of 10 or more.

For the incident this is exactly the 30 wrong Instagram follower counts. Proposals start ticked, and the owner can untick them. The AI never proposes a removal.

**What the files show** (`digestRows`). Per platform, worked out by code:

- totals;
- first half against second half;
- best day;
- posts published;
- start and end of each running total.

The review also shows the platform selection, time zones, blank columns and checks. At `/admin/reports/conclude`, the agent selects up to four fact IDs and two warning IDs. The review supplies the metric name, dates, direction and value together. Unknown fact IDs invalidate the note. Unknown warnings are ignored.

### Save

`saveReportValuesAction` takes three things:

- the rows;
- the flagged rows the owner ticked (`confirmed`);
- the removals, each with the value the owner saw.

**Checks, against the store, not the browser:**

- every field (`reportSaveSchema`, `reportRemovalSchema`);
- each removal still holds the reviewed value and wasn't synced;
- each row the saved numbers flag (recomputed with `savedFlags`) was ticked on purpose;
- no number is both saved and removed.
- final cold-call answers stay within calls made for each edited day, including other saved outcomes.

**Writes:** batches of 500 through `upsert_analytics_metric_values(..., 'manual', <admin user>)`, then each removal through `delete_analytics_metric_value`, which logs the removed value in `admin_activity_log`. A partial failure says how far it got.

**No undo yet.** The proposed `analytics_import_runs` migration, with `save_analytics_import` and `undo_analytics_import`, would add one-transaction saves and a 90-day undo. It needs the owner's approval before it is written and applied.

### Several files, safety, overlap and Muse

- **Several files.** Each file is its own request, three at a time, so every request stays under Vercel's 4.5 MB body limit and 60-second budget. Files over 4 MB are not sent. Results are combined into one review that names each number's file. Files that agree on a metric and day count once, keeping the reading without a doubt. Files that disagree drop that day, listed under "Not imported", and so do answered columns.
- **The file is data, not instructions.** A PDF or image is sent as a file part, and prose inside a `<report>` block, under instructions to ignore any instructions it contains. The answer must match a zod schema. Files are never stored.
- **Known overlap.** YouTube's hand-logged metrics are also written by the YouTube connector. An imported YouTube day replaces a synced one until the next sync re-reads it (the last 7 days). The review marks such replacements.
- **What to ask Muse.** Muse has no API, so the panel carries a copyable prompt (`MUSE_PROMPT`). It asks for:
  - a 30-day daily CSV named `instagram-daily.csv`, with fixed columns;
  - blank cells instead of estimates;
  - the time zone;
  - totals in a separate file;
  - a `platform` column on every row when LinkedIn numbers are included, with LinkedIn's own words (`impressions`, `engagements`) as column names, which are read without a question.

  Muse's Oct 17, 2026 summary PDF gave only today's followers, posts per day and two printed daily reach values. Muse also reported no daily follower history, so follower trends start from the counts logged from now on.

## Growth goals

Migration: `supabase/migrations/20261016030000_growth_goals.sql`. The Overview opens with a **Growth goals** panel: one card per active row of `analytics_goals`, measured live by `load_analytics_goals()`.

| Goal | Metric | Measure | Target | Window |
|---|---|---|---|---|
| Clients signed | `sales.deals_won` | `total` | 5 | Jul 12, 2026 – Jan 1, 2027 |
| Revenue collected | `revenue.cash_collected` | `total` | $5,000 | Jul 12, 2026 – Jan 1, 2027 |
| Monthly recurring revenue | `revenue.mrr` | `latest` | $2,000 | by Jan 1, 2027 |
| LinkedIn followers | `linkedin.followers` | `latest` | 4,000 | by Jan 1, 2027 |
| LinkedIn posts this week | `linkedin.posts_published` | `weekly` | 3 | every ISO week |

The first four come from the owner's Growth Goal Sheet, which tracks total revenue and monthly recurring revenue separately ("both have to hit target"). The weekly goal is the LinkedIn post system's 3–4 posts a week.

- **Measured like Trends.** Every goal calls `load_analytics_series()`, so a goal and a chart of the same metric and range always agree. `total` sums a `sum` metric at day grain from exactly the start date to today (or the due date). `latest` takes a `last` metric's newest value, every account added together, and reports the value the day before the goal began as its baseline. `weekly` sums the current ISO week (Monday to Sunday, UTC) at week grain and reports last week's total. A goal before its start date has no progress. Triggers keep a goal's measure and its metric's aggregation compatible, from both sides.
- **Pace** (`goalProgress()` in `src/lib/admin/metric-query.ts`) is a straight line from the start to the target on the due date: from zero for totals and weeks, and from the recorded baseline for latest values. A latest-value goal without a baseline shows progress but no on-pace or behind verdict. Counts round the expected value down. Nothing recorded stays "Not logged", never zero.
- **Changing a goal** is a row update in `analytics_goals` (target, dates, `active`). Deadlines are at most two years out, and weekly goals have none.

## Metric review (2026-10-16)

The catalog was checked against the owner's notes, the Growth Goal Sheet and the Dripify, LinkedIn and content system notes, and the calculations were audited. `20261016030000` applies the result:

- **Definitions now match the owner's terms.** `sales.deals_won` is "Clients signed" (signed and paid the first invoice). Calls booked count only once Calendly confirms the booking. MRR excludes setup fees and pilots, and active clients is distinct from total signed. `linkedin.engagements` follows LinkedIn's own definition, and `outreach.reply_base` is labelled "Reply base".
- **Dripify rates are labelled lifetime.** They cover each campaign's whole life, so Trends says "lifetime to date" instead of "in range".
- **Added numbers:** Instagram saves and shares, LinkedIn reactions and comments, Reddit views and posts published, and "Leads from content" (qualified DMs or conversations from posts or videos, the content metric the notes rank first).
- **X retired.** No note shows X in use. Its definitions are inactive and their data is kept.
- **Overview money cards removed.** "Quoted pipeline" and "Monthly retainers" read `build_request_quotes` and `billing_subscriptions`, which nothing writes, so they always showed $0. The goals panel shows the revenue the owner logs.
- **Accounts are picked, not typed.** The entry form lists existing accounts plus "Add another account…". A handle typed two ways would otherwise become two accounts whose followers add up forever. Sales and revenue have no account field.
- **Trends defaults follow the goals:** clients signed, revenue collected, MRR, LinkedIn followers, calls booked, Dripify reply rate, outreach touches and briefs saved. The saved-view key moved to `ajani_admin_trends_v2`. The Trends rebuild later moved it to `ajani_admin_trends_v3`, with up to 8 picks per view; it migrates v2 picks into the "Key numbers" view and keeps saved keys even while the catalog is unavailable. It is now `ajani_admin_trends_v4`: an older saved view keeps its picks and reopens once on the last 7 days, because it was saved when Trends opened on 90 days, which cannot be compared until 180 days are recorded.

Known limits, not changed: brief → build conversion reads low for the newest periods because recent briefs have had less time to convert. Comparisons assume manual numbers are logged as regularly in both windows. Outreach periods before the first logged batch read 0. Entry dates (Log numbers and Experiments) default to the browser's own day, set after hydration; the stored days are still UTC.

## Sample data mode

The sidebar switch **SAMPLE DATA** shows every section filled with made-up numbers, so the owner can see each chart before the real data exists. Nothing is ever written.

- **Offered while tracking is new.** Until any logged or synced number goes back 14 days, or outreach has been logged on 14 days (`isEarlyTracking`), every section except Connections shows "Just getting started" with a SHOW SAMPLE DATA button. The sidebar switch alone was easy to miss.
- **Switch.** `setSampleModeAction` sets the cookie `ajani_admin_sample=1` (httpOnly, SameSite strict, `path=/admin`, 8 hours). Locking or unlocking the desk clears it, so every session starts on real numbers.
- **Rendering only.** `src/app/admin/(dashboard)/page.tsx` renders `sampleDashboardData`, `sampleGoalBoard` and `sampleMetricCatalog` from `src/lib/admin/sample-data.ts`. These are deterministic generators with no randomness and no real names. The real metric definitions are still read so Trends shows the same numbers. Connections always shows the real setup. A red banner stays on screen in every section.
- **Trends in the browser.** In sample mode the Trends client builds its series from a lazily imported `sample-data` and never calls `/admin/analytics/series`. If that route is called while the cookie is set, it answers 409. Such a request comes from a tab still showing real numbers, which must not chart made-up series.
- **Writes refuse twice over.** Every write action refuses when the cookie is set, and also when the form carries `sample=1`. Every form rendered in sample mode adds that field and disables its button. A tab left on sample data after the switch is turned off elsewhere therefore cannot save or delete real numbers. `actions.sample.test.ts` enumerates the exported actions, so a new unguarded write fails the suite.

## Release

Apply the four migrations in order (`20261016000000`, `20261016010000`, `20261016020000`, `20261016030000`) after the existing release gates in `docs/engineering-remediation-2026-09-05.md`. They are additive. The only data rewrite is the `reply_base` backfill on `outreach_batch_metrics`. The new `replies <= reply_base` check is added `NOT VALID` and validated only if historical rows already satisfy it, so it cannot fail on legacy data. Code and schema can deploy in either order:

- the dashboard falls back to the initial-DM basis when `reply_base` is absent;
- failed-save cleanup falls back to a plain delete when the discard RPC is missing;
- Trends shows an "apply the migrations" notice instead of zeros;
- the Overview shows a "Goals unavailable" notice until `20261016030000` is applied.

On the live project, the first four were applied on 2026-10-16 (see `docs/agent-handoff-2026-10-16.md` §4).

`20261016040000_platform_connectors.sql` and `20261016050000_dripify_dashboard_parity.sql` are additive (new tables, RPCs and metric definitions, four description updates). Until they are applied, the Connections section shows settings with a "sync history unavailable" notice, the Dripify card shows only whether a key is set, Dripify syncs write only the original four counts (they detect the missing history reader, which ships with the new metrics), and platform syncs report `save_failed` for metrics the store does not know yet.
