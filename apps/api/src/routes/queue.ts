import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { audit } from "../services/audit.js";
import { assertFeature } from "../services/plans.js";
import { getTypedQr, sendCsv } from "../services/toolkit.js";
import { callNext, cleanPhone, flushSms, joinQueue, listQueueHistory, mapTicket, queueCsv, queueToday, readQueue, ticketAction, today } from "../services/queue.js";
import { smsLog } from "../services/sms.js";
import { AppError, badRequest, planLimit } from "../errors.js";

const T = ["queue", "a queue code"] as const;
const ticketParams = z.object({ id: z.uuid(), ticketId: z.uuid() });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const range = (q: { from?: string; to?: string }) => {
  const to = q.to ?? today();
  return { from: q.from ?? `${to.slice(0, 8)}01`, to };
};
const counter = z.string().trim().min(1).max(30).nullish();

/** Staff side of a queue: today's board, call next, per-ticket actions, walk-ins, history and the SMS log. */
export async function queueRoutes(app: FastifyInstance) {
  app.get("/qr/:id/queue/today", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => queueToday(db, await getTypedQr(db, ctx.orgId, id, ...T)));
  });

  app.post("/qr/:id/queue/next", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ counter }), req.body ?? {});
    const r = await ctx.tx(async (db) => callNext(db, await getTypedQr(db, ctx.orgId, id, ...T), b.counter));
    await flushSms(r.sms);
    return { ticket: r.ticket };
  });

  app.patch("/qr/:id/queue/tickets/:ticketId", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id, ticketId } = parse(ticketParams, req.params);
    const b = parse(z.object({ action: z.enum(["call", "recall", "served", "no_show", "cancel", "requeue"]), counter }), req.body);
    const r = await ctx.tx(async (db) => ticketAction(db, await getTypedQr(db, ctx.orgId, id, ...T), ticketId, b.action, b.counter));
    await flushSms(r.sms);
    return { ticket: r.ticket };
  });

  /** A walk-in without a phone: staff take a number for them. */
  app.post("/qr/:id/queue/tickets", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().max(60).optional(), phone: z.string().trim().max(20).optional() }), req.body ?? {});
    const qr = await ctx.tx((db) => getTypedQr(db, ctx.orgId, id, ...T));
    const p = readQueue(qr);
    if (!p) throw badRequest("This queue isn't set up correctly");
    const phone = b.phone ? cleanPhone(b.phone) : null;
    if (b.phone && !phone) throw badRequest("Enter a Kenyan mobile number like 0712 345 678");
    const r = await joinQueue(qr, p, { name: b.name || null, phone, userId: ctx.userId });
    if (!r.ok) throw r.status === 503 ? planLimit("This month's queue tickets on your plan are used up. Upgrade to keep the queue running.") : new AppError(r.status, r.status === 409 ? "conflict" : "rate_limited", r.message);
    await ctx.tx((db) => audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "queue.walk_in", targetType: "qr_code", targetId: qr.id, meta: { number: r.ticket.number }, ip: ctx.ip }));
    await flushSms(r.sms);
    return reply.code(201).send({ ticket: mapTicket(r.ticket, p.prefix) });
  });

  app.get("/qr/:id/queue/history", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ from: date.optional(), to: date.optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(200).optional() }), req.query);
    const { from, to } = range(q);
    return ctx.tx(async (db) => listQueueHistory(db, await getTypedQr(db, ctx.orgId, id, ...T), { from, to, page: q.page, pageSize: q.pageSize }));
  });

  app.get("/qr/:id/queue/history.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ from: date.optional(), to: date.optional() }), req.query);
    const { from, to } = range(q);
    const { csv, name } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      await assertFeature(db, ctx.orgId, "solutionsExport", "Exporting queue history");
      return { csv: await queueCsv(db, qr, from, to), name: qr.name };
    });
    return sendCsv(reply, name, `queue-${from}-${to}`, csv);
  });

  app.get("/qr/:id/queue/sms", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => ({ items: await smsLog(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id) }));
  });
}
