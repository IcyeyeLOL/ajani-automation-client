import { createHmac } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ rpc }) }));
const secret = "synthetic-project-secret-for-tests-only";
const target = "5210b79a-90eb-4218-82c2-32d7eea6f429";
const another = "5210b79a-90eb-4218-82c2-32d7eea6f430";

function submit(buildId: string, percent = 65) {
  vi.stubEnv("AJANI_BUILD_PROGRESS_SECRET", secret);
  const token = createHmac("sha256", secret).update("build-progress:" + target).digest("hex");
  return POST(new Request(`https://example.com/api/builds/${buildId}/progress`, {
    method: "POST",
    headers: { authorization: "Bearer " + token },
    body: JSON.stringify({ percent, summary: "Booking flow verified. Testing reminders next." }),
  }), { params: Promise.resolve({ buildId }) });
}

afterEach(() => { vi.unstubAllEnvs(); rpc.mockReset(); });

it("does not let an agent update a different build with the same token", async () => {
  expect((await submit(another)).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
});

it("validates the progress report and records it for the assigned build", async () => {
  expect((await submit(target, 110)).status).toBe(400);
  rpc.mockResolvedValue({ data: true, error: null });
  const response = await submit(target);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ buildId: target, percent: 65 });
  expect(rpc).toHaveBeenCalledExactlyOnceWith("publish_build_progress", {
    p_build: target, p_percent: 65, p_summary: "Booking flow verified. Testing reminders next.",
  });
});
