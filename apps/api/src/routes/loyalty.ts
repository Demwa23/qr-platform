import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { AppError } from "../errors.js";
import { audit } from "../services/audit.js";
import { assertFeature } from "../services/plans.js";
import { getTypedQr, sendCsv } from "../services/toolkit.js";
import { applyLoyalty, listMembers, loyaltySummary, mapMember, memberEvents, membersCsv, readLoyalty } from "../services/loyalty.js";

const T = ["loyalty", "a loyalty card"] as const;
const memberParams = z.object({ id: z.uuid(), cardId: z.uuid() });

/** The shop's side of loyalty cards: members, stamping and rewards from the dashboard, CSV. */
export async function loyaltyRoutes(app: FastifyInstance) {
  app.get("/qr/:id/loyalty/members", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ search: z.string().max(60).optional(), ready: z.coerce.boolean().optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(200).optional() }), req.query);
    return ctx.tx(async (db) => listMembers(db, await getTypedQr(db, ctx.orgId, id, ...T), q));
  });

  app.get("/qr/:id/loyalty/summary", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => loyaltySummary(db, await getTypedQr(db, ctx.orgId, id, ...T)));
  });

  app.get("/qr/:id/loyalty/members/:cardId/events", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id, cardId } = parse(memberParams, req.params);
    return ctx.tx(async (db) => ({ items: await memberEvents(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, cardId) }));
  });

  app.post("/qr/:id/loyalty/members/:cardId/:action", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id, cardId, action } = parse(memberParams.extend({ action: z.enum(["stamp", "redeem"]) }), req.params);
    const { count } = parse(z.object({ count: z.number().int().min(1).max(10).default(1) }), req.body ?? {});
    return ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const r = await applyLoyalty(db, qr, cardId, action === "redeem" ? { kind: "redeem" } : { kind: "stamp", count }, { via: "dashboard", userId: ctx.userId });
      if (!r.ok) throw new AppError(r.status, r.status === 404 ? "not_found" : "conflict", r.message);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: `loyalty.${action}`, targetType: "loyalty_card", targetId: cardId, meta: { count }, ip: ctx.ip });
      return mapMember(r.card, readLoyalty(qr)!.stampsRequired);
    });
  });

  app.get("/qr/:id/loyalty/members.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const { csv, name } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      await assertFeature(db, ctx.orgId, "solutionsExport", "Exporting loyalty members");
      return { csv: await membersCsv(db, qr), name: qr.name };
    });
    return sendCsv(reply, name, "members", csv);
  });
}
