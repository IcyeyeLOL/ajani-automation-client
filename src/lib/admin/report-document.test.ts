import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flagRows } from "@/lib/admin/report-diff";
import { checkExtractedRows, extractReportValues, importableMetrics } from "@/lib/admin/report-import";
import { mergeReports } from "@/lib/admin/report-merge";
import { SAMPLE_DEFINITIONS } from "@/lib/admin/sample-data";

const generate = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("ai", async (original) => ({ ...await original<typeof import("ai")>(), generateText: generate }));

const today = "2026-12-23";
const date = "2026-12-22";
const metrics = importableMetrics(SAMPLE_DEFINITIONS);
const row = { metricKey: "instagram.views", date, value: 42, evidence: "Instagram views: 42", confidence: "certain" };
const pdf = new TextEncoder().encode("%PDF-1.7\nSynthetic input");

async function read(values: typeof row[], reportDate: string | null = date, bytes = pdf) {
  generate.mockResolvedValueOnce({ output: { fileSummary: "", reportDate, values, notUsed: [] } });
  const result = await extractReportValues({ bytes, fileName: "report", metrics, today });
  if (result.status !== "ok") throw new Error(result.code);
  expect(result.method).toBe("ai");
  return result;
}

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  generate.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("document readings in the import review", () => {
  it.each([
    ["PDF", pdf],
    ["screenshot", new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
    ["prose", new TextEncoder().encode("On December 22 we had 42 views and collected $1,234.56.")],
  ] as const)("keeps exact %s values and requires confirmation regardless of confidence", async (_, bytes) => {
    const result = await read([row, { ...row, metricKey: "revenue.cash_collected", value: 1234.56, evidence: "Cash collected: $1,234.56", confidence: "likely" }], date, bytes);
    const merged = mergeReports([{ file: "report", result }]);
    const review = flagRows(merged.rows, [], new Set());
    expect(review.map((item) => item.value)).toEqual([42, 123456]);
    expect(review.filter((item) => !item.flags.length)).toEqual([]);
  });

  it("does not let a fabricated citation establish that a number was printed in prose", async () => {
    const text = new TextEncoder().encode("Instagram had 42 views yesterday.");
    const result = await read([{ ...row, value: 999, evidence: "Instagram views: 999" }], date, text);
    expect(result.rows).toEqual([]);
    expect(result.dropped[0].reason).toMatch(/not found in the text/);
  });

  it.each(["2026-02-29", "2026-12-24"])("discloses invalid report metadata (%s) and uncertain readings", async (invalid) => {
    const result = await read([{ ...row, confidence: "unsure" }], invalid);
    expect(result.reportDate).toBeNull();
    expect(result.rows).toEqual([]);
    expect(result.notUsed.map((note) => note.item)).toEqual(["Report date", "1 uncertain reading"]);
  });

  it("rejects data after the reported cutoff even if the date is in the past", async () => {
    const result = await read([row], "2026-12-20");
    expect(result.rows).toEqual([]);
    expect(result.dropped[0].reason).toMatch(/later than the report date/);
  });

  it.each([
    ["instagram.views", " "],
    ["instagram.views", "YouTube views: 42"],
    ["instagram.views", "Unique viewers: 42"],
    ["instagram.views", "Views on Dec 22: 1,001"],
    ["instagram.views", "1,001 views"],
    ["instagram.views", "Views on December 21, 2026: 42"],
    ["instagram.views", "Views rose by 42%"],
    ["instagram.views", "Estimated views: 42"],
    ["instagram.views", "Average daily views: 42"],
    ["instagram.views", "Views over the past week: 42"],
    ["instagram.viewers", "Accounts reached: 42"],
    ["instagram.viewers", "Views: 42"],
    ["linkedin.followers", "Followers change: 42"],
    ["linkedin.new_followers", "Total followers: 42"],
    ["revenue.cash_collected", "Cash collected: €42"],
  ])("refuses %s when the document cites '%s'", (metricKey, evidence) => {
    const result = checkExtractedRows([{ ...row, metricKey, evidence }], metrics, today);
    expect(result.rows).toEqual([]);
    expect(result.dropped).toHaveLength(1);
  });

  it.each([
    "Views 42 on Dec 22, up 12%",
    "42 views on December 22, a 30-day best",
    "Views on Dec 22: 42. Reach declined 12",
    "Marketing 40 report. Views: 42",
  ])("keeps a cited number whatever else the quote mentions: %s", (evidence) => {
    expect(checkExtractedRows([{ ...row, evidence }], metrics, today).rows).toMatchObject([{ value: 42 }]);
  });

  it.each([
    "Daily views table (Dec 8–23), row Dec 22: 42",
    "Weekly report, daily views row Dec 22: 42",
    "Views chart (last 30 days), Dec 22 label: 42",
    "Views: Dec 21: 91, Dec 22: 42",
    "Views 42, +12% vs Dec 21",
  ])("keeps one day read out of a longer table: %s", (evidence) => {
    expect(checkExtractedRows([{ ...row, evidence }], metrics, today).rows).toMatchObject([{ value: 42 }]);
  });

  it.each(["Weekly total row Dec 22: 42", "Views on Dec 21: 42", "Average daily views, row Dec 22: 42", "Views 30-day total: 42", "Views, last 30 days: 42", "Views Dec 16 - Dec 22: 42", "Views 42% on Dec 22"])("still refuses %s", (evidence) => {
    expect(checkExtractedRows([{ ...row, evidence }], metrics, today).rows).toEqual([]);
  });

  it("does not mistake a page reference for a conflicting value or flag independent cells", () => {
    const reference = { ...row, evidence: "Views table, page 3" };
    expect(checkExtractedRows([reference], metrics, today).rows[0].doubt).toContain("original file");
    expect(checkExtractedRows([reference], metrics, today, "table").rows[0].doubt).toBeNull();
  });
});
