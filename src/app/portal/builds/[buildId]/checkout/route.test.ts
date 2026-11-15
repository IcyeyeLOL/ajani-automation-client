import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), from: vi.fn(), rpc: vi.fn(), createCheckout: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/clerk/config", () => ({ hasClerkCredentials: () => true }));
vi.mock("@/lib/clerk/provisioning", () => ({
  provisionClerkWorkspace: async () => ({ organizationId: "org_client" }),
}));
vi.mock("@/lib/notifications/build-message", () => ({ appUrl: () => "https://example.com" }));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock("@/lib/billing/whop", async (original) => ({
  ...await original<typeof import("@/lib/billing/whop")>(),
  whopConfig: () => ({ accountId: "biz_test", productId: "prod_test", sandbox: false }),
  whopClient: () => ({ checkoutConfigurations: { create: mocks.createCheckout } }),
}));

const buildId = "5210b79a-90eb-4218-82c2-32d7eea6f429";
const checkout = "https://whop.com/checkout/ch_test/";
function query(data: unknown) {
  return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: async () => ({ data }) };
}

function request(amountCents = "12025") {
  return POST(new Request("https://example.com/checkout", {
    method: "POST",
    headers: { origin: "https://example.com" },
    body: new URLSearchParams({ amountCents }),
  }), { params: Promise.resolve({ buildId }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ userId: "user_test" });
  mocks.rpc.mockResolvedValue({ data: true });
  mocks.createCheckout.mockResolvedValue({ id: "ch_test", account_id: "biz_test", purchase_url: checkout });
});

describe("Whop build checkout", () => {
  it("uses the authorized quote and redirects only after attaching the checkout", async () => {
    const build = query({ status: "quoted" });
    mocks.from.mockReturnValueOnce(build).mockReturnValueOnce(query({ amount_cents: 12025, currency: "usd" }));

    const response = await request();
    expect(build.eq).toHaveBeenCalledWith("organization_id", "org_client");
    expect(mocks.createCheckout).toHaveBeenCalledWith(expect.objectContaining({
      metadata: { ajani_build_id: buildId },
      variant: expect.objectContaining({ initial_price: 120.25, stock: 1 }),
    }), { idempotencyKey: `ajani-build-${buildId}-12025` });
    expect(mocks.rpc).toHaveBeenCalledWith("attach_whop_checkout", expect.objectContaining({
      p_build: buildId, p_organization: "org_client", p_amount: 12025, p_url: checkout,
    }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(checkout);
  });

  it("refuses checkout if the approved price differs from the price displayed", async () => {
    mocks.from.mockReturnValueOnce(query({ status: "quoted" }))
      .mockReturnValueOnce(query({ amount_cents: 13000, currency: "usd" }));
    expect((await request()).headers.get("location")).toContain("checkout=unavailable");
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it("does not call Whop for a build outside the signed-in organization", async () => {
    mocks.from.mockReturnValueOnce(query(null));
    expect((await request()).status).toBe(404);
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });
});
