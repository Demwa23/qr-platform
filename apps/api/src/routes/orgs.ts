import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { config } from "../config.js";
import { one, many, system } from "../db.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { requireOrg, requireUser } from "../lib/context.js";
import { parse, idParam, emailSchema } from "../lib/validate.js";
import { audit } from "../services/audit.js";
import { createOrgForUser } from "../services/auth.js";
import { queueEmail } from "../services/email.js";
import { assertCanAddMember, assertFeature, getOrgPlan, getUsage } from "../services/plans.js";
import { assertLogo, brandingSchema, mapBranding } from "../services/branding.js";
import { notify } from "../services/notifications.js";
import { API_SCOPES, PAGE_TEMPLATE_IDS } from "@qr/shared";
import { randomToken, sha256 } from "../security.js";

const roleSchema = z.enum(["admin", "editor", "viewer"]);

/** Branch / client ids given for a scoped member must exist in this org. */
async function assertScopeIds(db: import("../db.js").Db, orgId: string, branches?: string[] | null, clients?: string[] | null) {
  if (branches?.length) {
    const n = await one(db, `SELECT count(*)::int AS n FROM branches WHERE org_id=$1 AND id = ANY($2)`, [orgId, branches]);
    if (n.n !== new Set(branches).size) throw badRequest("Unknown branch in access list");
  }
  if (clients?.length) {
    const n = await one(db, `SELECT count(*)::int AS n FROM clients WHERE org_id=$1 AND id = ANY($2)`, [orgId, clients]);
    if (n.n !== new Set(clients).size) throw badRequest("Unknown client in access list");
  }
}

export async function orgRoutes(app: FastifyInstance) {
  // ---------- organizations ----------
  app.post("/orgs", async (req, reply) => {
    const u = requireUser(req);
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(100) }), req.body);
    const id = await system(async (db) => {
      const owned = await one(db, `SELECT count(*)::int AS n FROM memberships WHERE user_id=$1 AND role='owner'`, [u.userId]);
      if (owned.n >= 10) throw badRequest("You can own at most 10 workspaces");
      const orgId = await createOrgForUser(db, u.userId, name);
      await audit(db, { orgId, actorUserId: u.userId, action: "org.created", targetType: "org", targetId: orgId, ip: req.ip });
      return orgId;
    });
    return reply.code(201).send({ id });
  });

  app.get("/org", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return ctx.tx(async (db) => {
      const org = await one(db, `SELECT * FROM organizations WHERE id=$1`, [ctx.orgId]);
      const { plan, subscription } = await getOrgPlan(db, ctx.orgId);
      const usage = await getUsage(db, ctx.orgId);
      return {
        id: org.id, name: org.name, slug: org.slug, role: ctx.role, createdAt: org.created_at, plan, subscription, usage,
        profile: { legalName: org.legal_name, email: org.email, phone: org.phone, website: org.website, address: org.address, country: org.country, taxPin: org.tax_pin, industry: org.industry },
        branding: mapBranding(org.branding), pageTemplate: org.page_template ?? "classic", onboarding: org.onboarding ?? {},
        suspended: !!org.suspended_at, suspendedReason: org.suspended_reason ?? null,
        scopeBranchIds: ctx.scopeBranchIds, scopeClientIds: ctx.scopeClientIds,
      };
    });
  });

  const optText = (max: number) => z.string().trim().max(max).nullable().optional();
  app.patch("/org", async (req) => {
    const ctx = await requireOrg(req, "org:update");
    const b = parse(z.object({
      name: z.string().trim().min(1).max(100).optional(),
      profile: z.object({
        legalName: optText(160), email: z.email().max(200).nullable().optional().or(z.literal("").transform(() => null)), phone: optText(40),
        website: z.url({ protocol: /^https?$/ }).max(300).nullable().optional().or(z.literal("").transform(() => null)), address: optText(300),
        country: z.string().regex(/^[A-Z]{2}$/).optional(), taxPin: optText(40), industry: optText(80),
      }).optional(),
      branding: brandingSchema.optional(),
      // Scan page design: every plan can choose it.
      pageTemplate: z.enum(PAGE_TEMPLATE_IDS).optional(),
      onboarding: z.record(z.string().max(40), z.boolean()).optional(),
    }), req.body);
    return ctx.tx(async (db) => {
      if (b.name) await db.query(`UPDATE organizations SET name=$2 WHERE id=$1`, [ctx.orgId, b.name]);
      if (b.profile) {
        const map: Record<string, string> = { legalName: "legal_name", email: "email", phone: "phone", website: "website", address: "address", country: "country", taxPin: "tax_pin", industry: "industry" };
        const keys = Object.keys(b.profile).filter((k) => (b.profile as any)[k] !== undefined);
        if (keys.length) await db.query(`UPDATE organizations SET ${keys.map((k, i) => `${map[k]}=$${i + 2}`).join(", ")} WHERE id=$1`, [ctx.orgId, ...keys.map((k) => (b.profile as any)[k])]);
      }
      if (b.branding) {
        const { hidePoweredBy, ...custom } = b.branding;
        if (Object.values(custom).some((v) => v !== undefined && v !== null && v !== "")) await assertFeature(db, ctx.orgId, "customBranding", "Custom branding");
        if (hidePoweredBy) await assertFeature(db, ctx.orgId, "removeBranding", "Removing QR Nexus branding");
        await assertLogo(db, ctx.orgId, b.branding.logoFileId);
        await db.query(`UPDATE organizations SET branding = branding || $2::jsonb WHERE id=$1`, [ctx.orgId, JSON.stringify(b.branding)]);
      }
      if (b.pageTemplate) await db.query(`UPDATE organizations SET page_template=$2 WHERE id=$1`, [ctx.orgId, b.pageTemplate]);
      if (b.onboarding) await db.query(`UPDATE organizations SET onboarding = onboarding || $2::jsonb WHERE id=$1`, [ctx.orgId, JSON.stringify(b.onboarding)]);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: b.name && Object.keys(b).length === 1 ? "org.renamed" : "org.updated", targetType: "org", targetId: ctx.orgId, meta: { fields: Object.keys(b), name: b.name }, ip: ctx.ip });
      return { ok: true };
    });
  });

  app.delete("/org", async (req) => {
    const ctx = await requireOrg(req, "org:delete");
    const { confirm } = parse(z.object({ confirm: z.string() }), req.body ?? {});
    return ctx.tx(async (db) => {
      const org = await one(db, `SELECT name FROM organizations WHERE id=$1`, [ctx.orgId]);
      if (confirm !== org.name) throw badRequest("Type the workspace name exactly to confirm deletion");
      const sub = await one(db, `SELECT provider, provider_subscription_id, status FROM subscriptions WHERE org_id=$1`, [ctx.orgId]);
      if (sub?.provider === "stripe" && sub.provider_subscription_id && sub.status === "active")
        throw badRequest("Cancel the card subscription before deleting this workspace");
      await db.query(`DELETE FROM organizations WHERE id=$1`, [ctx.orgId]);
      await system((s) => audit(s, { actorUserId: ctx.userId, action: "org.deleted", targetType: "org", targetId: ctx.orgId, meta: { name: org.name }, ip: ctx.ip }));
      return { ok: true };
    });
  });

  // ---------- members ----------
  app.get("/members", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return ctx.tx(async (db) => ({
      items: (await many(db, `SELECT u.id, u.email, u.name, m.role, m.created_at, m.scope_branch_ids, m.scope_client_ids, m.title FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=$1 ORDER BY m.created_at`, [ctx.orgId])).map((r) => ({
        userId: r.id, email: r.email, name: r.name, role: r.role, joinedAt: r.created_at, title: r.title ?? null,
        scopeBranchIds: r.scope_branch_ids ?? null, scopeClientIds: r.scope_client_ids ?? null,
      })),
    }));
  });

  app.patch("/members/:userId", async (req) => {
    const ctx = await requireOrg(req, "team:manage");
    const { userId } = parse(z.object({ userId: z.uuid() }), req.params);
    const body = parse(z.object({
      role: z.enum(["owner", "admin", "editor", "viewer"]).optional(),
      scopeBranchIds: z.array(z.uuid()).max(200).nullable().optional(), scopeClientIds: z.array(z.uuid()).max(200).nullable().optional(),
      title: z.string().trim().max(80).nullable().optional(),
    }), req.body);
    return ctx.tx(async (db) => {
      const target = await one(db, `SELECT role FROM memberships WHERE org_id=$1 AND user_id=$2`, [ctx.orgId, userId]);
      if (!target) throw notFound("Member");
      if (body.scopeBranchIds !== undefined || body.scopeClientIds !== undefined || body.title !== undefined) {
        const role = body.role ?? target.role;
        if ((body.scopeBranchIds || body.scopeClientIds) && (role === "owner" || role === "admin")) throw badRequest("Owners and admins always see the whole workspace");
        await assertScopeIds(db, ctx.orgId, body.scopeBranchIds, body.scopeClientIds);
        if (body.scopeBranchIds !== undefined) await db.query(`UPDATE memberships SET scope_branch_ids=$3 WHERE org_id=$1 AND user_id=$2`, [ctx.orgId, userId, body.scopeBranchIds]);
        if (body.scopeClientIds !== undefined) await db.query(`UPDATE memberships SET scope_client_ids=$3 WHERE org_id=$1 AND user_id=$2`, [ctx.orgId, userId, body.scopeClientIds]);
        if (body.title !== undefined) await db.query(`UPDATE memberships SET title=$3 WHERE org_id=$1 AND user_id=$2`, [ctx.orgId, userId, body.title || null]);
        await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "member.access_changed", targetType: "user", targetId: userId, meta: { branches: body.scopeBranchIds, clients: body.scopeClientIds }, ip: ctx.ip });
      }
      if (!body.role || body.role === target.role) return { ok: true };
      const role = body.role;
      // Only owners may grant or remove ownership; admins cannot touch owners.
      if ((role === "owner" || target.role === "owner") && ctx.role !== "owner") throw forbidden("Only an owner can change ownership");
      if (target.role === "owner" && role !== "owner") {
        const owners = await one(db, `SELECT count(*)::int AS n FROM memberships WHERE org_id=$1 AND role='owner'`, [ctx.orgId]);
        if (owners.n <= 1) throw badRequest("A workspace must keep at least one owner");
      }
      await db.query(`UPDATE memberships SET role=$3 ${role === "owner" || role === "admin" ? ", scope_branch_ids=NULL, scope_client_ids=NULL" : ""} WHERE org_id=$1 AND user_id=$2`, [ctx.orgId, userId, role]);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "member.role_changed", targetType: "user", targetId: userId, meta: { from: target.role, to: role }, ip: ctx.ip });
      return { ok: true };
    });
  });

  app.delete("/members/:userId", async (req) => {
    const { userId } = parse(z.object({ userId: z.uuid() }), req.params);
    const self = requireUser(req).userId === userId;
    // Anyone may leave; removing others needs team:manage.
    const ctx = await requireOrg(req, self ? "qr:read" : "team:manage");
    return ctx.tx(async (db) => {
      const target = await one(db, `SELECT role FROM memberships WHERE org_id=$1 AND user_id=$2`, [ctx.orgId, userId]);
      if (!target) throw notFound("Member");
      if (target.role === "owner") {
        if (!self && ctx.role !== "owner") throw forbidden("Only an owner can remove an owner");
        const owners = await one(db, `SELECT count(*)::int AS n FROM memberships WHERE org_id=$1 AND role='owner'`, [ctx.orgId]);
        if (owners.n <= 1) throw badRequest("Transfer ownership before the last owner leaves");
      }
      await db.query(`DELETE FROM memberships WHERE org_id=$1 AND user_id=$2`, [ctx.orgId, userId]);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: self ? "member.left" : "member.removed", targetType: "user", targetId: userId, ip: ctx.ip });
      return { ok: true };
    });
  });

  // ---------- invitations ----------
  app.get("/invitations", async (req) => {
    const ctx = await requireOrg(req, "team:manage");
    return ctx.tx(async (db) => ({
      items: await many(db, `SELECT id, email, role, scope_branch_ids AS "scopeBranchIds", scope_client_ids AS "scopeClientIds", expires_at AS "expiresAt", created_at AS "createdAt" FROM invitations WHERE org_id=$1 AND accepted_at IS NULL AND expires_at > now() ORDER BY created_at DESC`, [ctx.orgId]),
    }));
  });

  app.post("/invitations", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = await requireOrg(req, "team:manage");
    const body = parse(z.object({ email: emailSchema, role: roleSchema, scopeBranchIds: z.array(z.uuid()).max(200).nullable().optional(), scopeClientIds: z.array(z.uuid()).max(200).nullable().optional() }), req.body);
    if (body.role === "admin" && ctx.role !== "owner") throw forbidden("Only owners can invite admins");
    if (body.role === "admin" && (body.scopeBranchIds || body.scopeClientIds)) throw badRequest("Admins always see the whole workspace; invite a branch manager as an editor or viewer");
    const token = randomToken();
    const inv = await ctx.tx(async (db) => {
      await assertCanAddMember(db, ctx.orgId);
      const existing = await one(db, `SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=$1 AND u.email=$2`, [ctx.orgId, body.email]);
      if (existing) throw conflict("That person is already a member");
      await assertScopeIds(db, ctx.orgId, body.scopeBranchIds, body.scopeClientIds);
      await db.query(`DELETE FROM invitations WHERE org_id=$1 AND email=$2 AND accepted_at IS NULL`, [ctx.orgId, body.email]);
      const org = await one(db, `SELECT name FROM organizations WHERE id=$1`, [ctx.orgId]);
      const row = await one(
        db,
        `INSERT INTO invitations (org_id, email, role, token_hash, invited_by, expires_at, scope_branch_ids, scope_client_ids) VALUES ($1,$2,$3,$4,$5, now() + interval '7 days', $6, $7)
         RETURNING id, email, role, expires_at AS "expiresAt", scope_branch_ids AS "scopeBranchIds", scope_client_ids AS "scopeClientIds"`,
        [ctx.orgId, body.email, body.role, sha256(token), ctx.userId, body.scopeBranchIds?.length ? body.scopeBranchIds : null, body.scopeClientIds?.length ? body.scopeClientIds : null],
      );
      await system((s) =>
        queueEmail(s, body.email, "invite", `You're invited to ${org.name}`, `You've been invited to join the "${org.name}" workspace on QR Nexus as ${body.role}. The invitation expires in 7 days.`, {
          label: "Accept invitation",
          url: `${config.APP_URL}/accept-invite?token=${encodeURIComponent(token)}`,
        }),
      );
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "member.invited", targetType: "invitation", targetId: row.id, meta: { email: body.email, role: body.role }, ip: ctx.ip });
      return row;
    });
    return reply.code(201).send(config.NODE_ENV === "test" ? { ...inv, devToken: token } : inv);
  });

  app.delete("/invitations/:id", async (req) => {
    const ctx = await requireOrg(req, "team:manage");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      const r = await db.query(`DELETE FROM invitations WHERE id=$1 AND org_id=$2 AND accepted_at IS NULL`, [id, ctx.orgId]);
      if (!r.rowCount) throw notFound("Invitation");
      return { ok: true };
    });
  });

  app.get("/invitations/lookup", async (req) => {
    const { token } = parse(z.object({ token: z.string().min(10).max(200) }), req.query);
    const inv = await system((db) =>
      one(db, `SELECT i.email, i.role, o.name AS org_name FROM invitations i JOIN organizations o ON o.id=i.org_id WHERE i.token_hash=$1 AND i.accepted_at IS NULL AND i.expires_at > now()`, [sha256(token)]),
    );
    if (!inv) throw notFound("Invitation");
    return { email: inv.email, role: inv.role, orgName: inv.org_name };
  });

  app.post("/invitations/accept", async (req) => {
    const u = requireUser(req);
    const { token } = parse(z.object({ token: z.string().min(10).max(200) }), req.body);
    return system(async (db) => {
      const inv = await one(db, `SELECT * FROM invitations WHERE token_hash=$1 FOR UPDATE`, [sha256(token)]);
      if (!inv || inv.accepted_at || new Date(inv.expires_at) < new Date()) throw badRequest("This invitation is invalid or has expired");
      const user = await one(db, `SELECT email FROM users WHERE id=$1`, [u.userId]);
      if (user.email.toLowerCase() !== String(inv.email).toLowerCase()) throw forbidden(`This invitation was sent to ${inv.email}. Sign in with that email to accept it.`);
      await db.query(`INSERT INTO memberships (org_id, user_id, role, scope_branch_ids, scope_client_ids) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (org_id, user_id) DO NOTHING`, [inv.org_id, u.userId, inv.role, inv.scope_branch_ids, inv.scope_client_ids]);
      await db.query(`UPDATE invitations SET accepted_at=now() WHERE id=$1`, [inv.id]);
      await db.query(`UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id=$1`, [u.userId]);
      await audit(db, { orgId: inv.org_id, actorUserId: u.userId, action: "member.joined", targetType: "user", targetId: u.userId, ip: req.ip });
      return { orgId: inv.org_id };
    });
  });

  // ---------- API keys ----------
  const keyCols = `id, name, prefix, role, scopes, rate_limit_per_minute AS "rateLimitPerMinute", expires_at AS "expiresAt", request_count::int AS "requestCount", last_used_at AS "lastUsedAt", created_at AS "createdAt"`;
  app.get("/api-keys", async (req) => {
    const ctx = await requireOrg(req, "apikeys:manage");
    return ctx.tx(async (db) => ({
      items: await many(db, `SELECT ${keyCols} FROM api_keys WHERE org_id=$1 AND revoked_at IS NULL ORDER BY created_at DESC`, [ctx.orgId]),
    }));
  });

  app.post("/api-keys", async (req, reply) => {
    const ctx = await requireOrg(req, "apikeys:manage");
    if (ctx.apiKeyId) throw forbidden("API keys cannot create API keys");
    const body = parse(z.object({
      name: z.string().trim().min(1).max(60), role: z.enum(["editor", "viewer"]).default("editor"),
      scopes: z.array(z.enum(API_SCOPES)).min(1).default([...API_SCOPES]),
      rateLimitPerMinute: z.number().int().min(1).max(1000).default(120),
      expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
    }), req.body);
    if (body.expiresAt && new Date(body.expiresAt) <= new Date()) throw badRequest("The expiry must be in the future");
    return ctx.tx(async (db) => {
      const { plan } = await getOrgPlan(db, ctx.orgId);
      if (!plan.limits.apiAccess) throw forbidden(`API access is not included in the ${plan.name} plan. Upgrade to Enterprise to create API keys.`);
      const n = await one(db, `SELECT count(*)::int AS n FROM api_keys WHERE org_id=$1 AND revoked_at IS NULL`, [ctx.orgId]);
      if (n.n >= 50) throw badRequest("Revoke unused keys first (limit 50 active keys)");
      // Viewer keys can never write, whatever scopes were requested.
      const scopes = body.role === "viewer" ? body.scopes.filter((s) => s.endsWith(":read")) : body.scopes;
      if (!scopes.length) throw badRequest("A viewer key needs at least one read scope");
      const secret = `qrk_${randomToken(30)}`;
      const row = await one(
        db,
        `INSERT INTO api_keys (org_id, name, prefix, key_hash, role, created_by, scopes, rate_limit_per_minute, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${keyCols}`,
        [ctx.orgId, body.name, secret.slice(0, 10), sha256(secret), body.role, ctx.userId, scopes, body.rateLimitPerMinute, body.expiresAt ?? null],
      );
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "apikey.created", targetType: "api_key", targetId: row.id, meta: { scopes }, ip: ctx.ip });
      await notify(db, ctx.orgId, { roles: ["owner", "admin"] }, { type: "security.api_key", email: true, link: "/api-keys", title: "New API key created", body: `API key "${body.name}" (${row.prefix}…) was created with scopes: ${scopes.join(", ")}.` });
      return reply.code(201).send({ ...row, key: secret });
    });
  });

  app.patch("/api-keys/:id", async (req) => {
    const ctx = await requireOrg(req, "apikeys:manage");
    if (ctx.apiKeyId) throw forbidden("API keys cannot manage API keys");
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(1).max(60).optional(), scopes: z.array(z.enum(API_SCOPES)).min(1).optional(), rateLimitPerMinute: z.number().int().min(1).max(1000).optional() }), req.body);
    return ctx.tx(async (db) => {
      const k = await one(db, `SELECT role FROM api_keys WHERE id=$1 AND org_id=$2 AND revoked_at IS NULL`, [id, ctx.orgId]);
      if (!k) throw notFound("API key");
      const scopes = b.scopes && k.role === "viewer" ? b.scopes.filter((s) => s.endsWith(":read")) : b.scopes;
      const row = await one(db, `UPDATE api_keys SET name=coalesce($3,name), scopes=coalesce($4,scopes), rate_limit_per_minute=coalesce($5,rate_limit_per_minute) WHERE id=$1 AND org_id=$2 RETURNING ${keyCols}`,
        [id, ctx.orgId, b.name ?? null, scopes ?? null, b.rateLimitPerMinute ?? null]);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "apikey.updated", targetType: "api_key", targetId: id, meta: b, ip: ctx.ip });
      return row;
    });
  });

  /** Daily request counts for the last 30 days, per key, plus the monthly quota. */
  app.get("/api-keys/usage", async (req) => {
    const ctx = await requireOrg(req, "apikeys:manage");
    return ctx.tx(async (db) => {
      const { plan } = await getOrgPlan(db, ctx.orgId);
      const days = await many(db, `SELECT to_char(day, 'YYYY-MM-DD') AS date, sum(requests)::int AS requests FROM api_usage WHERE org_id=$1 AND day >= current_date - 29 GROUP BY day ORDER BY day`, [ctx.orgId]);
      const byKey = await many(db, `SELECT k.id, k.name, k.prefix, coalesce(sum(u.requests),0)::int AS requests FROM api_keys k LEFT JOIN api_usage u ON u.key_id=k.id AND u.day >= date_trunc('month', now())::date WHERE k.org_id=$1 GROUP BY k.id ORDER BY 4 DESC`, [ctx.orgId]);
      const month = byKey.reduce((a, k) => a + k.requests, 0);
      return { monthRequests: month, monthlyQuota: plan.limits.apiRequestsPerMonth, days, byKey };
    });
  });

  app.delete("/api-keys/:id", async (req) => {
    const ctx = await requireOrg(req, "apikeys:manage");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      const r = await db.query(`UPDATE api_keys SET revoked_at=now() WHERE id=$1 AND org_id=$2 AND revoked_at IS NULL`, [id, ctx.orgId]);
      if (!r.rowCount) throw notFound("API key");
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "apikey.revoked", targetType: "api_key", targetId: id, ip: ctx.ip });
      return { ok: true };
    });
  });

  // ---------- org activity log ----------
  app.get("/audit-logs", async (req) => {
    const ctx = await requireOrg(req, "audit:read");
    const { page } = parse(z.object({ page: z.coerce.number().int().min(1).default(1) }), req.query);
    return ctx.tx(async (db) => ({
      items: await many(
        db,
        `SELECT a.id, a.action, a.target_type AS "targetType", a.target_id AS "targetId", a.meta, a.created_at AS "createdAt", u.email AS "actorEmail"
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id WHERE a.org_id=$1 ORDER BY a.created_at DESC LIMIT 50 OFFSET $2`,
        [ctx.orgId, (page - 1) * 50],
      ),
    }));
  });
}
