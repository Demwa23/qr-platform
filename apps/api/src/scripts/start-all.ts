/**
 * Single-process start for small hosts that give you one container and one database URL (Render's free tier, for example):
 *   1. fills in the public URLs from PUBLIC_URL or Render's RENDER_EXTERNAL_URL when they are not set
 *   2. when DATABASE_URL is not set, creates (or updates) the row-level-security app login role from the owner connection
 *      in MIGRATION_DATABASE_URL, using APP_DB_PASSWORD, and builds DATABASE_URL for it
 *   3. applies migrations as the owner
 *   4. creates the first platform admin from ADMIN_EMAIL / ADMIN_PASSWORD when set (an existing user is only promoted)
 *   5. runs the background worker loop in this process when RUN_WORKER_IN_PROCESS=true
 *   6. starts the API (which also serves the web app)
 *
 *   node apps/api/dist/scripts/start-all.js
 *
 * The API never connects as the owner: the owner bypasses row-level security.
 */
import pg from "pg";

const env = process.env;

function fail(msg: string): never {
  console.error(`[start-all] ${msg}`);
  process.exit(1);
}

// 1. Public URLs
const publicUrl = (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || "").replace(/\/+$/, "");
if (publicUrl) {
  env.APP_URL ||= publicUrl;
  env.API_PUBLIC_URL ||= publicUrl;
  env.SHORT_URL_BASE ||= `${publicUrl}/r`;
  env.CORS_ORIGINS ||= publicUrl;
}

let ownerUrl = env.MIGRATION_DATABASE_URL;
if (!ownerUrl) fail("MIGRATION_DATABASE_URL (the database owner connection string) is required");
// Neon hands out its PgBouncer ("-pooler") host by default. Migrations hold a session advisory lock, so use the direct host.
ownerUrl = ownerUrl.replace(/^(postgres(?:ql)?:\/\/[^@]+@[^/.]+)-pooler\./, "$1.");
const ssl = env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined;

// 2. App login role
if (!env.DATABASE_URL) {
  const password = env.APP_DB_PASSWORD;
  if (!password || password.length < 16) fail("Set DATABASE_URL, or APP_DB_PASSWORD (16+ characters) so the app role can be created");
  const role = (env.APP_DB_ROLE ||= "qr_app");
  if (!/^[a-z_][a-z0-9_]*$/i.test(role)) fail("APP_DB_ROLE is not a valid role name");
  const client = new pg.Client({ connectionString: ownerUrl, ssl });
  await client.connect();
  try {
    const exists = (await client.query(`SELECT 1 FROM pg_roles WHERE rolname=$1`, [role])).rowCount;
    const pw = client.escapeLiteral(password);
    if (exists) await client.query(`ALTER ROLE ${client.escapeIdentifier(role)} WITH LOGIN PASSWORD ${pw}`);
    else await client.query(`CREATE ROLE ${client.escapeIdentifier(role)} LOGIN NOBYPASSRLS PASSWORD ${pw}`);
    const { rows } = await client.query(`SELECT current_database() AS db`);
    await client.query(`GRANT CONNECT ON DATABASE ${client.escapeIdentifier(rows[0].db)} TO ${client.escapeIdentifier(role)}`);
    console.info(`[start-all] app role ${role} ${exists ? "updated" : "created"}`);
  } catch (e) {
    fail(`Could not create the app role ${role} with the owner connection (it needs CREATEROLE): ${(e as Error).message}`);
  } finally {
    await client.end();
  }
  const u = new URL(ownerUrl);
  u.username = encodeURIComponent(role);
  u.password = encodeURIComponent(password);
  env.DATABASE_URL = u.toString();
}

// 3. Migrations (also grants qr_app_role to APP_DB_ROLE)
const { migrate } = await import("./migrate.js");
await migrate(ownerUrl);

// 4. First admin
if (env.ADMIN_EMAIL) {
  const { ensureAdmin } = await import("./create-admin.js");
  try {
    const result = await ensureAdmin(env.ADMIN_EMAIL.trim().toLowerCase(), env.ADMIN_NAME || "Administrator", env.ADMIN_PASSWORD);
    console.info(`[start-all] platform admin ${env.ADMIN_EMAIL} ${result}`);
  } catch (e) {
    console.error(`[start-all] could not create the admin user: ${(e as Error).message}`);
  }
}

// 5. Worker in this process
if (env.RUN_WORKER_IN_PROCESS === "true") {
  const { workerLoop } = await import("../worker.js");
  console.info("[start-all] running the worker in this process");
  void workerLoop();
}

// 6. API + web app
await import("../server.js");
