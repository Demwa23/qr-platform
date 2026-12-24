import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { encodeContent, normalizeStyle, parsePayload, QR_TYPES, styleWarnings } from "@qr/shared";
import { one, many, system } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { assertInScope, requireOrg } from "../lib/context.js";
import { parse, idParam } from "../lib/validate.js";
import { audit } from "../services/audit.js";
import { clampRange, parseRange, performance, scansCsv, summary, toCsv, type SummaryFilter } from "../services/analytics.js";
import { renderReportPdf } from "../services/reportPdf.js";
import { getOrgPlan } from "../services/plans.js";
import { getSetting, type BrandSettings } from "../services/settings.js";
import type { Db } from "../db.js";
import { MIME, renderExport, type ExportFormat } from "../services/export.js";
import { assertRefs, createQr, createQrSchema, deleteQr, encodedFor, getQrRow, listQr, listQuerySchema, mapQr, updateQr, updateQrSchema } from "../services/qr.js";
import { assertExportFormat, assertFeature } from "../services/plans.js";
import { BUSINESS_IMAGE_SLOTS, businessImageId, businessPage, readBusiness, type BusinessImageSlot } from "../services/businessPage.js";
import { effectiveBranding } from "../services/branding.js";
import { storage } from "../services/storage.js";
import { defaultLook, page } from "./public.js";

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

  /**
   * Live preview of a hosted business page while it is being edited. Renders the unsaved payload exactly like a scan
   * would; the workspace's own images are inlined as data URLs so the preview needs no public link.
   */
  app.post("/qr/page-preview", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const body = parse(z.object({ type: z.literal("business"), payload: z.record(z.string(), z.unknown()), welcome: z.boolean().default(false) }), req.body);
    const p = readBusiness(body.payload, "Your company name");
    const brand = await getSetting<BrandSettings>("brand");
    const { org, files } = await ctx.tx(async (db) => {
      const { plan } = await getOrgPlan(db, ctx.orgId);
      const o = await one(db, `SELECT name, branding FROM organizations WHERE id=$1`, [ctx.orgId]);
      const ids = BUSINESS_IMAGE_SLOTS.map((s) => businessImageId(p, s)).filter(Boolean);
      const rows = ids.length ? await many(db, `SELECT id, mime, storage_key, size_bytes FROM files WHERE id = ANY($1::uuid[]) AND org_id=$2 AND kind IN ('image','logo')`, [ids, ctx.orgId]) : [];
      return { org: effectiveBranding(plan, { name: o.name, branding: o.branding }, null), files: rows };
    });
    const images: Partial<Record<BusinessImageSlot, string>> = {};
    for (const slot of BUSINESS_IMAGE_SLOTS) {
      const f = files.find((r) => r.id === businessImageId(p, slot));
      if (!f) continue;
      const data = await storage.get(f.storage_key).catch(() => null);
      if (data) images[slot] = `data:${f.mime};base64,${data.toString("base64")}`;
    }
    const out = businessPage(p, { code: "PREVIEW", images, brandColor: org.primaryColor, shareUrl: "https://example.com", preview: { welcome: body.welcome } });
    return page(reply, 200, out.title, out.body, { ...defaultLook(brand.name), poweredBy: org.poweredBy, reportUrl: null }, { css: out.css });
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
    // Getting-started checklist: remember the first download (organizations is owner-writable only, so bypass RLS for this flag).
    await system((db) => db.query(`UPDATE organizations SET onboarding = COALESCE(onboarding, '{}'::jsonb) || '{"downloaded":true}'::jsonb WHERE id=$1 AND NOT COALESCE(onboarding ? 'downloaded', false)`, [ctx.orgId])).catch(() => {});
    return reply
      .type(MIME[q.format])
      .header("Content-Disposition", `attachment; filename="${fileName(row.name, q.format)}"`)
      .header("Cache-Control", "private, no-store")
      .send(buf);
  });

  /** The plan decides how far back analytics go and whether the advanced breakdowns are included. */
  async function planned(db: Db, orgId: string, q: any) {
    const { plan } = await getOrgPlan(db, orgId);
    return { plan, range: clampRange(parseRange(q), plan.limits.analyticsRetentionDays), tz: typeof q.tz === "string" ? q.tz : "UTC", advanced: plan.limits.advancedAnalytics };
  }
  const filterQuery = z.object({ campaignId: z.uuid().optional(), branchId: z.uuid().optional(), clientId: z.uuid().optional(), productId: z.uuid().optional() });

  app.get("/qr/:id/analytics", async (req) => {
    const ctx = await requireOrg(req, "analytics:read");
    const { id } = parse(idParam, req.params);
    const q = req.query as any;
    return ctx.tx(async (db) => {
      await getQrRow(db, ctx.orgId, id);
      const p = await planned(db, ctx.orgId, q);
      return summary(db, ctx.orgId, p.range, id, p.tz, { advanced: p.advanced });
    });
  });

  app.get("/qr/:id/scans.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "analytics:read");
    const { id } = parse(idParam, req.params);
    const csv = await ctx.tx(async (db) => {
      await getQrRow(db, ctx.orgId, id);
      const p = await planned(db, ctx.orgId, req.query);
      return scansCsv(db, ctx.orgId, p.range, id);
    });
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="scans-${id.slice(0, 8)}.csv"`).send(csv);
  });

  // ---------- org-wide analytics ----------
  app.get("/analytics/overview", async (req) => {
    const ctx = await requireOrg(req, "analytics:read");
    const q = req.query as any;
    const f: SummaryFilter = parse(filterQuery, { campaignId: q.campaignId, branchId: q.branchId, clientId: q.clientId, productId: q.productId });
    return ctx.tx(async (db) => {
      const p = await planned(db, ctx.orgId, q);
      const s = await summary(db, ctx.orgId, p.range, f, p.tz, { advanced: p.advanced });
      const counts = await one(
        db,
        `SELECT count(*) FILTER (WHERE kind='dynamic')::int AS dynamic, count(*) FILTER (WHERE kind='static')::int AS static,
                count(*) FILTER (WHERE status='active')::int AS active FROM qr_codes WHERE org_id=$1 AND status <> 'archived'`,
        [ctx.orgId],
      );
      return { ...s, codes: counts, range: { from: p.range.from.toISOString(), to: p.range.to.toISOString() }, retentionDays: p.plan.limits.analyticsRetentionDays };
    });
  });

  /** Performance of branches, campaigns, products or agency clients (advanced analytics). */
  app.get("/analytics/performance", async (req) => {
    const ctx = await requireOrg(req, "analytics:read");
    const q = parse(z.object({ by: z.enum(["branch", "campaign", "product", "client"]), days: z.string().optional(), from: z.string().optional(), to: z.string().optional() }), req.query);
    return ctx.tx(async (db) => {
      const p = await planned(db, ctx.orgId, q);
      if (!p.advanced) await assertFeature(db, ctx.orgId, "advancedAnalytics", "Branch, campaign and product performance");
      return { by: q.by, items: await performance(db, ctx.orgId, p.range, q.by) };
    });
  });

  app.get("/analytics/export.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "analytics:read");
    const csv = await ctx.tx(async (db) => scansCsv(db, ctx.orgId, (await planned(db, ctx.orgId, req.query)).range));
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="scans.csv"`).send(csv);
  });

  /** Downloadable report (PDF, or CSV of the aggregated figures). Business plans and up. */
  app.get("/analytics/report", async (req, reply) => {
    const ctx = await requireOrg(req, "reports:read", "analytics:read");
    const q = req.query as any;
    const format = q.format === "csv" ? "csv" : "pdf";
    const f: SummaryFilter = parse(filterQuery.extend({ qrId: z.uuid().optional() }), { campaignId: q.campaignId, branchId: q.branchId, clientId: q.clientId, productId: q.productId, qrId: q.qrId });
    const data = await ctx.tx(async (db) => {
      await assertFeature(db, ctx.orgId, "reports", "Downloadable reports");
      const p = await planned(db, ctx.orgId, q);
      const s = await summary(db, ctx.orgId, p.range, f, p.tz, { advanced: true });
      const org = await one(db, `SELECT name FROM organizations WHERE id=$1`, [ctx.orgId]);
      const perf = [];
      if (!f.qrId && !f.campaignId) {
        for (const [by, label] of [["branch", "Branch performance"], ["campaign", "Campaign performance"], ["product", "Product performance"], ["client", "Client performance"]] as const) {
          const rows = await performance(db, ctx.orgId, p.range, by);
          if (rows.length) perf.push({ label, by, rows });
        }
      }
      let title = "Scan analytics report";
      if (f.qrId) title = `QR code report: ${(await one(db, `SELECT name FROM qr_codes WHERE id=$1 AND org_id=$2`, [f.qrId, ctx.orgId]))?.name ?? ""}`;
      if (f.campaignId) title = `Campaign report: ${(await one(db, `SELECT name FROM campaigns WHERE id=$1 AND org_id=$2`, [f.campaignId, ctx.orgId]))?.name ?? ""}`;
      return { s, p, org, perf, title };
    });
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === "csv") {
      const rows: unknown[][] = [["total", "", data.s.total], ["unique", "", data.s.unique], ["bot_hits", "", data.s.botHits ?? 0]];
      for (const d of data.s.series) rows.push(["day", d.date, d.scans]);
      for (const [k, list] of [["device", data.s.byDevice], ["country", data.s.byCountry], ["region", data.s.byRegion ?? []], ["os", data.s.byOs], ["browser", data.s.byBrowser], ["referrer", data.s.byReferrer ?? []]] as const)
        for (const r of list) rows.push([k, r.key, r.count]);
      for (const h of data.s.byHour ?? []) rows.push(["hour", h.hour, h.scans]);
      for (const c of data.s.topCodes ?? []) rows.push(["top_code", c.name, c.scans]);
      for (const p of data.perf) for (const r of p.rows) rows.push([p.by, r.name, r.scans]);
      return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="report-${stamp}.csv"`).send(toCsv(["metric", "key", "value"], rows));
    }
    const brand = await getSetting<BrandSettings>("brand");
    const pdf = await renderReportPdf({ brand: brand.name, orgName: data.org.name, title: data.title, from: data.p.range.from, to: data.p.range.to, summary: data.s, performance: data.perf });
    return reply.type("application/pdf").header("Content-Disposition", `attachment; filename="report-${stamp}.pdf"`).send(pdf);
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
