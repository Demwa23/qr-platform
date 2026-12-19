/**
 * Applies SQL migrations in apps/api/migrations in order, once each, inside a transaction.
 * Runs as MIGRATION_DATABASE_URL (table owner). Optionally grants qr_app_role to the app login role (APP_DB_ROLE).
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = [path.resolve(here, "../../migrations"), path.resolve(here, "../../../migrations")].find((d) => fs.existsSync(d))!;

export async function migrate(url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL, log = console.info): Promise<string[]> {
  if (!url) throw new Error("MIGRATION_DATABASE_URL is not set");
  const client = new pg.Client({ connectionString: url, ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query("SELECT pg_advisory_lock(727001)");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await client.query(`SELECT name FROM schema_migrations`)).rows.map((r) => r.name));
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = fs.readFileSync(path.join(dir, f), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(`INSERT INTO schema_migrations (name) VALUES ($1)`, [f]);
        await client.query("COMMIT");
        applied.push(f);
        log(`applied ${f}`);
      } catch (e) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
      }
    }
    const appRole = process.env.APP_DB_ROLE;
    if (appRole) {
      if (!/^[a-z_][a-z0-9_]*$/i.test(appRole)) throw new Error("APP_DB_ROLE is not a valid role name");
      await client.query(`GRANT qr_app_role TO "${appRole}"`);
    }
    if (!applied.length) log("database is up to date");
  } finally {
    await client.query("SELECT pg_advisory_unlock(727001)").catch(() => {});
    await client.end();
  }
  return applied;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  migrate().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
