import type { AppNotification } from "@qr/shared";
import { config } from "../config.js";
import { many, one, system, type Db } from "../db.js";
import { queueEmail } from "./email.js";

export function mapNotification(r: any): AppNotification {
  return { id: Number(r.id), type: r.type, title: r.title, body: r.body, link: r.link, readAt: r.read_at ? new Date(r.read_at).toISOString() : null, createdAt: new Date(r.created_at).toISOString() };
}

type Audience = { userIds: string[] } | { roles: ("owner" | "admin" | "editor" | "viewer")[] };

/**
 * In-app notification (and optionally an email) for org members. It reads memberships and writes rows for other
 * users, so it runs in a system transaction; called from an org-scoped transaction it uses a separate one.
 */
export async function notify(
  db: Db,
  orgId: string | null,
  audience: Audience,
  n: { type: string; title: string; body: string; link?: string; email?: boolean },
): Promise<void> {
  const bypass = (await one(db, `SELECT app_bypass() AS b`))?.b;
  if (!bypass) return system((sys) => notify(sys, orgId, audience, n));
  let users: { id: string; email: string }[];
  if ("userIds" in audience) {
    users = audience.userIds.length ? await many(db, `SELECT id, email FROM users WHERE id = ANY($1::uuid[]) AND disabled_at IS NULL`, [audience.userIds]) : [];
  } else {
    users = await many(
      db,
      `SELECT u.id, u.email FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.org_id=$1 AND m.role = ANY($2::member_role[]) AND u.disabled_at IS NULL AND m.scope_branch_ids IS NULL AND m.scope_client_ids IS NULL`,
      [orgId, audience.roles],
    );
  }
  for (const u of users) {
    await db.query(`INSERT INTO notifications (org_id, user_id, type, title, body, link) VALUES ($1,$2,$3,$4,$5,$6)`, [orgId, u.id, n.type, n.title, n.body, n.link ?? null]);
    if (n.email) await queueEmail(db, u.email, n.type, n.title, n.body, n.link ? { label: "Open QR Nexus", url: `${config.APP_URL}${n.link}` } : undefined);
  }
}

/** Run `fn` once per (org, mark): used so threshold alerts and reminders are not repeated. */
export async function once(db: Db, orgId: string, mark: string, fn: () => Promise<void>): Promise<boolean> {
  // Marks are platform-internal (RLS: system only). From a member's org-scoped transaction (e.g. a stock movement made in
  // the dashboard or by a barcode scan), record the mark through the system connection instead of failing the request.
  const bypass = (await one(db, `SELECT app_bypass() AS b`))?.b;
  if (!bypass) {
    const fresh = await system(async (sys) => ((await sys.query(`INSERT INTO notification_marks (org_id, mark) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [orgId, mark])).rowCount ?? 0) > 0);
    if (!fresh) return false;
    await fn();
    return true;
  }
  const r = await db.query(`INSERT INTO notification_marks (org_id, mark) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [orgId, mark]);
  if (!r.rowCount) return false;
  await fn();
  return true;
}

export async function unreadCount(db: Db, userId: string): Promise<number> {
  const r = await one(db, `SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND read_at IS NULL`, [userId]);
  return r?.n ?? 0;
}
