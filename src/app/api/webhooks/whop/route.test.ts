import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({ retrieve: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@whop/sdk", async (importOriginal) => ({
  ...await importOriginal<typeof import("@whop/sdk")>(),
  WhopClient: class { payments = { retrieve: mocks.retrieve }; },
}));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));

const buildId = "5210b79a-90eb-4218-82c2-32d7eea6f429";
const secret = "ws_synthetic_webhook_signing_key";

function signedWebhook(valid = true) {
  vi.stubEnv("WHOP_API_KEY", "synthetic");
  vi.stubEnv("WHOP_ACCOUNT_ID", "biz_test");
  vi.stubEnv("WHOP_BUILD_PRODUCT_ID", "prod_test");
  vi.stubEnv("WHOP_WEBHOOK_SECRET", secret);
  const body = JSON.stringify({ type: "payment.succeeded", data: { id: "pay_test" } });
  const id = "msg_test";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secret).update(`${id}.${timestamp}.${body}`).digest("base64");
  return new Request("https://example.com/api/webhooks/whop", {
    method: "POST", body,
    headers: { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": "v1," + (valid ? signature : "bad") },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("Whop payment webhook", () => {
  it("refuses an unverified webhook before requesting payment data", async () => {
    expect((await POST(signedWebhook(false))).status).toBe(401);
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });

  it("records the independently verified payment in integer cents", async () => {
    mocks.retrieve.mockResolvedValue({
      id: "pay_test", account_id: "biz_test", product_id: "prod_test",
      status: "paid", paid_at: "2026-11-15T12:00:00Z", checkout_configuration_id: "ch_test",
      metadata: { ajani_build_id: buildId },
      subtotal: { amount: "120.25", currency: "usd" }, total: { amount: "125.99", currency: "usd" },
    });
    mocks.rpc.mockResolvedValue({ data: true, error: null });

    expect((await POST(signedWebhook())).status).toBe(204);
    expect(mocks.rpc).toHaveBeenCalledWith("record_whop_build_payment", {
      p_build: buildId, p_payment: "pay_test", p_checkout: "ch_test",
      p_subtotal: 12025, p_total: 12599, p_paid_at: "2026-11-15T12:00:00Z",
    });
  });
});
