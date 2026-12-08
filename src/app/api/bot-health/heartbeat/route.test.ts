import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));

import * as route from "@/app/api/bot-health/heartbeat/route";
import { BOT_HEALTH_MAX_BODY_BYTES } from "@/lib/bot-health/heartbeat";

const KEY = "x_A-0".repeat(10);
const HOST = "linkedin-laptop";
const NOW = "2026-12-08T17:10:00.000Z";

function receiptFor(index: number) {
  return {
    id: `8d576b47-3f97-4a45-8dd8-${index.toString(16).padStart(12, "0")}`,
    task: "request",
    startedAt: "2026-12-08T17:00:00.1234567Z",
    finishedAt: "2026-12-08T17:01:00Z",
    outcome: "requested",
    archiveState: "requested",
    trigger: "scheduled",
  };
}

function report() {
  return {
    version: 1,
    hostId: HOST,
    observedAt: NOW,
    expiredReceipts: 2_147_483_647,
    tasks: {
      request: { registered: true, lastResult: 4_294_967_295, lastRunAt: "2026-12-08T17:00:00.000Z", nextRunAt: "2026-12-14T17:00:00Z" },
      check: { registered: null, lastResult: null, lastRunAt: null, nextRunAt: null },
    },
    receipts: [receiptFor(1)],
  };
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://ajaniflow.com/api/bot-health/heartbeat", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json", ...headers },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  vi.stubEnv("AJANI_BOT_HEALTH_KEY", KEY);
  vi.stubEnv("AJANI_BOT_HEALTH_HOST_ID", HOST);
  mocks.rpc.mockResolvedValue({ data: null, error: null });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  mocks.rpc.mockReset();
});

describe("LinkedIn bot heartbeat", () => {
  it("exports only POST and refuses an absent or invalid server configuration", async () => {
    expect(route).not.toHaveProperty("GET");
    vi.stubEnv("AJANI_BOT_HEALTH_KEY", "a".repeat(42));
    expect((await route.POST(post(report()))).status).toBe(404);
    vi.stubEnv("AJANI_BOT_HEALTH_KEY", "a".repeat(43) + "\n");
    expect((await route.POST(post(report()))).status).toBe(404);
    vi.stubEnv("AJANI_BOT_HEALTH_KEY", KEY);
    vi.stubEnv("AJANI_BOT_HEALTH_HOST_ID", "some laptop");
    expect((await route.POST(post(report()))).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("authenticates before reading or writing the request body", async () => {
    for (const authorization of ["", KEY, `Bearer ${KEY}a`]) {
      const request = post(report(), { authorization });
      expect((await route.POST(request)).status).toBe(401);
      expect(request.bodyUsed).toBe(false);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("acknowledges a complete batch after the store accepts it", async () => {
    const receipts = Array.from({ length: 48 }, (_, index) => receiptFor(index));
    const payload = { ...report(), receipts };
    const response = await route.POST(post(payload, { "content-type": "application/json; charset=utf-8" }));
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("record_bot_health_heartbeat", {
      p_host_id: HOST,
      p_observed_at: NOW,
      p_expired_receipts: payload.expiredReceipts,
      p_tasks: payload.tasks,
      p_receipts: receipts,
    });
  });

  it("accepts old observations and liveness reports even when there are no receipts", async () => {
    const response = await route.POST(post({ ...report(), observedAt: "2026-12-01T00:00:00Z", receipts: [] }));
    expect(response.status).toBe(204);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("record_bot_health_heartbeat", expect.objectContaining({ p_receipts: [] }));
  });

  it("accepts an unfinished check receipt with an unknown trigger", async () => {
    const receipt = {
      ...receiptFor(1), task: "check", finishedAt: null,
      outcome: "running", archiveState: "checking", trigger: "unverified",
    };
    const response = await route.POST(post({ ...report(), receipts: [receipt] }));
    expect(response.status).toBe(204);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("record_bot_health_heartbeat", expect.objectContaining({ p_receipts: [receipt] }));
  });

  it("refuses wrong hosts, timestamps, fields, labels and receipt counts without exposing data", async () => {
    const payload = report();
    const received = payload.receipts[0];
    const invalidReports = [
      { ...payload, version: 2 },
      { ...payload, hostId: "different-host" },
      { ...payload, observedAt: "2026-12-08T17:15:00.001Z" },
      { ...payload, observedAt: "2026-12-08T17:10Z" },
      { ...payload, observedAt: "2026-11-31T17:10:00Z" },
      { ...payload, observedAt: "2026-12-08T11:10:00-06:00" },
      { ...payload, expiredReceipts: -1 },
      { ...payload, source: "private-field-value" },
      { ...payload, tasks: { ...payload.tasks, check: { ...payload.tasks.check, lastResult: 4_294_967_296 } } },
      { ...payload, tasks: { ...payload.tasks, check: { ...payload.tasks.check, path: "private-field-value" } } },
      { ...payload, receipts: [{ ...received, id: received.id.toUpperCase() }] },
      { ...payload, receipts: [{ ...received, task: "other" }] },
      { ...payload, receipts: [{ ...received, trigger: "manual" }] },
      { ...payload, receipts: [{ ...received, archiveState: "unknown_archive" }] },
      { ...payload, receipts: [{ ...received, finishedAt: received.startedAt.replace("7Z", "6Z") }] },
      { ...payload, receipts: [{ ...received, finishedAt: null }] },
      { ...payload, receipts: [{ ...received, outcome: "running" }] },
      { ...payload, receipts: [{ ...received, rawPath: "private-field-value" }] },
      { ...payload, receipts: [received, received] },
      { ...payload, receipts: Array.from({ length: 49 }, (_, index) => receiptFor(index)) },
    ];
    for (const value of invalidReports) {
      const response = await route.POST(post(value));
      expect(response.status, JSON.stringify(value)).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: "Invalid heartbeat" });
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON, incorrect media types and bodies above the byte limit", async () => {
    expect((await route.POST(post(report(), { "content-type": "application/jsonp" }))).status).toBe(415);
    expect((await route.POST(post("{not json"))).status).toBe(400);
    expect((await route.POST(post(report(), { "content-length": String(BOT_HEALTH_MAX_BODY_BYTES + 1) }))).status).toBe(413);
    expect((await route.POST(post("€".repeat(12_000), { "content-length": "1" }))).status).toBe(413);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("never acknowledges an RPC refusal or rejected connection", async () => {
    mocks.rpc.mockResolvedValueOnce({ error: { message: "private database error" } });
    mocks.rpc.mockRejectedValueOnce(new Error("private connection error"));
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await route.POST(post(report()));
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({ error: "Heartbeat unavailable" });
    }
  });
});
