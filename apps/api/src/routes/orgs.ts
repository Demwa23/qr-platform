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
import { assertCanAddMember, getOrgPlan, getUsage } from "../services/plans.js";
import { randomToken, sha256 } from "../security.js";

const roleSchema = z.enum(["admin", "editor", "viewer"]);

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
      return { id: org.id, name: org.name, slug: org.slug, role: ctx.role, createdAt: org.created_at, plan, subscription, usage };
    });
  });

  app.patch("/org", async (req) => {
    const ctx = await requireOrg(req, "org:update");
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(100) }), req.body);
    return ctx.tx(async (db) => {
      await db.query(`UPDATE organizations SET name=$2 WHERE id=$1`, [ctx.orgId, name]);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "org.renamed", targetType: "org", targetId: ctx.orgId, meta: { name }, ip: ctx.ip });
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
      items: (await many(db, `SELECT u.id, u.email, u.name, m.role, m.created_at FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=$1 ORDER BY m.created_at`, [ctx.orgId])).map((r) => ({
        userId: r.id, email: r.email, name: r.name, role: r.role, joinedAt: r.created_at,
      })),
    }));
  });

  app.patch("/members/:userId", async (req) => {
    const ctx = await requireOrg(req, "team:manage");
    const { userId } = parse(z.object({ userId: z.uuid() }), req.params);
    const { role } = parse(z.object({ role: z.enum(["owner", "admin", "editor", "viewer"]) }), req.body);
    return ctx.tx(async (db) => {
      const target = await one(db, `SELECT role FROM memberships WHERE org_id=$1 AND user_id=$2`, [ctx.orgId, userId]);
      if (!target) throw notFound("Member");
      // Only owners may grant or remove ownership; admins cannot touch owners.
      if ((role === "owner" || target.role === "owner") && ctx.role !== "owner") throw forbidden("Only an owner can change ownership");
      if (target.role === "owner" && role !== "owner") {
        const owners = await one(db, `SELECT count(*)::int AS n FROM memberships WHERE org_id=$1 AND role='owner'`, [ctx.orgId]);
        if (owners.n <= 1) throw badRequest("A workspace must keep at least one owner");
      }
      await db.query(`UPDATE memberships SET role=$3 WHERE org_id=$1 AND user_id=$2`, [ctx.orgId, userId, role]);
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
      items: await many(db, `SELECT id, email, role, expires_at AS "expiresAt", created_at AS "createdAt" FROM invitations WHERE org_id=$1 AND accepted_at IS NULL AND expires_at > now() ORDER BY created_at DESC`, [ctx.orgId]),
    }));
  });

  app.post("/invitations", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = await requireOrg(req, "team:manage");
    const body = parse(z.object({ email: emailSchema, role: roleSchema }), req.body);
    if (body.role === "admin" && ctx.role !== "owner") throw forbidden("Only owners can invite admins");
    const token = randomToken();
    const inv = await ctx.tx(async (db) => {
      await assertCanAddMember(db, ctx.orgId);
      const existing = await one(db, `SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=$1 AND u.email=$2`, [ctx.orgId, body.email]);
      if (existing) throw conflict("That person is already a member");
      await db.query(`DELETE FROM invitations WHERE org_id=$1 AND email=$2 AND accepted_at IS NULL`, [ctx.orgId, body.email]);
      const org = await one(db, `SELECT name FROM organizations WHERE id=$1`, [ctx.orgId]);
      const row = await one(
        db,
        `INSERT INTO invitations (org_id, email, role, token_hash, invited_by, expires_at) VALUES ($1,$2,$3,$4,$5, now() + interval '7 days') RETURNING id, email, role, expires_at AS "expiresAt"`,
        [ctx.orgId, body.email, body.role, sha256(token), ctx.userId],
      );
      await system((s) =>
        queueEmail(s, body.email, "invite", `You're invited to ${org.name}`, `You've been invited to join the "${org.name}" workspace on QR Platform as ${body.role}. The invitation expires in 7 days.`, {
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
      await db.query(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (org_id, user_id) DO NOTHING`, [inv.org_id, u.userId, inv.role]);
      await db.query(`UPDATE invitations SET accepted_at=now() WHERE id=$1`, [inv.id]);
      await db.query(`UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id=$1`, [u.userId]);
      await audit(db, { orgId: inv.org_id, actorUserId: u.userId, action: "member.joined", targetType: "user", targetId: u.userId, ip: req.ip });
      return { orgId: inv.org_id };
    });
  });

  // ---------- API keys ----------
  app.get("/api-keys", async (req) => {
    const ctx = await requireOrg(req, "apikeys:manage");
    return ctx.tx(async (db) => ({
      items: await many(db, `SELECT id, name, prefix, role, last_used_at AS "lastUsedAt", created_at AS "createdAt" FROM api_keys WHERE org_id=$1 AND revoked_at IS NULL ORDER BY created_at DESC`, [ctx.orgId]),
    }));
  });

  app.post("/api-keys", async (req, reply) => {
    const ctx = await requireOrg(req, "apikeys:manage");
    if (ctx.apiKeyId) throw forbidden("API keys cannot create API keys");
    const body = parse(z.object({ name: z.string().trim().min(1).max(60), role: z.enum(["editor", "viewer"]).default("editor") }), req.body);
    return ctx.tx(async (db) => {
      const { plan } = await getOrgPlan(db, ctx.orgId);
      if (!plan.limits.apiAccess) throw forbidden(`API access is not included in the ${plan.name} plan. Upgrade to Business to create API keys.`);
      const secret = `qrk_${randomToken(30)}`;
      const row = await one(
        db,
        `INSERT INTO api_keys (org_id, name, prefix, key_hash, role, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, prefix, role, created_at AS "createdAt"`,
        [ctx.orgId, body.name, secret.slice(0, 10), sha256(secret), body.role, ctx.userId],
      );
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "apikey.created", targetType: "api_key", targetId: row.id, ip: ctx.ip });
      return reply.code(201).send({ ...row, key: secret });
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
    const ctx = await requireOrg(req, "team:manage");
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
