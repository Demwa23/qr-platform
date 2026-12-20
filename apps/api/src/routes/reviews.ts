import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { FEEDBACK_KINDS, FEEDBACK_STATUSES } from "@qr/shared";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { badRequest } from "../errors.js";
import { audit } from "../services/audit.js";
import { assertFeature } from "../services/plans.js";
import { getTypedQr, sendCsv } from "../services/toolkit.js";
import { feedbackCsv, feedbackSummary, listFeedback, updateFeedback } from "../services/feedback.js";

const T = ["review", "a review code"] as const;

/** The owner's side of review codes: live summary, the inbox, complaint follow-up and CSV. */
export async function reviewRoutes(app: FastifyInstance) {
  app.get("/qr/:id/feedback", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({
      kind: z.enum(FEEDBACK_KINDS).optional(), status: z.enum(FEEDBACK_STATUSES).optional(), rating: z.coerce.number().int().min(1).max(5).optional(),
      search: z.string().max(100).optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(200).optional(),
    }), req.query);
    return ctx.tx(async (db) => listFeedback(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, q));
  });

  app.get("/qr/:id/feedback/summary", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const { days } = parse(z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }), req.query);
    return ctx.tx(async (db) => feedbackSummary(db, await getTypedQr(db, ctx.orgId, id, ...T), days));
  });

  app.patch("/qr/:id/feedback/:entryId", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id, entryId } = parse(z.object({ id: z.uuid(), entryId: z.uuid() }), req.params);
    const b = parse(z.object({ status: z.enum(FEEDBACK_STATUSES).optional(), response: z.string().trim().max(1000).nullable().optional(), internalNote: z.string().trim().max(2000).nullable().optional() }), req.body);
    if (b.status === undefined && b.response === undefined && b.internalNote === undefined) throw badRequest("Nothing to change");
    return ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const e = await updateFeedback(db, qr.id, entryId, b);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, actorApiKeyId: ctx.apiKeyId, action: "feedback.updated", targetType: "feedback", targetId: entryId, meta: { status: e.status, replied: b.response !== undefined }, ip: ctx.ip });
      return e;
    });
  });

  app.get("/qr/:id/feedback.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const { csv, name } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      await assertFeature(db, ctx.orgId, "solutionsExport", "Exporting reviews");
      return { csv: await feedbackCsv(db, qr.id), name: qr.name };
    });
    return sendCsv(reply, name, "feedback", csv);
  });
}
