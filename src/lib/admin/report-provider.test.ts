import { afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { concludeImport } from "@/lib/admin/report-import";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("sends a gateway request and retries with the direct key after a rejected gateway login", async () => {
  vi.stubEnv("AI_PRIMARY_PROVIDER", "gateway");
  vi.stubEnv("AI_GATEWAY_API_KEY", " test-gateway-key\r\n");
  vi.stubEnv("ANTHROPIC_API_KEY", " test-direct-key\n");
  vi.stubEnv("ANTHROPIC_BASE_URL", "https://api.anthropic.com/v1");
  vi.stubEnv("REPORT_IMPORT_MODEL", "");
  vi.stubEnv("REPORT_IMPORT_ANTHROPIC_MODEL", "");
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const requests: Array<{ url: string; headers: Headers; model: string }> = [];
  // Exercise the SDK's real request formatting, with no network traffic.
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const { model } = await request.json();
    requests.push({ url: request.url, headers: request.headers, model });
    if (requests.length === 1) {
      return Response.json({ error: { type: "authentication_error", message: "Unauthorized" } }, { status: 401 });
    }
    return Response.json({
      id: "msg_test", type: "message", role: "assistant", model, stop_reason: "end_turn", stop_sequence: null,
      content: [{ type: "text", text: JSON.stringify({ factIds: ["f1"], warningIds: [] }) }],
      usage: { input_tokens: 30, output_tokens: 10 },
    });
  });
  const result = await concludeImport({ facts: [{ id: "f1", text: "Views", value: "42" }], warnings: [] });
  expect(requests).toHaveLength(2);
  expect(requests[0].headers.get("ai-language-model-id")).toBe("anthropic/claude-opus-5.5");
  expect(requests[0].headers.get("authorization")).toBe("Bearer test-gateway-key");
  expect(requests[0].headers.has("x-api-key")).toBe(false);
  expect(requests[1].url).toBe("https://api.anthropic.com/v1/messages");
  expect(requests[1].headers.get("x-api-key")).toBe("test-direct-key");
  expect(requests[1].headers.has("authorization")).toBe(false);
  expect(requests[1].model).toBe("claude-opus-5-5");
  expect(result).toMatchObject({ provider: "anthropic", note: "Views — 42." });
  expect(JSON.stringify(log.mock.calls)).toContain("vercel_ai_gateway:ai_authentication_failed");
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/test-(?:direct|gateway)-key/);
});

it("uses the current project token when the Gateway key is whitespace", async () => {
  vi.stubEnv("AI_PRIMARY_PROVIDER", "gateway");
  vi.stubEnv("AI_GATEWAY_API_KEY", "  \n");
  vi.stubEnv("ANTHROPIC_API_KEY", undefined);
  const token = () => `test.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url")}.`;
  const first = token() + "first";
  const second = token() + "second";
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const headers: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    headers.push(request.headers.get("authorization") ?? "");
    return Response.json({
      content: [{ type: "text", text: JSON.stringify({ factIds: ["f1"], warningIds: [] }) }],
      finishReason: { unified: "stop", raw: "end_turn" },
      usage: { inputTokens: { total: 8 }, outputTokens: { total: 3 } },
    });
  });
  for (const value of [first, second]) {
    vi.stubEnv("VERCEL_OIDC_TOKEN", value);
    const result = await concludeImport({ facts: [{ id: "f1", text: "New followers", value: "9" }], warnings: [] });
    expect(result).toMatchObject({ provider: "vercel_ai_gateway", note: "New followers — 9." });
    expect(JSON.stringify(log.mock.calls)).not.toContain(value);
  }
  expect(headers).toEqual([`Bearer ${first}`, `Bearer ${second}`]);
});

it.each([
  [402, "insufficient_funds", "ai_payment_required"],
  [403, "forbidden", "ai_access_denied"],
  [429, "rate_limit_exceeded", "ai_rate_limited"],
])("keeps a Gateway %i distinct from an expired login", async (status, type, code) => {
  vi.stubEnv("AI_GATEWAY_API_KEY", "test-secret");
  vi.stubEnv("ANTHROPIC_API_KEY", undefined);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", async () => Response.json({ error: { type, message: "private provider response" } }, { status }));
  expect(await concludeImport({ facts: [], warnings: [] })).toBeNull();
  expect(JSON.stringify(warn.mock.calls)).toContain(`vercel_ai_gateway:${code}`);
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/test-secret|private provider response/);
});
