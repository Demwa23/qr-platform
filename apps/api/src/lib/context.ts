import type { FastifyRequest } from "fastify";
import { can, type ApiScope, type Permission, type Role } from "@qr/shared";
import { system, tx, one, type Db, type DbContext } from "../db.js";
import { AppError, forbidden, unauthorized, badRequest, planLimit, suspended } from "../errors.js";
import { sha256, verifyAccessToken } from "../security.js";
import { getOrgPlan, unlimited } from "../services/plans.js";

export interface AuthInfo {
  userId: string | null;
  apiKeyId: string | null;
  /** For API keys the org is fixed by the key. */
  apiKeyOrgId: string | null;
  apiKeyRole: Role | null;
  apiKeyScopes: string[] | null;
  isPlatformAdmin: boolean;
  email: string | null;
}

export interface OrgCtx {
  orgId: string;
  role: Role;
  userId: string | null;
  apiKeyId: string | null;
  ip: string;
  /** Null = whole organization; otherwise the branches / clients this member may see. */
  scopeBranchIds: string[] | null;
  scopeClientIds: string[] | null;
  /** Run a transaction scoped by RLS to this org (and to the member's branches/clients). */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

declare module "fastify" {
  interface FastifyRequest {
    authInfo: AuthInfo | null;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

// ---------- API key rate limiting (per key, per process; window of one minute) ----------
const keyWindows = new Map<string, { start: number; count: number }>();
function takeKeyToken(keyId: string, perMinute: number): boolean {
  const now = Date.now();
  const w = keyWindows.get(keyId);
  if (!w || now - w.start >= 60_000) {
    keyWindows.set(keyId, { start: now, count: 1 });
    if (keyWindows.size > 10_000) keyWindows.clear();
    return true;
  }
  w.count += 1;
  return w.count <= perMinute;
}
export function resetApiKeyWindows() { keyWindows.clear(); }

/** Resolve the bearer credential (JWT access token or `qrk_` API key). */
export async function authenticate(req: FastifyRequest): Promise<AuthInfo | null> {
  const h = req.headers.authorization;
  if (!h?.startsWith("Bearer ")) return null;
  const token = h.slice(7).trim();
  if (token.startsWith("qrk_")) {
    const key = await system((db) =>
      one(
        db,
        `SELECT k.id, k.org_id, k.role, k.scopes, k.rate_limit_per_minute, k.expires_at, o.suspended_at
         FROM api_keys k JOIN organizations o ON o.id = k.org_id WHERE k.key_hash=$1 AND k.revoked_at IS NULL`,
        [sha256(token)],
      ),
    );
    if (!key) throw unauthorized("Invalid API key");
    if (key.expires_at && new Date(key.expires_at) < new Date()) throw unauthorized("This API key has expired");
    if (key.suspended_at) throw suspended("This organization is suspended. Contact support.");
    const { plan } = await system((db) => getOrgPlan(db, key.org_id));
    if (!plan.limits.apiAccess) throw planLimit("API access is not included in this organization's plan", { feature: "apiAccess", planId: plan.id });
    if (!takeKeyToken(key.id, key.rate_limit_per_minute)) throw new AppError(429, "rate_limited", `This API key is limited to ${key.rate_limit_per_minute} requests per minute`);
    const used = await system(async (db) => {
      const r = await one(
        db,
        `INSERT INTO api_usage (org_id, key_id, day, requests) VALUES ($1,$2,current_date,1)
         ON CONFLICT (key_id, day) DO UPDATE SET requests = api_usage.requests + 1 RETURNING requests`,
        [key.org_id, key.id],
      );
      await db.query(`UPDATE api_keys SET last_used_at=now(), request_count=request_count+1 WHERE id=$1`, [key.id]);
      const m = await one(db, `SELECT coalesce(sum(requests),0)::bigint AS n FROM api_usage WHERE org_id=$1 AND day >= date_trunc('month', now())::date`, [key.org_id]);
      return { today: r.requests, month: Number(m.n) };
    });
    if (!unlimited(plan.limits.apiRequestsPerMonth) && used.month > plan.limits.apiRequestsPerMonth)
      throw planLimit(`Monthly API request quota (${plan.limits.apiRequestsPerMonth}) reached`, { feature: "apiRequestsPerMonth", planId: plan.id });
    return { userId: null, apiKeyId: key.id, apiKeyOrgId: key.org_id, apiKeyRole: key.role, apiKeyScopes: key.scopes, isPlatformAdmin: false, email: null };
  }
  const claims = verifyAccessToken(token);
  if (!claims || !isUuid(claims.sub)) throw unauthorized("Invalid or expired token");
  const user = await system((db) => one(db, `SELECT id, email, is_platform_admin, disabled_at FROM users WHERE id=$1`, [claims.sub]));
  if (!user || user.disabled_at) throw unauthorized("Account is disabled or no longer exists");
  return { userId: user.id, apiKeyId: null, apiKeyOrgId: null, apiKeyRole: null, apiKeyScopes: null, isPlatformAdmin: user.is_platform_admin, email: user.email };
}

export function requireUser(req: FastifyRequest): AuthInfo & { userId: string } {
  const a = req.authInfo;
  if (!a) throw unauthorized();
  if (!a.userId) throw forbidden("This endpoint requires a user session, not an API key");
  return a as AuthInfo & { userId: string };
}

export function userTx<T>(req: FastifyRequest, fn: (db: Db) => Promise<T>): Promise<T> {
  const a = requireUser(req);
  return tx({ userId: a.userId }, fn);
}

/** Which API key scope a permission needs. Permissions without one are not available to API keys. */
const SCOPE_FOR: Partial<Record<Permission, ApiScope>> = {
  "qr:read": "qr:read",
  "qr:write": "qr:write",
  "qr:delete": "qr:write",
  "bulk:run": "bulk:write",
  "analytics:read": "analytics:read",
  "reports:read": "analytics:read",
  "products:write": "products:write",
  "campaigns:write": "campaigns:write",
  "payments:read": "payments:read",
};

/** Permissions a suspended organization keeps (read-only access, billing and support). */
const ALLOWED_WHEN_SUSPENDED: Permission[] = ["qr:read", "analytics:read", "reports:read", "billing:manage", "org:update"];

/**
 * Resolve the active organization and check the caller's permission in it.
 * `scope` overrides the API-key scope for read endpoints of other resources (e.g. "products:read").
 */
export async function requireOrg(req: FastifyRequest, perm: Permission, scope?: ApiScope): Promise<OrgCtx> {
  const a = req.authInfo;
  if (!a) throw unauthorized();
  let orgId: string;
  let role: Role;
  let scopeBranchIds: string[] | null = null;
  let scopeClientIds: string[] | null = null;
  if (a.apiKeyId) {
    orgId = a.apiKeyOrgId!;
    role = a.apiKeyRole!;
    const need = scope ?? SCOPE_FOR[perm];
    if (!need) throw forbidden("This endpoint is not available to API keys");
    if (!a.apiKeyScopes?.includes(need)) throw forbidden(`This API key is missing the "${need}" scope`);
  } else {
    const header = req.headers["x-org-id"];
    if (!isUuid(header)) throw badRequest("X-Org-Id header with a valid organization id is required");
    orgId = header;
    const m = await tx({ userId: a.userId }, (db) =>
      one(
        db,
        `SELECT m.role, m.scope_branch_ids, m.scope_client_ids, o.suspended_at
         FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.org_id=$1 AND m.user_id=$2`,
        [orgId, a.userId],
      ),
    );
    if (!m) throw forbidden("You are not a member of this organization");
    role = m.role;
    scopeBranchIds = m.scope_branch_ids;
    scopeClientIds = m.scope_client_ids;
    if (m.suspended_at && !ALLOWED_WHEN_SUSPENDED.includes(perm))
      throw suspended("This organization is suspended. You can view your data and contact support, but not make changes.");
  }
  if (!can(role, perm)) throw forbidden(`Your role (${role}) cannot perform this action`);
  // Scoped members never manage org-wide settings.
  if ((scopeBranchIds || scopeClientIds) && ["team:manage", "billing:manage", "apikeys:manage", "org:update", "org:delete", "branches:manage", "clients:manage", "audit:read"].includes(perm))
    throw forbidden("Your access is limited to specific branches or clients");
  const ctx: DbContext = { orgId, userId: a.userId, scopeBranches: scopeBranchIds, scopeClients: scopeClientIds };
  return { orgId, role, userId: a.userId, apiKeyId: a.apiKeyId, ip: req.ip, scopeBranchIds, scopeClientIds, tx: (fn) => tx(ctx, fn) };
}

export function requirePlatformAdmin(req: FastifyRequest): AuthInfo & { userId: string } {
  const a = requireUser(req);
  if (!a.isPlatformAdmin) throw forbidden("Platform administrator access required");
  return a;
}

/** For scoped members creating records: the branch/client must be inside their scope (and is required). */
export function assertInScope(ctx: OrgCtx, branchId: string | null | undefined, clientId: string | null | undefined) {
  if (ctx.scopeBranchIds && (!branchId || !ctx.scopeBranchIds.includes(branchId))) throw forbidden("Choose one of your branches");
  if (ctx.scopeClientIds && (!clientId || !ctx.scopeClientIds.includes(clientId))) throw forbidden("Choose one of your clients");
}
