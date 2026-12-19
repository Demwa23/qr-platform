import pg from "pg";
import { config } from "./config.js";

// Return bigint counts as numbers (counts never exceed 2^53 here) and keep timestamps as Date.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: config.DATABASE_POOL_MAX,
  ssl: config.DATABASE_SSL ? { rejectUnauthorized: false } : undefined,
});

export type Db = pg.PoolClient;

/** Security context applied to every transaction; drives the row-level security policies. */
export interface DbContext {
  orgId?: string | null;
  userId?: string | null;
  /** Trusted server internals only (auth lookups, redirects, webhooks, worker, platform admin). */
  bypass?: boolean;
  /** Branch managers / agency client users: restrict to these branches or clients (enforced by RLS). */
  scopeBranches?: string[] | null;
  scopeClients?: string[] | null;
}

// A scoped member with an empty list must see nothing, so use an impossible id rather than "no scope".
const NONE = "00000000-0000-0000-0000-000000000000";
const scopeValue = (ids: string[] | null | undefined) => (ids == null ? "" : ids.length ? ids.join(",") : NONE);

export async function tx<T>(ctx: DbContext, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT set_config('app.org_id', $1, true), set_config('app.user_id', $2, true), set_config('app.bypass_rls', $3, true),
              set_config('app.scope_branches', $4, true), set_config('app.scope_clients', $5, true)`,
      [ctx.orgId ?? "", ctx.userId ?? "", ctx.bypass ? "on" : "off", scopeValue(ctx.scopeBranches), scopeValue(ctx.scopeClients)],
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* connection may already be broken */
    }
    throw e;
  } finally {
    client.release();
  }
}

export const system = <T>(fn: (db: Db) => Promise<T>) => tx({ bypass: true }, fn);

export async function one<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await db.query(sql, params);
  return (r.rows[0] as T) ?? null;
}

export async function many<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await db.query(sql, params);
  return r.rows as T[];
}
