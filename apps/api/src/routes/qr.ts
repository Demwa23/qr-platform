import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { encodeContent, normalizeStyle, parsePayload, QR_TYPES, styleWarnings } from "@qr/shared";
import { one, many } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { assertInScope, requireOrg } from "../lib/context.js";
import { parse, idParam } from "../lib/validate.js";
import { audit } from "../services/audit.js";
import { parseRange, scansCsv, summary } from "../services/analytics.js";
import { MIME, renderExport, type ExportFormat } from "../services/export.js";
import { assertRefs, createQr, createQrSchema, deleteQr, encodedFor, getQrRow, listQr, listQuerySchema, mapQr, updateQr, updateQrSchema } from "../services/qr.js";
import { assertExportFormat, assertFeature } from "../services/plans.js";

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
    assertInScope(ctx, input.branchId, input.clientId);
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

  /** Bulk editing: status, folder, tags, campaign, branch, client, category, expiry, owner and delete for up to 500 codes. */
  app.post("/qr/batch", async (req) => {
    const body = parse(
      z.object({
        ids: z.array(z.uuid()).min(1).max(500),
        action: z.enum(["archive", "activate", "pause", "delete", "move", "tag", "untag", "campaign", "branch", "client", "category", "expiry", "owner"]),
        folderId: z.uuid().nullable().optional(), tag: z.string().trim().min(1).max(40).optional(),
        campaignId: z.uuid().nullable().optional(), branchId: z.uuid().nullable().optional(), clientId: z.uuid().nullable().optional(),
        category: z.string().trim().max(60).nullable().optional(), expiresAt: z.iso.datetime({ offset: true }).nullable().optional(), userId: z.uuid().optional(),
      }),
      req.body,
    );
    const ctx = await requireOrg(req, body.action === "delete" ? "qr:delete" : "qr:write");
    if (body.action === "branch" || body.action === "client") assertInScope(ctx, body.branchId ?? ctx.scopeBranchIds?.[0], body.clientId ?? ctx.scopeClientIds?.[0]);
    return ctx.tx(async (db) => {
      const upd = (set: string, ...vals: unknown[]) => db.query(`UPDATE qr_codes SET ${set} WHERE org_id=$1 AND id = ANY($2)`, [ctx.orgId, body.ids, ...vals]);
      let r;
      switch (body.action) {
        case "delete": r = await db.query(`DELETE FROM qr_codes WHERE org_id=$1 AND id = ANY($2)`, [ctx.orgId, body.ids]); break;
        case "archive": r = await upd(`status='archived'`); break;
        case "pause": r = await upd(`status='paused'`); break;
        case "activate": r = await db.query(`UPDATE qr_codes SET status='active' WHERE org_id=$1 AND id = ANY($2) AND blocked_at IS NULL AND status <> 'archived'`, [ctx.orgId, body.ids]); break;
        case "move": {
          if (body.folderId) {
            await assertFeature(db, ctx.orgId, "folders", "Folders");
            const f = await one(db, `SELECT 1 FROM folders WHERE id=$1 AND org_id=$2`, [body.folderId, ctx.orgId]);
            if (!f) throw badRequest("Folder not found");
          }
          r = await upd(`folder_id=$3`, body.folderId ?? null);
          break;
        }
        case "tag": {
          if (!body.tag) throw badRequest("tag is required");
          r = await db.query(`UPDATE qr_codes SET tags = array_append(tags, $3) WHERE org_id=$1 AND id = ANY($2) AND NOT ($3 = ANY(tags))`, [ctx.orgId, body.ids, body.tag]);
          break;
        }
        case "untag": {
          if (!body.tag) throw badRequest("tag is required");
          r = await db.query(`UPDATE qr_codes SET tags = array_remove(tags, $3) WHERE org_id=$1 AND id = ANY($2) AND $3 = ANY(tags)`, [ctx.orgId, body.ids, body.tag]);
          break;
        }
        case "campaign": await assertRefs(db, ctx.orgId, { campaignId: body.campaignId }); r = await upd(`campaign_id=$3`, body.campaignId ?? null); break;
        case "branch": await assertRefs(db, ctx.orgId, { branchId: body.branchId }); r = await upd(`branch_id=$3`, body.branchId ?? null); break;
        case "client": await assertRefs(db, ctx.orgId, { clientId: body.clientId }); r = await upd(`client_id=$3`, body.clientId ?? null); break;
        case "category": r = await upd(`category=$3`, body.category || null); break;
        case "expiry": r = await upd(`expires_at=$3`, body.expiresAt ?? null); break;
        case "owner": {
          const m = await one(db, `SELECT 1 FROM memberships WHERE org_id=$1 AND user_id=$2`, [ctx.orgId, body.userId ?? null]);
          if (!m) throw badRequest("Choose a member of this workspace");
          r = await upd(`created_by=$3`, body.userId);
          break;
        }
      }
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, actorApiKeyId: ctx.apiKeyId, action: `qr.batch_${body.action}`, meta: { count: r.rowCount, ids: body.ids.slice(0, 50) }, ip: ctx.ip });
      return { affected: r.rowCount };
    });
  });

  /** Tags and categories in use, for filters and pickers. */
  app.get("/qr-facets", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return ctx.tx(async (db) => ({
      tags: (await many(db, `SELECT t AS name, count(*)::int AS count FROM qr_codes, unnest(tags) t WHERE org_id=$1 AND status <> 'archived' GROUP BY t ORDER BY 2 DESC, 1 LIMIT 200`, [ctx.orgId])),
      categories: (await many(db, `SELECT category AS name, count(*)::int AS count FROM qr_codes WHERE org_id=$1 AND category IS NOT NULL AND status <> 'archived' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 200`, [ctx.orgId])),
    }));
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
    if (input.branchId !== undefined || input.clientId !== undefined) assertInScope(ctx, input.branchId ?? ctx.scopeBranchIds?.[0], input.clientId ?? ctx.scopeClientIds?.[0]);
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
        campaignId: src.campaign_id, branchId: src.branch_id, clientId: src.client_id, category: src.category, expiresAt: src.expires_at ? new Date(src.expires_at).toISOString() : null,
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
    const row = await ctx.tx(async (db) => {
      await assertExportFormat(db, ctx.orgId, q.format);
      return getQrRow(db, ctx.orgId, id);
    });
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
      await assertFeature(db, ctx.orgId, "folders", "Folders");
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
