import { describe, expect, it } from "vitest";
import { answerQuestions, countLog, unpaidDoubt, parseNumber, parseTable, readDailyTable, type TableValue } from "@/lib/admin/report-table";
import { SAMPLE_DEFINITIONS } from "@/lib/admin/sample-data";
import { SOCIAL_COMBINED_CSV as COMBINED } from "@/lib/admin/testing/social-combined";

// The catalog before LinkedIn added daily gains must still import older reports safely.
const metrics = SAMPLE_DEFINITIONS.filter((metric) => metric.entryMode === "manual" && metric.unit !== "ratio" && metric.key !== "linkedin.new_followers");
const read = (text: string, fileName = "numbers.csv", platform?: string) => readDailyTable(text, fileName, metrics, { platform })!;
const pairs = (text: string, fileName?: string) => read(text, fileName).values.map((value) => [value.metricKey, value.date, value.value]);
const totals = (values: TableValue[]) => {
  const byKey = new Map<string, { days: number; sum: number; first: number; last: number }>();
  for (const value of values) {
    const entry = byKey.get(value.metricKey) ?? { days: 0, sum: 0, first: value.value, last: value.value };
    byKey.set(value.metricKey, { days: entry.days + 1, sum: entry.sum + value.value, first: entry.first, last: value.value });
  }
  return Object.fromEntries(byKey);
};

describe("reading a file that mixes platforms", () => {
  const result = read(COMBINED, "social-analytics-combined-2026-09-18_to_2026-10-17.csv");

  it("puts every row's numbers on that row's platform", () => {
    expect(result.values).toHaveLength(360);
    expect(totals(result.values)).toEqual({
      "instagram.reach": { days: 30, sum: 5622, first: 84, last: 20 },
      "instagram.views": { days: 30, sum: 9329, first: 635, last: 93 },
      "instagram.interactions": { days: 30, sum: 541, first: 102, last: 7 },
      "instagram.likes": { days: 30, sum: 265, first: 24, last: 4 },
      "instagram.comments": { days: 30, sum: 15, first: 0, last: 1 },
      "instagram.shares": { days: 30, sum: 108, first: 37, last: 0 },
      "instagram.saves": { days: 30, sum: 14, first: 0, last: 1 },
      "instagram.profile_visits": { days: 30, sum: 430, first: 9, last: 4 },
      // Link taps include the contact buttons, which are all 0 here.
      "instagram.profile_link_taps": { days: 30, sum: 19, first: 0, last: 0 },
      "instagram.posts_published": { days: 30, sum: 13, first: 0, last: 0 },
      "linkedin.followers": { days: 30, sum: 72965, first: 2362, last: 2533 },
      "linkedin.posts_published": { days: 30, sum: 7, first: 0, last: 0 },
    });
    // Instagram's own rows leave followers blank, so Instagram followers are unknown, never LinkedIn's.
    expect(result.values.some((value) => value.metricKey === "instagram.followers")).toBe(false);
    expect(result.values.find((value) => value.metricKey === "instagram.views" && value.date === "2026-10-09")?.value).toBe(2907);
    expect(result.values.find((value) => value.metricKey === "linkedin.followers" && value.date === "2026-10-01")?.evidence).toBe("LinkedIn row 2026-10-01, column \"followers\"");
  });

  it("asks before using a LinkedIn header that isn't LinkedIn's own word, with its cells attached", () => {
    expect(result.questions.map((question) => [question.header, question.source, question.candidates, question.cells.length, question.cells.reduce((sum, cell) => sum + cell.value, 0)])).toEqual([
      ["views", "linkedin", ["linkedin.impressions"], 30, 2851],
      ["interactions", "linkedin", ["linkedin.engagements"], 30, 28],
    ]);
    expect(result.unresolved).toEqual(["views", "interactions"]);
    const answered = answerQuestions(result.questions, new Map([[result.questions[0].id, "linkedin.impressions"], [result.questions[1].id, null]]));
    expect(answered).toHaveLength(30);
    expect(answered[0]).toEqual({ metricKey: "linkedin.impressions", date: "2026-09-18", value: 39, evidence: "LinkedIn row 2026-09-18, column \"views\"" });
    // An answer that isn't one of the candidates gives nothing.
    expect(answerQuestions(result.questions, new Map([[result.questions[0].id, "instagram.views"]]))).toEqual([]);
  });

  it("reads LinkedIn's own column names without a question, beside Instagram's", () => {
    const named = readDailyTable([
      "platform,date,day_timezone,followers,reach,views,viewers,interactions,new_followers,impressions,engagements",
      "instagram,2026-12-26,America/Chicago,,40,300,120,12,,,",
      "instagram,2026-12-27,America/Chicago,,35,210,90,8,,,",
      "linkedin,2026-12-26,UTC,2717,,,,,2,180,3",
      "linkedin,2026-12-27,UTC,2719,,,,,2,95,0",
    ].join("\n"), "social.csv", SAMPLE_DEFINITIONS.filter((metric) => metric.entryMode === "manual" && metric.unit !== "ratio"))!;
    expect(named.questions).toEqual([]);
    expect(named.values.filter((value) => value.metricKey.startsWith("linkedin.") && value.date === "2026-12-27").map((value) => [value.metricKey, value.value])).toEqual([
      ["linkedin.followers", 2719], ["linkedin.new_followers", 2], ["linkedin.impressions", 95], ["linkedin.engagements", 0],
    ]);
    expect(named.values.filter((value) => value.metricKey === "instagram.views").map((value) => value.value)).toEqual([300, 210]);
  });

  it("breaks the file down by platform, with time zones and a check of the totals against the daily change", () => {
    expect(result.groups.map(({ id, label, decidedBy, rows, timeZone, from, to, blank, checks, read }) => ({ id, label, decidedBy, rows, timeZone, from, to, blank, checks, read: read.length }))).toEqual([
      { id: "instagram", label: "Instagram", decidedBy: "platform column", rows: 30, timeZone: "America/Chicago", from: "2026-09-18", to: "2026-10-17", blank: ["instagram.followers"], checks: [], read: 10 },
      {
        id: "linkedin", label: "LinkedIn", decidedBy: "platform column", rows: 30, timeZone: "UTC", from: "2026-09-18", to: "2026-10-17", blank: ["linkedin.comments"], read: 2,
        checks: [{ ok: true, text: "Changes in LinkedIn followers match the \"new_followers\" column on all 29 days." }],
      },
    ]);
    // Labels (platform, time zone) are never reported as unused numbers.
    expect(result.notUsed).toEqual([{ item: "Column \"new_followers\" (LinkedIn)", reason: "A day's change, not a total these charts keep" }]);
    expect(result.people).toBe(false);
    expect(result.note).toBe("Read 360 numbers straight from the spreadsheet: Instagram 300 across 30 days and LinkedIn 60 across 30 days. 2 columns need a decision first.");
  });

  it("refuses to read days listed twice when nothing says which platform each row is", () => {
    const unlabelled = COMBINED.split("\n").map((line) => line.split(",").slice(2).join(",")).join("\n");
    const blind = read(unlabelled, "social-analytics-combined.csv");
    expect(blind.values).toEqual([]);
    expect(blind.questions).toEqual([]);
    expect(blind.notUsed[0]).toEqual({ item: "60 rows over 30 days", reason: "Some days appear more than once and nothing says which platform each row is for, so these rows weren't read as daily numbers" });
    // Handed on as a list for the AI agent, which sees column names and numbers, never a guess.
    expect(blind.logs).toHaveLength(1);
    expect(blind.logs[0].rows).toBe(60);
  });
});

describe("reading spreadsheets without AI", () => {
  it("explains that Muse's totals file has nothing for a daily chart", () => {
    // The owner's real upload, 2026-10-17.
    const result = read(`Totals,,
window,followers,reach,views,interactions,likes,comments,shares,saves,profile_visits,link_taps,contact_taps,posts_published
Last 7 days (2026-10-10 to 2026-10-16),,2202,3649,180,103,8,27,6,102,4,0,2
Last 30 days (2026-09-17 to 2026-10-16),,5325,9244,535,262,14,108,13,441,19,0,15
Last 90 days (2026-07-19 to 2026-10-16),,5504,9977,648,296,15,145,14,708,32,0,18
`, "instagram-totals.csv");
    expect(result.values).toEqual([]);
    expect(result.notUsed.map((note) => note.item)).toEqual([
      "Totals for Last 7 days (2026-10-10 to 2026-10-16)", "Totals for Last 30 days (2026-09-17 to 2026-10-16)", "Totals for Last 90 days (2026-07-19 to 2026-10-16)",
    ]);
    expect(result.note).toMatch(/only has totals for whole periods.*Ask Muse for the daily table/);
  });

  it("reads the daily table the Muse prompt asks for, column by column", () => {
    const daily = `Instagram daily numbers for @ajani_automation
date,followers,reach,views,interactions,likes,comments,shares,saves,profile_visits,link_taps,contact_taps,posts_published
2026-10-08,70,"2,219",3100,140,120,9,6,1,60,3,1,2
2026-10-09,71,1560,,90,70,3,4,0,41,2,,0

Totals
window,reach
Last 7 days,2202
`;
    expect(pairs(daily, "export.csv")).toEqual([
      ["instagram.followers", "2026-10-08", 70], ["instagram.reach", "2026-10-08", 2219], ["instagram.views", "2026-10-08", 3100],
      ["instagram.interactions", "2026-10-08", 140], ["instagram.likes", "2026-10-08", 120], ["instagram.comments", "2026-10-08", 9],
      ["instagram.shares", "2026-10-08", 6], ["instagram.saves", "2026-10-08", 1], ["instagram.profile_visits", "2026-10-08", 60],
      // Link taps include the contact buttons: 3 + 1.
      ["instagram.profile_link_taps", "2026-10-08", 4], ["instagram.posts_published", "2026-10-08", 2],
      // Oct 9: views is blank (unknown) and the contact cell is blank, so link taps stay unknown too.
      ["instagram.followers", "2026-10-09", 71], ["instagram.reach", "2026-10-09", 1560], ["instagram.interactions", "2026-10-09", 90],
      ["instagram.likes", "2026-10-09", 70], ["instagram.comments", "2026-10-09", 3], ["instagram.shares", "2026-10-09", 4],
      ["instagram.saves", "2026-10-09", 0], ["instagram.profile_visits", "2026-10-09", 41], ["instagram.posts_published", "2026-10-09", 0],
    ]);
    const result = read(daily, "export.csv");
    expect(result.unresolved).toEqual([]);
    expect(result.groups.map((group) => [group.label, group.decidedBy])).toEqual([["Instagram", "heading"]]);
    expect(result.note).toBe("Read 20 numbers straight from the spreadsheet (Instagram 20 across 2 days). The totals table was left out.");
    expect(result.values[3].evidence).toBe("Row 2026-10-08, column \"interactions\"");
  });

  it("works out a single series' platform from columns only one platform has, and says so", () => {
    const result = read("date,followers,reach,saves\n2026-10-08,73,2219,1\n2026-10-09,73,1560,5\n", "export.csv");
    expect(result.values.map((value) => value.metricKey)).toEqual(["instagram.followers", "instagram.reach", "instagram.saves", "instagram.followers", "instagram.reach", "instagram.saves"]);
    expect(result.groups[0]).toMatchObject({ label: "Instagram", decidedBy: "columns", checks: [{ ok: true, text: "Read as Instagram: \"reach\" and \"saves\" are numbers only Instagram has on these charts. If that's wrong, untick these rows." }] });
    // The owner can say which platform unnamed rows are.
    expect(read("date,followers\n2026-10-08,512\n", "export.csv", "linkedin").values).toEqual([{ metricKey: "linkedin.followers", date: "2026-10-08", value: 512, evidence: "Row 2026-10-08, column \"followers\"" }]);
    expect(read("date,followers\n2026-10-08,512\n", "export.csv", "linkedin").groups[0].decidedBy).toBe("you");
  });

  it("takes the platform from the file name, and keeps prefixed and sales columns exact", () => {
    expect(pairs("date,followers,views\n2026-10-08,512,9000\n", "linkedin-daily.csv")).toEqual([["linkedin.followers", "2026-10-08", 512]]);
    expect(read("date,followers,views\n2026-10-08,512,9000\n", "linkedin-daily.csv").unresolved).toEqual(["views"]);
    expect(pairs("date,followers,views\n2026-10-08,73,900\n", "ig-daily.csv")).toEqual([["instagram.followers", "2026-10-08", 73], ["instagram.views", "2026-10-08", 900]]);
    expect(pairs("Date,Instagram followers,LinkedIn followers,Clients signed,Cash collected\n2026-10-14,73,1200,1,\"$1,250.50\"\n")).toEqual([
      ["instagram.followers", "2026-10-14", 73], ["linkedin.followers", "2026-10-14", 1200], ["sales.deals_won", "2026-10-14", 1], ["revenue.cash_collected", "2026-10-14", 1250.5],
    ]);
  });

  it("reads sections headed by platform, the heading beating the file name", () => {
    const sections = `Instagram
date,followers,views
2026-10-08,73,900

LinkedIn
date,followers,impressions
2026-10-08,2475,20
`;
    expect(pairs(sections, "instagram-linkedin.csv")).toEqual([
      ["instagram.followers", "2026-10-08", 73], ["instagram.views", "2026-10-08", 900],
      ["linkedin.followers", "2026-10-08", 2475], ["linkedin.impressions", "2026-10-08", 20],
    ]);
    expect(pairs("LinkedIn\ndate,followers\n2026-10-08,2475\n", "instagram-daily.csv")).toEqual([["linkedin.followers", "2026-10-08", 2475]]);
  });

  it("reads long files (date, platform, metric, value), adding contact taps to link taps", () => {
    const long = `date,platform,metric,value
2026-10-08,IG,reach,2219
2026-10-08,IG,link_taps,3
2026-10-08,IG,contact_taps,1
2026-10-08,li,followers,2475
2026-10-08,LinkedIn Page,impressions,20
`;
    expect(pairs(long)).toEqual([
      ["instagram.reach", "2026-10-08", 2219], ["instagram.profile_link_taps", "2026-10-08", 4],
      ["linkedin.followers", "2026-10-08", 2475], ["linkedin.impressions", "2026-10-08", 20],
    ]);
  });

  it("leaves out platforms the desk doesn't track, total rows and unknown labels", () => {
    const mixed = `platform,date,followers,views
TikTok,2026-10-08,231,1500
Facebook,2026-10-08,40,100
Total,2026-10-08,2746,2500
Website,2026-10-08,,300
Instagram,2026-10-08,73,900
`;
    const result = read(mixed);
    expect(result.values.map((value) => value.metricKey)).toEqual(["instagram.followers", "instagram.views"]);
    expect(result.notUsed).toEqual([
      { item: "TikTok rows (1 row)", reason: "TikTok isn't tracked on these charts" },
      { item: "Facebook rows (1 row)", reason: "Facebook isn't tracked on these charts" },
      { item: "Rows for \"Total\" (1 row)", reason: "A total of the other rows, not a platform" },
      { item: "Rows for \"Website\" (1 row)", reason: "Not a platform or log these charts track" },
    ]);
    // A "Channel" column of channel names is not a platform column.
    const youtube = read("Date,Channel,Views\n2026-10-08,Ajani Automation,320\n", "youtube-daily.csv");
    expect(youtube.values.map((value) => [value.metricKey, value.value])).toEqual([["youtube.views", 320]]);
  });

  it("never puts a number named for one platform on another platform's rows", () => {
    const result = read("platform,date,instagram_reach,impressions\nlinkedin,2026-10-08,99,20\n");
    expect(result.values.map((value) => value.metricKey)).toEqual(["linkedin.impressions"]);
    expect(result.notUsed).toEqual([{ item: "Column \"instagram_reach\"", reason: "Named for Instagram, but these are LinkedIn rows" }]);
    // An Instagram file's "profile views" is not LinkedIn's; business columns still count.
    const instagram = read("Date,Reach,Profile views,Clients signed\n2026-10-08,2219,60,1\n", "instagram-daily.csv");
    expect(instagram.values.map((value) => value.metricKey)).toEqual(["instagram.reach", "sales.deals_won"]);
    expect(instagram.notUsed).toEqual([{ item: "Column \"Profile views\"", reason: "Instagram has no number like this on the charts" }]);
    // A retired platform's file is left out, not read as another platform's.
    const tiktok = read("Date,Followers,Views,Profile views,Videos\n2026-10-08,231,1500,22,1\n", "tiktok-daily.csv");
    expect(tiktok.values).toEqual([]);
    expect(tiktok.notUsed).toEqual([{ item: "TikTok rows (1 row)", reason: "TikTok isn't tracked on these charts" }]);
  });

  it("knows LinkedIn's own words, and never takes a day's change as a running total", () => {
    const linkedin = read("date,impressions,engagements,views,interactions,new_followers,members_reached,engagement_rate\n2026-10-08,20,3,25,4,2,15,1.2%\n", "linkedin-daily.csv");
    expect(linkedin.values.map((value) => [value.metricKey, value.value])).toEqual([["linkedin.impressions", 20], ["linkedin.engagements", 3]]);
    expect(linkedin.questions.map((question) => [question.header, question.candidates])).toEqual([["views", ["linkedin.impressions"]], ["interactions", ["linkedin.engagements"]]]);
    expect(linkedin.notUsed).toEqual([
      { item: "Column \"new_followers\"", reason: "A day's change, not a total these charts keep" },
      { item: "Column \"members_reached\"", reason: "LinkedIn's members reached isn't tracked on these charts" },
      { item: "Column \"engagement_rate\"", reason: "A rate or average; the charts work those out themselves" },
    ]);
    const studio = read("Date,Views,Watch time (hours),Subscribers\n2026-10-08,320,4.5,3\n", "youtube-channel.csv");
    expect(studio.values.map((value) => [value.metricKey, value.value])).toEqual([["youtube.views", 320], ["youtube.watch_hours", 4.5]]);
    expect(studio.notUsed).toContainEqual({ item: "Column \"Subscribers\"", reason: "YouTube's daily \"Subscribers\" is that day's net change, not the total" });
  });

  it("checks a running total against its daily change and says when they disagree", () => {
    const result = read("date,followers,new_followers\n2026-10-08,100,\n2026-10-09,102,2\n2026-10-10,103,1\n2026-10-11,110,2\n", "linkedin-daily.csv");
    expect(result.values.map((value) => value.value)).toEqual([100, 102, 103, 110]);
    expect(result.groups[0].checks).toEqual([{ ok: false, text: "Changes in LinkedIn followers match the \"new_followers\" column on 2 of 3 days." }]);
  });

  it("checks signed changes without importing just the positive half of a net series", () => {
    const catalog = SAMPLE_DEFINITIONS.filter((metric) => metric.entryMode === "manual" && metric.unit !== "ratio");
    for (const header of ["new_followers", "net_followers"]) {
      const csv = `date,followers,${header}\n2026-10-08,100,0\n2026-10-09,99,-1\n2026-10-10,99,0\n2026-10-11,100,1`;
      const result = readDailyTable(csv, "linkedin.csv", catalog)!;
      expect(result.values.map(({ metricKey, value }) => [metricKey, value])).toEqual([
        ["linkedin.followers", 100], ["linkedin.followers", 99], ["linkedin.followers", 99], ["linkedin.followers", 100],
      ]);
      expect(result.groups[0].checks).toEqual([{ ok: true, text: `Changes in LinkedIn followers match the "${header}" column on all 3 days.` }]);
      expect(result.notUsed[0].reason).toContain("Signed changes");
    }
  });

  it("asks which platform when a shared header's rows name none", () => {
    const unclear = read("date,followers\n2026-10-08,70\n");
    expect(unclear.values).toEqual([]);
    expect(unclear.questions.map((question) => [question.header, question.source, question.candidates])).toEqual([["followers", null, ["instagram.followers", "linkedin.followers"]]]);
    expect(unclear.note).toBe("Nothing in this file could be read for certain yet. 1 column needs a decision first.");
  });

  it("drops a column that gives two numbers for the same day more than once", () => {
    const result = read("Long story\ndate,caller,dials,instagram_reach\n2026-10-08,Sam,40,10\n2026-10-08,Ade,30,12\n2026-10-09,Sam,20,11\n2026-10-09,Ade,25,13\n", "export.csv");
    // Dials add up per day (one row per caller); Instagram reach can't, so it isn't used.
    expect(result.values.map((value) => [value.metricKey, value.date, value.value])).toEqual([["cold_calls.dials", "2026-10-08", 70], ["cold_calls.dials", "2026-10-09", 45]]);
    expect(result.notUsed).toContainEqual({ item: "Column \"instagram_reach\"", reason: "It gives two different numbers for the same day on 2 days, so none of it was used" });
  });

  it("adds up a cold-call log's callers per day, checking a Total row instead of adding it", () => {
    const log = `date,caller,dials,positive,neutral,negative,follow_ups,meetings_booked
2026-10-14,Sam,22,1,1,1,1,1
2026-10-14,Ade,20,0,1,1,1,0
2026-10-14,Total,42,1,2,2,2,1
2026-10-15,Sam,38,0,1,3,1,
2026-10-15,Total,40,0,1,3,1,
`;
    const result = read(log, "cold-calls.csv");
    expect(result.values.filter((value) => value.date === "2026-10-14").map((value) => [value.metricKey, value.value])).toEqual([
      ["cold_calls.dials", 42], ["cold_calls.positive_replies", 1], ["cold_calls.neutral_replies", 2], ["cold_calls.negative_replies", 2], ["cold_calls.follow_ups", 2], ["cold_calls.meetings_booked", 1],
    ]);
    expect(result.values.find((value) => value.metricKey === "cold_calls.dials" && value.date === "2026-10-15")).toEqual({ metricKey: "cold_calls.dials", date: "2026-10-15", value: 38, evidence: "1 row for 2026-10-15 added up, column \"dials\"" });
    expect(result.groups[0].checks).toEqual([{ ok: false, text: "2026-10-15: the \"Total\" row says 40 for \"dials\", but the rows add up to 38. The rows were used." }]);
    // No caller's name appears in any evidence.
    expect(result.values.some((value) => /Sam|Ade/.test(value.evidence))).toBe(false);
  });

  it("reads a cold-call log with one row per day", () => {
    expect(pairs("Date,Dials,Positive,Neutral,Negative,Follow-ups,Meetings booked\n2026-10-14,42,1,2,2,2,1\n2026-10-15,38,0,1,3,1,\n", "calls.csv")).toEqual([
      ["cold_calls.dials", "2026-10-14", 42], ["cold_calls.positive_replies", "2026-10-14", 1], ["cold_calls.neutral_replies", "2026-10-14", 2],
      ["cold_calls.negative_replies", "2026-10-14", 2], ["cold_calls.follow_ups", "2026-10-14", 2], ["cold_calls.meetings_booked", "2026-10-14", 1],
      ["cold_calls.dials", "2026-10-15", 38], ["cold_calls.positive_replies", "2026-10-15", 0], ["cold_calls.neutral_replies", "2026-10-15", 1],
      ["cold_calls.negative_replies", "2026-10-15", 3], ["cold_calls.follow_ups", "2026-10-15", 1],
    ]);
  });

  it("hands a list with one row per call to the AI agent, and counts it exactly once told what counts", () => {
    const calls = `Date,Prospect,Phone,Outcome
2026-10-14,Jane Doe,555-123-4567,Interested
2026-10-14,John Roe,555-222-3333,No answer
2026-10-14,Ann Poe,555-444-5555,Not interested
2026-10-15,Bob Loe,555-666-7777,Booked
2026-10-15,Kim Moe,555-888-9999,No answer
`;
    const result = read(calls, "cold-calls-october.csv");
    expect(result.people).toBe(true);
    expect(result.values).toEqual([]);
    expect(result.logs).toHaveLength(1);
    const [log] = result.logs;
    // The list keeps outcomes, never names or phone numbers.
    expect(log.columns).toEqual([{ id: "c0", header: "Outcome", numeric: false, values: [{ value: "No answer", count: 2 }, { value: "Interested", count: 1 }, { value: "Not interested", count: 1 }, { value: "Booked", count: 1 }] }]);
    expect(JSON.stringify(log)).not.toMatch(/Jane|555-/);
    const counted = countLog(log, [
      { metricKey: "cold_calls.dials", columnId: null, equals: [], amountColumnId: null },
      { metricKey: "cold_calls.positive_replies", columnId: "c0", equals: ["Interested", "Booked"], amountColumnId: null },
      { metricKey: "cold_calls.meetings_booked", columnId: "c0", equals: ["Booked"], amountColumnId: null },
      { metricKey: "instagram.views", columnId: null, equals: [], amountColumnId: null },
      { metricKey: "cold_calls.negative_replies", columnId: "c0", equals: ["Rude"], amountColumnId: null },
    ], metrics);
    expect(counted.values.map((value) => [value.metricKey, value.date, value.value])).toEqual([
      ["cold_calls.dials", "2026-10-14", 3], ["cold_calls.dials", "2026-10-15", 2],
      ["cold_calls.positive_replies", "2026-10-14", 1], ["cold_calls.positive_replies", "2026-10-15", 1],
      ["cold_calls.meetings_booked", "2026-10-14", 0], ["cold_calls.meetings_booked", "2026-10-15", 1],
    ]);
    expect(counted.values[2].evidence).toBe("1 row of 3 on 2026-10-14 where \"Outcome\" is \"Interested\" or \"Booked\"");
    expect(counted.refused.map((note) => note.reason)).toEqual(["A Instagram number from Cold calls rows", "The values to count aren't in the list"]);
  });

  it("requires exact daily Instagram viewers instead of deriving them from other columns or post counts", () => {
    const daily = read("Date,Unique Views,Estimated Audience\n2026-10-15,31,27", "instagram.csv");
    expect(daily.values).toEqual([]);
    expect(daily.questions.map(({ header }) => header)).toEqual(["Estimated Audience"]);
    expect(daily.questions[0].candidates).not.toContain("instagram.viewers");

    const posts = read("Date,Format,Viewers\n2026-10-15,Reel,10\n2026-10-15,Photo,20", "instagram.csv");
    expect(posts.values).toEqual([]);
    expect(countLog(posts.logs[0], [
      { metricKey: "instagram.viewers", columnId: null, equals: [], amountColumnId: null },
    ], metrics)).toMatchObject({
      values: [],
      refused: [{ reason: "Viewers requires an exact daily count of unique accounts" }],
    });
  });

  it("omits viewers for rows that identify an individual post", () => {
    const result = read("Date,Post ID,Viewers\n2026-10-14,post-a,38\n2026-10-15,,25\n2026-10-15,post-b,49", "instagram.csv");
    expect(result.values.map(({ metricKey, date, value }) => [metricKey, date, value])).toEqual([["instagram.viewers", "2026-10-15", 25]]);
    expect(result.notUsed).toEqual([
      { item: "Instagram row on 2026-10-14", reason: "An individual post cannot be used as the account's daily activity" },
      { item: "Instagram row on 2026-10-15", reason: "An individual post cannot be used as the account's daily activity" },
    ]);
  });

  it("rejects multi-day and per-post rows before they can become daily values, questions or log entries", () => {
    const csv = [
      "date,window,post_id,views,likes,reach,views_lifetime,likes_per_post,views_last_7_days",
      "2026-10-14,Last 7 days,,700,70,600,27,4,700",
      "2026-10-14,,post-a,300,40,200,27,4,700",
      "2026-10-14,Daily,,20,5,13,27,4,700",
    ].join("\n");
    const result = read(csv, "instagram.csv");
    expect(result.values.map(({ metricKey, value }) => [metricKey, value])).toEqual([
      ["instagram.views", 20], ["instagram.likes", 5], ["instagram.reach", 13],
    ]);
    expect(result.questions).toEqual([]);
    expect(result.logs).toEqual([]);
    expect(result.notUsed).toHaveLength(5);
    expect(pairs("date,end_date,instagram_views\n2026-10-14,2026-10-16,890")).toEqual([]);
    expect(pairs("date,metric,value\n2026-10-14,lifetime_views,410\n2026-10-14,views,20", "instagram.csv")).toEqual([
      ["instagram.views", "2026-10-14", 20],
    ]);
  });

  it("doesn't turn a missing payment or an incomplete per-caller sum into a daily total", () => {
    const [log] = read("date,amount\n2026-10-14,100\n2026-10-14,\n2026-10-15,50\n2026-10-15,0", "sales.csv").logs;
    const counted = countLog(log, [{ metricKey: "revenue.cash_collected", columnId: null, equals: [], amountColumnId: "c0" }], metrics);
    expect(counted.values).toEqual([expect.objectContaining({ date: "2026-10-15", value: 50 })]);
    expect(counted.refused[0].reason).toContain("2026-10-14");
    const result = read("date,caller,dials\n2026-10-14,A,12\n2026-10-14,B,\n2026-10-15,A,0", "cold-calls.csv");
    expect(result.values).toEqual([expect.objectContaining({ date: "2026-10-15", value: 0 })]);
    expect(result.groups[0].checks[0]).toMatchObject({ ok: false });
  });

  it("never reads a list of people, and never hands it on", () => {
    const leads = read("Name,Email,Company,Date added\nJane Doe,jane@example.com,Acme,2026-10-14\n", "dripify-leads.csv");
    expect(leads.people).toBe(true);
    expect(leads.values).toEqual([]);
    expect(read("Full name,Profile URL\nJane Doe,https://www.linkedin.com/in/jane\n", "Connections.csv").people).toBe(true);
    expect(readDailyTable("Name,Email\nJane,jane@example.com\n", "list.csv", metrics)).toMatchObject({ people: true, values: [] });
  });

  it("reads month names and settles slashed dates from the column, never from a guess", () => {
    expect(pairs("date,instagram_reach\n\"Oct 8, 2026\",5\n9 October 2026,6\n", "x.csv").map(([, date]) => date)).toEqual(["2026-10-08", "2026-10-09"]);
    expect(pairs("date,instagram_reach\n10/08/2026,5\n10/13/2026,6\n").map(([, date]) => date)).toEqual(["2026-10-08", "2026-10-13"]);
    const ambiguous = read("date,instagram_reach\n10/08/2026,5\nTotal,5\n");
    expect(ambiguous.values).toEqual([]);
    expect(ambiguous.notUsed).toEqual([
      { item: "Row \"10/08/2026\"", reason: "The date could not be read" },
      { item: "Row \"Total\"", reason: "A total or average row, not a day" },
    ]);
  });

  it("reads Markdown tables, and leaves prose to the AI reader", () => {
    expect(pairs("Reddit this week\n\n| Date | Karma | Upvotes |\n|---|---|---|\n| 2026-10-08 | 340 | 12 |\n", "notes.md")).toEqual([
      ["reddit.karma", "2026-10-08", 340], ["reddit.upvotes", "2026-10-08", 12],
    ]);
    expect(readDailyTable("Reach jumped to 2,219 on October 8 after the reel.", "notes.txt", metrics)).toBeNull();
  });

  it("keeps ISO timestamps but refuses ranges, loose date suffixes and conflicting slash date conventions", () => {
    const csv = [
      "date,instagram_views",
      "2026-10-09 to 2026-10-16,420",
      "2026-10-10 through 2026-10-12,250",
      "2026-10-11 report total,100",
      "Since October 12 2026,200",
      "10/13/2026,30", "14/10/2026,29", "01/10/2026,36",
      "2026-10-15T23:14:15.000-05:00,3",
      "2026-10-16 10:45:00,2",
    ].join("\n");
    expect(pairs(csv)).toEqual([["instagram.views", "2026-10-15", 3], ["instagram.views", "2026-10-16", 2]]);
  });

  it("splits CSV with quotes, tabs and semicolons", () => {
    expect(parseTable("a,\"b, c\",\"say \"\"hi\"\"\"\n1,2,3")).toEqual([["a", "b, c", "say \"hi\""], ["1", "2", "3"]]);
    expect(parseTable("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseTable("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("spreadsheet structure and units", () => {
  it.each([",", ";", "\t"])("ignores other separators inside quoted cells with delimiter %j", (delimiter) => {
    const other = delimiter === "," ? ";" : ",";
    const csv = [
      ["date", "views", "notes"].join(delimiter),
      ["2026-10-14", '"1,207"', '"a' + other.repeat(20) + 'b"'].join(delimiter),
      "",
      ["2026-10-15", "0", '"first line\nsecond ""line"""'].join(delimiter),
    ].join("\r\n");
    expect(pairs("\uFEFF" + csv, "instagram.csv")).toEqual([
      ["instagram.views", "2026-10-14", 1207], ["instagram.views", "2026-10-15", 0],
    ]);
  });

  it("refuses shifted values and malformed quoting without losing earlier good rows", () => {
    const result = read('date,cash_collected,deals_won\n2026-10-13,"$1,250.35",3\n2026-10-14,1,250,2\n2026-10-15,"1"23,3\n2026-10-16,"20');
    expect(result.values.map(({ date, value }) => [date, value])).toEqual([["2026-10-13", 1250.35], ["2026-10-13", 3]]);
    expect(result.notUsed).toHaveLength(3);
  });

  it("accepts only consistent thousands groups and the correct unit", () => {
    const result = pairs('date,instagram_views,cash_collected\n2026-10-13,1\u202f250,$20.50\n2026-10-14,1 23,1.00000001\n2026-10-15,$900,"1\n2"');
    expect(result).toEqual([["instagram.views", "2026-10-13", 1250], ["revenue.cash_collected", "2026-10-13", 20.5]]);
  });

  it("checks every individual operand before summing a caller day", () => {
    const csv = [
      "date,rep,deals_won,cash_collected",
      "2026-10-14,A,1.5,10.005", "2026-10-14,B,0.5,12.005",
      "2026-10-15,A,-1,-10", "2026-10-15,B,3,30",
      "2026-10-16,A,2,0.10", "2026-10-16,B,0,0.20",
    ].join("\n");
    expect(pairs(csv)).toEqual([["sales.deals_won", "2026-10-16", 2], ["revenue.cash_collected", "2026-10-16", 0.3]]);
  });

  it.each(["8,-2", "1.5,0.5", "8,\n2026-10-15,3,1", ",2"])("skips incomplete or invalid link and contact counts %s", (values) => {
    expect(pairs(`date,link_taps,contact_taps\n2026-10-14,${values}`, "instagram.csv").filter(([, date]) => date === "2026-10-14")).toEqual([]);
  });

  it("treats a contact column with no value at all as no column", () => {
    expect(pairs("date,link_taps,contact_taps\n2026-10-14,8,\n2026-10-15,3,", "instagram.csv")).toEqual([["instagram.profile_link_taps", "2026-10-14", 8], ["instagram.profile_link_taps", "2026-10-15", 3]]);
  });

  it("keeps only unambiguous dates when aliases or repeated headings disagree", () => {
    const csv = [
      "date,views,instagram.views,views",
      "2026-10-14,12,40,12",
      "2026-10-15,12,12,12",
      "2026-10-16,,40,",
    ].join("\n");
    expect(pairs(csv, "instagram.csv")).toEqual([["instagram.views", "2026-10-15", 12], ["instagram.views", "2026-10-16", 40]]);
  });

  it("keeps daily period labels and rejects alternative period and post identifiers", () => {
    const csv = [
      "date,reporting_period,post_title,views,reach_ytd,views_last_quarter",
      "2026-10-13,Day,,10,900,400",
      "2026-10-14,Last 7 days,,100,900,400",
      "2026-10-15,Day,Reel A,200,900,400",
      "2026-10/16,Daily,,300,900,400",
      "2026-10-17T00:00:00+99:99,Daily,,300,900,400",
    ].join("\n");
    const result = read(csv, "instagram.csv");
    expect(result.values).toEqual([expect.objectContaining({ metricKey: "instagram.views", date: "2026-10-13", value: 10 })]);
    expect(result.questions).toEqual([]);
  });

  it("never assigns a recognized channel to another platform because of an unknown row or a previous table", () => {
    const channels = read("channel,date,views\nLinkedIn,2026-10-14,77\nUnknown,2026-10-15,20", "instagram.csv");
    expect(channels.values).toEqual([]);
    expect(channels.questions[0].candidates).toEqual(["linkedin.impressions"]);
    const sections = pairs("date,reach,followers\n2026-10-14,21,31\n\ndate,impressions,followers\n2026-10-14,45,97");
    expect(sections).toEqual([
      ["instagram.reach", "2026-10-14", 21], ["instagram.followers", "2026-10-14", 31],
      ["linkedin.impressions", "2026-10-14", 45], ["linkedin.followers", "2026-10-14", 97],
    ]);
  });

  it("retains distinct calls with identical outcomes without exposing prospects", () => {
    const result = read("date,prospect,outcome\n2026-10-14,Alex,Busy\n2026-10-14,Charlie,Busy", "cold-calls.csv");
    expect(result.logs[0].rows).toBe(2);
    expect(JSON.stringify(result.logs[0])).not.toMatch(/Alex|Charlie/);
    expect(result.logs[0].columns[0].values).toEqual([{ value: "Busy", count: 2 }]);
  });

  it("retains numeric log columns with isolated invalid entries without revealing their raw values", () => {
    const result = read("date,customer,company,amount\n2026-10-14,Alex,Acme,0.10\n2026-10-14,Alex,Acme,0.20\n2026-10-15,Charlie,Atlas,1.001");
    expect(result.logs[0].columns).toEqual([{ id: "c0", header: "amount", numeric: true, values: null }]);
    expect(JSON.stringify(result.logs[0])).not.toMatch(/Alex|Charlie|Acme|Atlas/);
  });
});

describe("sheets that must never be saved in part", () => {
  const cash = [{ metricKey: "revenue.cash_collected", columnId: null, equals: [], amountColumnId: "c1" }];
  const day = (values: TableValue[]) => values.map((value) => [value.metricKey, value.date, value.value]);

  it("counts every payment and call, whatever lead source each one names", () => {
    const payments = read("date,source,cash_collected\n2026-10-14,LinkedIn,500\n2026-10-14,Referral,700\n2026-10-15,Referral,300", "sales.csv");
    expect(payments.values).toEqual([]);
    expect(day(countLog(payments.logs[0], cash, metrics).values)).toEqual([["revenue.cash_collected", "2026-10-14", 1200], ["revenue.cash_collected", "2026-10-15", 300]]);
    const calls = read("date,source,outcome\n2026-10-14,LinkedIn,Positive\n2026-10-14,Google Maps,No answer\n2026-10-14,,No answer\n2026-10-15,LinkedIn,No answer", "cold-calls.csv");
    expect(calls.logs).toMatchObject([{ source: "cold_calls", rows: 4 }]);
    // One sale a day still reads directly.
    expect(pairs("date,source,cash_collected\n2026-10-14,LinkedIn,500\n2026-10-15,Referral,300", "sales.csv")).toEqual([
      ["revenue.cash_collected", "2026-10-14", 500], ["revenue.cash_collected", "2026-10-15", 300],
    ]);
  });

  it.each([
    ["different amounts", "LinkedIn,2700,500", "Instagram,73,300"],
    ["equal amounts", "LinkedIn,2700,500", "Instagram,73,500"],
    ["a source the charts don't track", "LinkedIn,2700,500", "Referral,,700"],
  ])("leaves out sales that a platform column splits into %s", (_, first, second) => {
    const result = read(`date,platform,followers,cash_collected\n2026-10-14,${first}\n2026-10-14,${second}\n2026-10-15,LinkedIn,2701,90`);
    expect(result.values.some((value) => value.metricKey === "revenue.cash_collected")).toBe(false);
    expect(result.values.filter((value) => value.metricKey === "linkedin.followers")).toHaveLength(2);
    expect(result.notUsed).toContainEqual({ item: expect.stringMatching(/^Column "cash_collected"/), reason: "Split between platforms. These charts need one total for the day" });
  });

  it("never offers a split amount as the day's sales, and keeps a total given once or a running total repeated", () => {
    const amount = read("date,platform,likes,amount\n2026-10-14,LinkedIn,,500\n2026-10-14,Instagram,5,300");
    expect(amount.questions.flatMap((question) => question.candidates).filter((key) => /^(?:sales|revenue|cold_calls)\./.test(key))).toEqual([]);
    const once = pairs("date,platform,followers,cash_collected,mrr\n2026-10-14,LinkedIn,2700,500,3000\n2026-10-14,Instagram,73,,3000");
    expect(once).toContainEqual(["revenue.cash_collected", "2026-10-14", 500]);
    expect(once.filter(([key]) => key === "revenue.mrr")).toEqual([["revenue.mrr", "2026-10-14", 3000], ["revenue.mrr", "2026-10-14", 3000]]);
    // A cold-calls row fills call numbers even when the other platforms' rows say 0.
    expect(pairs("date,platform,followers,dials\n2026-10-14,LinkedIn,2700,0\n2026-10-14,Cold calls,,40")).toEqual([
      ["linkedin.followers", "2026-10-14", 2700], ["cold_calls.dials", "2026-10-14", 40],
    ]);
  });

  it.each([
    ["a weekly block", "\n\nweek,likes,comments\n2026-10-07,40,12", 5],
    ["a weekly block on the same dates", "\n\nWeek starting,likes,comments\n2026-10-14,40,12", 5],
    ["a titled list of posts", "\n\nTop posts\nPublished,Likes,Comments\n2026-10-10,140,12", 5],
    ["a titled block of totals", "\n\nWeekly totals\n2026-10-07,40,12", 5],
    ["another header with no blank line", "\nWeek starting,likes,comments\n2026-10-07,40,12", 4],
    ["a note", "\n\nExported from Meta on 2026-10-17", 5],
  ])("ends the daily table at %s", (_, below, line) => {
    const result = read(`date,likes,comments\n2026-10-14,5,1\n2026-10-15,6,2${below}`, "instagram.csv");
    expect(day(result.values)).toEqual([
      ["instagram.likes", "2026-10-14", 5], ["instagram.comments", "2026-10-14", 1],
      ["instagram.likes", "2026-10-15", 6], ["instagram.comments", "2026-10-15", 2],
    ]);
    expect(result.notUsed).toEqual([{ item: expect.stringMatching(new RegExp(`^From row ${line}, "`)), reason: "Another table or section without a daily date column, so this part wasn't read" }]);
  });

  it("reads on after blank lines, totals, units and a row that is missing its date", () => {
    const days = [["instagram.likes", "2026-10-14", 5], ["instagram.likes", "2026-10-15", 6]];
    expect(pairs("date,likes\n\n2026-10-14,5\n\n\n2026-10-15,6", "instagram.csv")).toEqual(days);
    expect(pairs("date,likes\n2026-10-14,5\n\nTotal,5\n2026-10-15,6", "instagram.csv")).toEqual(days);
    expect(pairs("date,likes\n(UTC),count\n2026-10-14,5\n2026-10-15,6", "instagram.csv")).toEqual(days);
    expect(pairs("date,platform,likes\n2026-10-14,Instagram,5\nTBD,Instagram,pending\n2026-10-15,Instagram,6")).toEqual(days);
  });

  it("ignores trailing commas but still refuses a row whose numbers have shifted", () => {
    const result = read("date,platform,likes\n2026-10-14,instagram,5,\n2026-10-15,instagram,6,,\n\n2026-10-16,instagram,1,250");
    expect(day(result.values)).toEqual([["instagram.likes", "2026-10-14", 5], ["instagram.likes", "2026-10-15", 6]]);
    expect(result.notUsed).toEqual([{ item: "Row 5", reason: "More cells than headings. Put quotes around numbers or notes containing commas." }]);
  });

  it("reads an account's own daily sheet, and asks about a sheet with one payment a day", () => {
    expect(pairs("date,platform,account_name,status,followers,likes\n2026-10-14,instagram,ajani,final,73,5\n2026-10-15,instagram,ajani,final,74,6")).toHaveLength(4);
    const single = read("date,client,amount\n2026-10-14,Smith,500\n2026-10-15,Oak,300");
    expect(single.questions.map((question) => [question.header, question.cells.map((cell) => cell.value)])).toEqual([["amount", [500, 300]]]);
    // Two clients on one day are two events, even with equal numbers.
    expect(read("date,client,amount\n2026-10-14,Smith,500\n2026-10-14,Oak,500").logs[0].rows).toBe(2);
    expect(pairs("date,client,deals_won\n2026-10-14,Smith,1\n2026-10-14,Oak,1")).toEqual([]);
  });

  it("uses the date beside a weekday, and never takes 1.000 for one", () => {
    expect(pairs("Day,Date,Likes\nWednesday,2026-10-14,5\nThursday,2026-10-15,6", "instagram.csv")).toEqual([["instagram.likes", "2026-10-14", 5], ["instagram.likes", "2026-10-15", 6]]);
    expect(["1.000", "12.500", "-1.000", "$1.250"].map((raw) => parseNumber(raw))).toEqual([null, null, null, null]);
    expect(["1.5", "1.50", "0.500", "1,250.500", "1,250"].map((raw) => parseNumber(raw))).toEqual([1.5, 1.5, 0.5, 1250.5, 1250]);
  });

  it("keeps business and account names out of what the AI agent sees", () => {
    const [log] = read("date,business,owner,outcome\n2026-10-14,Smith Roofing,Dana,Busy\n2026-10-14,Smith Roofing,Dana,Busy\n2026-10-14,Oak Cafe,Lee,Interested", "cold-calls.csv").logs;
    expect(log.rows).toBe(3);
    expect(log.columns.map((column) => column.header)).toEqual(["outcome"]);
    expect(JSON.stringify(log)).not.toMatch(/Smith|Oak|Dana|Lee/);
  });
});

describe("files people really keep", () => {
  const studio = "Date,Views,Watch time (hours),Subscribers,Impressions,Impressions click-through rate (%)\n2026-10-14,120,4.1234,1,900,4.2\n2026-10-15,130,6.2517,2,950,4.0";
  const table = "date,followers,likes,comments\n2026-10-14,100,3,1\n2026-10-15,101,4,2\n";
  const markdown = "| Date | Followers | Likes |\n|---|---|---|\n| 2026-10-14 | 100 | 3 |\n";
  const sources = (text: string, file?: string) => [...new Set(read(text, file).values.map((value) => value.metricKey.split(".")[0]))];
  const dials = (text: string) => read(text, "cold-calls.csv").values.filter((value) => value.metricKey === "cold_calls.dials").map((value) => [value.date.slice(8), value.value]);

  it("reads YouTube Studio's own table as YouTube, never LinkedIn or Instagram", () => {
    expect(pairs(studio, "Table data.csv")).toEqual([["youtube.views", "2026-10-14", 120], ["youtube.views", "2026-10-15", 130]]);
    expect(pairs("Date,Views,Impressions\n2026-10-14,120,900", "Table data.csv")).toEqual([]);
  });

  it("never takes a signed change as a running total", () => {
    for (const [file, header] of [["instagram.csv", "followers"], ["youtube.csv", "total subscribers"], ["reddit.csv", "karma"], ["revenue.csv", "mrr"]]) {
      const result = read(`date,${header}\n2026-10-14,+60\n2026-10-15,+1`, file);
      expect(result.values).toEqual([]);
      expect(result.notUsed).toHaveLength(2);
    }
    expect(read("date,followers\n2026-10-14,+3").questions).toEqual([]);
  });

  it("takes the platform from a plain heading or the file name, never from a passing remark", () => {
    expect(sources(`LinkedIn is not connected\n\nDaily table\n\n${table}`, "instagram-daily.csv")).toEqual(["instagram"]);
    expect(sources(`Same layout as the Instagram file\n\nPage: Ajani Automation\n\n${table}`, "linkedin.csv")).toEqual(["linkedin"]);
    expect(sources(`# Instagram and LinkedIn\n\n## Instagram\n\n${markdown}\nInstagram grew faster than LinkedIn.\n\n## LinkedIn\n\n${markdown}`, "report.md")).toEqual(["instagram", "linkedin"]);
    // A remark that contradicts the file name settles nothing.
    expect(pairs(`LinkedIn is not connected\n${table}`, "instagram.csv").some(([key]) => String(key).startsWith("linkedin."))).toBe(false);
  });

  it("reads a day's totals even when the sheet names people, and still lists repeated payments", () => {
    expect(dials("Date,Name,Dials,Status\n2026-10-14,David,40,Done\n2026-10-15,David,35,Done")).toEqual([["14", 40], ["15", 35]]);
    expect(pairs("date,transaction_id,cash_collected\n2026-10-14,T1,500\n2026-10-15,T2,300", "payments.csv")).toHaveLength(2);
    expect(read("date,transaction_id,cash_collected\n2026-10-14,T1,500\n2026-10-14,T2,500", "payments.csv")).toMatchObject({ values: [], logs: [{ rows: 2 }] });
    // An unpaid row beside a paid one is never read as cash without a decision.
    expect(pairs("date,client,status,cash_collected\n2026-10-14,Oak,Paid,500\n2026-10-15,Elm,Unpaid,300", "payments.csv")).toEqual([]);
  });

  it.each(["Weekend,off,off", "Christmas,closed,", "Sat,off,off\nSun,off,off"])("reads on after the remark %j", (remark) => {
    expect(dials(`date,dials,positive\n2026-10-14,40,3\n${remark}\n2026-10-17,35,2\n2026-10-18,30,1`)).toEqual([["14", 40], ["17", 35], ["18", 30]]);
  });

  it.each(["closed,,", ",,", "~40,2,4"])("reads on after a remark when the next day is %j", (next) => {
    expect(dials(`date,dials,positive,neutral\n2026-10-13,41,3,5\n2026-10-14,40,3,5\nWeekend,off,off,off\n2026-10-17,${next}\n2026-10-18,35,2,4\n2026-10-19,30,1,3`)).toEqual([["13", 41], ["14", 40], ["18", 35], ["19", 30]]);
  });

  it.each([["paid", "Yes", "No"], ["Paid?", "Yes", "No"], ["invoice", "Paid", "Unpaid"], ["money in", "Received", "Pending"]])("tells the AI agent which payments under %j aren't paid", (header, yes, no) => {
    const [log] = read(`date,client,amount,${header}\n2026-10-14,Oak,500,${yes}\n2026-10-14,Elm,300,${no}\n2026-10-15,Oak,200,${yes}\n2026-10-15,Elm,100,${yes}`, "payments.csv").logs;
    expect(log.columns.find((column) => column.header === header)?.values).toEqual([{ value: yes, count: 3 }, { value: no, count: 1 }]);
  });

  it("asks when a list of platforms stands above one table", () => {
    const result = read(`Platforms\nInstagram\nLinkedIn\n\n${table}`, "daily.csv");
    expect(result.values).toEqual([]);
    expect(result.questions.length).toBeGreaterThan(0);
  });

  it.each(["LinkedIn (Ajani Automation)", "LinkedIn: Olakunle Ajani", "LinkedIn - not connected", "YouTube channel", "LinkedIn newsletter", "LinkedIn and YouTube", "Twitter / X"])("asks when Instagram and %j both stand above one table", (second) => {
    for (const lines of [`Instagram\n${second}`, `${second}\nInstagram`]) {
      const result = read(`${lines}\n${table}`, "numbers.csv");
      expect(result.values).toEqual([]);
      expect(result.questions.length).toBeGreaterThan(0);
    }
  });

  it("keeps the file name's platform under a list, and a heading's under a sentence", () => {
    expect(sources(`Instagram\nLinkedIn (Ajani Automation)\n${table}`, "linkedin-daily.csv")).toEqual(["linkedin"]);
    expect(sources(`LinkedIn is not connected.\n\nInstagram\n${table}`, "numbers.csv")).toEqual(["instagram"]);
  });

  it.each([
    ["day first", "30/11/2026,40,3\n01/12/2026,41,3\nWeekend,off,\n05/12/2026,50,4", ["30", "01", "05"]],
    ["day first, newest first", "02/12/2026,40,3\n01/12/2026,41,3\nWeekend,off,\n27/11/2026,50,4\n26/11/2026,51,4", ["26", "27", "01", "02"]],
    ["slightly out of order", "2026-12-04,40,3\n2026-12-03,41,3\n2026-12-05,42,3\nWeekend,off,\n2026-12-07,50,4", ["03", "04", "05", "07"]],
    ["a remark with a column's name in it", "2026-12-04,40,3\nTravel,posts,paused\n2026-12-07,50,4", ["04", "07"]],
  ])("reads every day around a remark: %s", (_, days, wanted) => {
    expect(dials(`date,dials,positive\n${days}`).map(([day]) => day)).toEqual(wanted);
  });

  const payments = (header: string, unpaid: string) => `date,client,amount,${header}\n2026-10-14,Oak,1000,Paid\n2026-10-14,Elm,2500,"${unpaid}"\n2026-10-15,Fir,800,Paid\n2026-10-15,Ash,1200,Paid`;
  const cash = metrics.find((metric) => metric.key === "revenue.cash_collected")!;
  const everyRow = (log: { columns: Array<{ id: string; header: string }> }) => ({ metricKey: cash.key, columnId: null, equals: [], amountColumnId: log.columns.find((column) => column.header === "amount")!.id });

  it.each(["Invoice", "Payment", "Deposit", "Progress", "Money", "Bank", "Charge", "Status", "Stage", "Notes"])("never adds up unpaid rows under %j without a warning", (header) => {
    for (const unpaid of ["Outstanding", "Awaiting payment", "Pending", "Waiting on Elm, overdue"]) {
      const [log] = read(payments(header, unpaid), "payments.csv").logs;
      expect(unpaidDoubt(log, everyRow(log), cash)).toMatch(/money that arrived/);
    }
  });

  it("names the columns it kept back, and trusts a rule that keeps to paid rows", () => {
    const [kept] = read(payments("Where it stands", "With their accountant"), "payments.csv").logs;
    expect(kept.hidden).toEqual(["Where it stands"]);
    const [log] = read(payments("Invoice", "Outstanding"), "payments.csv").logs;
    expect(log.hidden).toEqual([]);
    expect(unpaidDoubt(log, { ...everyRow(log), columnId: log.columns.find((column) => column.header === "Invoice")!.id, equals: ["Paid"] }, cash)).toBeNull();
    const [clean] = read("date,client,amount\n2026-10-14,Oak,500\n2026-10-14,Elm,300", "payments.csv").logs;
    expect(unpaidDoubt(clean, everyRow(clean), cash)).toBeNull();
  });

  const ticks = (text: string, fileName = "payments.csv") => read(text, fileName).values.filter((value) => value.metricKey === cash.key).map((value) => [value.value, !value.doubt]);

  it.each([
    ["payment status", "Pending"], ["Paid?", "No"], ["Paid (Yes/No)", "No"], ["Paid (Y/N)", "N"], ["Paid yet?", "No"], ["Paid in full?", "No"], ["Payment received (yes/no)", "No"], ["Payment made?", "No"],
    ["invoice", "Outstanding"], ["invoice", "Awaiting bank transfer"], ["invoice", "Due 5 Jan"], ["invoice", "Overdue by 10 days"], ["invoice", "50% paid"], ["invoice", "Sent 3 Dec"], ["invoice", "Late - chasing"], ["invoice", "With their accountant"], ["invoice", ""], ["invoice", "Paid later"], ["invoice", "Paid - bounced"], ["invoice", "No"],
    ["Payment complete?", "No"], ["Payment confirmed?", "No"], ["Received payment?", "No"], ["Paid already?", "No"], ["Did they pay?", "No"], ["date paid", ""], ["payment platform", "Whop - pending"], ["payment date", "Not yet"], ["paid via", "TBC"],
    ["status", "Unpaid"], ["status", "In progress"], ["overdue", "Yes"], ["notes", "still outstanding"], ["payment type", "Invoice - not received"],
  ])("unticks only the unpaid day's cash: %j = %j", (header, unpaid) => {
    const paid = /no\)|n\)|\?/i.test(header) ? "Yes" : header === "overdue" ? "No" : "Paid";
    const days = [["14", 500, paid], ["15", 200, unpaid], ["16", 300, paid]];
    const wanted = [[500, true], [200, false], [300, true]];
    expect(ticks(`date,cash collected,${header}\n${days.map(([day, value, state]) => `2026-10-${day},${value},${state}`).join("\n")}`)).toEqual(wanted);
    expect(ticks(`date,closer,cash collected,${header}\n${days.map(([day, value, state]) => `2026-10-${day},Sam,${value},${state}`).join("\n")}`)).toEqual(wanted);
    const mixed = read(`date,dials,linkedin followers,cash collected,${header}\n${days.map(([day, value, state]) => `2026-10-${day},40,900,${value},${state}`).join("\n")}`);
    expect(mixed.values).toHaveLength(9);
    expect(mixed.values.filter((value) => value.doubt).map((value) => [value.metricKey, value.value])).toEqual([[cash.key, 200]]);
  });

  it("keeps the doubt on the unpaid day of an amount the owner or the AI agent has to name", () => {
    for (const money of ["amount", "sales", "cash in", "sum", "deal size", "commission"]) for (const person of ["client", "closer"]) {
      const { questions, values } = read(`date,${person},${money},invoice\n2026-10-14,Oak,1000,Paid\n2026-10-15,Elm,2500,Outstanding\n2026-10-16,Fir,800,Paid`, "payments.csv");
      const cells = [...values, ...questions.flatMap((question) => question.cells)];
      expect(cells.map((cell) => [cell.value, Boolean(cell.doubt)])).toEqual([[1000, false], [2500, true], [800, false]]);
    }
    const [unknown] = read("date,client,amount,where it stands\n2026-10-14,Oak,1000,Paid\n2026-10-15,Elm,2500,With accountant", "payments.csv").questions;
    expect(unknown.unread).toEqual(["where it stands"]);
    const [settled] = read("date,client,amount,payment status\n2026-10-14,Oak,1000,Paid\n2026-10-15,Elm,2500,Paid", "payments.csv").questions;
    expect(settled).toMatchObject({ unread: [] });
  });

  it.each(["Payment plan", "Deposit", "Paid ads", "Payment issues", "Charge back?", "Refund received", "Invoice sent"])("reads cash beside an ordinary No under %j", (header) => {
    expect(ticks(`date,client,cash collected,${header}\n2026-10-14,Oak,100,No\n2026-10-15,Elm,200,Yes\n2026-10-16,Fir,300,No`)).toEqual([[100, true], [200, true], [300, true]]);
  });

  it.each([["Payment date", "3 Dec"], ["Payment platform", "Whop"], ["Payment source", "Fanbasis"], ["Bank account", "Chase"], ["Paid by", "Card"], ["Payment status", "Confirmed"], ["Payment status", "Paid via Chase"], ["Payment status", "Paid by partner"], ["Payment status", "Paid on due date"], ["Payment status", "PIF"], ["Paid?", "✅"], ["Invoice", "INV-1001"]])("doesn't question cash beside %j = %j", (header, value) => {
    expect(ticks(`date,client,cash collected,${header}\n2026-10-14,Oak,100,${value}\n2026-10-15,Elm,200,${value}`)).toEqual([[100, true], [200, true]]);
  });

  it("warns when a counted row's paid column is blank, and names text no rule understood", () => {
    const [log] = read("date,client,amount,Paid?\n2026-10-14,Oak,1000,Yes\n2026-10-14,Elm,2500,", "payments.csv").logs;
    expect(unpaidDoubt(log, everyRow(log), cash)).toMatch(/money that arrived/);
    const [amount] = read("date,client,amount,invoice,where it stands\n2026-10-14,Oak,1000,Paid,In bank\n2026-10-15,Elm,2500,Outstanding,Chasing them\n2026-10-16,Fir,800,Paid,With accountant", "payments.csv").questions;
    expect(amount.unread).toEqual(["where it stands"]);
  });

  it("never drops a sheet's numbers over a status", () => {
    expect(ticks("date,dials,deal value,cash collected,payment status\n2026-10-14,40,1000,1000,Paid\n2026-10-15,41,500,0,Pending")).toEqual([[1000, true], [0, true]]);
    expect(ticks("date,client,invoice amount,cash collected,payment status\n2026-10-14,Oak,1000,1000,Paid\n2026-10-15,Elm,500,0,Pending")).toEqual([[1000, true], [0, true]]);
    expect(ticks("date,dials,cash collected,status\n2026-10-14,40,100,Done\n2026-10-15,41,200,In progress")).toEqual([[100, true], [200, false]]);
    expect(ticks("date,cash collected,payment,invoice\n2026-10-14,100,Stripe,1001\n2026-10-15,200,Bank transfer,INV-1002")).toEqual([[100, true], [200, true]]);
    expect(read("date,reach,likes,total views,status\n2026-10-14,40,3,100,Posted\n2026-10-15,41,4,120,Scheduled", "instagram.csv")).toMatchObject({ questions: [{ header: "total views" }] });
    expect(read("date,client,amount,mrr,invoice\n2026-10-14,Oak,100,900,Paid\n2026-10-14,Elm,200,900,Outstanding", "payments.csv").logs[0].columns.map((column) => column.header)).toContain("amount");
  });

  it("warns about a list whose Paid (Yes/No) column wasn't used", () => {
    const [log] = read("date,client,amount,Paid (Yes/No)\n2026-10-14,Oak,1000,Yes\n2026-10-14,Elm,2500,No", "payments.csv").logs;
    expect(unpaidDoubt(log, everyRow(log), cash)).toMatch(/money that arrived/);
    expect(unpaidDoubt(log, { ...everyRow(log), columnId: "c1", equals: ["Yes"] }, cash)).toBeNull();
  });

  it("doesn't take finished work for a paid invoice, or warn about how a payment was made", () => {
    const [log] = read("date,client,amount,work status,invoice\n2026-10-14,Oak,1000,Done,Paid\n2026-10-14,Elm,2500,Done,Outstanding", "payments.csv").logs;
    expect(unpaidDoubt(log, { ...everyRow(log), columnId: log.columns.find((column) => column.header === "work status")!.id, equals: ["Done"] }, cash)).toContain("invoice");
    const [plain] = read("date,client,amount,payment method,project\n2026-10-14,Oak,1000,Stripe,Site\n2026-10-14,Elm,2500,Bank transfer,App", "payments.csv").logs;
    expect(unpaidDoubt(plain, everyRow(plain), cash)).toBeNull();
  });

  it("does not take a column named Closed for a day off", () => {
    expect(dials("date,dials,positive\n2026-10-14,40,3\n2026-10-15,41,3\nLogged,Dials,Closed\n2026-10-16,900,8")).toEqual([["14", 40], ["15", 41]]);
  });

  it("reads daily cash beside columns that say nothing about payment", () => {
    expect(ticks("date,cash collected,mood\n2026-10-14,500,open\n2026-10-15,200,late")).toEqual([[500, true], [200, true]]);
  });

  it("does not read a second table as more days", () => {
    expect(dials("date,dials,positive\n2026-10-14,40,3\nPosted,Format,Owner\n2026-10-15,7,8")).toEqual([["14", 40]]);
    expect(dials("date,dials,positive\n2026-10-14,40,3\n2026-10-15,41,3\nGoal,plan,plan\n2026-10-14,7,8")).toEqual([["14", 40], ["15", 41]]);
  });

  it("reads a daily sheet that notes the day's post, but not a list of posts", () => {
    expect(pairs("date,followers,post url\n2026-10-14,100,\n2026-10-15,101,https://instagram.com/p/b", "instagram.csv")).toHaveLength(2);
    expect(pairs("date,posts published,post link\n2026-10-14,1,https://linkedin.com/a\n2026-10-15,0,", "linkedin.csv")).toHaveLength(2);
    expect(pairs("date,likes,post url\n2026-10-14,100,https://instagram.com/p/a", "instagram.csv")).toEqual([]);
  });

  it.each(["2026-10-14 Wed", "2026-10-14 (Wednesday)", "2026-10-14 12:00 AM", "2026-10-14 23:59 CST", "2026-10-14 00:00:00 UTC", "2026-10-14 00:00:00+00", "Weds, Oct 14, 2026"])("reads the date %j", (date) => {
    expect(pairs(`date,likes\n"${date}",5`, "instagram.csv")).toEqual([["instagram.likes", "2026-10-14", 5]]);
  });

  it("leaves out only the days a source column really splits", () => {
    expect(pairs("date,source,closer,sales_calls\n2026-10-14,LinkedIn,David,2\n2026-10-14,LinkedIn,Sam,3\n2026-10-15,LinkedIn,David,1", "sales.csv").map(([, , value]) => value)).toEqual([5, 1]);
    const cash = read("date,source,cash_collected\n2026-10-14,LinkedIn,1500\n2026-10-15,LinkedIn,700\n2026-10-15,Instagram,300\n2026-10-16,Instagram,900", "revenue.csv");
    expect(cash.values.map((value) => [value.date, value.value])).toEqual([["2026-10-14", 1500], ["2026-10-16", 900]]);
    expect(cash.notUsed.some((note) => note.item.startsWith("Cash collected on 2026-10-15"))).toBe(true);
    expect(read("date,source,outcome\n2026-10-14,LinkedIn,Busy\n2026-10-14,Cold call,Busy\n2026-10-14,Cold call,Interested", "cold-calls.csv").logs).toMatchObject([{ source: "cold_calls", rows: 3 }]);
  });

  it("copes with a day's period in hours, typed quotes, stray notes and how a day was entered", () => {
    expect(pairs("date,period,reach\n2026-10-14,24h,50\n2026-10-15,24 hours,61", "instagram.csv")).toHaveLength(2);
    expect(pairs('date,likes,notes\n2026-10-14,5,"Launch" day\n2026-10-15,6,', "instagram.csv")).toHaveLength(2);
    expect(pairs("date,likes\n2026-10-14,5,good day\n2026-10-15,6", "instagram.csv")).toHaveLength(2);
    expect(pairs("date,likes,comments\n2026-10-14,1,250,good day", "instagram.csv")).toEqual([]);
    expect(pairs("date,followers,source\n2026-10-14,140,Instagram\n2026-10-15,141,Manual", "instagram.csv")).toHaveLength(2);
  });

  it("hands on text only from columns that sort rows into kinds", () => {
    for (const header of ["who", "practice", "payer", "description", "lead company"]) {
      const result = read(`date,${header},outcome\n2026-10-14,Ann Lee,Busy\n2026-10-14,Ann Lee,Interested\n2026-10-14,Oak Law,Busy`, "cold-calls.csv");
      expect(result.logs[0].columns.map((column) => column.header)).toEqual(["outcome"]);
    }
  });
});
