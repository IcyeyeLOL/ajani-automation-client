import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TrendCard, TrendTable } from "@/components/admin/trend-card";
import type { MetricSeries, MetricSeriesResult } from "@/lib/admin/metric-types";
import { SAMPLE_DEFINITIONS } from "@/lib/admin/sample-data";

const period: MetricSeriesResult = {
  grain: "week", from: "2026-12-16", to: "2026-12-22", previousFrom: "2026-12-09", previousTo: "2026-12-15",
  today: "2026-12-23", dimension: null, series: [],
  buckets: [
    { start: "2026-12-16", end: "2026-12-20", partial: true },
    { start: "2026-12-21", end: "2026-12-22", partial: true },
  ],
};

function render(key: string, overrides: Partial<MetricSeries>, bounds = period) {
  const definition = SAMPLE_DEFINITIONS.find((metric) => metric.key === key)!;
  const series: MetricSeries = {
    metricKey: key, values: [60, 40], current: 100, previous: 200, currentDays: null, previousDays: null,
    lastRecorded: null, previousRecorded: null, coverageFrom: null, comparable: true, numerators: null, denominators: null,
    currentNumerator: null, currentDenominator: null, previousNumerator: null, previousDenominator: null,
    ...overrides,
  };
  const result = { ...bounds, series: [series] };
  const card = renderToStaticMarkup(<TrendCard action={null} basis={definition} definition={definition} eyebrow={null}
    lifetime={false} notSplit={null} onRemove={() => {}} period="Last 7 days" result={result} series={series} />);
  const table = renderToStaticMarkup(<TrendTable definitions={new Map([[key, definition]])} result={result} selected={[key]} />);
  return { card, table };
}

describe("period comparisons on Trends", () => {
  it("displays cents in the headline and the previous value, including a first payment below one dollar", () => {
    const first = render("revenue.cash_collected", { values: [1, null], current: 1, previous: 0 });
    expect(first.card).toContain("<strong>$0.01</strong>");
    expect(first.card).toContain("▲ +$0.01 from 0");
    const next = render("revenue.cash_collected", { values: [25020, 25005], current: 50025, previous: 100050 });
    expect(next.card).toContain("<strong>$500.25</strong>");
    expect(next.card).toContain("Previous $1,000.50");
    expect(next.card).toContain("▼ −50.0%");
  });

  it("does not present unrelated replies and dials as a fraction when the rate is unknown", () => {
    const { card, table } = render("cold_calls.positive_rate", {
      values: [null, null], current: null, previous: 0.2, comparable: false,
      currentNumerator: 3, currentDenominator: 1, numerators: [3, null], denominators: [1, null],
    });
    expect(card).toContain("Rate unavailable");
    expect(card).not.toMatch(/3 of 1|[▲▼]|No activity/);
    expect(table).toContain("No comparison");
  });

  it("uses the two full totals, even if the last two bars point the other way", () => {
    const { card, table } = render("instagram.views", { currentDays: 7, previousDays: 7, values: [40, 60] });
    expect(card).toContain("▼ −50.0%");
    expect(card).toContain("Previous 200");
    expect(table).toContain("Previous period</th><td>200");
    expect(table).toContain("Dec 16–20 (partial)");
    expect(table).toContain("Dec 21–22 (partial)");
    expect(card).not.toContain("(so far)");
  });

  it("keeps the partial total and withholds the arrow even when every bar has a value", () => {
    const { card, table } = render("instagram.views", { currentDays: 7, previousDays: 1, previous: 10, comparable: false });
    expect(card).toContain("<strong>100</strong>");
    expect(card).toContain("7 of 7 days this period and 1 of 7 previously");
    expect(card).not.toMatch(/[▲▼]/);
    expect(table).toContain("No comparison");
  });

  it("fails closed for daily activity without coverage but allows comparable event logs", () => {
    expect(render("linkedin.impressions", {}).card).toContain("Daily coverage is unknown");
    expect(render("reddit.dms_sent", {}).card).toContain("▼ −50.0%");
    expect(render("cold_calls.dials", {}).card).toContain("▼ −50.0%");
  });

  it("uses the filtered snapshot date and never claims a carried-forward value is unchanged", () => {
    const { card } = render("linkedin.followers", { lastRecorded: "2026-12-15", values: [100, 100], previous: 100, comparable: false });
    expect(card).toContain("Latest · logged Dec 15");
    expect(card).toContain("No comparison. Nothing was recorded for Dec 16 – Dec 22.");
    expect(card).not.toMatch(/[▲▼]|Same as previous/);
  });

  it("prints the dates each number covers, so a card can end on another day than its page", () => {
    expect(render("instagram.views", { currentDays: 7, previousDays: 7 }).card).toContain("Total for Dec 16 – Dec 22");
    expect(render("dripify.period_reply_rate", { current: 0.1, previous: 0.2, currentNumerator: 2, currentDenominator: 20 }).card).toContain("2 of 20 · Dec 16 – Dec 22");
    const followers = render("linkedin.followers", { current: 2711, previous: 2715, lastRecorded: "2026-12-22", previousRecorded: "2026-12-14" }).card;
    expect(followers).toContain("Latest · logged Dec 22");
    expect(followers).toContain("Previous 2,715 · Dec 14");
    expect(followers).toContain("▼ −0.1%");
  });

  it("says which period is missing when there is no arrow", () => {
    const missing = (key: string, overrides: Partial<MetricSeries>) => render(key, { comparable: false, ...overrides }).card;
    expect(missing("instagram.followers", { lastRecorded: "2026-12-20", previousRecorded: "2026-12-01" })).toContain("Nothing was recorded for Dec 9 – Dec 15.");
    expect(missing("instagram.followers", { lastRecorded: "2026-12-20", previousRecorded: null })).toContain("Nothing was recorded for Dec 9 – Dec 15.");
    expect(missing("instagram.followers", { lastRecorded: "2026-12-20", previousRecorded: "2026-12-10" })).toContain("One account has no number for this period or the one before.");
    expect(missing("outreach.touches", { previous: null, coverageFrom: "2026-12-12" })).toContain("Counting started after the earlier period began.");
    expect(missing("sales.deals_won", { previous: null, coverageFrom: "2026-10-18" })).toContain("Nothing is recorded for Dec 9 – Dec 15.");
  });

  it("explains a missed Dripify sync instead of claiming nothing was recorded", () => {
    for (const key of ["outreach.touches", "dripify.new_contacted", "outreach.acceptance_rate"]) {
      const { card, table } = render(key, { comparable: false, syncGap: true });
      expect(card).toContain("A Dripify sync these two periods need is missing or still due.");
      expect(card).not.toMatch(/[▲▼]|Nothing is recorded/);
      expect(table).toContain("A Dripify sync these two periods need");
      expect(table).not.toContain("<td>200");
    }
  });

  it("keeps last week's calls in the table when only this week is empty", () => {
    const { table } = render("cold_calls.dials", { comparable: false, values: [null, null], current: null, previous: 45 });
    expect(table).toMatch(/Previous period<\/th><td[^>]*>45/);
    expect(table).toContain("Nothing is recorded for Dec 16 – Dec 22.");
  });

  it("respects the server's comparison flag for rates and marks only today's bucket as in progress", () => {
    const { card, table } = render("sales.close_rate", { current: 0.2, previous: 0.1, values: [0.3, 0.1], comparable: false }, { ...period, today: period.to });
    expect(card).not.toMatch(/[▲▼]/);
    expect(table).toContain("Dec 16–20 (partial)");
    expect(table).toContain("Dec 21–22 (so far)");
  });
});
