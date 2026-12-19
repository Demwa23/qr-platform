import type { Db } from "../db.js";
import { pool } from "../db.js";

export async function enqueue(db: Db, type: string, payload: Record<string, unknown> = {}, runAt?: Date): Promise<number> {
  const r = await db.query(`INSERT INTO jobs (type, payload, run_at) VALUES ($1, $2, coalesce($3, now())) RETURNING id`, [type, JSON.stringify(payload), runAt ?? null]);
  return r.rows[0].id;
}

export interface ClaimedJob { id: number; type: string; payload: any; attempts: number; max_attempts: number }

/** Claim the next due job using SKIP LOCKED so several workers can run side by side. */
export async function claimJob(types?: string[]): Promise<ClaimedJob | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.bypass_rls','on',true)");
    const r = await client.query(
      `UPDATE jobs SET status = 'running', locked_at = now(), attempts = attempts + 1
       WHERE id = (
         SELECT id FROM jobs
         WHERE ((status = 'pending' AND run_at <= now())
            OR (status = 'running' AND locked_at < now() - interval '15 minutes'))
           AND ($1::text[] IS NULL OR type = ANY($1))
         ORDER BY run_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING id, type, payload, attempts, max_attempts`,
      [types ?? null],
    );
    await client.query("COMMIT");
    return r.rows[0] ?? null;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function finishJob(job: ClaimedJob, error?: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.bypass_rls','on',true)");
    if (!error) await client.query(`UPDATE jobs SET status='done', locked_at=NULL, last_error=NULL WHERE id=$1`, [job.id]);
    else if (job.attempts < job.max_attempts)
      await client.query(`UPDATE jobs SET status='pending', locked_at=NULL, last_error=$2, run_at = now() + ($3 || ' seconds')::interval WHERE id=$1`, [
        job.id, error.slice(0, 2000), String(Math.min(3600, 2 ** job.attempts * 10)),
      ]);
    else await client.query(`UPDATE jobs SET status='failed', locked_at=NULL, last_error=$2 WHERE id=$1`, [job.id, error.slice(0, 2000)]);
    await client.query("COMMIT");
  } finally {
    client.release();
  }
}
