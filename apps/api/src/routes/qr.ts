import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { encodeContent, normalizeStyle, parsePayload, QR_TYPES, styleWarnings } from "@qr/shared";
import { one, many } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { requireOrg } from "../lib/context.js";
import { parse, idParam } from "../lib/validate.js";
import { audit } from "../services/audit.js";
import { parseRange, scansCsv, summary } from "../services/analytics.js";
import { MIME, renderExport, type ExportFormat } from "../services/export.js";
import { createQr, createQrSchema, deleteQr, encodedFor, getQrRow, listQr, listQuerySchema, mapQr, updateQr, updateQrSchema } from "../services/qr.js";

const downloadQuery = z.object({
  format: z.enum(["png", "svg", "pdf"]).default("png"),
  size: z.coerce.number().int().min(128).max(4096).default(1024),
});

const fileName = (name: string, ext: string) => `${name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "qr-code"}.${ext}`;

export async function qrRoutes(app: FastifyInstance) {
  app.get("/qr", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const q = parse(listQuerySchema, req.query);
    return ctx.tx((db) => listQr(db, ctx.orgId, q));
  });

  app.post("/qr", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const input = parse(createQrSchema, req.body);
    const qr = await ctx.tx((db) => createQr(db, ctx.orgId, { userId: ctx.userId, apiKeyId: ctx.apiKeyId, ip: ctx.ip }, input));
    return reply.code(201).send(qr);
  });

  /** Server-side preview, used by clients that can't render SVG themselves. */
  app.post("/qr/preview", async (req, reply) => {
    await requireOrg(req, "qr:read");
    const body = parse(
      z.object({ type: z.enum(QR_TYPES), payload: z.record(z.string(), z.unknown()), style: z.unknown().optional(), kind: z.enum(["static", "dynamic"]).default("static"), format: z.enum(["png", "svg"]).default("png"), size: z.coerce.number().int().min(128).max(2048).default(512) }),
      req.body,
    );
    let content: string;
    let style;
    try {
      style = normalizeStyle(body.style);
      content = body.kind === "dynamic" ? "https://example.com/r/PREVIEW1" : encodeContent(body.type, parsePayload(body.type, body.payload));
    } catch (e: any) {
      throw badRequest(e.issues?.[0]?.message ?? e.message);
    }
    const buf = await renderExport(content, style, body.format as ExportFormat, body.size);
    reply.header("X-Style-Warnings", encodeURIComponent(JSON.stringify(styleWarnings(style))));
    return reply.type(MIME[body.format as ExportFormat]).send(buf);
  });

  app.post("/qr/batch", async (req) => {
    const body = parse(
      z.object({ ids: z.array(z.uuid()).min(1).max(500), action: z.enum(["archive", "activate", "pause", "delete", "move", "tag"]), folderId: z.uuid().nullable().optional(), tag: z.string().trim().min(1).max(40).optional() }),
      req.body,
    );
    const ctx = await requireOrg(req, body.action === "delete" ? "qr:delete" : "qr:write");
    return ctx.tx(async (db) => {
      let r;
      switch (body.action) {
        case "delete": r = await db.query(`DELETE FROM qr_codes WHERE org_id=$1 AND id = ANY($2)`, [ctx.orgId, body.ids]); break;
        case "archive": r = await db.query(`UPDATE qr_codes SET status='archived' WHERE org_id=$1 AND id = ANY($2)`, [ctx.orgId, body.ids]); break;
        case "pause": r = await db.query(`UPDATE qr_codes SET status='paused' WHERE org_id=$1 AND id = ANY($2)`, [ctx.orgId, body.ids]); break;
        case "activate": r = await db.query(`UPDATE qr_codes SET status='active' WHERE org_id=$1 AND id = ANY($2) AND blocked_at IS NULL AND status <> 'archived'`, [ctx.orgId, body.ids]); break;
        case "move": {
          if (body.folderId) {
            const f = await one(db, `SELECT 1 FROM folders WHERE id=$1 AND org_id=$2`, [body.folderId, ctx.orgId]);
            if (!f) throw badRequest("Folder not found");
          }
          r = await db.query(`UPDATE qr_codes SET folder_id=$3 WHERE org_id=$1 AND id = ANY($2)`, [ctx.orgId, body.ids, body.folderId ?? null]);
          break;
        }
        case "tag": {
          if (!body.tag) throw badRequest("tag is required");
          r = await db.query(`UPDATE qr_codes SET tags = array_append(tags, $3) WHERE org_id=$1 AND id = ANY($2) AND NOT ($3 = ANY(tags))`, [ctx.orgId, body.ids, body.tag]);
          break;
        }
      }
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, actorApiKeyId: ctx.apiKeyId, action: `qr.batch_${body.action}`, meta: { count: r.rowCount, ids: body.ids.slice(0, 50) }, ip: ctx.ip });
      return { affected: r.rowCount };
    });
  });

  app.get("/qr/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => mapQr(await getQrRow(db, ctx.orgId, id)));
  });

  app.patch("/qr/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const input = parse(updateQrSchema, req.body);
    return ctx.tx((db) => updateQr(db, ctx.orgId, { userId: ctx.userId, apiKeyId: ctx.apiKeyId, ip: ctx.ip }, id, input));
  });

  app.delete("/qr/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:delete");
    const { id } = parse(idParam, req.params);
    await ctx.tx((db) => deleteQr(db, ctx.orgId, { userId: ctx.userId, apiKeyId: ctx.apiKeyId, ip: ctx.ip }, id));
    return { ok: true };
  });

  app.post("/qr/:id/duplicate", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const qr = await ctx.tx(async (db) => {
      const src = await getQrRow(db, ctx.orgId, id);
      return createQr(db, ctx.orgId, { userId: ctx.userId, apiKeyId: ctx.apiKeyId, ip: ctx.ip }, {
        name: `${src.name} (copy)`.slice(0, 120), type: src.type, kind: src.kind, payload: src.payload, style: src.style, folderId: src.folder_id, tags: src.tags,
      });
    });
    return reply.code(201).send(qr);
  });

  app.get("/qr/:id/history", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      await getQrRow(db, ctx.orgId, id);
      const rows = await many(
        db,
        `SELECT h.id, h.old_payload AS "oldPayload", h.new_payload AS "newPayload", h.changed_at AS "changedAt", u.email AS "changedBy"
         FROM qr_destination_history h LEFT JOIN users u ON u.id = h.changed_by WHERE h.qr_id=$1 AND h.org_id=$2 ORDER BY h.changed_at DESC, h.id DESC LIMIT 100`,
        [id, ctx.orgId],
      );
      return { items: rows };
    });
  });

  app.get("/qr/:id/download", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(downloadQuery, req.query);
    const row = await ctx.tx((db) => getQrRow(db, ctx.orgId, id));
    const buf = await renderExport(encodedFor(row), normalizeStyle(row.style), q.format, q.size, row.name);
    return reply
      .type(MIME[q.format])
      .header("Content-Disposition", `attachment; filename="${fileName(row.name, q.format)}"`)
      .header("Cache-Control", "private, no-store")
      .send(buf);
  });

  app.get("/qr/:id/analytics", async (req) => {
    const ctx = await requireOrg(req, "analytics:read");
    const { id } = parse(idParam, req.params);
    const q = req.query as any;
    return ctx.tx(async (db) => {
      await getQrRow(db, ctx.orgId, id);
      return summary(db, ctx.orgId, parseRange(q), id, typeof q.tz === "string" ? q.tz : "UTC");
    });
  });

  app.get("/qr/:id/scans.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "analytics:read");
    const { id } = parse(idParam, req.params);
    const csv = await ctx.tx(async (db) => {
      await getQrRow(db, ctx.orgId, id);
      return scansCsv(db, ctx.orgId, parseRange(req.query as any), id);
    });
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="scans-${id.slice(0, 8)}.csv"`).send(csv);
  });

  // ---------- org-wide analytics ----------
  app.get("/analytics/overview", async (req) => {
    const ctx = await requireOrg(req, "analytics:read");
    const q = req.query as any;
    return ctx.tx(async (db) => {
      const s = await summary(db, ctx.orgId, parseRange(q), undefined, typeof q.tz === "string" ? q.tz : "UTC");
      const counts = await one(
        db,
        `SELECT count(*) FILTER (WHERE kind='dynamic')::int AS dynamic, count(*) FILTER (WHERE kind='static')::int AS static,
                count(*) FILTER (WHERE status='active')::int AS active FROM qr_codes WHERE org_id=$1 AND status <> 'archived'`,
        [ctx.orgId],
      );
      return { ...s, codes: counts };
    });
  });

  app.get("/analytics/export.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "analytics:read");
    const csv = await ctx.tx((db) => scansCsv(db, ctx.orgId, parseRange(req.query as any)));
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="scans.csv"`).send(csv);
  });

  // ---------- folders ----------
  app.get("/folders", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return ctx.tx(async (db) => ({
      items: await many(
        db,
        `SELECT f.id, f.name, f.created_at AS "createdAt", count(q.id) FILTER (WHERE q.status <> 'archived')::int AS "qrCount"
         FROM folders f LEFT JOIN qr_codes q ON q.folder_id = f.id WHERE f.org_id=$1 GROUP BY f.id ORDER BY lower(f.name)`,
        [ctx.orgId],
      ),
    }));
  });

  const folderBody = z.object({ name: z.string().trim().min(1).max(60) });
  app.post("/folders", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const { name } = parse(folderBody, req.body);
    const row = await ctx.tx(async (db) => {
      const dup = await one(db, `SELECT 1 FROM folders WHERE org_id=$1 AND lower(name)=lower($2)`, [ctx.orgId, name]);
      if (dup) throw badRequest("A folder with that name already exists");
      return one(db, `INSERT INTO folders (org_id, name) VALUES ($1,$2) RETURNING id, name, created_at AS "createdAt"`, [ctx.orgId, name]);
    });
    return reply.code(201).send({ ...row, qrCount: 0 });
  });

  app.patch("/folders/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const { name } = parse(folderBody, req.body);
    return ctx.tx(async (db) => {
      const r = await one(db, `UPDATE folders SET name=$3 WHERE id=$1 AND org_id=$2 RETURNING id, name`, [id, ctx.orgId, name]);
      if (!r) throw notFound("Folder");
      return r;
    });
  });

  app.delete("/folders/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      const r = await db.query(`DELETE FROM folders WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      if (!r.rowCount) throw notFound("Folder");
      return { ok: true };
    });
  });

  // ---------- saved style templates ----------
  app.get("/templates", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return ctx.tx(async (db) => ({
      items: await many(db, `SELECT id, name, style, created_at AS "createdAt" FROM style_templates WHERE org_id=$1 ORDER BY created_at DESC`, [ctx.orgId]),
    }));
  });

  app.post("/templates", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const body = parse(z.object({ name: z.string().trim().min(1).max(60), style: z.unknown() }), req.body);
    let style;
    try { style = normalizeStyle(body.style); } catch (e: any) { throw badRequest("Invalid style", e.issues); }
    const row = await ctx.tx(async (db) => {
      const n = await one(db, `SELECT count(*)::int AS n FROM style_templates WHERE org_id=$1`, [ctx.orgId]);
      if (n.n >= 100) throw badRequest("You can save up to 100 templates");
      return one(
        db,
        `INSERT INTO style_templates (org_id, name, style, created_by) VALUES ($1,$2,$3,$4)
         ON CONFLICT (org_id, name) DO UPDATE SET style=EXCLUDED.style RETURNING id, name, style, created_at AS "createdAt"`,
        [ctx.orgId, body.name, JSON.stringify(style), ctx.userId],
      );
    });
    return reply.code(201).send(row);
  });

  app.delete("/templates/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      const r = await db.query(`DELETE FROM style_templates WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      if (!r.rowCount) throw notFound("Template");
      return { ok: true };
    });
  });
}
