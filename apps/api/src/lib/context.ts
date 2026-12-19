import type { FastifyRequest } from "fastify";
import { can, type Permission, type Role } from "@qr/shared";
import { system, tx, one, type Db, type DbContext } from "../db.js";
import { forbidden, unauthorized, badRequest, planLimit } from "../errors.js";
import { sha256, verifyAccessToken } from "../security.js";
import { getOrgPlan } from "../services/plans.js";

export interface AuthInfo {
  userId: string | null;
  apiKeyId: string | null;
  /** For API keys the org is fixed by the key. */
  apiKeyOrgId: string | null;
  apiKeyRole: Role | null;
  isPlatformAdmin: boolean;
  email: string | null;
}

export interface OrgCtx {
  orgId: string;
  role: Role;
  userId: string | null;
  apiKeyId: string | null;
  ip: string;
  /** Run a transaction scoped by RLS to this org. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

declare module "fastify" {
  interface FastifyRequest {
    authInfo: AuthInfo | null;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** Resolve the bearer credential (JWT access token or `qrk_` API key). */
export async function authenticate(req: FastifyRequest): Promise<AuthInfo | null> {
  const h = req.headers.authorization;
  if (!h?.startsWith("Bearer ")) return null;
  const token = h.slice(7).trim();
  if (token.startsWith("qrk_")) {
    const key = await system((db) =>
      one(db, `SELECT k.id, k.org_id, k.role FROM api_keys k WHERE k.key_hash=$1 AND k.revoked_at IS NULL`, [sha256(token)]),
    );
    if (!key) throw unauthorized("Invalid API key");
    const { plan } = await system((db) => getOrgPlan(db, key.org_id));
    if (!plan.limits.apiAccess) throw planLimit("API access is not included in this organization's plan");
    system((db) => db.query(`UPDATE api_keys SET last_used_at=now() WHERE id=$1`, [key.id])).catch(() => {});
    return { userId: null, apiKeyId: key.id, apiKeyOrgId: key.org_id, apiKeyRole: key.role, isPlatformAdmin: false, email: null };
  }
  const claims = verifyAccessToken(token);
  if (!claims || !isUuid(claims.sub)) throw unauthorized("Invalid or expired token");
  const user = await system((db) => one(db, `SELECT id, email, is_platform_admin, disabled_at FROM users WHERE id=$1`, [claims.sub]));
  if (!user || user.disabled_at) throw unauthorized("Account is disabled or no longer exists");
  return { userId: user.id, apiKeyId: null, apiKeyOrgId: null, apiKeyRole: null, isPlatformAdmin: user.is_platform_admin, email: user.email };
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

/** Resolve the active organization and check the caller's permission in it. */
export async function requireOrg(req: FastifyRequest, perm: Permission): Promise<OrgCtx> {
  const a = req.authInfo;
  if (!a) throw unauthorized();
  let orgId: string;
  let role: Role;
  if (a.apiKeyId) {
    orgId = a.apiKeyOrgId!;
    role = a.apiKeyRole!;
  } else {
    const header = req.headers["x-org-id"];
    if (!isUuid(header)) throw badRequest("X-Org-Id header with a valid organization id is required");
    orgId = header;
    const m = await tx({ userId: a.userId }, (db) => one(db, `SELECT role FROM memberships WHERE org_id=$1 AND user_id=$2`, [orgId, a.userId]));
    if (!m) throw forbidden("You are not a member of this organization");
    role = m.role;
  }
  if (!can(role, perm)) throw forbidden(`Your role (${role}) cannot perform this action`);
  const ctx: DbContext = { orgId, userId: a.userId };
  return { orgId, role, userId: a.userId, apiKeyId: a.apiKeyId, ip: req.ip, tx: (fn) => tx(ctx, fn) };
}

export function requirePlatformAdmin(req: FastifyRequest): AuthInfo & { userId: string } {
  const a = requireUser(req);
  if (!a.isPlatformAdmin) throw forbidden("Platform administrator access required");
  return a;
}
