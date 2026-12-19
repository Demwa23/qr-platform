import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Branch, Campaign, Client } from "@qr/shared";
import { many, one, type Db } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { assertInScope, requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { parseRange } from "../services/analytics.js";
import { audit } from "../services/audit.js";
import { assertCountLimit, assertFeature } from "../services/plans.js";
import { brandingSchema, mapBranding } from "../services/branding.js";

const iso = (d: any) => (d ? new Date(d).toISOString() : null);
const optText = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v ? v : null));
const dup = (e: any, what: string) => { if (e.code === "23505") throw badRequest(`A ${what} with that name already exists`); throw e; };

export function mapBranch(r: any): Branch {
  return { id: r.id, name: r.name, code: r.code, address: r.address, city: r.city, country: r.country, phone: r.phone, email: r.email, isActive: r.is_active, qrCount: r.qr_count ?? undefined, createdAt: iso(r.created_at)! };
}
export function mapClient(r: any): Client {
  return { id: r.id, name: r.name, contactName: r.contact_name, contactEmail: r.contact_email, notes: r.notes, branding: mapBranding(r.branding), isActive: r.is_active, qrCount: r.qr_count ?? undefined, createdAt: iso(r.created_at)! };
}
export function mapCampaign(r: any): Campaign {
  return {
    id: r.id, name: r.name, description: r.description, status: r.status, startsAt: iso(r.starts_at), endsAt: iso(r.ends_at), stopScansAfterEnd: r.stop_scans_after_end,
    branchId: r.branch_id, clientId: r.client_id, budgetKes: r.budget_kes, goalScans: r.goal_scans, qrCount: r.qr_count ?? undefined,
    scans: r.scans ?? undefined, uniqueScans: r.unique_scans ?? undefined, createdAt: iso(r.created_at)!,
  };
}

const branchBody = z.object({
  name: z.string().trim().min(1).max(120), code: optText(40), address: optText(300), city: optText(120), country: optText(80),
  phone: optText(40), email: z.email().max(200).nullable().optional().or(z.literal("").transform(() => null)), isActive: z.boolean().optional(),
});
const clientBody = z.object({
  name: z.string().trim().min(1).max(120), contactName: optText(120), contactEmail: z.email().max(200).nullable().optional().or(z.literal("").transform(() => null)),
  notes: optText(2000), branding: brandingSchema.optional(), isActive: z.boolean().optional(),
});
const campaignBody = z.object({
  name: z.string().trim().min(1).max(120), description: z.string().trim().max(2000).default(""),
  startsAt: z.iso.datetime({ offset: true }).nullable().optional(), endsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  stopScansAfterEnd: z.boolean().default(false), status: z.enum(["draft", "active", "paused", "completed", "archived"]).default("active"),
  branchId: z.uuid().nullable().optional(), clientId: z.uuid().nullable().optional(),
  budgetKes: z.number().int().min(0).max(1_000_000_000).nullable().optional(), goalScans: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
});

/** Generic partial update from a column map, only for keys present in the request body. */
async function patch(db: Db, table: string, id: string, orgId: string, raw: any, parsed: any, cols: Record<string, [string, (v: any) => unknown]>) {
  const keys = Object.keys(cols).filter((k) => k in (raw ?? {}) && parsed[k] !== undefined);
  if (!keys.length) return;
  await db.query(`UPDATE ${table} SET ${keys.map((k, i) => `${cols[k][0]}=$${i + 3}`).join(", ")} WHERE id=$1 AND org_id=$2`, [id, orgId, ...keys.map((k) => cols[k][1](parsed[k]))]);
}
const same = (c: string): [string, (v: any) => unknown] => [c, (v) => v];

async function campaignStats(db: Db, orgId: string, ids: string[], from: Date, to: Date) {
  if (!ids.length) return new Map<string, any>();
  const rows = await many(
    db,
    `SELECT c.id,
       (SELECT count(*)::int FROM qr_codes q WHERE q.campaign_id = c.id AND q.status <> 'archived') AS qr_count,
       (SELECT count(*)::int FROM scan_events s WHERE s.campaign_id = c.id AND s.scanned_at BETWEEN $3 AND $4) AS scans,
       (SELECT count(*) FILTER (WHERE s.is_unique)::int FROM scan_events s WHERE s.campaign_id = c.id AND s.scanned_at BETWEEN $3 AND $4) AS unique_scans
     FROM campaigns c WHERE c.org_id=$1 AND c.id = ANY($2)`,
    [orgId, ids, from, to],
  );
  return new Map(rows.map((r) => [r.id, r]));
}

export async function structureRoutes(app: FastifyInstance) {
  // ---------------- branches ----------------
  app.get("/branches", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return ctx.tx(async (db) => ({
      items: (await many(db, `SELECT b.*, (SELECT count(*)::int FROM qr_codes q WHERE q.branch_id=b.id AND q.status <> 'archived') AS qr_count FROM branches b WHERE b.org_id=$1 ORDER BY lower(b.name)`, [ctx.orgId])).map(mapBranch),
    }));
  });
  app.post("/branches", async (req, reply) => {
    const ctx = await requireOrg(req, "branches:manage");
    const b = parse(branchBody, req.body);
    const row = await ctx.tx(async (db) => {
      await assertCountLimit(db, ctx.orgId, "maxBranches", "Branches");
      const r = await one(db, `INSERT INTO branches (org_id, name, code, address, city, country, phone, email, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [ctx.orgId, b.name, b.code, b.address, b.city, b.country, b.phone, b.email ?? null, b.isActive ?? true]).catch((e) => dup(e, "branch"));
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "branch.created", targetType: "branch", targetId: r.id, meta: { name: b.name }, ip: ctx.ip });
      return r;
    });
    return reply.code(201).send(mapBranch(row));
  });
  app.patch("/branches/:id", async (req) => {
    const ctx = await requireOrg(req, "branches:manage");
    const { id } = parse(idParam, req.params);
    const b = parse(branchBody.partial(), req.body);
    return ctx.tx(async (db) => {
      await patch(db, "branches", id, ctx.orgId, req.body, b, { name: same("name"), code: same("code"), address: same("address"), city: same("city"), country: same("country"), phone: same("phone"), email: same("email"), isActive: same("is_active") }).catch((e) => dup(e, "branch"));
      const r = await one(db, `SELECT * FROM branches WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      if (!r) throw notFound("Branch");
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "branch.updated", targetType: "branch", targetId: id, ip: ctx.ip });
      return mapBranch(r);
    });
  });
  app.delete("/branches/:id", async (req) => {
    const ctx = await requireOrg(req, "branches:manage");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      const r = await db.query(`DELETE FROM branches WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      if (!r.rowCount) throw notFound("Branch");
      await db.query(`UPDATE memberships SET scope_branch_ids = array_remove(scope_branch_ids, $2) WHERE org_id=$1 AND $2 = ANY(scope_branch_ids)`, [ctx.orgId, id]);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "branch.deleted", targetType: "branch", targetId: id, ip: ctx.ip });
      return { ok: true };
    });
  });

  // ---------------- agency clients ----------------
  app.get("/clients", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return ctx.tx(async (db) => ({
      items: (await many(db, `SELECT c.*, (SELECT count(*)::int FROM qr_codes q WHERE q.client_id=c.id AND q.status <> 'archived') AS qr_count FROM clients c WHERE c.org_id=$1 ORDER BY lower(c.name)`, [ctx.orgId])).map(mapClient),
    }));
  });
  app.post("/clients", async (req, reply) => {
    const ctx = await requireOrg(req, "clients:manage");
    const b = parse(clientBody, req.body);
    const row = await ctx.tx(async (db) => {
      await assertCountLimit(db, ctx.orgId, "maxClients", "Client accounts");
      if (b.branding && Object.keys(b.branding).length) await assertFeature(db, ctx.orgId, "whiteLabel", "Client branding (white-label)");
      const r = await one(db, `INSERT INTO clients (org_id, name, contact_name, contact_email, notes, branding, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [ctx.orgId, b.name, b.contactName, b.contactEmail ?? null, b.notes, JSON.stringify(b.branding ?? {}), b.isActive ?? true]).catch((e) => dup(e, "client"));
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "client.created", targetType: "client", targetId: r.id, meta: { name: b.name }, ip: ctx.ip });
      return r;
    });
    return reply.code(201).send(mapClient(row));
  });
  app.patch("/clients/:id", async (req) => {
    const ctx = await requireOrg(req, "clients:manage");
    const { id } = parse(idParam, req.params);
    const b = parse(clientBody.partial(), req.body);
    return ctx.tx(async (db) => {
      if (b.branding && Object.keys(b.branding).length) await assertFeature(db, ctx.orgId, "whiteLabel", "Client branding (white-label)");
      await patch(db, "clients", id, ctx.orgId, req.body, b, { name: same("name"), contactName: same("contact_name"), contactEmail: same("contact_email"), notes: same("notes"), branding: ["branding", (v) => JSON.stringify(v)], isActive: same("is_active") }).catch((e) => dup(e, "client"));
      const r = await one(db, `SELECT * FROM clients WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      if (!r) throw notFound("Client");
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "client.updated", targetType: "client", targetId: id, ip: ctx.ip });
      return mapClient(r);
    });
  });
  app.delete("/clients/:id", async (req) => {
    const ctx = await requireOrg(req, "clients:manage");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      const r = await db.query(`DELETE FROM clients WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      if (!r.rowCount) throw notFound("Client");
      await db.query(`UPDATE memberships SET scope_client_ids = array_remove(scope_client_ids, $2) WHERE org_id=$1 AND $2 = ANY(scope_client_ids)`, [ctx.orgId, id]);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "client.deleted", targetType: "client", targetId: id, ip: ctx.ip });
      return { ok: true };
    });
  });

  // ---------------- campaigns ----------------
  app.get("/campaigns", async (req) => {
    const ctx = await requireOrg(req, "qr:read", "campaigns:read");
    const q = parse(z.object({ status: z.string().max(20).optional(), days: z.string().optional(), from: z.string().optional(), to: z.string().optional() }), req.query);
    const range = parseRange({ ...q, days: q.days ?? "3650" });
    return ctx.tx(async (db) => {
      const rows = await many(db, `SELECT * FROM campaigns WHERE org_id=$1 ${q.status ? "AND status=$2" : "AND status <> 'archived'"} ORDER BY created_at DESC LIMIT 500`, q.status ? [ctx.orgId, q.status] : [ctx.orgId]);
      const stats = await campaignStats(db, ctx.orgId, rows.map((r) => r.id), range.from, range.to);
      return { items: rows.map((r) => mapCampaign({ ...r, ...stats.get(r.id), id: r.id })) };
    });
  });
  app.post("/campaigns", async (req, reply) => {
    const ctx = await requireOrg(req, "campaigns:write");
    const b = parse(campaignBody, req.body);
    assertInScope(ctx, b.branchId, b.clientId);
    if (b.startsAt && b.endsAt && new Date(b.endsAt) < new Date(b.startsAt)) throw badRequest("The end date must be after the start date");
    const row = await ctx.tx(async (db) => {
      await assertFeature(db, ctx.orgId, "campaigns", "Campaigns");
      for (const [t, v] of [["branches", b.branchId], ["clients", b.clientId]] as const) if (v && !(await one(db, `SELECT 1 FROM ${t} WHERE id=$1 AND org_id=$2`, [v, ctx.orgId]))) throw badRequest(`${t === "branches" ? "Branch" : "Client"} not found`);
      const r = await one(db,
        `INSERT INTO campaigns (org_id, name, description, starts_at, ends_at, stop_scans_after_end, status, branch_id, client_id, budget_kes, goal_scans, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [ctx.orgId, b.name, b.description, b.startsAt ?? null, b.endsAt ?? null, b.stopScansAfterEnd, b.status, b.branchId ?? null, b.clientId ?? null, b.budgetKes ?? null, b.goalScans ?? null, ctx.userId]);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, actorApiKeyId: ctx.apiKeyId, action: "campaign.created", targetType: "campaign", targetId: r.id, meta: { name: b.name }, ip: ctx.ip });
      return r;
    });
    return reply.code(201).send(mapCampaign({ ...row, qr_count: 0, scans: 0, unique_scans: 0 }));
  });
  app.patch("/campaigns/:id", async (req) => {
    const ctx = await requireOrg(req, "campaigns:write");
    const { id } = parse(idParam, req.params);
    const b = parse(campaignBody.partial(), req.body);
    return ctx.tx(async (db) => {
      await assertFeature(db, ctx.orgId, "campaigns", "Campaigns");
      await patch(db, "campaigns", id, ctx.orgId, req.body, b, {
        name: same("name"), description: same("description"), startsAt: same("starts_at"), endsAt: same("ends_at"), stopScansAfterEnd: same("stop_scans_after_end"),
        status: same("status"), branchId: same("branch_id"), clientId: same("client_id"), budgetKes: same("budget_kes"), goalScans: same("goal_scans"),
      }).catch((e) => { if (e.code === "23514") throw badRequest("The end date must be after the start date"); throw e; });
      const r = await one(db, `SELECT * FROM campaigns WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      if (!r) throw notFound("Campaign");
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, actorApiKeyId: ctx.apiKeyId, action: "campaign.updated", targetType: "campaign", targetId: id, ip: ctx.ip });
      return mapCampaign(r);
    });
  });
  app.delete("/campaigns/:id", async (req) => {
    const ctx = await requireOrg(req, "campaigns:write");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      const r = await db.query(`DELETE FROM campaigns WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      if (!r.rowCount) throw notFound("Campaign");
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "campaign.deleted", targetType: "campaign", targetId: id, ip: ctx.ip });
      return { ok: true };
    });
  });

  /** Campaign report: totals, daily series, top codes, devices and countries. */
  app.get("/campaigns/:id/report", async (req) => {
    const ctx = await requireOrg(req, "analytics:read", "campaigns:read");
    const { id } = parse(idParam, req.params);
    const q = req.query as any;
    return ctx.tx(async (db) => {
      const c = await one(db, `SELECT * FROM campaigns WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      if (!c) throw notFound("Campaign");
      const range = parseRange({ ...q, from: q.from ?? (c.starts_at ? new Date(c.starts_at).toISOString() : undefined), days: q.days ?? "3650" });
      const p = [ctx.orgId, id, range.from, range.to];
      const f = `s.org_id=$1 AND s.campaign_id=$2 AND s.scanned_at BETWEEN $3 AND $4`;
      const totals = await one(db, `SELECT count(*)::int AS scans, count(*) FILTER (WHERE is_unique)::int AS unique_scans FROM scan_events s WHERE ${f}`, p);
      const series = await many(db, `SELECT to_char(date_trunc('day', scanned_at), 'YYYY-MM-DD') AS date, count(*)::int AS scans, count(*) FILTER (WHERE is_unique)::int AS unique FROM scan_events s WHERE ${f} GROUP BY 1 ORDER BY 1`, p);
      const topCodes = await many(db, `SELECT q.id, q.name, count(s.id)::int AS scans, count(s.id) FILTER (WHERE s.is_unique)::int AS unique FROM qr_codes q LEFT JOIN scan_events s ON s.qr_id=q.id AND s.scanned_at BETWEEN $3 AND $4 WHERE q.org_id=$1 AND q.campaign_id=$2 GROUP BY q.id ORDER BY 3 DESC, q.name LIMIT 50`, p);
      const byDevice = await many(db, `SELECT coalesce(device_type,'unknown') AS key, count(*)::int AS count FROM scan_events s WHERE ${f} GROUP BY 1 ORDER BY 2 DESC`, p);
      const byCountry = await many(db, `SELECT coalesce(country,'Unknown') AS key, count(*)::int AS count FROM scan_events s WHERE ${f} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, p);
      const qrCount = (await one(db, `SELECT count(*)::int AS n FROM qr_codes WHERE org_id=$1 AND campaign_id=$2`, [ctx.orgId, id])).n;
      return {
        campaign: mapCampaign({ ...c, qr_count: qrCount, ...totals }),
        range: { from: range.from.toISOString(), to: range.to.toISOString() },
        totals: { ...totals, qrCount, goalProgress: c.goal_scans ? Math.min(1, totals.scans / c.goal_scans) : null, costPerScanKes: c.budget_kes && totals.scans ? Math.round((c.budget_kes / totals.scans) * 100) / 100 : null },
        series, topCodes, byDevice, byCountry,
      };
    });
  });

  /** Side-by-side comparison of up to 6 campaigns over the same period. */
  app.get("/campaigns-compare", async (req) => {
    const ctx = await requireOrg(req, "analytics:read", "campaigns:read");
    const q = parse(z.object({ ids: z.string().min(1).max(400), days: z.string().optional(), from: z.string().optional(), to: z.string().optional() }), req.query);
    const ids = q.ids.split(",").filter(Boolean).slice(0, 6);
    if (!ids.every((i) => z.uuid().safeParse(i).success)) throw badRequest("ids must be campaign ids");
    const range = parseRange({ ...q, days: q.days ?? "90" });
    return ctx.tx(async (db) => {
      const rows = await many(db, `SELECT * FROM campaigns WHERE org_id=$1 AND id = ANY($2)`, [ctx.orgId, ids]);
      const stats = await campaignStats(db, ctx.orgId, ids, range.from, range.to);
      const series = await many(db, `SELECT campaign_id AS id, to_char(date_trunc('day', scanned_at), 'YYYY-MM-DD') AS date, count(*)::int AS scans FROM scan_events WHERE org_id=$1 AND campaign_id = ANY($2) AND scanned_at BETWEEN $3 AND $4 GROUP BY 1,2 ORDER BY 2`, [ctx.orgId, ids, range.from, range.to]);
      return {
        range: { from: range.from.toISOString(), to: range.to.toISOString() },
        items: rows.map((r) => {
          const s = stats.get(r.id) ?? {};
          return { ...mapCampaign({ ...r, ...s, id: r.id }), scansPerCode: s.qr_count ? Math.round((s.scans / s.qr_count) * 10) / 10 : 0, series: series.filter((x) => x.id === r.id).map((x) => ({ date: x.date, scans: x.scans })) };
        }),
      };
    });
  });
}
