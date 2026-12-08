import type { Metadata } from "next";
import { AdminBuildsShell } from "@/components/admin/builds-shell";
import { requireAdminSession } from "@/lib/admin/session";
import { BOT_HEALTH_TASKS, type BotHealthTaskStatus } from "@/lib/bot-health/heartbeat";
import { readBotHealth, type BotHealthStoredReceipt } from "@/lib/bot-health/read";
import styles from "./page.module.css";

export const metadata: Metadata = { title: "Bot Health | Ajani Flow", robots: { index: false, follow: false } };

const HEARTBEAT_DELAY_MS = 25 * 60 * 1000;
const taskNames = { request: "LinkedInFollowup-Request", check: "LinkedInFollowup-Check" };
const triggerLabels = { scheduled: "Scheduled", on_demand: "On demand", unverified: "Unverified" };
const utcTime = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});

function ReportTime({ value }: { value: string | null }) {
  return value ? <time dateTime={value}>{utcTime.format(new Date(value))} UTC</time> : "Unknown";
}

function label(value: string) {
  return value === "ui_changed" ? "UI changed" : value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ");
}

function TaskRuns({ name, task, receipts }: { name: string; task: BotHealthTaskStatus; receipts: BotHealthStoredReceipt[] }) {
  const registration = task.registered === null ? "Unknown" : task.registered ? "Registered" : "Missing";
  return <article className="admin-panel">
    <header className="admin-panel-head">
      <h2>{name}</h2>
      <span>{registration}</span>
    </header>
    <dl className={styles.facts}>
      <div><dt>Last scheduler result</dt><dd>{task.lastResult ?? "Unknown"}</dd></div>
      <div><dt>Last task run</dt><dd><ReportTime value={task.lastRunAt} /></dd></div>
      <div><dt>Next scheduled run</dt><dd><ReportTime value={task.nextRunAt} /></dd></div>
    </dl>

    <div className={styles.runs}>
      <h3>Recent bot runs</h3>
      {receipts.length > 0 ? (
        <div className={styles.tableWrap} role="region" aria-label={name + " recent bot runs"} tabIndex={0}>
          <table className={styles.table} aria-label={name + " recent bot runs"}>
            <thead>
              <tr>
                <th scope="col">Started</th>
                <th scope="col">Finished</th>
                <th scope="col">Outcome</th>
                <th scope="col">Archive state</th>
                <th scope="col">Trigger</th>
              </tr>
            </thead>
            <tbody>
              {receipts.map((receipt) => <tr key={receipt.id}>
                <td><ReportTime value={receipt.started_at} /></td>
                <td>{receipt.finished_at ? <ReportTime value={receipt.finished_at} /> : "Awaiting completion"}</td>
                <td>{label(receipt.outcome)}</td>
                <td>{label(receipt.archive_state)}</td>
                <td>{triggerLabels[receipt.launch_trigger]}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      ) : <p>No run receipts received yet.</p>}
    </div>
  </article>;
}

export default async function BotHealthPage() {
  // Check again here before loading telemetry on direct visits or client navigation.
  await requireAdminSession();
  const health = await readBotHealth();
  return <AdminBuildsShell activePage="bot-health" sampleMode={false}>
    <header className="admin-header"><div><h1>Bot Health</h1></div></header>
    <div className="admin-section-stack">
      {health.status === "available" ? <>
        <article className="admin-panel">
          <header className="admin-panel-head">
            <h2>Windows reporter</h2>
            <span>{health.loadedAt - Date.parse(health.observation.received_at) > HEARTBEAT_DELAY_MS ? "Heartbeat delayed" : "Reporting"}</span>
          </header>
          <dl className={styles.facts}>
            <div><dt>Host</dt><dd>{health.observation.host_id}</dd></div>
            <div><dt>Last heartbeat received</dt><dd><ReportTime value={health.observation.received_at} /></dd></div>
            <div><dt>Observed on laptop</dt><dd><ReportTime value={health.observation.observed_at} /></dd></div>
            <div><dt>Expired receipts reported</dt><dd>{health.observation.expired_receipts}</dd></div>
          </dl>
        </article>
        {BOT_HEALTH_TASKS.map((task) => <TaskRuns key={task} name={taskNames[task]} receipts={health.receipts[task]} task={{
          registered: health.observation[`${task}_registered`],
          lastResult: health.observation[`${task}_last_result`],
          lastRunAt: health.observation[`${task}_last_run_at`],
          nextRunAt: health.observation[`${task}_next_run_at`],
        }} />)}
      </> : <p className="admin-data-notice" role="status">{
        health.status === "unconfigured" ? "Bot Health is awaiting a host configuration."
          : health.status === "waiting" ? "Waiting for the laptop’s first heartbeat."
            : "Bot Health is temporarily unavailable. Refresh to try again."
      }</p>}
    </div>
  </AdminBuildsShell>;
}
