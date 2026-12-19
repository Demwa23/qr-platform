import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { SupportTicket } from "@qr/shared";
import { many, one, system, tx } from "../db.js";
import { forbidden, notFound } from "../errors.js";
import { isUuid, requireUser } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { queueEmail } from "../services/email.js";
import { mapNotification, unreadCount } from "../services/notifications.js";
import { getOrgPlan } from "../services/plans.js";
import { getSetting, type BrandSettings } from "../services/settings.js";

export function mapTicket(r: any, messages?: any[]): SupportTicket {
  return {
    id: r.id, number: r.number, subject: r.subject, category: r.category, priority: r.priority, status: r.status,
    createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
    ...(messages ? { messages: messages.map((m) => ({ id: Number(m.id), isStaff: m.is_staff, body: m.body, authorName: m.author_name ?? null, createdAt: new Date(m.created_at).toISOString() })) } : {}),
  };
}

const ticketBody = z.object({
  subject: z.string().trim().min(3).max(160),
  category: z.enum(["general", "billing", "technical", "account", "sales", "abuse"]).default("general"),
  body: z.string().trim().min(5).max(5000),
});

export async function engagementRoutes(app: FastifyInstance) {
  // ---------------- notifications (per user) ----------------
  app.get("/notifications", async (req) => {
    const u = requireUser(req);
    const q = parse(z.object({ unread: z.enum(["1", "true"]).optional(), before: z.coerce.number().int().optional() }), req.query);
    return tx({ userId: u.userId }, async (db) => ({
      items: (await many(db, `SELECT * FROM notifications WHERE user_id=$1 ${q.unread ? "AND read_at IS NULL" : ""} ${q.before ? "AND id < $2" : ""} ORDER BY id DESC LIMIT 50`, q.before ? [u.userId, q.before] : [u.userId])).map(mapNotification),
      unread: await unreadCount(db, u.userId),
    }));
  });
  app.get("/notifications/unread-count", async (req) => {
    const u = requireUser(req);
    return tx({ userId: u.userId }, async (db) => ({ unread: await unreadCount(db, u.userId) }));
  });
  app.post("/notifications/read", async (req) => {
    const u = requireUser(req);
    const b = parse(z.object({ ids: z.array(z.number().int()).max(200).optional(), all: z.boolean().optional() }), req.body);
    return tx({ userId: u.userId }, async (db) => {
      if (b.all) await db.query(`UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL`, [u.userId]);
      else if (b.ids?.length) await db.query(`UPDATE notifications SET read_at=now() WHERE user_id=$1 AND id = ANY($2::bigint[]) AND read_at IS NULL`, [u.userId, b.ids]);
      return { unread: await unreadCount(db, u.userId) };
    });
  });

  // ---------------- support tickets ----------------
  app.post("/support/tickets", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req, reply) => {
    const u = requireUser(req);
    const b = parse(ticketBody, req.body);
    const orgHeader = req.headers["x-org-id"];
    const ticket = await system(async (db) => {
      const user = await one(db, `SELECT email, name FROM users WHERE id=$1`, [u.userId]);
      let orgId: string | null = null;
      let priority = "normal";
      if (isUuid(orgHeader) && (await one(db, `SELECT 1 FROM memberships WHERE org_id=$1 AND user_id=$2`, [orgHeader, u.userId]))) {
        orgId = orgHeader;
        if ((await getOrgPlan(db, orgId)).plan.limits.prioritySupport) priority = "high";
      }
      const t = await one(db, `INSERT INTO support_tickets (org_id, user_id, email, name, subject, category, priority) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [orgId, u.userId, user.email, user.name, b.subject, b.category, priority]);
      await db.query(`INSERT INTO support_messages (ticket_id, author_user_id, is_staff, body) VALUES ($1,$2,false,$3)`, [t.id, u.userId, b.body]);
      const brand = await getSetting<BrandSettings>("brand", db);
      await queueEmail(db, brand.supportEmail, "support_ticket", `[#${t.number}] ${priority === "high" ? "PRIORITY " : ""}${b.subject}`, `From ${user.name} <${user.email}> (${b.category}):\n\n${b.body}`);
      await queueEmail(db, user.email, "support_ack", `We received your request #${t.number}`, `Thanks for contacting ${brand.name} support. We'll reply to "${b.subject}" ${priority === "high" ? "with priority" : "as soon as we can"}. You can follow the conversation under Help > My requests.`);
      return t;
    });
    return reply.code(201).send(mapTicket(ticket));
  });
  app.get("/support/tickets", async (req) => {
    const u = requireUser(req);
    return system(async (db) => ({ items: (await many(db, `SELECT * FROM support_tickets WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 100`, [u.userId])).map((t) => mapTicket(t)) }));
  });
  app.get("/support/tickets/:id", async (req) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    return system(async (db) => {
      const t = await one(db, `SELECT * FROM support_tickets WHERE id=$1`, [id]);
      if (!t || (t.user_id !== u.userId && !u.isPlatformAdmin)) throw notFound("Ticket");
      const msgs = await many(db, `SELECT m.*, u.name AS author_name FROM support_messages m LEFT JOIN users u ON u.id=m.author_user_id WHERE m.ticket_id=$1 ORDER BY m.id`, [id]);
      return mapTicket(t, msgs);
    });
  });
  app.post("/support/tickets/:id/messages", { config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (req, reply) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(5000) }), req.body);
    await system(async (db) => {
      const t = await one(db, `SELECT * FROM support_tickets WHERE id=$1 FOR UPDATE`, [id]);
      if (!t || t.user_id !== u.userId) throw notFound("Ticket");
      if (t.status === "closed") throw forbidden("This request is closed. Open a new one.");
      await db.query(`INSERT INTO support_messages (ticket_id, author_user_id, is_staff, body) VALUES ($1,$2,false,$3)`, [id, u.userId, body]);
      await db.query(`UPDATE support_tickets SET status='open' WHERE id=$1`, [id]);
      const brand = await getSetting<BrandSettings>("brand", db);
      await queueEmail(db, brand.supportEmail, "support_reply", `[#${t.number}] Customer reply: ${t.subject}`, body);
    });
    return reply.code(201).send({ ok: true });
  });

  /** Contact form for people without an account (marketing site). */
  app.post("/public/contact", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req, reply) => {
    const b = parse(ticketBody.extend({ name: z.string().trim().min(1).max(120), email: z.email().max(200) }), req.body);
    const t = await system(async (db) => {
      const t = await one(db, `INSERT INTO support_tickets (email, name, subject, category) VALUES ($1,$2,$3,$4) RETURNING *`, [b.email, b.name, b.subject, b.category]);
      await db.query(`INSERT INTO support_messages (ticket_id, is_staff, body) VALUES ($1,false,$2)`, [t.id, b.body]);
      const brand = await getSetting<BrandSettings>("brand", db);
      await queueEmail(db, brand.supportEmail, "support_ticket", `[#${t.number}] ${b.subject}`, `From ${b.name} <${b.email}> (${b.category}, no account):\n\n${b.body}`);
      return t;
    });
    return reply.code(202).send({ ok: true, number: t.number });
  });
}
