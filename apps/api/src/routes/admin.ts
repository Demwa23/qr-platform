import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { system, one, many } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { requirePlatformAdmin } from "../lib/context.js";
import { parse, idParam } from "../lib/validate.js";
import { audit } from "../services/audit.js";
import { activatePlan, downgradeToFree, mapPayment } from "../services/billing.js";
import { mapPlan, getOrgPlan, getUsage } from "../services/plans.js";
import { mapQr } from "../services/qr.js";

const pageQuery = z.object({
  search: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const like = (s: string) => `%${s.replace(/[%_\\]/g, "\\$&")}%`;

/** Platform administration. Every handler checks the platform-admin flag and runs with RLS bypass, and every write is audited. */
export async function adminRoutes(app: FastifyInstance) {
  app.get("/admin/stats", async (req) => {
    requirePlatformAdmin(req);
    return system(async (db) => {
      const s = await one(
        db,
        `SELECT
          (SELECT count(*) FROM users)::int AS users,
          (SELECT count(*) FROM users WHERE created_at > now() - interval '30 days')::int AS new_users_30d,
          (SELECT count(*) FROM organizations)::int AS orgs,
          (SELECT count(*) FROM qr_codes)::int AS qr_codes,
          (SELECT count(*) FROM qr_codes WHERE kind='dynamic')::int AS dynamic_codes,
          (SELECT count(*) FROM scan_events WHERE scanned_at > now() - interval '30 days')::int AS scans_30d,
          (SELECT count(*) FROM scan_events WHERE scanned_at > now() - interval '1 day')::int AS scans_24h,
          (SELECT count(*) FROM subscriptions WHERE plan_id <> 'free' AND status IN ('active','past_due'))::int AS paying_orgs,
          (SELECT coalesce(sum(amount),0) FROM payments WHERE status='succeeded' AND currency='usd' AND created_at > now() - interval '30 days')::int AS revenue_usd_cents_30d,
          (SELECT coalesce(sum(amount),0) FROM payments WHERE status='succeeded' AND currency='KES' AND created_at > now() - interval '30 days')::int AS revenue_kes_30d,
          (SELECT count(*) FROM jobs WHERE status='failed')::int AS failed_jobs,
          (SELECT count(*) FROM jobs WHERE status='pending')::int AS pending_jobs`,
      );
      const planMix = await many(db, `SELECT plan_id AS "planId", count(*)::int AS count FROM subscriptions GROUP BY plan_id ORDER BY 2 DESC`);
      const signups = await many(
        db,
        `SELECT to_char(d, 'YYYY-MM-DD') AS date, (SELECT count(*) FROM users WHERE created_at::date = d::date)::int AS count
         FROM generate_series(current_date - 29, current_date, interval '1 day') d ORDER BY d`,
      );
      return { ...s, planMix, signups };
    });
  });

  app.get("/admin/users", async (req) => {
    requirePlatformAdmin(req);
    const q = parse(pageQuery, req.query);
    return system(async (db) => {
      const where = q.search ? `WHERE u.email ILIKE $1 OR u.name ILIKE $1` : "";
      const params = q.search ? [like(q.search)] : [];
      const total = (await one(db, `SELECT count(*)::int AS n FROM users u ${where}`, params)).n;
      const items = await many(
        db,
        `SELECT u.id, u.email, u.name, u.is_platform_admin AS "isPlatformAdmin", u.email_verified_at IS NOT NULL AS "emailVerified",
                u.disabled_at AS "disabledAt", u.last_login_at AS "lastLoginAt", u.created_at AS "createdAt",
                (SELECT count(*) FROM memberships m WHERE m.user_id=u.id)::int AS "orgCount"
         FROM users u ${where} ORDER BY u.created_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
        params,
      );
      return { items, total, page: q.page, pageSize: q.pageSize };
    });
  });

  app.patch("/admin/users/:id", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ disabled: z.boolean().optional(), isPlatformAdmin: z.boolean().optional() }), req.body);
    if (id === admin.userId && (body.disabled === true || body.isPlatformAdmin === false)) throw badRequest("You cannot disable or demote yourself");
    return system(async (db) => {
      const u = await one(db, `SELECT id FROM users WHERE id=$1`, [id]);
      if (!u) throw notFound("User");
      if (body.disabled !== undefined) {
        await db.query(`UPDATE users SET disabled_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1`, [id, body.disabled]);
        if (body.disabled) await db.query(`UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, [id]);
      }
      if (body.isPlatformAdmin !== undefined) await db.query(`UPDATE users SET is_platform_admin=$2 WHERE id=$1`, [id, body.isPlatformAdmin]);
      await audit(db, { actorUserId: admin.userId, action: "admin.user_updated", targetType: "user", targetId: id, meta: body, ip: req.ip });
      return { ok: true };
    });
  });

  app.get("/admin/orgs", async (req) => {
    requirePlatformAdmin(req);
    const q = parse(pageQuery, req.query);
    return system(async (db) => {
      const where = q.search ? `WHERE o.name ILIKE $1 OR o.slug ILIKE $1` : "";
      const params = q.search ? [like(q.search)] : [];
      const total = (await one(db, `SELECT count(*)::int AS n FROM organizations o ${where}`, params)).n;
      const items = await many(
        db,
        `SELECT o.id, o.name, o.slug, o.created_at AS "createdAt", s.plan_id AS "planId", s.status, s.provider, s.current_period_end AS "currentPeriodEnd",
                (SELECT count(*) FROM memberships m WHERE m.org_id=o.id)::int AS members,
                (SELECT count(*) FROM qr_codes q WHERE q.org_id=o.id)::int AS "qrCount",
                (SELECT u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=o.id AND m.role='owner' ORDER BY m.created_at LIMIT 1) AS "ownerEmail"
         FROM organizations o LEFT JOIN subscriptions s ON s.org_id=o.id ${where}
         ORDER BY o.created_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
        params,
      );
      return { items, total, page: q.page, pageSize: q.pageSize };
    });
  });

  app.get("/admin/orgs/:id", async (req) => {
    requirePlatformAdmin(req);
    const { id } = parse(idParam, req.params);
    return system(async (db) => {
      const org = await one(db, `SELECT * FROM organizations WHERE id=$1`, [id]);
      if (!org) throw notFound("Organization");
      const { plan, subscription } = await getOrgPlan(db, id);
      const members = await many(db, `SELECT u.id, u.email, u.name, m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=$1`, [id]);
      const payments = (await many(db, `SELECT * FROM payments WHERE org_id=$1 ORDER BY created_at DESC LIMIT 20`, [id])).map(mapPayment);
      return { id: org.id, name: org.name, slug: org.slug, createdAt: org.created_at, plan, subscription, usage: await getUsage(db, id), members, payments };
    });
  });

  /** Manually grant or remove a plan (e.g. bank transfer, partner deal, support credit). */
  app.post("/admin/orgs/:id/subscription", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ planId: z.string().min(1), days: z.coerce.number().int().min(1).max(3650).default(30), note: z.string().max(300).optional() }), req.body);
    return system(async (db) => {
      const org = await one(db, `SELECT id FROM organizations WHERE id=$1`, [id]);
      if (!org) throw notFound("Organization");
      if (body.planId === "free") {
        await downgradeToFree(db, id, "admin");
      } else {
        const plan = await one(db, `SELECT id FROM plans WHERE id=$1`, [body.planId]);
        if (!plan) throw badRequest("Unknown plan");
        await activatePlan(db, id, body.planId, "manual", { days: body.days, actorUserId: admin.userId });
        await db.query(`INSERT INTO payments (org_id, plan_id, provider, provider_ref, amount, currency, status, created_by, raw) VALUES ($1,$2,'manual',$3,0,'usd','succeeded',$4,$5)`, [
          id, body.planId, `manual-${Date.now()}`, admin.userId, JSON.stringify({ note: body.note ?? null, days: body.days }),
        ]);
      }
      await audit(db, { orgId: id, actorUserId: admin.userId, action: "admin.subscription_set", targetType: "org", targetId: id, meta: body, ip: req.ip });
      return { ok: true };
    });
  });

  app.get("/admin/plans", async (req) => {
    requirePlatformAdmin(req);
    return system(async (db) => ({ items: (await many(db, `SELECT * FROM plans ORDER BY sort_order`)).map(mapPlan) }));
  });

  app.patch("/admin/plans/:id", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(z.object({ id: z.string().min(1).max(40) }), req.params);
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(60).optional(),
        description: z.string().max(300).optional(),
        priceUsdCents: z.number().int().min(0).max(10_000_000).optional(),
        priceKes: z.number().int().min(0).max(10_000_000).optional(),
        isActive: z.boolean().optional(),
        limits: z.object({
          maxDynamicQr: z.number().int().min(-1), maxStaticQr: z.number().int().min(-1), monthlyScans: z.number().int().min(-1),
          bulkMaxRows: z.number().int().min(0), apiAccess: z.boolean(), teamMembers: z.number().int().min(-1),
          analyticsRetentionDays: z.number().int().min(1), customLogo: z.boolean(),
        }).optional(),
      }),
      req.body,
    );
    if (id === "free" && (body.isActive === false || (body.priceUsdCents ?? 0) > 0 || (body.priceKes ?? 0) > 0)) throw badRequest("The free plan must stay active and free");
    return system(async (db) => {
      const r = await one(
        db,
        `UPDATE plans SET name=coalesce($2,name), description=coalesce($3,description), price_usd_cents=coalesce($4,price_usd_cents),
           price_kes=coalesce($5,price_kes), is_active=coalesce($6,is_active), limits=coalesce($7,limits), updated_at=now() WHERE id=$1 RETURNING *`,
        [id, body.name ?? null, body.description ?? null, body.priceUsdCents ?? null, body.priceKes ?? null, body.isActive ?? null, body.limits ? JSON.stringify(body.limits) : null],
      );
      if (!r) throw notFound("Plan");
      await audit(db, { actorUserId: admin.userId, action: "admin.plan_updated", targetType: "plan", targetId: id, meta: body, ip: req.ip });
      return mapPlan(r);
    });
  });

  app.get("/admin/payments", async (req) => {
    requirePlatformAdmin(req);
    const q = parse(pageQuery.extend({ status: z.enum(["pending", "succeeded", "failed"]).optional() }), req.query);
    return system(async (db) => {
      const where = q.status ? `WHERE p.status = $1` : "";
      const params = q.status ? [q.status] : [];
      const total = (await one(db, `SELECT count(*)::int AS n FROM payments p ${where}`, params)).n;
      const rows = await many(
        db,
        `SELECT p.*, o.name AS org_name FROM payments p JOIN organizations o ON o.id=p.org_id ${where} ORDER BY p.created_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
        params,
      );
      return { items: rows.map((r) => ({ ...mapPayment(r), orgId: r.org_id, orgName: r.org_name, failureReason: r.failure_reason })), total, page: q.page, pageSize: q.pageSize };
    });
  });

  app.get("/admin/qr", async (req) => {
    requirePlatformAdmin(req);
    const q = parse(pageQuery, req.query);
    return system(async (db) => {
      const where = q.search ? `WHERE q.name ILIKE $1 OR q.payload::text ILIKE $1 OR q.short_code = $2` : "";
      const params = q.search ? [like(q.search), q.search] : [];
      const total = (await one(db, `SELECT count(*)::int AS n FROM qr_codes q ${where}`, params)).n;
      const rows = await many(db, `SELECT q.*, o.name AS org_name FROM qr_codes q JOIN organizations o ON o.id=q.org_id ${where} ORDER BY q.created_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, params);
      return { items: rows.map((r) => ({ ...mapQr(r), orgName: r.org_name, blocked: !!r.blocked_at, blockedReason: r.blocked_reason })), total, page: q.page, pageSize: q.pageSize };
    });
  });

  /** Block or unblock a code (abuse, phishing). Blocked dynamic codes stop redirecting immediately. */
  app.patch("/admin/qr/:id", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ blocked: z.boolean(), reason: z.string().max(300).optional() }), req.body);
    return system(async (db) => {
      const r = await one(
        db,
        `UPDATE qr_codes SET blocked_at = CASE WHEN $2 THEN now() ELSE NULL END, blocked_reason = CASE WHEN $2 THEN $3 ELSE NULL END WHERE id=$1 RETURNING org_id`,
        [id, body.blocked, body.reason ?? "Violates the acceptable use policy"],
      );
      if (!r) throw notFound("QR code");
      await audit(db, { orgId: r.org_id, actorUserId: admin.userId, action: body.blocked ? "admin.qr_blocked" : "admin.qr_unblocked", targetType: "qr", targetId: id, meta: body, ip: req.ip });
      return { ok: true };
    });
  });

  app.get("/admin/blocked-domains", async (req) => {
    requirePlatformAdmin(req);
    return system(async (db) => ({ items: await many(db, `SELECT domain, reason, created_at AS "createdAt" FROM blocked_domains ORDER BY created_at DESC`) }));
  });

  app.post("/admin/blocked-domains", async (req, reply) => {
    const admin = requirePlatformAdmin(req);
    const body = parse(z.object({ domain: z.string().trim().toLowerCase().regex(/^([a-z0-9-]+\.)+[a-z]{2,}$/, "Enter a domain like example.com"), reason: z.string().max(300).optional() }), req.body);
    await system(async (db) => {
      await db.query(`INSERT INTO blocked_domains (domain, reason, created_by) VALUES ($1,$2,$3) ON CONFLICT (domain) DO UPDATE SET reason=EXCLUDED.reason`, [body.domain, body.reason ?? null, admin.userId]);
      // Block existing dynamic codes that already point at it.
      await db.query(
        `UPDATE qr_codes SET blocked_at=now(), blocked_reason=$2 WHERE blocked_at IS NULL AND type='url'
         AND (lower(substring(payload->>'url' from '^https?://([^/:?#]+)')) = $1 OR lower(substring(payload->>'url' from '^https?://([^/:?#]+)')) LIKE '%.' || $1)`,
        [body.domain, `Destination domain ${body.domain} is blocked`],
      );
      await audit(db, { actorUserId: admin.userId, action: "admin.domain_blocked", targetType: "domain", targetId: body.domain, meta: body, ip: req.ip });
    });
    return reply.code(201).send({ ok: true });
  });

  app.delete("/admin/blocked-domains/:domain", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { domain } = parse(z.object({ domain: z.string().max(253) }), req.params);
    await system(async (db) => {
      await db.query(`DELETE FROM blocked_domains WHERE domain=$1`, [domain]);
      await audit(db, { actorUserId: admin.userId, action: "admin.domain_unblocked", targetType: "domain", targetId: domain, ip: req.ip });
    });
    return { ok: true };
  });

  app.get("/admin/audit-logs", async (req) => {
    requirePlatformAdmin(req);
    const q = parse(pageQuery.extend({ action: z.string().max(60).optional() }), req.query);
    return system(async (db) => {
      const where = q.action ? `WHERE a.action LIKE $1` : "";
      const params = q.action ? [`${q.action.replace(/[%_\\]/g, "\\$&")}%`] : [];
      const items = await many(
        db,
        `SELECT a.id, a.action, a.target_type AS "targetType", a.target_id AS "targetId", a.meta, a.ip, a.created_at AS "createdAt",
                u.email AS "actorEmail", o.name AS "orgName"
         FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id LEFT JOIN organizations o ON o.id=a.org_id
         ${where} ORDER BY a.created_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
        params,
      );
      return { items, page: q.page, pageSize: q.pageSize };
    });
  });

  app.get("/admin/jobs", async (req) => {
    requirePlatformAdmin(req);
    return system(async (db) => ({
      items: await many(db, `SELECT id, type, status, attempts, last_error AS "lastError", run_at AS "runAt", created_at AS "createdAt" FROM jobs WHERE status IN ('failed','pending','running') ORDER BY created_at DESC LIMIT 100`),
    }));
  });

  app.post("/admin/jobs/:id/retry", async (req) => {
    const admin = requirePlatformAdmin(req);
    const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
    return system(async (db) => {
      const r = await db.query(`UPDATE jobs SET status='pending', attempts=0, run_at=now(), last_error=NULL WHERE id=$1 AND status='failed'`, [id]);
      if (!r.rowCount) throw notFound("Failed job");
      await audit(db, { actorUserId: admin.userId, action: "admin.job_retried", targetType: "job", targetId: String(id), ip: req.ip });
      return { ok: true };
    });
  });
}
