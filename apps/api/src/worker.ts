import { config } from "./config.js";
import { system } from "./db.js";
import { claimJob, finishJob } from "./services/jobs.js";
import { sendOutboxEmail } from "./services/email.js";
import { processBulkJob } from "./services/bulk.js";
import { expireSubscriptions } from "./services/billing.js";
import { runUsageAlerts } from "./services/usageAlerts.js";
import { sweepPendingShopPayments } from "./services/shopPayments.js";

/** Run a single job; returns false when the queue is empty. */
export async function runOneJob(types?: string[]): Promise<boolean> {
  const job = await claimJob(types);
  if (!job) return false;
  try {
    switch (job.type) {
      case "email.send":
        await sendOutboxEmail(job.payload.outboxId);
        break;
      case "bulk.process":
        await processBulkJob(job.payload.jobId, job.payload.orgId);
        break;
      default:
        throw new Error(`Unknown job type ${job.type}`);
    }
    await finishJob(job);
  } catch (e) {
    console.error(`[worker] job ${job.id} (${job.type}) failed:`, e);
    await finishJob(job, String((e as Error)?.message ?? e));
  }
  return true;
}

export async function drainJobs(types?: string[], max = 1000): Promise<number> {
  let n = 0;
  while (n < max && (await runOneJob(types))) n++;
  return n;
}

/** Daily housekeeping: lapse expired plans, enforce analytics retention, prune old tokens/sessions/jobs. */
export async function maintenance(): Promise<void> {
  await expireSubscriptions();
  await runUsageAlerts();
  await system(async (db) => {
    await db.query(`
      DELETE FROM scan_events s USING subscriptions sub, plans p
      WHERE s.org_id = sub.org_id AND p.id = CASE WHEN sub.status IN ('active','trialing','past_due') THEN sub.plan_id ELSE 'free' END
        AND s.scanned_at < now() - make_interval(days => (p.limits->>'analyticsRetentionDays')::int)`);
    await db.query(`DELETE FROM auth_tokens WHERE expires_at < now() - interval '7 days'`);
    await db.query(`DELETE FROM sessions WHERE expires_at < now() OR revoked_at < now() - interval '30 days'`);
    await db.query(`DELETE FROM jobs WHERE status='done' AND created_at < now() - interval '14 days'`);
    await db.query(`DELETE FROM invitations WHERE accepted_at IS NULL AND expires_at < now() - interval '30 days'`);
    // Abandoned checkouts and unanswered STK pushes are kept for the record, marked canceled.
    await db.query(`UPDATE payments SET status='canceled', failure_reason=coalesce(failure_reason, 'Not completed within 24 hours') WHERE status='pending' AND created_at < now() - interval '1 day'`);
    await db.query(`DELETE FROM scan_bot_hits WHERE day < current_date - 400`);
    await db.query(`DELETE FROM api_usage WHERE day < current_date - 400`);
  });
}

/** The job loop. Runs until shouldStop() returns true. Used by the standalone worker and by start-all (in-process mode). */
export async function workerLoop(shouldStop: () => boolean = () => false): Promise<void> {
  let lastMaintenance = 0;
  let lastPaySweep = 0;
  while (!shouldStop()) {
    try {
      if (Date.now() - lastMaintenance > 3600_000) {
        await maintenance();
        lastMaintenance = Date.now();
      }
      // Shop payments whose M-Pesa callback is late are settled by status query within a couple of minutes.
      if (Date.now() - lastPaySweep > 60_000) {
        lastPaySweep = Date.now();
        await sweepPendingShopPayments().catch((e) => console.error("[worker] shop payment sweep failed", e));
      }
      const worked = await runOneJob();
      if (!worked) await new Promise((r) => setTimeout(r, 1000));
    } catch (e) {
      console.error("[worker] loop error", e);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

async function main() {
  console.info(`[worker] started (${config.NODE_ENV})`);
  let stopping = false;
  const stop = () => { stopping = true; };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  await workerLoop(() => stopping);
  console.info("[worker] stopped");
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
