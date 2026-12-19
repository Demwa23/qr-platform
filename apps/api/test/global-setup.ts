import pg from "pg";

/** Recreate the test schema from scratch and run every migration, exactly as production does. */
export default async function setup() {
  const url = process.env.TEST_MIGRATION_DATABASE_URL ?? "postgres://qr_owner:owner_pw@localhost:5432/qr_test";
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query(`DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;`);
  await c.query(`CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pgcrypto;`).catch(() => {});
  await c.end();
  process.env.MIGRATION_DATABASE_URL = url;
  process.env.APP_DB_ROLE = process.env.TEST_APP_DB_ROLE ?? "qr_app";
  const { migrate } = await import("../src/scripts/migrate.js");
  await migrate(url, () => {});
}
