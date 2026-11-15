import { createHmac } from "node:crypto";
import { z } from "zod";
import { keysMatch } from "@/lib/admin/session-token";
import { readLimitedJson } from "@/lib/http/read-limited-json";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const update = z.object({
  percent: z.number().int().min(0).max(100),
  summary: z.string().trim().min(1).max(1000),
}).strict();
const headers = { "cache-control": "no-store" };

export async function POST(request: Request, { params }: RouteContext<"/api/builds/[buildId]/progress">) {
  const secret = process.env.AJANI_BUILD_PROGRESS_SECRET?.trim();
  const { buildId } = await params;
  if (!secret || secret.length < 32 || !z.guid().safeParse(buildId).success) {
    return Response.json({ error: "Not found" }, { status: 404, headers });
  }
  const id = buildId.toLowerCase();
  const token = createHmac("sha256", secret).update("build-progress:" + id).digest("hex");
  if (!keysMatch(request.headers.get("authorization") ?? "", "Bearer " + token)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const body = await readLimitedJson(request, 8192);
  if (body.status === "too_large") return Response.json({ error: "Payload too large" }, { status: 413, headers });
  const parsed = update.safeParse(body.status === "ok" ? body.value : null);
  if (!parsed.success) {
    return Response.json({ error: "Send a whole percent from 0 to 100 and a client-facing summary up to 1000 characters." }, { status: 400, headers });
  }

  try {
    const { data, error } = await createSupabaseAdminClient().rpc("publish_build_progress", {
      p_build: id, p_percent: parsed.data.percent, p_summary: parsed.data.summary,
    });
    if (error) throw error;
    if (!data) return Response.json({ error: "Build unavailable for progress updates" }, { status: 409, headers });
    return Response.json({ buildId: id, ...parsed.data }, { headers });
  } catch {
    return Response.json({ error: "Progress could not be saved" }, { status: 503, headers });
  }
}
