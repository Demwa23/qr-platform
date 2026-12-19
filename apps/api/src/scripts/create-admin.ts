/** Create (or promote) a platform administrator: npm run create-admin -- email@example.com "Full Name" 'password' */
import { system, one, pool } from "../db.js";
import { hashPassword, passwordProblems } from "../security.js";
import { createOrgForUser } from "../services/auth.js";

/** Creates the admin, or promotes an existing user with that email. An existing user's password is left unchanged. */
export async function ensureAdmin(email: string, name = "Administrator", password?: string): Promise<"created" | "promoted"> {
  return system(async (db) => {
    const existing = await one(db, `SELECT id FROM users WHERE email=$1`, [email]);
    if (existing) {
      await db.query(`UPDATE users SET is_platform_admin=true, email_verified_at=coalesce(email_verified_at, now()) WHERE id=$1`, [existing.id]);
      return "promoted" as const;
    }
    if (!password) throw new Error("A password is required to create a new admin user");
    const problem = passwordProblems(password);
    if (problem) throw new Error(problem);
    const u = await one(db, `INSERT INTO users (email, name, password_hash, is_platform_admin, email_verified_at) VALUES ($1,$2,$3,true,now()) RETURNING id`, [email, name, await hashPassword(password)]);
    await createOrgForUser(db, u.id, "Platform administration");
    return "created" as const;
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [email, name = "Administrator", password] = process.argv.slice(2);
  if (!email) {
    console.error("usage: create-admin <email> [name] [password]");
    process.exit(1);
  }
  const result = await ensureAdmin(email, name, password);
  console.info(result === "created" ? `Created platform admin ${email}` : `Promoted ${email} to platform admin`);
  await pool.end();
}
