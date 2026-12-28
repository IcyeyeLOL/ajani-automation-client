import type { MetricDefinition, MetricUnit } from "@/lib/admin/metric-types";
import { storeValue } from "@/lib/admin/report-merge";

/**
 * Reads spreadsheets without AI: day-by-day tables, files that mix platforms
 * (a platform column, or a heading per platform) and "long" files (date,
 * metric, value). Every row's numbers go to that row's own platform, and a
 * number only another platform has is never put on it.
 *
 * What the reader can't settle on its own it hands on instead of guessing:
 * a column that could mean one of a few numbers becomes a question with its
 * cells attached, and a list with one row per call, post or payment becomes a
 * log. The AI agent or the owner answers; code copies or counts the exact
 * numbers. Values come back in the units people type: counts, hours, dollars.
 */
/** doubt: why this day's money may not have arrived. Such a number starts unticked. */
export type TableValue = { metricKey: string; date: string; value: number; evidence: string; doubt?: string };
export type TableNote = { item: string; reason: string };
export type TableCell = { date: string; value: number; evidence: string; doubt?: string };
export type TableQuestion = {
  id: string;
  group: string;
  /** The rows' platform or log, when the file says. */
  source: string | null;
  header: string;
  /** "meaning": a known header with a few possible meanings. "open": a number column the reader doesn't recognise. */
  kind: "meaning" | "open";
  candidates: string[];
  reason: string;
  cells: TableCell[];
  /** Text columns nothing here understands. If the numbers are money, one may say it never arrived, so those days start unticked. */
  unread: string[];
};
export type TableCheck = { ok: boolean; text: string };
export type TableGroup = {
  id: string;
  source: string | null;
  label: string;
  decidedBy: "platform column" | "heading" | "file name" | "columns" | "you" | null;
  rows: number;
  timeZone: string | null;
  from: string | null;
  to: string | null;
  /** Metrics read with certainty, and the column each came from. */
  read: Array<{ metricKey: string; header: string; days: number }>;
  /** Metrics this group's rows leave blank (a blank cell is unknown, never zero). */
  blank: string[];
  checks: TableCheck[];
};
export type LogColumn = { id: string; header: string; numeric: boolean; values: Array<{ value: string; count: number }> | null };
/** A list with one row per call, post, deal or payment. Code counts it once the AI agent says what counts. */
export type TableLog = {
  id: string;
  group: string;
  source: string | null;
  label: string;
  rows: number;
  from: string;
  to: string;
  columns: LogColumn[];
  /** Headers of text columns the AI agent isn't shown the values of. One of them may say a payment never arrived. */
  hidden: string[];
  /** Each row's date and cells by column id, people's details left out. Stays on the server. */
  data: Array<{ date: string; rawDate: string; cells: Record<string, string> }>;
};
export type CountRule = { metricKey: string; columnId: string | null; equals: string[]; amountColumnId: string | null };
export type TableRead = {
  values: TableValue[];
  notUsed: TableNote[];
  /** Headers whose meaning is still open. */
  unresolved: string[];
  questions: TableQuestion[];
  groups: TableGroup[];
  logs: TableLog[];
  /** The file names people or has their contact details: its text never goes to the AI, and those columns never leave the reader. */
  people: boolean;
  note: string;
};
export type ReadOptions = { platform?: string | null };

// ---------------------------------------------------------------------------
// Words.
// ---------------------------------------------------------------------------

/** Platforms whose numbers belong only to their own rows. TikTok is retired but still recognised. */
const PLATFORMS = new Set(["instagram", "youtube", "linkedin", "reddit", "tiktok", "facebook", "x", "threads"]);
/** What a platform column may call each source, after qualifier words are dropped. */
const ROW_LABELS: Record<string, string[]> = {
  instagram: ["instagram", "ig", "insta"],
  youtube: ["youtube", "yt"],
  linkedin: ["linkedin", "li", "linked_in"],
  reddit: ["reddit"],
  tiktok: ["tiktok", "tik_tok"],
  cold_calls: ["cold_calls", "cold_call", "cold_calling", "calls", "phone"],
  dripify: ["dripify"],
  facebook: ["facebook", "fb"],
  x: ["x", "twitter"],
  threads: ["threads"],
};
/** Names in a file name or a heading. Stricter: "x", "li" or "calls" there mean nothing. */
const TITLE_LABELS: Record<string, string[]> = {
  instagram: ["instagram", "ig", "insta"],
  youtube: ["youtube", "yt"],
  linkedin: ["linkedin"],
  reddit: ["reddit"],
  tiktok: ["tiktok"],
  cold_calls: ["cold_calls", "cold_call", "cold_calling"],
  dripify: ["dripify"],
  facebook: ["facebook"],
  x: ["twitter"],
};
const SOURCE_NAMES: Record<string, string> = {
  instagram: "Instagram", youtube: "YouTube", linkedin: "LinkedIn", reddit: "Reddit", tiktok: "TikTok", facebook: "Facebook",
  x: "X", threads: "Threads", cold_calls: "Cold calls", sales: "Sales", revenue: "Revenue", dripify: "Dripify",
};
const UNTRACKED_REASONS: Record<string, string> = {
  dripify: "Dripify numbers come from its nightly sync and Log numbers, not from files",
};
const QUALIFIERS = new Set(["page", "profile", "account", "business", "creator", "company", "personal", "official", "main"]);
const TOTAL_WORDS = new Set(["total", "totals", "all", "combined", "overall", "sum", "grand_total", "all_platforms"]);
const ENTITY_HEADERS = ["platform", "platform_name", "network", "social_network", "social_platform", "social_media"];
/** A platform column when every value names a source. On a table of social numbers only, one is enough. */
const WEAK_ENTITY_HEADERS = ["channel", "source", "app", "site", "medium"];
const TIME_ZONE_HEADER = /(^|_)(time_?zone|timezone|tz)$/;
/** A column saying who or which session a row is, so a log's rows on one day add up. */
const PART_HEADERS = ["caller", "rep", "agent", "setter", "sdr", "closer", "salesperson", "team_member", "member", "session", "shift", "block"];
const PERSONAL_HEADERS = new Set([
  "name", "first_name", "last_name", "full_name", "contact", "contact_name", "lead", "lead_name", "prospect", "prospect_name",
  "client", "client_name", "customer", "customer_name", "company", "company_name", "account_name",
  "email", "e_mail", "email_address", "work_email", "phone", "phone_number", "mobile", "cell",
  "telephone", "linkedin_url", "linkedin_profile", "profile_url", "profile_link", "address", "street_address",
]);
/** Columns that sort rows into kinds. Any other text may name a person or a business, so it is never handed on. */
const CATEGORY_HEADER = /(?:^|_)(?:outcome|disposition|status|result|response|reply|answered|connected|booked|interest|interested|sentiment|stage|type|kind|category|format|source|channel|platform|network|medium|method|currency|plan|package|service|product|subreddit|direction|follow_up|topic|paid|state|collected|cleared|settled|received|showed|showed_up|show|attended|attendance)$/;
/** Values that say whether something happened. They name no one, and hiding them could count unpaid money as cash. */
const PLAIN_ANSWER = /^(?:y|n|yes|no|true|false|x|✓|✔|✗|paid|unpaid|not paid|partial|partly paid|pending|open|closed|won|lost|due|overdue|late|sent|draft|void|voided|cancell?ed|failed|declined|refunded|collected|uncollected|cleared|settled|received|completed?|done|showed|no[- ]show|attended|outstanding|awaiting(?: payment)?|payment pending|pending payment|part paid|processing|processed|in progress|scheduled|invoiced|billed|deposited|succeeded|successful|on hold|disputed|bounced|reversed|owed|owing)$/i;
/** Words for money that hasn't arrived, whatever the column is called. */
const OWED_TEXT = /(?<!\b(?:no|nothing|none|never|not|longer) )\b(?:unpaid|not (?:yet )?(?:been )?(?:paid|received|settled|cleared|collected)|outstanding|awaiting|waiting|pending|chasing|overdue|past due|uncollected|owe[sd]?|owing|refund(?:ed)?|bounced|charge ?back|part(?:ly|ial(?:ly)?)? paid|part(?:ial)? payment|half paid|\d+ ?% paid|missed instal\w*|not (?:in )?yet|none yet|nobody yet|tbc)\b/i;
/** "No" means unpaid only where the heading asks whether the money came: "Paid?", never "Payment plan" or "Refund received". */
const ARRIVED_HEADER = /(?:^|_)(?:paid|paid_yet|paid_in_full|paid_up|payment_made|payment_in|payment_complete|payment_completed|payment_confirmed|received_payment|paid_already|already_paid|paid_so_far|did_they_pay|received|collected|cleared|settled|deposited|money_in)$/;
/** Short headings where "No" can only be about the money. */
const PAYMENT_HEADER = /^(?:payment|invoice|payment_status|invoice_status)$/;
/** The day it was paid: a blank one means it hasn't been. */
const PAID_DATE_HEADER = /^(?:date_paid|paid_date|paid_on|payment_date|date_received|received_on)$/;
const OWED_HEADER = /(?:^|_)(?:unpaid|overdue|outstanding|owed|refunded|bounced)$/;
const REFUND_HEADER = /refund|charge_?back|dispute/;
/** Columns that describe a payment or the job without saying whether the money came. */
const DESCRIPTIVE_HEADER = /(?:^|_)(?:method|type|number|no|plan|ads|issues?|processor|provider|terms|currency|project|service|product|package|category|country|city|closer|rep|setter|agent|platform|source|account|date|via|by|to|on|from)$/;
/** Columns about a payment's state. Anything in them that doesn't clearly say "paid" needs a check. */
const PAYMENT_STATE_HEADER = /(?:^|_)(?:status|state|stage|result|progress|paid|payment|payments|invoice|invoiced|deposit|deposited|money|money_in|bank|charge|charged|collected|cleared|settled|received)(?:_|$)/;
const YES = /^(?:y|yes|true|x|✓|✔️?|✅)$/i;
const NO = /^(?:n|no|false|✗|✘|❌)$/i;
const PAID = /^(?:fully paid|cash collected|(?:paid|collected|deposited|received)\b(?!.*(?:half|\bpart(?:ly|ial\w*)?\b|%|only|deposit|balance|not|except|minus|later|soon|next|bounced|refund|pending|overdue|chasing|chased|dispute|fail|revers)).*)$/i;
/** Values that can say the money arrived. "Done" may also mean the work is. */
const SETTLED = /^(?:cleared|settled|completed?|done|processed|succeeded|successful|confirmed|full|in full|pif|final|ok)$/i;
/** How a payment was made, its reference, date or amount: true of paid and unpaid money alike. */
const PAYMENT_DETAIL = /^(?:stripe|paypal|zelle|venmo|cash ?app|square|wise|payoneer|apple pay|google pay|(?:credit |debit )?card|credit|debit|visa|mastercard|amex|cash|ach|wire|(?:bank|wire) transfer|transfer|bank|che(?:ck|que)|direct debit|[$€£+-]?[\d.,]+|(?:inv(?:oice)?|ref|no|#)?[\s.#-]*\d[\w-]*)$/i;
const NOTE_HEADER = /(?:^|_)(?:notes?|description|details?|memo|comments?|remarks?|id|url|link)$/;
/** A row's own words for a day without work. A table's column names never hold them. */
const DAY_OFF = /^(?:off|day off|paused|holidays?|vacation|travel(?:l?ing)?|sick|break|no work|weekend)$/i;
const LIST_HEADER = /^(?:outcome|disposition|status|result|call_status|call_outcome|call_result)$/;
const EVENT_ID_HEADER = /^(?:call|transaction|payment|order)_id$/;
const AMOUNT_HEADER = /^(?:amount|gross|net|price|paid|payment|amount_paid|payment_amount)$/;
/** Numbers a whole account has for a day. A table with one of these isn't a list of posts. */
const ACCOUNT_NUMBER = /(?:_published|\.new_followers|\.profile_visits|\.profile_link_taps)$/;
/** The first cell of another table's column names, as opposed to a remark such as "Weekend". */
const DATE_HEADING = /^(?:(?:week|month|quarter|year|period)(?:_(?:starting|ending|beginning|of|start|end|commencing))?|posted|published|created|sent|uploaded|(?:post|posted|publish|published|created)_(?:date|on|at)|from|to|start|end|when|time|timestamp|hour)$/;
const WINDOW_HEADERS = [
  "window", "period", "range", "timeframe", "time_period", "date_range",
  "reporting_period", "report_period", "time_range", "period_length", "days_in_period",
  "start_date", "end_date", "date_from", "date_to", "date_start", "date_end", "period_start", "period_end",
];
const CONTENT_IDENTIFIER_HEADER = /^(?:(?:post|media|reel|story|content|video|short)_(?:id|url|link|permalink|title|caption)|permalink)$/;
const METRIC_NAME_HEADERS = ["metric", "metric_name", "measure", "kpi", "field", "stat", "statistic"];
const VALUE_HEADERS = ["value", "count", "amount", "number", "total", "qty"];
const CONTACT_TAPS = ["contact_taps", "contact_button_taps"];
const BLANK = new Set(["", "-", "—", "–", "n/a", "na", "null", "none", "blank"]);
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** A month as a word of its own: "Dec 12", never "declined 12". */
export const MONTH_WORD = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const MONTH_RANGE = new RegExp(`\\b${MONTH_WORD}\\.? \\d{1,2}\\s*(?:to|through|[-–—])\\s*(?:[a-z]+ )?\\d{1,2}\\b`);
/** Words a plain platform heading may have beside the platform's name. */
const HEADING_WORD = new RegExp(`^(?:daily|day|numbers|report|metrics|analytics|insights|stats|statistics|data|performance|table|by|the|my|our|for|of|from|in|on|${MONTH_WORD})$`);
/** Log columns with more distinct text than this are notes or names, not categories. */
const MAX_CATEGORIES = 12;

/** Header names people and exports use, beyond each metric's key and label. */
const EXTRA_ALIASES: Record<string, string[]> = {
  "instagram.reach": ["accounts_reached"],
  "instagram.viewers": ["unique_viewers", "daily_viewers", "daily_unique_viewers"],
  "instagram.interactions": ["content_interactions", "total_interactions"],
  "instagram.profile_link_taps": ["link_taps", "external_link_taps", "website_taps", "link_clicks"],
  "instagram.posts_published": ["posts", "posts_and_reels"],
  "youtube.videos_published": ["videos", "uploads"],
  "youtube.watch_hours": ["watch_time_hours", "watch_time"],
  "linkedin.posts_published": ["posts"],
  "linkedin.impressions": ["post_impressions"],
  "reddit.posts_published": ["posts"],
  "reddit.dms_sent": ["dms"],
  "cold_calls.dials": ["dials", "cold_calls", "calls_made", "cold_calls_made"],
  "cold_calls.positive_replies": ["positive", "positive_replies", "interested"],
  "cold_calls.neutral_replies": ["neutral", "neutral_replies"],
  "cold_calls.negative_replies": ["negative", "negative_replies", "not_interested"],
  "cold_calls.follow_ups": ["follow_ups", "followups", "follow_up", "callbacks", "call_backs"],
  "cold_calls.meetings_booked": ["meetings_booked", "meetings_set", "appointments_set"],
  "sales.deals_won": ["clients_signed", "deals_won", "new_clients", "clients_won"],
  "sales.calls_held": ["sales_calls", "calls_held", "sales_calls_held"],
  "sales.proposals_sent": ["proposals"],
  "sales.content_leads": ["leads_from_content", "content_leads"],
  "revenue.cash_collected": ["cash_collected", "cash", "revenue_collected"],
  "revenue.mrr": ["mrr", "monthly_recurring_revenue"],
};

/**
 * A running total ("last") is only matched by headers that clearly mean the
 * total. YouTube Studio's daily "Subscribers" column is the day's net change,
 * so the bare word never maps to the subscriber total.
 */
const TOTAL_ONLY_ALIASES: Record<string, string[]> = {
  "youtube.subscribers": ["total_subscribers", "subscribers_total", "subscriber_count"],
};

type Meaning = { key: string } | { ask: string[]; reason: string } | { skip: string };
/**
 * What a header means on one platform when it differs from the plain match.
 * LinkedIn names its daily post number "impressions" and its interactions
 * "engagements"; other words are left for the AI agent or the owner.
 */
const PLATFORM_MEANINGS: Record<string, Record<string, Meaning>> = {
  linkedin: {
    impressions: { key: "linkedin.impressions" },
    engagements: { key: "linkedin.engagements" },
    views: { ask: ["linkedin.impressions"], reason: "LinkedIn calls a post's daily views impressions. \"Views\" usually means the same, but some exports use it for video or profile views." },
    post_views: { ask: ["linkedin.impressions"], reason: "LinkedIn calls a post's daily views impressions. \"Views\" usually means the same, but some exports use it for video or profile views." },
    interactions: { ask: ["linkedin.engagements"], reason: "Not LinkedIn's own word. It usually means engagements (reactions, comments, reposts, sends and saves), but some tools add clicks." },
    likes: { ask: ["linkedin.reactions"], reason: "A like is one of LinkedIn's several reactions." },
    total_followers: { ask: ["linkedin.followers"], reason: "Usually the follower total, but some exports use the name for that day's new followers." },
    members_reached: { skip: "LinkedIn's members reached isn't tracked on these charts" },
    unique_views: { skip: "Unique views aren't tracked on these charts" },
    reposts: { skip: "Reposts count inside engagements, not on their own" },
    clicks: { skip: "Clicks aren't tracked on these charts" },
  },
  instagram: {
    impressions: { skip: "Instagram replaced impressions with views in 2025, and they're counted differently" },
    unique_views: { skip: "Instagram Viewers requires the exact count of accounts that viewed content" },
  },
  youtube: {
    subscribers: { skip: "YouTube's daily \"Subscribers\" is that day's net change, not the total" },
  },
};

export function normalizeHeader(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

export function sourceName(source: string | null) {
  return source === null ? "Rows without a platform" : SOURCE_NAMES[source] ?? source.charAt(0).toUpperCase() + source.slice(1);
}

/** Sources a file name or heading names, as whole words. */
function sourcesIn(text: string, labels: Record<string, string[]>) {
  const words = `_${normalizeHeader(text)}_`;
  return Object.entries(labels).filter(([, names]) => names.some((name) => words.includes(`_${name}_`))).map(([source]) => source);
}

type RowLabel = { kind: "source"; source: string } | { kind: "total" } | { kind: "blank" } | { kind: "unknown" };

/** What a platform cell names: "LinkedIn Page" → linkedin, "IG" → instagram, "Total" → a total row. */
function rowLabel(raw: string): RowLabel {
  const name = normalizeHeader(raw);
  if (!name) return { kind: "blank" };
  if (TOTAL_WORDS.has(name)) return { kind: "total" };
  const words = name.split("_").filter((word) => !QUALIFIERS.has(word));
  for (const candidate of new Set([words.join("_"), words.join("")])) {
    for (const [source, labels] of Object.entries(ROW_LABELS)) if (labels.includes(candidate)) return { kind: "source", source };
  }
  return { kind: "unknown" };
}

/** A day's change in a running total ("new_followers", "followers_gained"), never the total itself. */
function isChangeHeader(name: string) {
  return /^(?:(?:linkedin|instagram|youtube)_)?(?:new|net)_/.test(name) || /_(gained|lost|gain|loss|change|growth|delta|added|net)$/.test(name) || name === "follows" || name === "unfollows";
}

export const PERIOD_TOTAL = "A total for a whole period cannot be used as daily activity";

/** Explicit scope markers in a spreadsheet heading or a document citation. */
export function nonDailyReason(text: string) {
  const words = text.toLowerCase().replace(/_/g, " ");
  if (/\b(?:lifetime|all[- ]time|(?:per|individual)[- ](?:post|reel|video|story)|(?:post|reel|video|story) (?:id|url|permalink))\b/.test(words)) {
    return "An individual post or lifetime total cannot be used as daily activity";
  }
  if (/\b(?:weekly|monthly(?! recurring revenue)|quarterly|yearly|(?:last|this|previous) (?:week|month|quarter|year)|[wmqy]td|(?:[2-9]|\d{2,})[- ]?d(?:ays?)?|\d+[- ]?(?:weeks?|months?|years?))\b(?! (?:best|high|low|peak|record)\b)/.test(words)
    || /\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\s*(?:to|through|[-–—])\s*\d{4}[-/]\d{1,2}[-/]\d{1,2}\b/.test(words)
    || /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*(?:to|through|[-–—])\s*\d{1,2}\/\d{1,2}\b/.test(words)
    || MONTH_RANGE.test(words)) {
    return PERIOD_TOTAL;
  }
  return null;
}

/** Rates, percentages and averages: the charts work them out from their parts. */
function isRateHeader(name: string, cells: string[]) {
  return /(^|_)(rate|ratio|percent|percentage|pct|ctr|avg|average|mean|median)(_|$)/.test(name) || cells.some((cell) => cell.trim().endsWith("%"));
}

function aliasesFor(metric: MetricDefinition) {
  const total = TOTAL_ONLY_ALIASES[metric.key];
  if (total) return total;
  const suffix = metric.key.slice(metric.key.indexOf(".") + 1);
  const label = normalizeHeader(metric.label).replace(new RegExp(`^${metric.source}_`), "");
  return [...new Set([suffix, label, ...(EXTRA_ALIASES[metric.key] ?? [])])];
}

type Catalog = {
  /** Prefixed headers ("instagram_reach", "ig_reach") → key. */
  exact: Map<string, string>;
  /** Bare headers ("reach", "followers") → every key they could mean. */
  loose: Map<string, string[]>;
  byKey: Map<string, MetricDefinition>;
  /** Sources with at least one importable number. */
  sources: Set<string>;
};

function buildCatalog(metrics: MetricDefinition[]): Catalog {
  const exact = new Map<string, string>();
  const loose = new Map<string, string[]>();
  for (const metric of metrics) {
    for (const alias of aliasesFor(metric)) {
      exact.set(`${metric.source}_${alias}`, metric.key);
      for (const word of TITLE_LABELS[metric.source] ?? []) exact.set(`${word}_${alias}`, metric.key);
      loose.set(alias, [...new Set([...(loose.get(alias) ?? []), metric.key])]);
    }
  }
  return { exact, loose, byKey: new Map(metrics.map((metric) => [metric.key, metric])), sources: new Set(metrics.map((metric) => metric.source)) };
}

function sourceOf(key: string) {
  return key.slice(0, key.indexOf("."));
}

type Resolved =
  | { kind: "key"; key: string }
  | { kind: "ask"; candidates: string[]; reason: string; open: boolean }
  | { kind: "skip"; reason: string };

/** What one header means on one source's rows. A platform's rows only ever fill that platform's numbers. */
function resolveHeader(name: string, source: string | null, catalog: Catalog): Resolved {
  const known = (keys: string[]) => keys.filter((key) => catalog.byKey.has(key));
  const exactKey = catalog.exact.get(name);
  if (exactKey) {
    const keySource = sourceOf(exactKey);
    if (!PLATFORMS.has(keySource) || source === null || keySource === source) return { kind: "key", key: exactKey };
    return { kind: "skip", reason: `Named for ${sourceName(keySource)}, but these are ${sourceName(source)} rows` };
  }
  const special = source ? PLATFORM_MEANINGS[source]?.[name] : undefined;
  if (special) {
    if ("skip" in special) return { kind: "skip", reason: special.skip };
    if ("key" in special) return catalog.byKey.has(special.key) ? { kind: "key", key: special.key } : { kind: "skip", reason: "Not a number these charts track" };
    const candidates = known(special.ask);
    return candidates.length ? { kind: "ask", candidates, reason: special.reason, open: false } : { kind: "skip", reason: "Not a number these charts track" };
  }
  const candidates = catalog.loose.get(name) ?? [];
  const business = candidates.filter((key) => !PLATFORMS.has(sourceOf(key)));
  if (source !== null) {
    const pool = [...candidates.filter((key) => sourceOf(key) === source), ...business.filter((key) => sourceOf(key) !== source)];
    if (pool.length === 1) return { kind: "key", key: pool[0] };
    if (pool.length > 1) return { kind: "ask", candidates: pool, reason: `"${name}" could mean more than one number for ${sourceName(source)}.`, open: false };
    if (candidates.length) return { kind: "skip", reason: `${sourceName(source)} has no number like this on the charts` };
    return { kind: "skip", reason: "Not a number these charts track" };
  }
  if (business.length === 1 && candidates.length === 1) return { kind: "key", key: business[0] };
  if (candidates.length) return { kind: "ask", candidates, reason: "The file doesn't say which platform these rows are for.", open: false };
  return { kind: "skip", reason: "Not a number these charts track" };
}

// ---------------------------------------------------------------------------
// Cells.
// ---------------------------------------------------------------------------

/** Punctuation inside quoted values and notes is never a field separator. */
function detectDelimiter(lines: string[]) {
  const sample = lines.filter((line) => line.trim()).slice(0, 8).join("\n");
  const counts = new Map([[",", 0], ["\t", 0], [";", 0]]);
  let quoted = false;
  for (const char of sample) {
    if (char === '"') quoted = !quoted;
    if (!quoted && counts.has(char)) counts.set(char, counts.get(char)! + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

/** Rows of cells from CSV, TSV or Markdown table text. */
export function parseTable(text: string, issues?: TableNote[]): string[][] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  if (lines.filter((line) => /^\s*\|.*\|\s*$/.test(line)).length >= 2) {
    return lines.flatMap((line) => {
      if (!/^\s*\|.*\|\s*$/.test(line)) return [[line.trim()]];
      const cells = line.trim().slice(1, -1).split("|").map((cell) => cell.trim());
      return cells.every((cell) => /^:?-{2,}:?$/.test(cell)) ? [] : [cells];
    });
  }
  const delimiter = detectDelimiter(lines);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let quoteClosed = false;
  let malformed = false;
  const source = text.replace(/^﻿/, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === "\"" && source[index + 1] === "\"") { cell += "\""; index += 1; }
      else if (char === "\"") { quoted = false; quoteClosed = true; }
      else cell += char;
    } else if (char === "\"" && cell === "" && !quoteClosed) quoted = true;
    else if (char === delimiter) { row.push(cell.trim()); cell = ""; quoteClosed = false; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell.trim());
      if (malformed) issues?.push({ item: `Row ${rows.length + 1}`, reason: "Unexpected text after a quoted cell" });
      else rows.push(row);
      row = [];
      cell = "";
      quoteClosed = false;
      malformed = false;
    } else if (quoteClosed && char.trim() && (char === "\"" || !/[a-z]/i.test(cell))) malformed = true; // "Launch" day is a note; "1"23 is a broken number.
    else cell += char;
  }
  if (quoted) issues?.push({ item: "End of file", reason: "An unclosed quotation mark makes the last record unreadable" });
  else if (malformed) issues?.push({ item: "End of file", reason: "Unexpected text after a quoted cell" });
  else if (cell !== "" || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

type DateOrder = "mdy" | "dmy" | null;

/** YYYY-MM-DD from ISO dates, month names, or slashed dates whose order the column settles. */
export function parseDate(raw: string, order: DateOrder): string | null {
  const value = raw.trim().toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ")
    // "2026-12-20 Sun", "2026-12-20 (Sunday)", "2026-12-20 23:59 CST", "2026-12-20 11:59 PM", "… 00:00:00+00".
    .replace(/^(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}) \(?(?:mon|tues?|wed|weds|thu|thurs?|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\)?$/, "$1")
    .replace(/^(\d{4}\D\S*(?: \d{1,2}:\d{2}(?::\d{2})?(?: ?[ap]m)?)?) (?:utc|gmt|[ecmp][sd]t)$/, "$1")
    .replace(/^(\d{4}\D\S*) (?:0?[1-9]|1[0-2]):[0-5]\d(?::[0-5]\d)? ?[ap]m$/, "$1")
    .replace(/(:\d{2}[+-]\d{2})$/, "$1:00");
  const pad = (number: number) => String(number).padStart(2, "0");
  const build = (year: number, month: number, day: number) => {
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? `${year}-${pad(month)}-${pad(day)}` : null;
  };
  // Accept a timestamp, never a date range or arbitrary text after the day.
  let match = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?:[t ](?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:z|[+-](?:(?:0\d|1[0-3]):?[0-5]\d|14:?00))?)?$/.exec(value);
  if (match) return build(Number(match[1]), Number(match[3]), Number(match[4]));
  const named = value.replace(/^(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:rs?|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?) /, "");
  const month = (name: string) => MONTHS.findIndex((full) => full === name || full.slice(0, 3) === name || (full === "september" && name === "sept")) + 1;
  match = /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)? (\d{4})$/.exec(named);
  if (match) return build(Number(match[3]), month(match[1]), Number(match[2]));
  match = /^(\d{1,2}) ([a-z]+) (\d{4})$/.exec(named);
  if (match) return build(Number(match[3]), month(match[2]), Number(match[1]));
  match = /^(\d{1,2})([/.])(\d{1,2})\2(\d{4})$/.exec(value);
  if (match && order) return order === "mdy" ? build(Number(match[4]), Number(match[1]), Number(match[3])) : build(Number(match[4]), Number(match[3]), Number(match[1]));
  return null;
}

/** Whether slashed dates in a column are month-first or day-first, when any of them shows it. */
export function dateOrder(cells: string[]): DateOrder {
  let order: DateOrder = null;
  for (const cell of cells) {
    const match = /^(\d{1,2})([/.])(\d{1,2})\2\d{4}$/.exec(cell.trim());
    if (!match) continue;
    const hint = Number(match[1]) > 12 ? "dmy" : Number(match[3]) > 12 ? "mdy" : null;
    if (hint && order && hint !== order) return null;
    if (hint) order = hint;
  }
  return order;
}

/** A number as written in a sheet: "2,219", "$1,250.50", " 73 ". Blank means unknown. */
export function parseNumber(raw: string, unit?: MetricUnit): number | null | "blank" {
  const value = raw.trim().toLowerCase();
  if (BLANK.has(value)) return "blank";
  if (unit && unit !== "currency_cents" && value.startsWith("$")) return null;
  const plain = value.replace(/^\$[ \u00a0\u202f]?/, "");
  // "1.000" is a thousand in much of the world and one elsewhere.
  if (/^[+-]?[1-9]\d{0,2}\.\d{3}$/.test(plain)) return null;
  // Accept consistently grouped thousands. Never concatenate arbitrary whitespace
  // or silently round fractional cents/hours before checking the operands.
  if (!/^[+-]?(?:\d+|\d{1,3}([, \u00a0\u202f])\d{3}(?:\1\d{3})*)(?:\.\d{1,2}0*)?$/.test(plain)) return null;
  const number = Number(plain.replace(/[, \u00a0\u202f]/g, ""));
  return Number.isFinite(number) ? number : null;
}

/** "+3": a change since the day before, never a total. */
function isPlus(raw: string | undefined) {
  return /^\s*\+/.test(raw ?? "");
}

function isBlank(raw: string | undefined) {
  return raw === undefined || BLANK.has(raw.trim().toLowerCase());
}

/** Text that is someone's contact details or a long note: never shown to the AI or in evidence. */
function looksPersonal(raw: string) {
  // One character before @ is enough for detection. Matching a whole local
  // part at every position makes a long note without an address quadratic.
  return /^\s*\+?\d{10,15}\s*$/.test(raw) || /[^\s@]@[^\s@]+\.[a-z]{2,}/i.test(raw) || /linkedin\.com\/in\//i.test(raw) || /(?:\+\d{1,3}[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}\b/.test(raw);
}

function headerRoles(names: string[]) {
  // "Day, Date, Likes": the weekday stands beside the real date.
  const exact = names.indexOf("date");
  return {
    dateIndex: exact >= 0 ? exact : names.findIndex((name) => (name === "day" || name.startsWith("date_")) && !WINDOW_HEADERS.includes(name)),
    windowIndex: names.findIndex((name) => WINDOW_HEADERS.includes(name)),
    metricIndex: names.findIndex((name) => METRIC_NAME_HEADERS.includes(name)),
    valueIndex: names.findIndex((name) => VALUE_HEADERS.includes(name)),
  };
}

function isHeaderRow(row: string[]) {
  const names = row.map(normalizeHeader);
  const roles = headerRoles(names);
  return (roles.dateIndex >= 0 || roles.windowIndex >= 0) && names.filter(Boolean).length >= 2;
}

/** A one-cell row naming exactly one source: a section heading such as "LinkedIn". */
function headingOf(row: string[]) {
  const filled = row.filter((cell) => cell.trim());
  if (filled.length !== 1 || /\d/.test(filled[0])) return null;
  const sources = sourcesIn(filled[0], TITLE_LABELS);
  return sources.length === 1 ? sources[0] : null;
}

/** A heading of a platform's name and report words only: "## Instagram", "LinkedIn daily numbers". */
function plainHeadingOf(row: string[]) {
  const text = row.join(" ").replace(/\d+/g, " ");
  const source = headingOf([text]);
  if (!source) return null;
  const own = new Set(TITLE_LABELS[source].flatMap((label) => label.split("_")));
  return normalizeHeader(text).split("_").every((word) => own.has(word) || QUALIFIERS.has(word) || HEADING_WORD.test(word)) ? source : null;
}

/**
 * Whether a row without a day starts another table. After a blank line only a
 * day (or this table's own total) carries on; anywhere, a row of plain words
 * after the first day is the next table's column names.
 */
function startsAnotherTable(row: string[], dateCell: string, afterBlank: boolean, started: boolean) {
  const filled = row.filter((cell) => !isBlank(cell));
  const numbers = filled.some((cell) => /\d/.test(cell));
  if (/\b(?:total|sum|average|avg)/i.test(dateCell) && (numbers || !afterBlank)) return false;
  return afterBlank || (started && !numbers && filled.length >= 2);
}

/** "Paid (Yes/No)" asks the same as "Paid?". */
const plainQuestion = (name: string) => name.replace(/_(?:yes|y)_(?:or_)?(?:no|n)$/, "");

/** Whether a cell may say this row's money hasn't arrived. Unknown words about a payment count: a check beats a wrong number. */
function mayBeOwed(header: string, raw: string, explicitOnly = false) {
  const name = plainQuestion(header);
  const value = raw.trim();
  if (REFUND_HEADER.test(name)) return false;
  if (OWED_HEADER.test(name) && YES.test(value)) return true;
  if ((ARRIVED_HEADER.test(name) || PAYMENT_HEADER.test(name)) && NO.test(value)) return true;
  if (YES.test(value) || NO.test(value)) return false;
  if (OWED_TEXT.test(value)) return true;
  if (explicitOnly || NOTE_HEADER.test(name) || DESCRIPTIVE_HEADER.test(name) || !PAYMENT_STATE_HEADER.test(name)) return false;
  return !PAID.test(value) && !SETTLED.test(value) && !PAYMENT_DETAIL.test(value) && !parseDate(value, "mdy") && !parseDate(value, "dmy");
}

/** Whether a payment column says "paid" on some rows, so a blank one may mean it wasn't. */
function marksPaid(header: string, cells: string[]) {
  const name = plainQuestion(header);
  if (PAID_DATE_HEADER.test(name)) return cells.some((cell) => !isBlank(cell));
  return /(?:^|_)(?:paid|payment|invoice|deposit|received|collected|cleared|settled|did_they_pay)(?:_|$)/.test(name) && !NOTE_HEADER.test(name) && !DESCRIPTIVE_HEADER.test(name) && !REFUND_HEADER.test(name)
    && cells.some((raw) => { const cell = raw.trim(); return PAID.test(cell) || SETTLED.test(cell) || ((ARRIVED_HEADER.test(name) || PAYMENT_HEADER.test(name)) && YES.test(cell)); });
}

/** A header row names people (a name, email or phone column), or a cell holds contact details. */
function hasPersonalData(rows: string[][]) {
  return rows.some((row, index) => (index === 0 || isHeaderRow(row)) && row.some((cell) => PERSONAL_HEADERS.has(normalizeHeader(cell))))
    || rows.some((row) => row.some(looksPersonal));
}

// ---------------------------------------------------------------------------
// Reading.
// ---------------------------------------------------------------------------

type RowRecord = { date: string; rawDate: string; part: string | null; partIsTotal: boolean; timeZone: string | null; cells: Map<string, string>; owedBy: string | null };
type ColumnSpec = { key: string; header: string; name: string };
type GroupBuilder = TableGroup & { dates: Set<string>; zones: Set<string> };

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * Finds every daily table (a header row with a date column), every long table
 * (date, metric, value) and every totals table, and reads them. Returns null
 * when the text has no table and names no one, so the AI agent reads it.
 */
export function readDailyTable(text: string, fileName: string, metrics: MetricDefinition[], options: ReadOptions = {}): TableRead | null {
  const notUsed: TableNote[] = [];
  const lines = parseTable(text, notUsed).map((row, index) => ({ row, number: index + 1 })).filter(({ row }) => row.some((cell) => cell.trim()));
  const rows = lines.map(({ row }) => row);
  const catalog = buildCatalog(metrics);
  const people = hasPersonalData(rows);
  const fileSources = sourcesIn(fileName, TITLE_LABELS);
  const fileSource = fileSources.length === 1 ? fileSources[0] : null;
  const hint = options.platform && Object.hasOwn(SOURCE_NAMES, options.platform) ? options.platform : null;
  const values: TableValue[] = [];
  const questions: TableQuestion[] = [];
  const logs: TableLog[] = [];
  const groups = new Map<string, GroupBuilder>();
  let tables = 0;
  let totalsTables = 0;
  let previousEnd = 0;

  const groupFor = (source: string | null, decidedBy: TableGroup["decidedBy"]): GroupBuilder => {
    // A platform inferred from one table's columns cannot identify later tables.
    const id = source ?? "unnamed";
    const groupKey = source ?? `unnamed-${tables}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = { id, source, label: sourceName(source), decidedBy, rows: 0, timeZone: null, from: null, to: null, read: [], blank: [], checks: [], dates: new Set(), zones: new Set() };
      groups.set(groupKey, group);
    }
    return group;
  };

  for (let start = 0; start < rows.length; start += 1) {
    if (!isHeaderRow(rows[start])) continue;
    const header = rows[start];
    const names = header.map(normalizeHeader);
    const roles = headerRoles(names);
    const labelIndex = names.findIndex((name) => ENTITY_HEADERS.includes(name) || WEAK_ENTITY_HEADERS.includes(name));
    let end = start + 1;
    let started = false;
    // Words between two days ("Weekend, off, off") are a remark when the days after them carry on in the same columns.
    // The whole column settles whether 01/12 is January or December; one cell can't.
    let nextHeader = start + 1;
    while (nextHeader < rows.length && !isHeaderRow(rows[nextHeader])) nextHeader += 1;
    const written = roles.dateIndex < 0 ? null : dateOrder(rows.slice(start + 1, nextHeader).map((row) => row[roles.dateIndex] ?? ""));
    const dayOf = (cell: string) => written === "dmy" ? parseDate(cell, "dmy") ?? parseDate(cell, "mdy") : parseDate(cell, "mdy") ?? parseDate(cell, "dmy");
    const seenDays: string[] = [];
    const numberColumns = new Set<number>();
    let remarksEnd = -1;
    const isRemark = (at: number) => {
      if (at < remarksEnd) return true;
      let next = at;
      for (; next < rows.length; next += 1) {
        if (lines[next].number > lines[next - 1].number + 1 && next > at) return false;
        const row = rows[next];
        if (dayOf(row[roles.dateIndex] ?? "")) {
          // A closed or blank day settles nothing; the next day with numbers does.
          if ([...numberColumns].some((index) => typeof parseNumber(row[index] ?? "") === "number")) break;
          continue;
        }
        if (headingOf(row) || isHeaderRow(row) || DATE_HEADING.test(normalizeHeader(row[roles.dateIndex] ?? ""))) return false;
        if (!row.some((cell) => DAY_OFF.test(cell.trim())) && row.some((cell) => { const name = normalizeHeader(cell); return Boolean(name) && (catalog.loose.has(name) || catalog.exact.has(name) || names.includes(name)); })) return false;
      }
      if (next < rows.length) {
        const row = rows[next];
        const day = dayOf(row[roles.dateIndex] ?? "")!;
        const last = seenDays[seenDays.length - 1];
        const rising = seenDays.every((seen, index) => index === 0 || seen >= seenDays[index - 1]);
        const falling = seenDays.every((seen, index) => index === 0 || seen <= seenDays[index - 1]);
        if (day === last) { if (new Set(seenDays).size === seenDays.length) return false; }
        // Days already out of order have no direction to keep, but a day seen before is another table's.
        else if (rising !== falling ? (rising ? day < last : day > last) : !rising && seenDays.includes(day)) return false;
      }
      remarksEnd = next;
      return true;
    };
    while (end < rows.length && !headingOf(rows[end])) {
      const row = rows[end];
      const dateCell = row[roles.dateIndex] ?? "";
      const dated = Boolean(parseDate(dateCell, "mdy") ?? parseDate(dateCell, "dmy"));
      if (!dated) {
        // "Day" can be a period cell beside an actual date, not a repeated header.
        if (isHeaderRow(row)) break;
        const afterBlank = lines[end].number > lines[end - 1].number + 1;
        if ((afterBlank || rowLabel(row[labelIndex] ?? "").kind !== "source") && startsAnotherTable(row, dateCell, afterBlank, started) && (afterBlank || !isRemark(end))) break;
      } else {
        seenDays.push(dayOf(dateCell)!);
        row.forEach((cell, index) => { if (index !== roles.dateIndex && typeof parseNumber(cell) === "number") numberColumns.add(index); });
      }
      started ||= dated;
      end += 1;
    }
    const body = rows.slice(start + 1, end).filter((row, index) => {
      // A trailing comma adds an empty cell; a real extra one has shifted the numbers.
      const extra = row.slice(header.length);
      if (extra.every((cell) => !cell.trim())) return true;
      // A remark typed past the last column is harmless unless a number such as 1,250 was split.
      if (!/\d/.test(extra.join("")) && !row.some((cell, at) => /^\$?\d{1,3}$/.test(cell) && /^\d{3}(?:\.\d+)?$/.test(row[at + 1] ?? ""))) return true;
      notUsed.push({ item: `Row ${lines[start + 1 + index].number}`, reason: "More cells than headings. Put quotes around numbers or notes containing commas." });
      return false;
    });
    if (end < rows.length && !headingOf(rows[end]) && !isHeaderRow(rows[end])) {
      notUsed.push({ item: `From row ${lines[end].number}, "${rows[end].find((cell) => cell.trim())!.trim().slice(0, 40)}"`, reason: "Another table or section without a daily date column, so this part wasn't read" });
    }
    const titleRows = rows.slice(Math.max(previousEnd, start - 3), start);
    // The nearest heading that is only a platform's name wins. Any other line counts when it is
    // close by, and never against the file name: "LinkedIn is not connected" isn't a heading.
    const near = titleRows.filter((_, index) => lines[start - titleRows.length + index].number >= lines[start].number - 3);
    const titleSources = [...new Set(near.flatMap((row) => sourcesIn(row.join(" "), TITLE_LABELS)))];
    // A list of platforms above one table picks none of them.
    const plainSources = new Set(titleRows.map(plainHeadingOf).filter((source) => source !== null));
    const only = plainSources.size === 1 ? [...plainSources][0] : null;
    // "LinkedIn (Ajani Automation)" under "Instagram" is a second name on the list. A full sentence is only a remark.
    const contested = only !== null && titleRows.some((row) => {
      const text = row.join(" ").trim();
      const named = sourcesIn(text, TITLE_LABELS);
      return named.length > 0 && !named.includes(only) && (!/[.!?]$/.test(text) || /\b(?:inc|ltd|co|corp|llc)\.$/i.test(text));
    });
    const plain = contested ? null : only;
    const heading = plain ?? (titleSources.length === 1 ? titleSources[0] : null);
    const disputed = !plain && heading !== null && fileSource !== null && heading !== fileSource;
    previousEnd = end;
    start = end - 1;

    if (roles.dateIndex < 0) {
      totalsTables += 1;
      for (const row of body) {
        const window = row[roles.windowIndex]?.trim();
        if (window) notUsed.push({ item: `Totals for ${window}`, reason: "A total for a whole period; it can't be split into days" });
      }
      continue;
    }
    tables += 1;

    // Column roles: labels never count as numbers, people's details are never read.
    const long = roles.metricIndex >= 0 && roles.valueIndex >= 0;
    const hasNumbers = names.map((_, index) => body.some((row) => /^[+-]?\$?[\d.,]*\d$/.test((row[index] ?? "").trim())));
    const numbers = long ? body.map((row) => normalizeHeader(row[roles.metricIndex] ?? "")) : names.filter((_, index) => hasNumbers[index]);
    const numberSources = new Set(numbers.flatMap((name) => catalog.loose.get(name) ?? catalog.exact.get(name) ?? []).map(sourceOf));
    /** Only social numbers here: no sales, revenue or calls. */
    const social = numberSources.size > 0 && [...numberSources].every((source) => PLATFORMS.has(source));
    const named = names.some((name) => PERSONAL_HEADERS.has(name) && !(social && name === "account_name"));
    const eventId = names.some((name) => EVENT_ID_HEADER.test(name));
    const businessKeys = long ? [] : numbers.flatMap((name) => catalog.exact.get(name) ?? catalog.loose.get(name) ?? [])
      .filter((key) => !PLATFORMS.has(sourceOf(key)) && catalog.byKey.get(key)?.aggregation === "sum");
    const statuses = new Set(names.flatMap((name, index) => LIST_HEADER.test(name) ? body.map((row) => normalizeHeader(row[index] ?? "")).filter(Boolean) : []));
    /** Each row already holds a day's sales, calls or cash. Cash beside several statuses may include unpaid rows. */
    const dayTotals = businessKeys.some((key) => sourceOf(key) !== "revenue") || (businessKeys.length > 0 && statuses.size <= 1);
    /** Rows are calls or payments, so a "source" says where the lead came from, not which platform's numbers these are. */
    const leads = !long && !dayTotals && ![...numberSources].some((source) => PLATFORMS.has(source))
      && (named || eventId || names.some((name) => LIST_HEADER.test(name)) || names.some((name, index) => hasNumbers[index] && AMOUNT_HEADER.test(name)));
    const entityIndex = (() => {
      const strong = names.findIndex((name) => ENTITY_HEADERS.includes(name));
      if (strong >= 0) return strong;
      // "Source: LinkedIn" beside a payment or a call says where the lead came from. Unless every
      // value names a source, reading it as a platform would keep only part of the day.
      if (leads) return -1;
      return names.findIndex((name, index) => {
        if (!WEAK_ENTITY_HEADERS.includes(name)) return false;
        const cells = body.map((row) => rowLabel(row[index] ?? ""));
        const labels = cells.map((label) => label.kind);
        // "Source: Instagram / Manual" on one platform's own sheet says how each day was typed in.
        const own = heading ?? fileSource;
        if (name === "source" && labels.includes("unknown") && own && cells.every((label) => label.kind !== "source" || label.source === own)
          && new Set(body.map((row) => row[roles.dateIndex])).size === body.length) return false;
        return labels.includes("source") && (social || !labels.includes("unknown"));
      });
    })();
    const zoneIndex = names.findIndex((name) => TIME_ZONE_HEADER.test(name));
    const partIndex = names.findIndex((name) => PART_HEADERS.includes(name));
    const contentColumns = names.flatMap((name, index) => CONTENT_IDENTIFIER_HEADER.test(name) ? [index] : []);
    /** A daily sheet that notes the day's post: followers or posts published belong to the account, not to that post. */
    const accountSheet = !long && numbers.some((name) => [catalog.exact.get(name) ?? catalog.loose.get(name) ?? []].flat()
      .some((key) => PLATFORMS.has(sourceOf(key)) && (catalog.byKey.get(key)?.aggregation === "last" || ACCOUNT_NUMBER.test(key))));
    const contentIdentifiers = accountSheet ? [] : contentColumns;
    const periodIndexes = names.flatMap((name, index) => WINDOW_HEADERS.includes(name) ? [index] : []);
    // Personal fields are stripped before row comparisons. Distinct calls or
    // transactions may then look identical even when every event should count.
    // The account's own name on a sheet of social numbers says nothing about people.
    const itemised = !dayTotals && (eventId || (named && names.some((name) => /^(?:outcome|disposition|status)$/.test(name))));
    const ignored = new Set([roles.dateIndex, ...periodIndexes, entityIndex, zoneIndex, partIndex, ...contentColumns].filter((index) => index >= 0));
    /** Columns whose words may say whether a row's money arrived. */
    const textColumns = names.flatMap((name, index) => !name || name === "day" || PERSONAL_HEADERS.has(name) || contentColumns.includes(index) || periodIndexes.includes(index)
      || [roles.dateIndex, entityIndex, zoneIndex, partIndex, ...(long ? [roles.metricIndex, roles.valueIndex] : [])].includes(index) ? [] : [index]);
    /** Payment columns that say "paid" on some rows: a blank there may mean it wasn't. */
    const answered = new Set(textColumns.filter((index) => marksPaid(names[index], body.map((row) => row[index] ?? ""))));
    /** The heading that may say this row's money hasn't arrived. */
    const owedBy = (row: string[]) => {
      const index = textColumns.find((at) => isBlank(row[at]) ? answered.has(at) : mayBeOwed(names[at], row[at]));
      return index === undefined ? null : header[index].trim();
    };
    /** Text the AI agent never sees. Notes count only when they mention money still owed. */
    const unseen = long ? [] : textColumns.flatMap((index) => {
      const cells = body.map((row) => (row[index] ?? "").trim()).filter((raw) => !isBlank(raw));
      const described = NOTE_HEADER.test(names[index]) || DESCRIPTIVE_HEADER.test(plainQuestion(names[index]));
      if (described ? !cells.some((raw) => OWED_TEXT.test(raw)) : cells.every((raw) => !/[a-z]/i.test(raw) || YES.test(raw) || NO.test(raw) || PAID.test(raw) || SETTLED.test(raw) || PAYMENT_DETAIL.test(raw))) return [];
      const unclear = !described && cells.some((raw) => /[a-z]/i.test(raw) && ![YES, NO, PAID, SETTLED, PAYMENT_DETAIL].some((known) => known.test(raw)) && !mayBeOwed(names[index], raw));
      return [{ key: `${tables}:c${index}`, header: header[index].trim(), unclear }];
    });
    names.forEach((name, index) => {
      if (!name || name === "day" || PERSONAL_HEADERS.has(name) || /(^|_)(id|url|link|notes?)$/.test(name) || body.some((row) => looksPersonal(row[index] ?? ""))) ignored.add(index);
      if (ignored.has(index)) return;
      const reason = nonDailyReason(header[index]);
      if (reason) {
        ignored.add(index);
        notUsed.push({ item: `Column "${header[index]}"`, reason });
      }
    });
    const columns: ColumnSpec[] = long ? [] : names.flatMap((name, index) => ignored.has(index) ? [] : [{ key: `${tables}:c${index}`, header: header[index], name }]);
    const order = dateOrder(body.map((row) => row[roles.dateIndex] ?? ""));
    /** A row's numbers by column, or its one number by metric name in a long table. */
    const cellsOf = (row: string[]): Array<[string, string]> => {
      if (!long) return columns.map((column) => [column.key, row[Number(column.key.slice(column.key.indexOf(":c") + 2))] ?? ""]);
      const metricName = normalizeHeader(row[roles.metricIndex] ?? "");
      return metricName ? [[`${tables}:m:${metricName}`, row[roles.valueIndex] ?? ""]] : [];
    };

    // Sales, revenue and calls are one total a day. A table that gives them per platform holds only
    // parts of it, so a column with several rows on one day can't fill them.
    const split = new Map<string, Split>();
    if (entityIndex >= 0) {
      const weak = WEAK_ENTITY_HEADERS.includes(names[entityIndex]);
      const seen = new Map<string, { cell: string; label: string }>();
      for (const row of body) {
        const date = parseDate(row[roles.dateIndex] ?? "", order);
        const named = rowLabel(row[entityIndex] ?? "");
        const label = named.kind === "source" ? named.source : named.kind === "unknown" ? normalizeHeader(row[entityIndex]) : named.kind;
        if (!date) continue;
        for (const [key, cell] of cellsOf(row)) {
          if (isBlank(cell)) continue;
          const earlier = seen.get(`${key}|${date}`);
          if (earlier === undefined) { seen.set(`${key}|${date}`, { cell: cell.trim(), label }); continue; }
          // Several rows of one platform (one per closer, say) still make the whole day.
          if (earlier.label === label || (earlier.cell === cell.trim() && parseNumber(cell) === 0)) continue;
          const entry = split.get(key) ?? { repeated: true, weak, dates: new Set<string>() };
          entry.repeated &&= earlier.cell === cell.trim();
          entry.dates.add(date);
          split.set(key, entry);
        }
      }
    }

    // Rows by group: the row's platform cell first, then a heading, the file name, or the owner's answer.
    const blockGroups = new Map<string, { group: GroupBuilder; records: RowRecord[] }>();
    const leftOut = new Map<string, { item: string; reason: string; rows: number }>();
    const skipRows = (item: string, reason: string) => {
      const entry = leftOut.get(item) ?? { item, reason, rows: 0 };
      entry.rows += 1;
      leftOut.set(item, entry);
    };
    for (const row of body) {
      const rawDate = row[roles.dateIndex] ?? "";
      const date = parseDate(rawDate, order);
      if (!date) {
        if (/total|sum|average|avg/i.test(rawDate)) notUsed.push({ item: `Row "${rawDate}"`, reason: "A total or average row, not a day" });
        else if (rawDate.trim()) notUsed.push({ item: `Row "${rawDate}"`, reason: "The date could not be read" });
        continue;
      }
      let source: string | null = null;
      let decidedBy: TableGroup["decidedBy"] = null;
      if (entityIndex >= 0) {
        const label = rowLabel(row[entityIndex] ?? "");
        if (label.kind === "total") { skipRows(`Rows for "${row[entityIndex].trim()}"`, "A total of the other rows, not a platform"); continue; }
        if (label.kind === "unknown") { skipRows(`Rows for "${row[entityIndex].trim()}"`, "Not a platform or log these charts track"); continue; }
        if (label.kind === "source") { source = label.source; decidedBy = "platform column"; }
      }
      if (!source) {
        source = disputed ? hint : heading ?? fileSource ?? hint;
        decidedBy = disputed ? hint ? "you" : null : heading ? "heading" : fileSource ? "file name" : hint ? "you" : null;
      }
      if (source && !catalog.sources.has(source)) {
        skipRows(`${sourceName(source)} rows`, UNTRACKED_REASONS[source] ?? `${sourceName(source)} isn't tracked on these charts`);
        continue;
      }
      // Reject the whole row before it can become an answer or part of a log.
      // A publication date or a report end date doesn't make its totals daily.
      const period = periodIndexes.some((index) => {
        const window = row[index]?.trim();
        if (window === "1" && names[index] === "days_in_period") return false;
        return window && !isBlank(window) && !["day", "daily", "1_day", "1d", "24h", "24_h", "24_hours", "24_hour"].includes(normalizeHeader(window))
          && parseDate(window, order) !== date;
      });
      if (period || contentIdentifiers.some((index) => !isBlank(row[index]))) {
        notUsed.push({ item: `${sourceName(source)} row on ${date}`, reason: period
          ? "A period total cannot be used as daily activity"
          : "An individual post cannot be used as the account's daily activity" });
        continue;
      }
      const metric = long ? row[roles.metricIndex] ?? "" : "";
      const reason = nonDailyReason(metric);
      if (reason) { skipRows(`Metric "${metric}"`, reason); continue; }
      const cells = new Map(cellsOf(row));
      const part = partIndex >= 0 ? row[partIndex]?.trim() || null : null;
      const record: RowRecord = {
        date, rawDate: rawDate.trim(), part, partIsTotal: part !== null && TOTAL_WORDS.has(normalizeHeader(part)),
        timeZone: zoneIndex >= 0 ? row[zoneIndex]?.trim() || null : null, cells, owedBy: owedBy(row),
      };
      const id = source ?? "unnamed";
      const entry = blockGroups.get(id) ?? { group: groupFor(source, decidedBy), records: [] };
      entry.records.push(record);
      blockGroups.set(id, entry);
    }
    for (const entry of leftOut.values()) notUsed.push({ item: `${entry.item} (${plural(entry.rows, "row")})`, reason: entry.reason });

    const longColumns = (records: RowRecord[]): ColumnSpec[] => {
      const seen = new Map<string, ColumnSpec>();
      for (const record of records) {
        for (const key of record.cells.keys()) {
          if (seen.has(key)) continue;
          const name = key.slice(key.indexOf(":m:") + 3);
          const raw = body.find((row) => `${tables}:m:${normalizeHeader(row[roles.metricIndex] ?? "")}` === key)?.[roles.metricIndex] ?? name;
          seen.set(key, { key, header: raw.trim(), name });
        }
      }
      return [...seen.values()];
    };

    for (const { group, records } of blockGroups.values()) {
      readGroup({
        group, records, columns: long ? longColumns(records) : columns, long, itemised, named: named || eventId, unseen, split, partIndex, catalog, values, notUsed, questions, logs,
        multiGroup: blockGroups.size > 1 || groups.size > 1, tableIndex: tables,
      });
    }
  }

  if (!tables && !totalsTables) {
    if (!people) return null;
    return {
      values: [], notUsed: [], unresolved: [], questions: [], groups: [], logs: [], people,
      note: "This looks like a list of people (names or contact details), not daily totals, so nothing was read and it wasn't sent to the AI.",
    };
  }

  const finished: TableGroup[] = [...groups.values()].map(({ dates, zones, ...group }) => {
    const sorted = [...dates].sort();
    return { ...group, from: sorted[0] ?? null, to: sorted[sorted.length - 1] ?? null, timeZone: zones.size === 1 ? [...zones][0] : zones.size > 1 ? [...zones].join(", ") : null };
  });
  const unresolved = [...new Set(questions.map((question) => question.header))];
  // Day by day, each day in column order (the sort is stable).
  values.sort((a, b) => a.date.localeCompare(b.date));
  return { values, notUsed: notUsed.slice(0, 60), unresolved, questions, groups: finished, logs, people, note: readNote(values, finished, questions, logs, totalsTables, tables) };
}

/** Days on which several platforms' rows each have a number. Under a weak heading ("source") only those days are left out. */
type Split = { repeated: boolean; weak: boolean; dates: Set<string> };

type GroupContext = {
  group: GroupBuilder;
  records: RowRecord[];
  columns: ColumnSpec[];
  long: boolean;
  /** One row per call, payment or person, even when no day repeats. */
  itemised: boolean;
  /** Rows name people, so equal numbers on one day are different events. */
  named: boolean;
  /** Text columns by key, for telling the AI agent which of them it wasn't shown. */
  unseen: Array<{ key: string; header: string; /** Some of it is neither understood nor caught as money still owed. */ unclear: boolean }>;
  /** Columns with several rows on one day in a table split by platform. */
  split: ReadonlyMap<string, Split>;
  partIndex: number;
  catalog: Catalog;
  values: TableValue[];
  notUsed: TableNote[];
  questions: TableQuestion[];
  logs: TableLog[];
  multiGroup: boolean;
  tableIndex: number;
};

/** Reads one platform's (or log's) rows from one table. */
function readGroup(context: GroupContext) {
  const { group, records, columns, long, partIndex, catalog, values, notUsed, questions, logs, multiGroup } = context;
  const tag = (item: string) => multiGroup ? `${item} (${group.label})` : item;
  group.rows += records.length;
  for (const record of records) {
    group.dates.add(record.date);
    if (record.timeZone) group.zones.add(record.timeZone);
  }

  // A day listed twice without a column saying who each row is: the rows are posts, calls or payments,
  // or the table mixes sources. Identical rows collapse; anything else is never read as daily numbers.
  if (!long && partIndex < 0) {
    const byDate = Map.groupBy(records, (record) => record.date);
    const signature = (record: RowRecord) => JSON.stringify(columns.map((column) => record.cells.get(column.key)?.trim() ?? ""));
    const events = context.itemised || (context.named && byDate.size < records.length);
    if (events || [...byDate.values()].some((list) => list.length > 1 && new Set(list.map(signature)).size > 1)) {
      const log = buildLog(context, records);
      if (log) logs.push(log);
      notUsed.push({
        item: tag(`${plural(records.length, "row")} over ${plural(byDate.size, "day")}`),
        reason: events
          ? "These are individual calls or payments that need counting"
          : group.source === null
            ? "Some days appear more than once and nothing says which platform each row is for, so these rows weren't read as daily numbers"
            : "Some days appear more than once (one row per call, post or payment, not per day), so they weren't read as daily numbers",
      });
      return;
    }
    // Copies of a day agree on its numbers; a warning on any of them stays.
    context.records = [...byDate.values()].map((list) => ({ ...list[0], owedBy: list.find((record) => record.owedBy)?.owedBy ?? null }));
  }
  const rows = context.records;

  // Nothing in the file names these rows' platform: columns only one platform has decide it,
  // but only for a single series (one row per day).
  if (group.source === null) {
    const platforms = new Set<string>();
    const deciding: string[] = [];
    for (const column of columns) {
      if (isChangeHeader(column.name)) continue;
      // A digit is enough: four-decimal watch time can't be stored but still says YouTube.
      if (!rows.some((record) => /\d/.test(record.cells.get(column.key) ?? ""))) continue;
      // YouTube Studio's table has impressions too, beside views and subscribers.
      if (column.name === "impressions" && columns.some((other) => other.name === "views" || other.name === "subscribers")) continue;
      const candidates = catalog.loose.get(column.name) ?? [];
      const sources = new Set(candidates.map(sourceOf));
      if (candidates.length && sources.size === 1 && PLATFORMS.has([...sources][0])) {
        platforms.add([...sources][0]);
        deciding.push(column.header);
      }
    }
    if (platforms.size === 1 && !long) {
      const source = [...platforms][0];
      group.source = source;
      group.label = sourceName(source);
      group.decidedBy = "columns";
      group.checks.push({ ok: true, text: `Read as ${sourceName(source)}: ${listWords(deciding.slice(0, 3).map((header) => `"${header}"`))} ${deciding.length === 1 ? "is a number" : "are numbers"} only ${sourceName(source)} has on these charts. If that's wrong, untick these rows.` });
    }
  }
  const source = group.source;

  type Day = { value: number; evidence: string; doubt?: string };
  const evidenceFor = (record: RowRecord, header: string) => long
    ? `${group.decidedBy === "platform column" ? `${group.label} row` : "Row"} ${record.rawDate}, "${header}"`
    : `${group.decidedBy === "platform column" ? `${group.label} row` : "Row"} ${record.rawDate}, column "${header}"`;
  /** The day's doubt when one of its rows has money on it that may not have arrived. */
  const owedDoubt = (column: ColumnSpec, list: RowRecord[]) => {
    const row = list.find((record) => record.owedBy && Number(parseNumber(record.cells.get(column.key) ?? "")) > 0);
    return row ? { doubt: `"${row.owedBy!.slice(0, 60)}" may say this money hasn't arrived. Tick it only if it was paid.` } : {};
  };
  const withDoubts = (column: ColumnSpec, days: Map<string, Day>) => {
    const byDate = Map.groupBy(rows, (record) => record.date);
    for (const [date, day] of days) days.set(date, { ...day, ...owedDoubt(column, byDate.get(date) ?? []) });
    return days;
  };
  /** One number per day from a column's cells; rows that disagree on a day leave it out. */
  const daily = (column: ColumnSpec, summable: boolean, unit?: MetricUnit, runningTotal = false) => {
    const byDate = new Map<string, RowRecord[]>();
    for (const record of rows) {
      const raw = record.cells.get(column.key);
      if (isBlank(raw) && !(summable && raw !== undefined && record.part && !record.partIsTotal)) continue;
      const list = byDate.get(record.date) ?? [];
      list.push(record);
      byDate.set(record.date, list);
    }
    const days = new Map<string, Day>();
    const conflicts: string[] = [];
    const notNumbers: Array<{ date: string; raw: string }> = [];
    const checks: TableCheck[] = [];
    for (const [date, list] of byDate) {
      const numbers = list.map((record) => ({ record, value: runningTotal && isPlus(record.cells.get(column.key)) ? null : parseNumber(record.cells.get(column.key) ?? "", unit) }));
      const bad = numbers.find((item) => item.value === null);
      if (bad) { notNumbers.push({ date, raw: bad.record.cells.get(column.key) ?? "" }); continue; }
      const items = numbers.filter((item): item is { record: RowRecord; value: number } => typeof item.value === "number");
      if (items.length < numbers.length) {
        if (items.length) checks.push({ ok: false, text: `${date} has a blank "${column.header}" value. The partial sum was left out.` });
        continue;
      }
      if (summable && items.some((item) => item.record.part !== null)) {
        const parts = items.filter((item) => !item.record.partIsTotal);
        const totals = items.filter((item) => item.record.partIsTotal);
        if (unit && parts.some((item) => storeValue(unit, item.value) === null)) {
          checks.push({ ok: false, text: `${date} has an invalid "${column.header}" value. The sum was left out.` });
          continue;
        }
        const sum = parts.reduce((total, item) => total + item.value, 0);
        if (parts.length) {
          days.set(date, { value: Math.round(sum * 100) / 100, evidence: `${plural(parts.length, "row")} for ${list[0].rawDate} added up, column "${column.header}"` });
          for (const total of totals) {
            if (Math.abs(total.value - sum) > 1e-9) checks.push({ ok: false, text: `${list[0].rawDate}: the "${total.record.part}" row says ${total.value} for "${column.header}", but the rows add up to ${sum}. The rows were used.` });
          }
        } else if (totals.length === 1) {
          days.set(date, { value: totals[0].value, evidence: evidenceFor(totals[0].record, column.header) });
        }
        continue;
      }
      const distinct = new Set(items.map((item) => item.value));
      if (distinct.size === 1) days.set(date, { value: items[0].value, evidence: evidenceFor(items[0].record, column.header) });
      else conflicts.push(date);
    }
    return { days, conflicts, notNumbers, checks };
  };
  /** Days a column gives two different numbers for: one day is left out; two or more and the column isn't used at all. */
  const settle = (column: ColumnSpec, label: string, result: ReturnType<typeof daily>) => {
    for (const item of result.notNumbers) notUsed.push({ item: tag(`${label} on ${item.date}`), reason: `"${item.raw}" is invalid for this column` });
    group.checks.push(...result.checks);
    if (result.conflicts.length >= 2) {
      notUsed.push({ item: tag(`Column "${column.header}"`), reason: `It gives two different numbers for the same day on ${result.conflicts.length} days, so none of it was used` });
      return null;
    }
    for (const date of result.conflicts) notUsed.push({ item: tag(`${label} on ${date}`), reason: "Two different numbers for this day" });
    return result.days;
  };

  /** Whether these rows can fill a number: never a day's sales, revenue or calls that the table splits by platform. */
  const fills = (column: ColumnSpec, key: string, wholeColumn = true) => {
    const definition = catalog.byKey.get(key)!;
    const parts = context.split.get(column.key);
    return !parts || (parts.weak && !wholeColumn) || PLATFORMS.has(definition.source) || definition.source === source || (definition.aggregation === "last" && parts.repeated);
  };
  const SPLIT_REASON = "Split between platforms. These charts need one total for the day";
  const resolved = columns.map((column) => ({ column, meaning: resolveHeader(column.name, source, catalog) }));
  const read = new Map<string, Map<string, Day>>();
  const conflicts = new Map<string, Set<string>>();
  const contactColumn = columns.find((column) => CONTACT_TAPS.includes(column.name));
  // A contact column with no value at all is the same as no column.
  const contact = contactColumn && rows.some((record) => !isBlank(record.cells.get(contactColumn.key))) ? contactColumn : undefined;
  for (const { column, meaning } of resolved) {
    if (column === contactColumn) continue;
    const cells = rows.map((record) => record.cells.get(column.key) ?? "").filter((raw) => !isBlank(raw));
    const numeric = cells.some((raw) => typeof parseNumber(raw) === "number");
    // A signed series is net change. Keeping only the positive dates would inflate gains.
    if (isChangeHeader(column.name) && column.name.includes("followers") && cells.some((raw) => /^[-−(]/.test(raw))) {
      notUsed.push({ item: tag(`Column "${column.header}"`), reason: "Signed changes can check a running total but cannot count new followers" });
      continue;
    }
    if (meaning.kind === "key") {
      const definition = catalog.byKey.get(meaning.key)!;
      if (!cells.length) { if (!group.blank.includes(meaning.key)) group.blank.push(meaning.key); continue; }
      if (!fills(column, meaning.key, false)) { notUsed.push({ item: tag(`Column "${column.header}"`), reason: SPLIT_REASON }); continue; }
      if (definition.aggregation === "last" && isChangeHeader(column.name)) {
        notUsed.push({ item: tag(`Column "${column.header}"`), reason: "A day's change, not the running total" });
        continue;
      }
      const summable = partIndex >= 0 && definition.aggregation === "sum" && !PLATFORMS.has(definition.source);
      const days = settle(column, definition.label, daily(column, summable, definition.unit, definition.aggregation === "last"));
      if (!days) continue;
      if (definition.source === "revenue" && definition.aggregation === "sum") withDoubts(column, days);
      if (!fills(column, meaning.key)) {
        for (const date of context.split.get(column.key)!.dates) {
          if (days.delete(date)) notUsed.push({ item: tag(`${definition.label} on ${date}`), reason: SPLIT_REASON });
        }
      }
      const prior = read.get(meaning.key);
      if (prior) {
        // An alias is another reading of the same number. Never let column
        // order or a third copy settle contradictory readings for a day.
        const disputed = conflicts.get(meaning.key) ?? new Set<string>();
        conflicts.set(meaning.key, disputed);
        for (const [date, day] of days) {
          if (disputed.has(date)) continue;
          const existing = prior.get(date);
          if (!existing) prior.set(date, day);
          else if (existing.value !== day.value) {
            prior.delete(date);
            disputed.add(date);
            notUsed.push({ item: tag(`${definition.label} on ${date}`), reason: "Two columns disagree on this day" });
          }
        }
        continue;
      }
      read.set(meaning.key, days);
      group.read.push({ metricKey: meaning.key, header: column.header, days: days.size });
      continue;
    }
    if (!numeric && cells.some((raw) => raw.trim().endsWith("%"))) {
      notUsed.push({ item: tag(`Column "${column.header}"`), reason: "A rate or average; the charts work those out themselves" });
      continue;
    }
    if (!numeric) {
      if (cells.length && cells.every((raw) => /^[+-]?\$?[\d.,]*\d$/.test(raw.trim()))) notUsed.push({ item: tag(`Column "${column.header}"`), reason: `None of its numbers could be read for certain, for example "${cells[0].trim().slice(0, 20)}"` });
      continue;
    }
    // "+3" is a day's change, so such a column can't be a running total.
    const signed = cells.some(isPlus);
    const total = (key: string) => signed && catalog.byKey.get(key)!.aggregation === "last";
    if (meaning.kind === "ask") {
      const possible = meaning.candidates.filter((key) => fills(column, key));
      if (!possible.length) { notUsed.push({ item: tag(`Column "${column.header}"`), reason: SPLIT_REASON }); continue; }
      const choices = possible.filter((key) => !total(key));
      if (!choices.length) { notUsed.push({ item: tag(`Column "${column.header}"`), reason: "A day's change, not the running total" }); continue; }
      const days = settle(column, `"${column.header}"`, daily(column, false));
      if (!days?.size) continue;
      questions.push({
        id: `${group.id}|${context.tableIndex}|${column.name}`, group: group.id, source, header: column.header, kind: "meaning",
        candidates: choices, reason: meaning.reason, unread: [], cells: [...days].map(([date, day]) => ({ date, ...day })).sort((a, b) => a.date.localeCompare(b.date)),
      });
      continue;
    }
    // Not a known number. A day's change is kept for checking totals; rates are never imported;
    // anything else with numbers is an open question for the AI agent.
    if (isChangeHeader(column.name)) {
      notUsed.push({ item: tag(`Column "${column.header}"`), reason: "A day's change, not a total these charts keep" });
      continue;
    }
    if (isRateHeader(column.name, cells)) {
      notUsed.push({ item: tag(`Column "${column.header}"`), reason: "A rate or average; the charts work those out themselves" });
      continue;
    }
    if (meaning.reason !== "Not a number these charts track") {
      notUsed.push({ item: tag(`Column "${column.header}"`), reason: meaning.reason });
      continue;
    }
    const candidates = [...catalog.byKey.values()]
      .filter((metric) => metric.key !== "instagram.viewers")
      .filter((metric) => source === null ? true : metric.source === source || !PLATFORMS.has(metric.source))
      .map((metric) => metric.key).filter((key) => fills(column, key) && !total(key));
    const days = settle(column, `"${column.header}"`, daily(column, false));
    if (days) withDoubts(column, days);
    if (!days?.size || !candidates.length) {
      if (days?.size) notUsed.push({ item: tag(`Column "${column.header}"`), reason: "Not a number these charts track" });
      continue;
    }
    questions.push({
      id: `${group.id}|${context.tableIndex}|${column.name}`, group: group.id, source, header: column.header, kind: "open",
      candidates, reason: `The reader doesn't recognise "${column.header}".`, unread: context.unseen.filter((item) => item.key !== column.key && item.unclear).map((item) => item.header),
      cells: [...days].map(([date, day]) => ({ date, ...day })).sort((a, b) => a.date.localeCompare(b.date)),
    });
  }

  // Instagram link taps include taps on the contact buttons; a blank contact cell leaves that day unknown.
  if (contact && (read.has("instagram.profile_link_taps") || rows.some((record) => typeof parseNumber(record.cells.get(contact.key) ?? "") === "number"))) {
    const taps = read.get("instagram.profile_link_taps");
    if (!taps) notUsed.push({ item: tag(`Column "${contact.header}"`), reason: "Counted with link taps, which this table doesn't have" });
    else {
      const extra = settle(contact, `"${contact.header}"`, daily(contact, false, "count")) ?? new Map<string, Day>();
      for (const [date, day] of [...taps]) {
        const add = extra.get(date);
        if (!add || storeValue("count", add.value) === null || storeValue("count", day.value) === null) {
          taps.delete(date);
          notUsed.push({ item: tag(`Link taps on ${date}`), reason: "One of the link or contact counts is missing or invalid" });
          continue;
        }
        taps.set(date, { value: day.value + add.value, evidence: `${day.evidence} + "${contact.header}"` });
      }
    }
  }

  for (const [metricKey, days] of read) {
    const entry = group.read.findLast((item) => item.metricKey === metricKey);
    if (entry) entry.days = days.size;
    for (const [date, day] of [...days].sort(([a], [b]) => a.localeCompare(b))) values.push({ metricKey, date, ...day });
  }

  // A running total next to its daily change: check one against the other, never work one out from the other.
  for (const [metricKey, days] of read) {
    const definition = catalog.byKey.get(metricKey)!;
    if (definition.aggregation !== "last") continue;
    const stem = metricKey.slice(metricKey.indexOf(".") + 1);
    const change = columns.find((column) => isChangeHeader(column.name) && column.name.includes(stem));
    if (!change) continue;
    const changes = daily(change, false).days;
    let compared = 0;
    let matched = 0;
    for (const [date, day] of days) {
      const before = days.get(shiftDate(date, -1));
      const delta = changes.get(date);
      if (!before || !delta) continue;
      compared += 1;
      if (Math.abs(day.value - before.value - delta.value) < 1e-9) matched += 1;
    }
    if (compared >= 3) {
      group.checks.push(matched === compared
        ? { ok: true, text: `Changes in ${definition.label} match the "${change.header}" column on all ${compared} days.` }
        : { ok: false, text: `Changes in ${definition.label} match the "${change.header}" column on ${matched} of ${compared} days.` });
    }
  }
}

/** A list's columns and rows for the AI agent to describe and code to count. People's details are left out. */
function buildLog(context: GroupContext, records: RowRecord[]): TableLog | null {
  const { group, columns } = context;
  if (!records.length) return null;
  const logColumns: LogColumn[] = columns.map((column, index) => {
    const cells = records.map((record) => record.cells.get(column.key)?.trim() ?? "").filter((raw) => !isBlank(raw));
    // Keep a bad payment from suppressing valid days. Only the fact that
    // this is a number column leaves the server, never its individual cells.
    const amounts = /(^|_)(amount|price|cash|payment|revenue|total|paid|cost)(_|$)/.test(column.name);
    const numeric = cells.some((raw) => typeof parseNumber(raw) === "number")
      && (amounts || cells.every((raw) => /^[\d.,$+\s-]+$/.test(raw)));
    const counts = new Map<string, number>();
    for (const raw of cells) counts.set(raw, (counts.get(raw) ?? 0) + 1);
    // Outcomes repeat; a column where every value is different is a note, not a kind.
    const plain = counts.size > 0 && [...counts.keys()].every((raw) => PLAIN_ANSWER.test(raw));
    const categorical = !numeric && (CATEGORY_HEADER.test(column.name) || plain) && counts.size <= MAX_CATEGORIES && (plain || !(cells.length >= 4 && counts.size === cells.length))
      && [...counts.keys()].every((raw) => raw.length <= 40 && !looksPersonal(raw));
    return {
      id: `c${index}`, header: column.header, numeric,
      values: categorical ? [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count) : null,
    };
  }).filter((column) => column.numeric || column.values);
  if (!logColumns.length) return null;
  const keyOf = new Map(columns.map((column, index) => [`c${index}`, column.key]));
  const dates = records.map((record) => record.date).sort();
  return {
    id: `${group.id}|${context.tableIndex}`, group: group.id, source: group.source, label: group.label, rows: records.length,
    from: dates[0], to: dates[dates.length - 1], columns: logColumns,
    hidden: context.unseen.filter((column) => !logColumns.some((shown) => keyOf.get(shown.id) === column.key)).map((column) => looksPersonal(column.header) ? "a column" : column.header),
    data: records.map((record) => ({
      date: record.date, rawDate: record.rawDate,
      cells: Object.fromEntries(logColumns.map((column) => [column.id, record.cells.get(keyOf.get(column.id)!)?.trim() ?? ""])),
    })),
  };
}

/**
 * Counts a log with rules the AI agent gave: rows per day (or an amount added
 * up per day) where a column holds one of the listed values. Days the log has
 * no rows for stay unknown. Rules that don't fit the log are refused.
 */
export function countLog(log: TableLog, rules: CountRule[], metrics: MetricDefinition[]): { values: TableValue[]; refused: TableNote[] } {
  const byKey = new Map(metrics.map((metric) => [metric.key, metric]));
  const columns = new Map(log.columns.map((column) => [column.id, column]));
  const values: TableValue[] = [];
  const refused: TableNote[] = [];
  const byMetric = Map.groupBy(rules, (rule) => rule.metricKey);
  const byDate = Map.groupBy(log.data, (row) => row.date);
  const dates = [...byDate.keys()].sort();
  for (const [rule, ...duplicates] of byMetric.values()) {
    const metric = byKey.get(rule.metricKey);
    const refuse = (reason: string) => refused.push({ item: metric ? `${metric.label} from the ${log.label} list` : rule.metricKey, reason });
    if (!metric || metric.aggregation !== "sum") { refuse("Not a daily number a list can be counted into"); continue; }
    if (metric.key === "instagram.viewers") { refuse("Viewers requires an exact daily count of unique accounts"); continue; }
    if (log.source ? metric.source !== log.source : PLATFORMS.has(metric.source)) { refuse(log.source ? `A ${sourceName(metric.source)} number from ${log.label} rows` : "The list doesn't say which platform it's for"); continue; }
    if (duplicates.length) { refuse("The AI agent gave multiple rules for the same number"); continue; }
    const filter = rule.columnId === null ? null : columns.get(rule.columnId);
    if (rule.columnId === null && rule.equals.length) { refuse("The rule gives values to match without a column"); continue; }
    if (rule.columnId !== null && (!filter?.values || !rule.equals.length || rule.equals.some((value) => !filter.values!.some((item) => item.value === value)))) {
      refuse("The values to count aren't in the list");
      continue;
    }
    const amount = rule.amountColumnId === null ? null : columns.get(rule.amountColumnId);
    if (rule.amountColumnId !== null && !amount?.numeric) { refuse("The amount column isn't a column of numbers"); continue; }
    if (!amount && metric.unit !== "count") { refuse("Only counts can come from counting rows"); continue; }
    const where = filter ? ` where "${filter.header}" is ${listWords(rule.equals.map((value) => `"${value}"`), "or")}` : "";
    for (const date of dates) {
      const day = byDate.get(date)!;
      if (filter && day.some((row) => isBlank(row.cells[filter.id]))) {
        refuse(`A row on ${date} is missing its "${filter.header}" value. The day's result was left out.`);
        continue;
      }
      const matching = day.filter((row) => !filter || rule.equals.includes(row.cells[filter.id]));
      if (amount) {
        const amounts = matching.map((row) => {
          const value = parseNumber(row.cells[amount.id] ?? "", metric.unit);
          return typeof value === "number" ? storeValue(metric.unit, value) : null;
        });
        if (!amounts.every((value): value is number => typeof value === "number")) {
          refuse(`A matching row on ${date} has a missing or invalid amount. The partial sum was left out.`);
          continue;
        }
        // Sum currency in cents. Downstream validation expects the original dollar unit.
        const total = amounts.reduce((sum, value) => sum + value, 0);
        const value = metric.unit === "currency_cents" ? total / 100 : metric.unit === "hours" ? Math.round(total * 100) / 100 : total;
        values.push({ metricKey: metric.key, date, value, evidence: `"${amount.header}" added up over ${plural(matching.length, "row")} on ${day[0].rawDate}${where}` });
      } else {
        values.push({ metricKey: metric.key, date, value: matching.length, evidence: `${plural(matching.length, "row")} of ${day.length} on ${day[0].rawDate}${where}` });
      }
    }
  }
  return { values, refused };
}

/**
 * Why a money total from a list may include payments that never arrived: the
 * rule doesn't keep to paid rows, and the list marks some as unpaid or has text
 * the AI agent wasn't shown.
 */
export function unpaidDoubt(log: TableLog, rule: CountRule, metric: MetricDefinition | undefined): string | null {
  if (!metric || (metric.unit !== "currency_cents" && metric.key !== "sales.deals_won")) return null;
  // A signed client needs explicit words; "Booked" beside it says nothing about money.
  const explicit = metric.unit !== "currency_cents";
  const filter = log.columns.find((column) => column.id === rule.columnId);
  const filterName = filter ? plainQuestion(normalizeHeader(filter.header)) : "";
  const kept = (...words: RegExp[]) => Boolean(filter) && rule.equals.length > 0 && rule.equals.every((value) => words.some((word) => word.test(value.trim())));
  const arrived = ARRIVED_HEADER.test(filterName) && !REFUND_HEADER.test(filterName);
  if (!REFUND_HEADER.test(filterName) && (kept(PAID) || (arrived && kept(PAID, SETTLED, YES)))) return null;
  const marked = log.columns.find((column) => {
    const values = column.id === rule.columnId ? rule.equals : column.values?.map((item) => item.value);
    return values?.some((value) => mayBeOwed(normalizeHeader(column.header), value, explicit));
  });
  if (marked) return `"${marked.header}" may mark some rows as not paid. Check this counts only money that arrived.`;
  // "Yes" beside a blank: adding up the blank rows too may count money nobody has.
  const counted = explicit ? [] : log.data.filter((row) => (!filter || rule.equals.includes(row.cells[filter.id])) && (!rule.amountColumnId || Number(parseNumber(row.cells[rule.amountColumnId] ?? "")) > 0));
  const blank = log.columns.find((column) => column.values && counted.some((row) => isBlank(row.cells[column.id])) && marksPaid(normalizeHeader(column.header), column.values.map((item) => item.value)));
  if (blank) return `"${blank.header}" is blank on some rows. Check this counts only money that arrived.`;
  // "Payment status: Completed" settles it even beside text the agent wasn't shown; "Work status: Done" doesn't.
  const settled = PAYMENT_STATE_HEADER.test(filterName) && !/(?:^|_)(?:work|job|project|task|delivery|call|content|stage)(?:_|$)/.test(filterName) && kept(PAID, SETTLED);
  if (log.hidden.length && !settled) return `The AI agent wasn't shown ${listWords(log.hidden.slice(0, 3).map((header) => `"${header.slice(0, 40)}"`))}. Check this counts only money that arrived.`;
  return null;
}

/** The numbers an answered question gives. An answer must be one of the question's candidates. */
export function answerQuestions(questions: TableQuestion[], answers: ReadonlyMap<string, string | null>): TableValue[] {
  return questions.flatMap((question) => {
    const key = answers.get(question.id);
    if (!key || !question.candidates.includes(key)) return [];
    return question.cells.map((cell) => ({ metricKey: key, date: cell.date, value: cell.value, evidence: cell.evidence }));
  });
}

function readNote(values: TableValue[], groups: TableGroup[], questions: TableQuestion[], logs: TableLog[], totalsTables: number, tables: number) {
  const parts: string[] = [];
  if (values.length) {
    const bySource = groups.flatMap((group) => {
      const count = values.filter((value) => group.read.some((item) => item.metricKey === value.metricKey)).length;
      return count ? [`${group.label} ${count} across ${plural(new Set(values.filter((value) => group.read.some((item) => item.metricKey === value.metricKey)).map((value) => value.date)).size, "day")}`] : [];
    });
    parts.push(`Read ${plural(values.length, "number")} straight from the spreadsheet${bySource.length > 1 ? `: ${listWords(bySource)}` : bySource.length ? ` (${bySource[0]})` : ""}.`);
  } else if (tables) {
    parts.push(questions.length || logs.length ? "Nothing in this file could be read for certain yet." : "Found a day-by-day table, but none of its numbers could be used. The notes say why.");
  } else {
    parts.push("This file only has totals for whole periods (like the last 7, 30 or 90 days), so there's nothing to put on a day-by-day chart. Ask Muse for the daily table, one row per day.");
  }
  if (questions.length) parts.push(`${plural(new Set(questions.map((question) => question.header)).size, "column needs", "columns need")} a decision first.`);
  if (logs.length) parts.push(`${logs.length === 1 ? "A list" : `${logs.length} lists`} with one row per call, post or payment ${logs.length === 1 ? "needs" : "need"} counting.`);
  if (totalsTables && tables) parts.push("The totals table was left out.");
  return parts.join(" ");
}

export function listWords(items: string[], joiner = "and") {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${joiner} ${items[items.length - 1]}`;
}

function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
