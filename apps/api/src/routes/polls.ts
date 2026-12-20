import type { FastifyInstance } from "fastify";
import { one } from "../db.js";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { audit } from "../services/audit.js";
import { assertFeature } from "../services/plans.js";
import { getPollQr, pollResponsesCsv, pollResults } from "../services/polls.js";

const fileName = (name: string) => `${name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "poll"}-responses.csv`;

/** The host's side of a poll code: live results, CSV export and clearing answers between meetings. */
export async function pollRoutes(app: FastifyInstance) {
  app.get("/qr/:id/poll/results", async (req) => {
    const ctx = await requireOrg(req, "analytics:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      const qr = await getPollQr(db, ctx.orgId, id);
      return pollResults(db, qr);
    });
  });

  app.get("/qr/:id/poll/responses.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "analytics:read");
    const { id } = parse(idParam, req.params);
    const { csv, name } = await ctx.tx(async (db) => {
      const qr = await getPollQr(db, ctx.orgId, id);
      await assertFeature(db, ctx.orgId, "pollExport", "Exporting poll responses");
      return { csv: await pollResponsesCsv(db, qr), name: qr.name };
    });
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="${fileName(name)}"`).send(csv);
  });

  /** Remove every response (e.g. before reusing the printed code at the next meeting). */
  app.delete("/qr/:id/poll/responses", async (req) => {
    const ctx = await requireOrg(req, "qr:delete");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      await getPollQr(db, ctx.orgId, id);
      const r = await one(db, `WITH d AS (DELETE FROM poll_responses WHERE qr_id=$1 AND org_id=$2 RETURNING 1) SELECT count(*)::int AS n FROM d`, [id, ctx.orgId]);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, actorApiKeyId: ctx.apiKeyId, action: "poll.responses_cleared", targetType: "qr", targetId: id, meta: { count: r.n }, ip: ctx.ip });
      return { ok: true, deleted: r.n };
    });
  });
}
