import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { TICKET_MAX_PER_ORDER, TICKET_ORDER_STATUSES, ticketCodeFrom } from "@qr/shared";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { audit } from "../services/audit.js";
import { assertFeature } from "../services/plans.js";
import { getTypedQr, sendCsv } from "../services/toolkit.js";
import { attendeesCsv, checkIn, issueComp, listTicketOrders, listTickets, setTicketVoided, ticketSummary } from "../services/tickets.js";

const T = ["ticket", "an event ticket code"] as const;

/** The organiser's side of events: sales, orders, attendees, gate check-in, complimentary tickets. */
export async function ticketRoutes(app: FastifyInstance) {
  app.get("/qr/:id/tickets/summary", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => ticketSummary(db, await getTypedQr(db, ctx.orgId, id, ...T)));
  });

  app.get("/qr/:id/tickets/orders", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ status: z.enum(TICKET_ORDER_STATUSES).optional(), search: z.string().max(60).optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(200).optional() }), req.query);
    return ctx.tx(async (db) => listTicketOrders(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, q));
  });

  app.get("/qr/:id/tickets", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({
      search: z.string().max(60).optional(), typeId: z.string().max(16).optional(), checkedIn: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
      page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(500).optional(),
    }), req.query);
    return ctx.tx(async (db) => listTickets(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, q));
  });

  /** Gate scanner: the app or the dashboard's gate page sends the scanned ticket link (or typed code). */
  app.post("/qr/:id/tickets/checkin", { config: { rateLimit: { max: 240, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const { code } = parse(z.object({ code: z.string().min(1).max(500) }), req.body);
    const ticketCode = ticketCodeFrom(code);
    return ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      if (!ticketCode) return { ok: false, reason: "unknown", message: "That's not a ticket code" };
      return checkIn(db, qr.id, ticketCode, { userId: ctx.userId, via: "scanner" });
    });
  });

  app.patch("/qr/:id/tickets/:ticketId", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id, ticketId } = parse(z.object({ id: z.uuid(), ticketId: z.uuid() }), req.params);
    const { voided } = parse(z.object({ voided: z.boolean() }), req.body);
    return ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const t = await setTicketVoided(db, qr.id, ticketId, voided);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: voided ? "tickets.voided" : "tickets.restored", targetType: "ticket", targetId: ticketId, ip: ctx.ip });
      return t;
    });
  });

  app.post("/qr/:id/tickets/comp", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ typeId: z.string().min(1).max(16), qty: z.number().int().min(1).max(TICKET_MAX_PER_ORDER), name: z.string().trim().min(1, "Enter the guest's name").max(80), phone: z.string().trim().min(7, "Enter the guest's phone").max(20) }), req.body);
    const r = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const out = await issueComp(db, qr, b, ctx.userId!);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "tickets.comp_issued", targetType: "ticket_order", targetId: out.order.id, meta: { qty: b.qty, typeId: b.typeId }, ip: ctx.ip });
      return out;
    });
    return reply.code(201).send(r);
  });

  app.get("/qr/:id/tickets/attendees.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const { csv, name } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      await assertFeature(db, ctx.orgId, "solutionsExport", "Exporting attendees");
      return { csv: await attendeesCsv(db, qr), name: qr.name };
    });
    return sendCsv(reply, name, "attendees", csv);
  });
}
