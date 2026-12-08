import "server-only";

import { BOT_HEALTH_TASKS, configuredBotHealthHostId, type BotHealthReceipt, type BotHealthTask } from "@/lib/bot-health/heartbeat";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const observationColumns = "host_id,observed_at,received_at,expired_receipts,request_registered,request_last_result,request_last_run_at,request_next_run_at,check_registered,check_last_result,check_last_run_at,check_next_run_at";
const receiptColumns = "id,started_at,finished_at,outcome,archive_state,launch_trigger";

type BotHealthObservation = {
  host_id: string;
  observed_at: string;
  received_at: string;
  expired_receipts: number;
  request_registered: boolean | null;
  request_last_result: number | null;
  request_last_run_at: string | null;
  request_next_run_at: string | null;
  check_registered: boolean | null;
  check_last_result: number | null;
  check_last_run_at: string | null;
  check_next_run_at: string | null;
};

export type BotHealthStoredReceipt = {
  id: string;
  started_at: string;
  finished_at: string | null;
  outcome: BotHealthReceipt["outcome"];
  archive_state: BotHealthReceipt["archiveState"];
  launch_trigger: BotHealthReceipt["trigger"];
};

type BotHealthReport =
  | { status: "unconfigured" | "waiting" | "unavailable" }
  | {
    status: "available";
    loadedAt: number;
    observation: BotHealthObservation;
    receipts: Record<BotHealthTask, BotHealthStoredReceipt[]>;
  };

export async function readBotHealth(): Promise<BotHealthReport> {
  const hostId = configuredBotHealthHostId();
  if (!hostId) return { status: "unconfigured" };

  try {
    const supabase = createSupabaseAdminClient();
    const [latest, requestRuns, checkRuns] = await Promise.all([
      supabase.from("bot_health_observations")
        .select(observationColumns)
        .eq("host_id", hostId)
        .maybeSingle()
        .overrideTypes<BotHealthObservation | null, { merge: false }>(),
      ...BOT_HEALTH_TASKS.map((task) => supabase.from("bot_health_receipts")
        .select(receiptColumns)
        .eq("host_id", hostId)
        .eq("task", task)
        .order("started_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(10)
        .overrideTypes<BotHealthStoredReceipt[], { merge: false }>()),
    ] as const);
    if (latest.error || requestRuns.error || checkRuns.error) return { status: "unavailable" };
    if (!latest.data) return { status: "waiting" };
    return {
      status: "available",
      loadedAt: Date.now(),
      observation: latest.data,
      receipts: { request: requestRuns.data, check: checkRuns.data },
    };
  } catch {
    return { status: "unavailable" };
  }
}
