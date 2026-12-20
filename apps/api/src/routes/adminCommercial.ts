import os from "node:os";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { DEFAULT_LIMITS, type PlanLimits } from "@qr/shared";
import { config, mpesaEnabled, stripeEnabled } from "../config.js";
import { many, one, pool, system } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { requirePlatformAdmin } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { audit } from "../services/audit.js";
import { grantPlan, mapPayment, refundPayment } from "../services/billing.js";
import { queueEmail } from "../services/email.js";
import { notify } from "../services/notifications.js";
import { mapPlan, normalizeLimits } from "../services/plans.js";
import { SETTING_KEYS, getSetting, setSetting, type BrandSettings } from "../services/settings.js";
import { mapTicket } from "./engagement.js";

const startedAt = Date.now();
const pageQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) });

const limitsSchema = z.object({
  maxDynamicQr: z.number().int().min(-1), maxStaticQr: z.number().int().min(-1), monthlyScans: z.number().int().min(-1),
  bulkMaxRows: z.number().int().min(0), apiAccess: z.boolean(), teamMembers: z.number().int().min(-1), analyticsRetentionDays: z.number().int().min(-1),
  customLogo: z.boolean(), editableDestinations: z.boolean(), exportFormats: z.array(z.enum(["png", "pdf", "svg"])).min(1),
  advancedAnalytics: z.boolean(), campaigns: z.boolean(), folders: z.boolean(), maxProducts: z.number().int().min(-1), maxBranches: z.number().int().min(-1),
  maxClients: z.number().int().min(-1), whiteLabel: z.boolean(), removeBranding: z.boolean(), customBranding: z.boolean(), excelImport: z.boolean(),
  apiRequestsPerMonth: z.number().int().min(-1), prioritySupport: z.boolean(), reports: z.boolean(),
  pollQuestions: z.number().int().min(-1), pollResponsesPerMonth: z.number().int().min(-1), pollExport: z.boolean(),
  maxPaymentAccounts: z.number().int().min(-1), paymentRequestsPerMonth: z.number().int().min(-1), paymentsExport: z.boolean(),
  solutionsExport: z.boolean(), menuItems: z.number().int().min(-1), menuOrdersPerMonth: z.number().int().min(-1),
  queueTicketsPerMonth: z.number().int().min(-1),
  smsPerMonth: z.number().int().min(-1),
  inventoryItems: z.number().int().min(-1),
  barcodes: z.number().int().min(-1),
  barcodeBulkRows: z.number().int().min(-1),
  ticketsPerMonth: z.number().int().min(-1),
  attendanceStaff: z.number().int().min(-1),
  verifySerials: z.number().int().min(-1),
  loyaltyMembers: z.number().int().min(-1),
  feedbackPerMonth: z.number().int().min(-1),
}).partial();

export const planBody = z.object({
  name: z.string().trim().min(1).max(60), description: z.string().max(400), tagline: z.string().max(120), highlights: z.array(z.string().trim().min(1).max(80)).max(12),
  priceUsdCents: z.number().int().min(0).max(10_000_000), priceKes: z.number().int().min(0).max(10_000_000),
  priceUsdCentsAnnual: z.number().int().min(0).max(100_000_000), priceKesAnnual: z.number().int().min(0).max(100_000_000),
  isActive: z.boolean(), isPublic: z.boolean(), contactSales: z.boolean(), sortOrder: z.number().int().min(0).max(100), limits: limitsSchema,
}).partial();

export const PLAN_COLS: Record<string, string> = {
  name: "name", description: "description", tagline: "tagline", highlights: "highlights", priceUsdCents: "price_usd_cents", priceKes: "price_kes",
  priceUsdCentsAnnual: "price_usd_cents_annual", priceKesAnnual: "price_kes_annual", isActive: "is_active", isPublic: "is_public", contactSales: "contact_sales", sortOrder: "sort_order",
};

const promoBody = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/, "Use 3-30 letters, digits, - or _"),
  description: z.string().max(200).default(""),
  percentOff: z.number().int().min(1).max(100).nullable().optional(), amountOffKes: z.number().int().min(1).max(10_000_000).nullable().optional(),
  planIds: z.array(z.string().max(40)).max(20).nullable().optional(), intervals: z.array(z.enum(["month", "year"])).max(2).nullable().optional(),
  maxRedemptions: z.number().int().min(1).nullable().optional(), validFrom: z.iso.datetime({ offset: true }).nullable().optional(),
  validUntil: z.iso.datetime({ offset: true }).nullable().optional(), firstPaymentOnly: z.boolean().default(true), isActive: z.boolean().default(true),
});
const mapPromo = (r: any) => ({
  id: r.id, code: r.code, description: r.description, percentOff: r.percent_off, amountOffKes: r.amount_off_kes, planIds: r.plan_ids, intervals: r.intervals,
  maxRedemptions: r.max_redemptions, redemptions: r.redemptions, validFrom: r.valid_from, validUntil: r.valid_until, firstPaymentOnly: r.first_payment_only, isActive: r.is_active, createdAt: r.created_at,
});

export async function adminCommercialRoutes(app: FastifyInstance) {
  // ---------------- revenue and growth ----------------
  app.get("/admin/revenue", async (req) => {
    requirePlatformAdmin(req);
    return system(async (db) => {
      // MRR in KES: active paid subscriptions at their plan's list price (annual / 12).
      const mrr = await one(db, `SELECT coalesce(sum(CASE WHEN s.billing_interval='year' THEN coalesce(nullif(p.price_kes_annual,0), p.price_kes*10)/12.0 ELSE p.price_kes END),0)::int AS kes,
          count(*)::int AS subscriptions
        FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.plan_id <> 'free' AND s.status IN ('active','past_due') AND s.provider <> 'manual'`);
      const byMonth = await many(db, `SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month, currency,
          sum(amount)::bigint AS gross, sum(refunded_amount)::bigint AS refunded, count(*)::int AS payments
        FROM payments WHERE status IN ('succeeded','partially_refunded','refunded') AND amount > 0 AND created_at > date_trunc('month', now()) - interval '11 months'
        GROUP BY 1,2 ORDER BY 1`);
      const byProvider = await many(db, `SELECT provider, currency, sum(amount - refunded_amount)::bigint AS net, count(*)::int AS payments FROM payments
        WHERE status IN ('succeeded','partially_refunded') AND amount > 0 AND created_at > now() - interval '365 days' GROUP BY 1,2 ORDER BY 3 DESC`);
      const byPlan = await many(db, `SELECT plan_id AS "planId", currency, sum(amount - refunded_amount)::bigint AS net, count(*)::int AS payments FROM payments
        WHERE status IN ('succeeded','partially_refunded') AND amount > 0 AND created_at > now() - interval '365 days' GROUP BY 1,2 ORDER BY 3 DESC`);
      const subs = await one(db, `SELECT
          count(*) FILTER (WHERE plan_id <> 'free' AND status='active')::int AS active,
          count(*) FILTER (WHERE plan_id <> 'free' AND status='past_due')::int AS past_due,
          count(*) FILTER (WHERE plan_id <> 'free' AND cancel_at_period_end)::int AS canceling,
          count(*) FILTER (WHERE plan_id <> 'free' AND billing_interval='year')::int AS annual
        FROM subscriptions`);
      const ended30 = await one(db, `SELECT count(*)::int AS n FROM audit_logs WHERE action='billing.downgraded' AND created_at > now() - interval '30 days'`);
      const growth = await many(db, `SELECT to_char(m, 'YYYY-MM') AS month,
          (SELECT count(*) FROM users WHERE date_trunc('month', created_at) = m)::int AS signups,
          (SELECT count(*) FROM organizations WHERE date_trunc('month', created_at) = m)::int AS orgs,
          (SELECT count(*) FROM qr_codes WHERE date_trunc('month', created_at) = m)::int AS codes,
          (SELECT count(DISTINCT org_id) FROM payments WHERE status IN ('succeeded','partially_refunded') AND amount > 0 AND date_trunc('month', created_at) = m)::int AS paying_orgs
        FROM generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') m ORDER BY m`);
      return { mrrKes: mrr.kes, arrKes: mrr.kes * 12, paidSubscriptions: mrr.subscriptions, subscriptions: { ...subs, ended30d: ended30.n }, byMonth, byProvider, byPlan, growth };
    });
  });

  /** Daily code generation and scan volume across the platform. */
  app.get("/admin/volume", async (req) => {
    requirePlatformAdmin(req);
    return system(async (db) => ({
      days: await many(db, `SELECT to_char(d, 'YYYY-MM-DD') AS date,
          (SELECT count(*) FROM qr_codes WHERE created_at::date = d::date)::int AS generated,
          (SELECT count(*) FROM scan_events WHERE scanned_at::date = d::date)::int AS scans,
          (SELECT coalesce(sum(hits),0) FROM scan_bot_hits WHERE day = d::date)::int AS bot_hits
        FROM generate_series(current_date - 29, current_date, interval '1 day') d ORDER BY d`),
      topOrgs: await many(db, `SELECT o.id, o.name, count(s.id)::int AS scans FROM scan_events s JOIN organizations o ON o.id=s.org_id WHERE s.scanned_at > now() - interval '30 days' GROUP BY o.id ORDER BY 3 DESC LIMIT 10`),
    }));
  });

  app.get("/admin/subscriptions", async (req) => {
    requirePlatformAdmin(req);
    const q = parse(pageQuery.extend({ status: z.enum(["active", "past_due", "expired", "canceling", "all"]).default("all"), planId: z.string().max(40).optional(), orgId: z.uuid().optional() }), req.query);
    return system(async (db) => {
      const where = ["s.plan_id <> 'free'"];
      const vals: unknown[] = [];
      if (q.status === "active" || q.status === "past_due") { vals.push(q.status); where.push(`s.status = $${vals.length}`); }
      if (q.status === "canceling") where.push("s.cancel_at_period_end");
      if (q.status === "expired") where.push("s.current_period_end < now()");
      if (q.planId) { vals.push(q.planId); where.push(`s.plan_id = $${vals.length}`); }
      if (q.orgId) { vals.push(q.orgId); where.push(`s.org_id = $${vals.length}`); }
      const w = where.join(" AND ");
      const total = (await one(db, `SELECT count(*)::int AS n FROM subscriptions s WHERE ${w}`, vals)).n;
      const items = await many(db, `SELECT s.org_id AS "orgId", o.name AS "orgName", s.plan_id AS "planId", s.status, s.provider, s.billing_interval AS interval,
          s.current_period_end AS "currentPeriodEnd", s.cancel_at_period_end AS "cancelAtPeriodEnd", s.auto_renew AS "autoRenew", s.pending_plan_id AS "pendingPlanId", s.started_at AS "startedAt"
        FROM subscriptions s JOIN organizations o ON o.id=s.org_id WHERE ${w} ORDER BY s.current_period_end NULLS LAST LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, vals);
      return { items, total, page: q.page, pageSize: q.pageSize };
    });
  });

  /** Grant a plan manually (bank transfer, partner deal). Records a manual payment and, when paid, an invoice. */
  app.post("/admin/orgs/:id/grant", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ planId: z.string().min(1).max(40), days: z.number().int().min(1).max(3650).default(30), interval: z.enum(["month", "year"]).default("month"), amountKes: z.number().int().min(0).default(0), note: z.string().max(300).optional() }), req.body);
    if (!(await system((db) => one(db, `SELECT 1 FROM organizations WHERE id=$1`, [id])))) throw notFound("Organization");
    await grantPlan(admin.userId, id, b.planId, b.days, b.interval, b.amountKes, b.note);
    await system((db) => audit(db, { orgId: id, actorUserId: admin.userId, action: "admin.subscription_set", targetType: "org", targetId: id, meta: b, ip: req.ip }));
    return { ok: true };
  });

  app.patch("/admin/orgs/:id", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ suspended: z.boolean(), reason: z.string().trim().max(300).optional() }), req.body);
    return system(async (db) => {
      const r = await one(db, `UPDATE organizations SET suspended_at = CASE WHEN $2 THEN now() ELSE NULL END, suspended_reason = CASE WHEN $2 THEN $3 ELSE NULL END WHERE id=$1 RETURNING id`, [id, b.suspended, b.reason ?? "Terms of service violation"]);
      if (!r) throw notFound("Organization");
      await audit(db, { orgId: id, actorUserId: admin.userId, action: b.suspended ? "admin.org_suspended" : "admin.org_unsuspended", targetType: "org", targetId: id, meta: b, ip: req.ip });
      await notify(db, id, { roles: ["owner", "admin"] }, b.suspended
        ? { type: "account.suspended", email: true, link: "/help", title: "Your workspace has been suspended", body: `Reason: ${b.reason ?? "Terms of service violation"}. Your data is safe and visible, but changes and hosted pages are paused. Contact support to resolve this.` }
        : { type: "account.restored", email: true, link: "/", title: "Your workspace is active again", body: "Suspension lifted. Everything works as before." });
      return { ok: true };
    });
  });

  // ---------------- plans ----------------
  app.post("/admin/plans", async (req, reply) => {
    const admin = requirePlatformAdmin(req);
    const b = parse(planBody.required({ name: true, priceKes: true }).extend({ id: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/) }), req.body);
    const row = await system(async (db) => {
      if (await one(db, `SELECT 1 FROM plans WHERE id=$1`, [b.id])) throw badRequest("A plan with that id exists");
      const limits = { ...DEFAULT_LIMITS, ...(b.limits ?? {}) };
      const r = await one(db, `INSERT INTO plans (id, name, description, tagline, highlights, price_usd_cents, price_kes, price_usd_cents_annual, price_kes_annual, limits, is_active, is_public, contact_sales, sort_order)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
        [b.id, b.name, b.description ?? "", b.tagline ?? "", b.highlights ?? [], b.priceUsdCents ?? 0, b.priceKes, b.priceUsdCentsAnnual ?? 0, b.priceKesAnnual ?? 0, JSON.stringify(limits), b.isActive ?? true, b.isPublic ?? true, b.contactSales ?? false, b.sortOrder ?? 10]);
      await audit(db, { actorUserId: admin.userId, action: "admin.plan_created", targetType: "plan", targetId: b.id, meta: b, ip: req.ip });
      return r;
    });
    return reply.code(201).send(mapPlan(row));
  });

  // ---------------- refunds ----------------
  app.post("/admin/payments/:id/refund", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ amount: z.number().int().min(1), reason: z.string().trim().min(3).max(300), recordOnly: z.boolean().default(false), providerRef: z.string().max(60).optional() }), req.body);
    const r = await refundPayment(admin.userId, id, b.amount, b.reason, b.recordOnly);
    if (b.providerRef && r?.id) await system((db) => db.query(`UPDATE refunds SET provider_ref=$2 WHERE id=$1`, [r.id, b.providerRef]));
    return { ok: true, refundId: r?.id };
  });
  app.get("/admin/refunds", async (req) => {
    requirePlatformAdmin(req);
    return system(async (db) => ({
      items: await many(db, `SELECT r.id, r.amount, r.currency, r.reason, r.provider_ref AS "providerRef", r.status, r.created_at AS "createdAt", p.reference, o.name AS "orgName", u.email AS "createdBy"
        FROM refunds r JOIN payments p ON p.id=r.payment_id JOIN organizations o ON o.id=r.org_id LEFT JOIN users u ON u.id=r.created_by ORDER BY r.created_at DESC LIMIT 200`),
    }));
  });

  // ---------------- promotions ----------------
  app.get("/admin/promotions", async (req) => {
    requirePlatformAdmin(req);
    return system(async (db) => ({ items: (await many(db, `SELECT * FROM promotions ORDER BY created_at DESC`)).map(mapPromo) }));
  });
  app.post("/admin/promotions", async (req, reply) => {
    const admin = requirePlatformAdmin(req);
    const b = parse(promoBody, req.body);
    if (!b.percentOff === !b.amountOffKes) throw badRequest("Set either a percentage or a KES amount off");
    const row = await system(async (db) => {
      if (await one(db, `SELECT 1 FROM promotions WHERE code=$1`, [b.code])) throw badRequest("That code already exists");
      const r = await one(db, `INSERT INTO promotions (code, description, percent_off, amount_off_kes, plan_ids, intervals, max_redemptions, valid_from, valid_until, first_payment_only, is_active, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [b.code, b.description, b.percentOff ?? null, b.amountOffKes ?? null, b.planIds?.length ? b.planIds : null, b.intervals?.length ? b.intervals : null, b.maxRedemptions ?? null, b.validFrom ?? null, b.validUntil ?? null, b.firstPaymentOnly, b.isActive, admin.userId]);
      await audit(db, { actorUserId: admin.userId, action: "admin.promotion_created", targetType: "promotion", targetId: r.id, meta: { code: b.code }, ip: req.ip });
      return r;
    });
    return reply.code(201).send(mapPromo(row));
  });
  app.patch("/admin/promotions/:id", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ isActive: z.boolean().optional(), validUntil: z.iso.datetime({ offset: true }).nullable().optional(), maxRedemptions: z.number().int().min(1).nullable().optional(), description: z.string().max(200).optional() }), req.body);
    return system(async (db) => {
      const raw = req.body as any;
      const r = await one(db, `UPDATE promotions SET is_active=coalesce($2,is_active), valid_until=CASE WHEN $3 THEN $4 ELSE valid_until END,
          max_redemptions=CASE WHEN $5 THEN $6 ELSE max_redemptions END, description=coalesce($7,description) WHERE id=$1 RETURNING *`,
        [id, b.isActive ?? null, "validUntil" in raw, b.validUntil ?? null, "maxRedemptions" in raw, b.maxRedemptions ?? null, b.description ?? null]);
      if (!r) throw notFound("Promotion");
      await audit(db, { actorUserId: admin.userId, action: "admin.promotion_updated", targetType: "promotion", targetId: id, meta: b, ip: req.ip });
      return mapPromo(r);
    });
  });

  // ---------------- abuse reports ----------------
  app.get("/admin/abuse-reports", async (req) => {
    requirePlatformAdmin(req);
    const q = parse(z.object({ status: z.enum(["open", "reviewing", "actioned", "dismissed"]).optional() }), req.query);
    return system(async (db) => ({
      items: await many(db, `SELECT a.id, a.short_code AS "shortCode", a.category, a.details, a.reporter_email AS "reporterEmail", a.status, a.resolution, a.created_at AS "createdAt",
          q.id AS "qrId", q.name AS "qrName", q.type AS "qrType", q.payload AS "qrPayload", q.blocked_at IS NOT NULL AS "qrBlocked", o.id AS "orgId", o.name AS "orgName",
          (SELECT count(*) FROM abuse_reports b WHERE b.qr_id = a.qr_id)::int AS "reportsForCode"
        FROM abuse_reports a LEFT JOIN qr_codes q ON q.id=a.qr_id LEFT JOIN organizations o ON o.id=q.org_id
        ${q.status ? "WHERE a.status=$1" : ""} ORDER BY a.created_at DESC LIMIT 200`, q.status ? [q.status] : []),
    }));
  });
  app.patch("/admin/abuse-reports/:id", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ status: z.enum(["reviewing", "actioned", "dismissed"]), resolution: z.string().max(500).optional(), blockQr: z.boolean().optional(), unblockQr: z.boolean().optional() }), req.body);
    return system(async (db) => {
      const r = await one(db, `UPDATE abuse_reports SET status=$2, resolution=$3, handled_by=$4, handled_at=now() WHERE id=$1 RETURNING qr_id`, [id, b.status, b.resolution ?? null, admin.userId]);
      if (!r) throw notFound("Report");
      if (r.qr_id && (b.blockQr || b.unblockQr)) {
        const q = await one(db, `UPDATE qr_codes SET blocked_at=CASE WHEN $2 THEN now() ELSE NULL END, blocked_reason=CASE WHEN $2 THEN $3 ELSE NULL END WHERE id=$1 RETURNING org_id`, [r.qr_id, !!b.blockQr, b.resolution ?? "Abuse report upheld"]);
        // Close the other reports for the same code with the same decision.
        await db.query(`UPDATE abuse_reports SET status=$2, handled_by=$3, handled_at=now() WHERE qr_id=$1 AND status IN ('open','reviewing')`, [r.qr_id, b.status, admin.userId]);
        await audit(db, { orgId: q?.org_id, actorUserId: admin.userId, action: b.blockQr ? "admin.qr_blocked" : "admin.qr_unblocked", targetType: "qr", targetId: r.qr_id, meta: { report: id }, ip: req.ip });
      }
      await audit(db, { actorUserId: admin.userId, action: "admin.abuse_report_handled", targetType: "abuse_report", targetId: id, meta: b, ip: req.ip });
      return { ok: true };
    });
  });

  // ---------------- support desk ----------------
  app.get("/admin/support/tickets", async (req) => {
    requirePlatformAdmin(req);
    const q = parse(z.object({ status: z.enum(["open", "pending", "resolved", "closed"]).optional() }), req.query);
    return system(async (db) => ({
      items: (await many(db, `SELECT t.*, o.name AS org_name FROM support_tickets t LEFT JOIN organizations o ON o.id=t.org_id ${q.status ? "WHERE t.status=$1" : ""}
        ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, t.updated_at DESC LIMIT 200`, q.status ? [q.status] : []))
        .map((t) => ({ ...mapTicket(t), email: t.email, name: t.name, orgName: t.org_name })),
    }));
  });
  app.post("/admin/support/tickets/:id/reply", async (req, reply) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ body: z.string().trim().min(1).max(5000), status: z.enum(["open", "pending", "resolved", "closed"]).default("pending") }), req.body);
    await system(async (db) => {
      const t = await one(db, `SELECT * FROM support_tickets WHERE id=$1 FOR UPDATE`, [id]);
      if (!t) throw notFound("Ticket");
      await db.query(`INSERT INTO support_messages (ticket_id, author_user_id, is_staff, body) VALUES ($1,$2,true,$3)`, [id, admin.userId, b.body]);
      await db.query(`UPDATE support_tickets SET status=$2 WHERE id=$1`, [id, b.status]);
      const brand = await getSetting<BrandSettings>("brand", db);
      await queueEmail(db, t.email, "support_reply", `Re: [#${t.number}] ${t.subject}`, `${b.body}\n\n- ${brand.name} support`, { label: "View your request", url: `${config.APP_URL}/help/requests/${t.id}` });
      if (t.user_id) await notify(db, t.org_id, { userIds: [t.user_id] }, { type: "support.reply", link: `/help/requests/${t.id}`, title: `Support replied to #${t.number}`, body: b.body.slice(0, 200) });
      await audit(db, { actorUserId: admin.userId, action: "admin.support_reply", targetType: "support_ticket", targetId: id, ip: req.ip });
    });
    return reply.code(201).send({ ok: true });
  });

  app.get("/admin/sales-leads", async (req) => {
    requirePlatformAdmin(req);
    return system(async (db) => ({ items: await many(db, `SELECT id, name, email, company, phone, message, plan_interest AS "planInterest", status, created_at AS "createdAt" FROM sales_leads ORDER BY created_at DESC LIMIT 200`) }));
  });
  app.patch("/admin/sales-leads/:id", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ status: z.enum(["new", "contacted", "won", "lost"]) }), req.body);
    return system(async (db) => {
      const r = await db.query(`UPDATE sales_leads SET status=$2 WHERE id=$1`, [id, b.status]);
      if (!r.rowCount) throw notFound("Lead");
      await audit(db, { actorUserId: admin.userId, action: "admin.lead_updated", targetType: "sales_lead", targetId: id, meta: b, ip: req.ip });
      return { ok: true };
    });
  });

  // ---------------- system settings ----------------
  app.get("/admin/settings", async (req) => {
    requirePlatformAdmin(req);
    const out: Record<string, unknown> = {};
    for (const k of SETTING_KEYS) out[k] = await getSetting(k);
    return out;
  });
  const settingSchemas: Record<string, z.ZodType> = {
    brand: z.object({ name: z.string().trim().min(1).max(60), supportEmail: z.email(), salesEmail: z.email(), supportPhone: z.string().max(40).optional(), address: z.string().max(300).optional(), taxPin: z.string().max(40).optional() }),
    signup: z.object({ enabled: z.boolean() }),
    announcement: z.object({ enabled: z.boolean(), text: z.string().max(300), tone: z.enum(["info", "warning", "success"]) }),
    billing: z.object({ graceDays: z.number().int().min(0).max(60), renewalReminderDays: z.array(z.number().int().min(1).max(60)).max(5), vatRatePercent: z.number().min(0).max(50).default(0) }),
    abuse: z.object({ autoSuspendReports: z.number().int().min(0).max(100) }),
  };
  app.put("/admin/settings/:key", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { key } = parse(z.object({ key: z.enum(SETTING_KEYS as [string, ...string[]]) }), req.params);
    const value = parse(settingSchemas[key], req.body);
    await system(async (db) => {
      await setSetting(db, key, value, admin.userId);
      await audit(db, { actorUserId: admin.userId, action: "admin.settings_updated", targetType: "setting", targetId: key, meta: value as any, ip: req.ip });
    });
    return { ok: true };
  });

  // ---------------- application health ----------------
  app.get("/admin/health", async (req) => {
    requirePlatformAdmin(req);
    const t0 = performance.now();
    await pool.query("SELECT 1");
    const dbLatencyMs = Math.round((performance.now() - t0) * 10) / 10;
    return system(async (db) => {
      const q = await one(db, `SELECT
          (SELECT count(*) FROM jobs WHERE status='pending')::int AS pending_jobs,
          (SELECT count(*) FROM jobs WHERE status='running')::int AS running_jobs,
          (SELECT count(*) FROM jobs WHERE status='failed')::int AS failed_jobs,
          (SELECT extract(epoch FROM now() - min(run_at))::int FROM jobs WHERE status='pending') AS oldest_pending_seconds,
          (SELECT count(*) FROM email_outbox WHERE sent_at IS NULL AND error IS NOT NULL)::int AS email_errors,
          (SELECT count(*) FROM email_outbox WHERE sent_at IS NULL AND error IS NULL)::int AS email_queued,
          (SELECT count(*) FROM webhook_events WHERE processed_at IS NULL AND received_at < now() - interval '5 minutes')::int AS unprocessed_webhooks,
          (SELECT count(*) FROM payments WHERE status='pending' AND created_at < now() - interval '10 minutes')::int AS stale_pending_payments,
          (SELECT pg_database_size(current_database()))::bigint AS db_bytes`);
      return {
        status: q.failed_jobs > 0 || q.email_errors > 0 || q.unprocessed_webhooks > 0 ? "degraded" : "ok",
        dbLatencyMs, ...q,
        providers: { stripe: stripeEnabled(), mpesa: mpesaEnabled(), mpesaEnv: config.MPESA_ENV, smtp: !!config.SMTP_URL, storage: config.STORAGE_DRIVER, geoip: !!config.GEOIP_DB_PATH, redis: !!config.REDIS_URL },
        process: { uptimeSeconds: Math.round((Date.now() - startedAt) / 1000), rssMb: Math.round(process.memoryUsage().rss / 1e6), node: process.version, load: os.loadavg().map((n) => Math.round(n * 100) / 100) },
      };
    });
  });
}
