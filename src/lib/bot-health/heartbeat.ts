import "server-only";

import { z } from "zod";

export const BOT_HEALTH_TASKS = ["request", "check"] as const;
export const BOT_HEALTH_MAX_BODY_BYTES = 32 * 1024;
const MAX_CLOCK_AHEAD_MS = 5 * 60 * 1000;
const MAX_RECEIPTS = 48;
const TOKEN_UNSAFE_CHARACTER = /[^A-Za-z0-9_-]/;

const hostIdSchema = z.string().min(1).max(64).refine((value) => !TOKEN_UNSAFE_CHARACTER.test(value));
const keySchema = z.string().min(43).max(128).refine((value) => !TOKEN_UNSAFE_CHARACTER.test(value));
const utcTimestamp = z.iso.datetime().refine((value) =>
  /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$/.test(value)
);

const task = z.enum(BOT_HEALTH_TASKS);
const outcome = z.enum([
  "running", "requested", "pending", "downloaded", "processed", "already_processed",
  "action_required", "ui_changed", "idle", "busy", "error",
]);
const archiveState = z.enum([
  "unknown", "idle", "requesting", "request_retry", "requested", "pending",
  "checking", "downloaded", "processing", "processed", "analysis_failed",
]);
const trigger = z.enum(["scheduled", "on_demand", "unverified"]);

const taskStatus = z.strictObject({
  registered: z.boolean().nullable(),
  lastResult: z.int().min(0).max(4_294_967_295).nullable(),
  lastRunAt: utcTimestamp.nullable(),
  nextRunAt: utcTimestamp.nullable(),
});

// Compare normalized UTC strings without losing sub-millisecond precision.
function utcOrder(timestamp: string) {
  return timestamp.slice(0, 19) + timestamp.slice(20, -1).padEnd(7, "0");
}

const receipt = z.strictObject({
  id: z.uuid().refine((value) => value === value.toLowerCase()),
  task,
  startedAt: utcTimestamp,
  finishedAt: utcTimestamp.nullable(),
  outcome,
  archiveState,
  trigger,
}).refine(({ startedAt, finishedAt, outcome }) =>
  finishedAt === null ? outcome === "running" : outcome !== "running" && utcOrder(finishedAt) >= utcOrder(startedAt)
);

const heartbeatSchema = z.strictObject({
  version: z.literal(1),
  hostId: hostIdSchema,
  observedAt: utcTimestamp,
  expiredReceipts: z.int().min(0).max(2_147_483_647),
  tasks: z.strictObject({ request: taskStatus, check: taskStatus }),
  receipts: z.array(receipt).max(MAX_RECEIPTS),
}).refine(({ receipts }) => new Set(receipts.map(({ id }) => id)).size === receipts.length);

export type BotHealthTask = z.infer<typeof task>;
export type BotHealthTaskStatus = z.infer<typeof taskStatus>;
export type BotHealthReceipt = z.infer<typeof receipt>;

export function configuredBotHealthHostId() {
  const result = hostIdSchema.safeParse(process.env.AJANI_BOT_HEALTH_HOST_ID);
  return result.success ? result.data : null;
}

export function configuredBotHealthKey() {
  const result = keySchema.safeParse(process.env.AJANI_BOT_HEALTH_KEY);
  return result.success ? result.data : null;
}

export function parseBotHealthHeartbeat(value: unknown, hostId: string, now = Date.now()) {
  const parsed = heartbeatSchema.safeParse(value);
  if (!parsed.success || parsed.data.hostId !== hostId || Date.parse(parsed.data.observedAt) > now + MAX_CLOCK_AHEAD_MS) {
    return null;
  }
  return parsed.data;
}
