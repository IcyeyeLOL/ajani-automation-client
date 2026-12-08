import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/admin/session", () => ({ requireAdminSession: mocks.authorize }));
vi.mock("@/lib/bot-health/read", () => ({ readBotHealth: mocks.read }));
vi.mock("@/lib/bot-health/heartbeat", () => ({ BOT_HEALTH_TASKS: ["request", "check"] }));
vi.mock("@/components/admin/builds-shell", () => ({ AdminBuildsShell: ({ children }: { children: ReactNode }) => children }));

import BotHealthPage from "./page";

const OBSERVED = "2026-12-08T17:09:00Z";
const RECEIVED = "2026-12-08T17:10:00Z";
const health = {
  status: "available",
  loadedAt: Date.parse("2026-12-08T17:20:00Z"),
  observation: {
    host_id: "linkedin-laptop",
    observed_at: OBSERVED,
    received_at: RECEIVED,
    expired_receipts: 3,
    request_registered: true,
    request_last_result: 0,
    request_last_run_at: OBSERVED,
    request_next_run_at: null,
    check_registered: null,
    check_last_result: null,
    check_last_run_at: null,
    check_next_run_at: null,
  },
  receipts: {
    request: [{
      id: "8d576b47-3f97-4a45-8dd8-000000000001",
      started_at: "2026-12-08T17:00:00Z",
      finished_at: "2026-12-08T17:01:00Z",
      outcome: "action_required",
      archive_state: "request_retry",
      launch_trigger: "unverified",
    }],
    check: [],
  },
};

beforeEach(() => {
  mocks.authorize.mockResolvedValue("test-owner");
  mocks.read.mockResolvedValue(health);
});

afterEach(() => {
  mocks.authorize.mockReset();
  mocks.read.mockReset();
});

describe("Bot Health page", () => {
  it("requires owner admin access before requesting telemetry", async () => {
    mocks.authorize.mockRejectedValueOnce(new Error("Access denied"));
    await expect(BotHealthPage()).rejects.toThrow("Access denied");
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("shows received time separately and does not equate a scheduler success with a functional result", async () => {
    const html = renderToStaticMarkup(await BotHealthPage());
    expect(html).toContain("Reporting");
    expect(html).toContain("Last heartbeat received");
    expect(html).toContain(RECEIVED);
    expect(html).toContain(OBSERVED);
    expect(html).toContain("LinkedInFollowup-Request");
    expect(html).toContain("LinkedInFollowup-Check");
    expect(html).toContain("Last scheduler result");
    expect(html).toContain("Action required");
    expect(html).toContain("Request retry");
    expect(html).toContain("Unverified");
    expect(html).toContain("Unknown");
    expect(html).toContain("Expired receipts reported");
  });

  it("marks the heartbeat delayed based on when the server last accepted it", async () => {
    mocks.read.mockResolvedValueOnce({ ...health, loadedAt: Date.parse("2026-12-08T17:36:00Z") });
    expect(renderToStaticMarkup(await BotHealthPage())).toContain("Heartbeat delayed");
  });

  it("distinguishes absent receipts from an unavailable database", async () => {
    mocks.read.mockResolvedValueOnce({ status: "waiting" }).mockResolvedValueOnce({ status: "unavailable" });
    expect(renderToStaticMarkup(await BotHealthPage())).toContain("Waiting for the laptop");
    expect(renderToStaticMarkup(await BotHealthPage())).toContain("temporarily unavailable");
  });
});
