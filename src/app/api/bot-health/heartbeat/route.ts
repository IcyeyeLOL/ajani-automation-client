import { keysMatch } from "@/lib/admin/session-token";
import {
  BOT_HEALTH_MAX_BODY_BYTES,
  configuredBotHealthHostId,
  configuredBotHealthKey,
  parseBotHealthHeartbeat,
} from "@/lib/bot-health/heartbeat";
import { readLimitedJson } from "@/lib/http/read-limited-json";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const headers = { "cache-control": "no-store" };

export async function POST(request: Request) {
  const hostId = configuredBotHealthHostId();
  const key = configuredBotHealthKey();
  if (!hostId || !key) return Response.json({ error: "Not found" }, { status: 404, headers });

  if (!keysMatch(request.headers.get("authorization") ?? "", `Bearer ${key}`)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const mediaType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    return Response.json({ error: "Send application/json" }, { status: 415, headers });
  }

  if (Number(request.headers.get("content-length")) > BOT_HEALTH_MAX_BODY_BYTES) {
    return Response.json({ error: "Body too large" }, { status: 413, headers });
  }
  const body = await readLimitedJson(request, BOT_HEALTH_MAX_BODY_BYTES);
  if (body.status === "too_large") return Response.json({ error: "Body too large" }, { status: 413, headers });

  const report = body.status === "ok" ? parseBotHealthHeartbeat(body.value, hostId) : null;
  if (!report) return Response.json({ error: "Invalid heartbeat" }, { status: 400, headers });

  try {
    const { error } = await createSupabaseAdminClient().rpc("record_bot_health_heartbeat", {
      p_host_id: report.hostId,
      p_observed_at: report.observedAt,
      p_expired_receipts: report.expiredReceipts,
      p_tasks: report.tasks,
      p_receipts: report.receipts,
    });
    if (!error) return new Response(null, { status: 204, headers });
  } catch {
    // The reporter can retry configuration, network and database failures.
  }
  return Response.json({ error: "Heartbeat unavailable" }, { status: 503, headers });
}
