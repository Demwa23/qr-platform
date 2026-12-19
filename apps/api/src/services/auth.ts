import crypto from "node:crypto";
import type { User, Organization } from "@qr/shared";
import { config } from "../config.js";
import { system, tx, one, many, type Db } from "../db.js";
import { badRequest, conflict, unauthorized } from "../errors.js";
import { DUMMY_HASH, hashPassword, passwordProblems, randomToken, sha256, signAccessToken, verifyPassword } from "../security.js";
import { audit } from "./audit.js";
import { queueEmail } from "./email.js";
import { notify } from "./notifications.js";

export function mapUser(r: any): User {
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    isPlatformAdmin: r.is_platform_admin,
    emailVerified: !!r.email_verified_at,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

export function mapOrg(r: any): Organization {
  return {
    id: r.id, name: r.name, slug: r.slug, role: r.role, planId: r.plan_id ?? "free", createdAt: new Date(r.created_at).toISOString(),
    scopeBranchIds: r.scope_branch_ids ?? null, scopeClientIds: r.scope_client_ids ?? null, ...(r.suspended_at ? { suspended: true } : {}),
  };
}

export interface TokenPair { accessToken: string; refreshToken: string; expiresIn: number }

async function issueSession(db: Db, userId: string, meta: { ua?: string; ip?: string }, familyId?: string): Promise<TokenPair> {
  const refreshToken = randomToken(48);
  await db.query(
    `INSERT INTO sessions (user_id, token_hash, family_id, user_agent, ip, expires_at)
     VALUES ($1,$2,$3,$4,$5, now() + ($6 || ' days')::interval)`,
    [userId, sha256(refreshToken), familyId ?? crypto.randomUUID(), meta.ua?.slice(0, 300) ?? null, meta.ip ?? null, String(config.REFRESH_TOKEN_TTL_DAYS)],
  );
  return { accessToken: signAccessToken(userId), refreshToken, expiresIn: config.ACCESS_TOKEN_TTL_SECONDS };
}

export function slugify(name: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "org";
  return `${base}-${crypto.randomBytes(3).toString("hex")}`;
}

/** Create an org with the given user as owner and a free subscription. Must run in a bypass transaction. */
export async function createOrgForUser(db: Db, userId: string, name: string): Promise<string> {
  const org = await one(db, `INSERT INTO organizations (name, slug, created_by) VALUES ($1,$2,$3) RETURNING id`, [name.trim(), slugify(name), userId]);
  await db.query(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,'owner')`, [org.id, userId]);
  await db.query(`INSERT INTO subscriptions (org_id, plan_id, status) VALUES ($1,'free','active')`, [org.id]);
  return org.id;
}

async function sendVerification(db: Db, userId: string, email: string) {
  const token = randomToken();
  await db.query(`INSERT INTO auth_tokens (user_id, type, token_hash, expires_at) VALUES ($1,'verify_email',$2, now() + interval '2 days')`, [userId, sha256(token)]);
  await queueEmail(db, email, "verify_email", "Verify your email", "Confirm your email address to finish setting up your QR Platform account.", {
    label: "Verify email",
    url: `${config.APP_URL}/verify-email?token=${encodeURIComponent(token)}`,
  });
}

export async function register(input: { email: string; password: string; name: string; orgName?: string }, meta: { ua?: string; ip?: string }) {
  const problem = passwordProblems(input.password);
  if (problem) throw badRequest(problem);
  const passwordHash = await hashPassword(input.password);
  return system(async (db) => {
    const exists = await one(db, `SELECT 1 FROM users WHERE email=$1`, [input.email]);
    if (exists) throw conflict("An account with this email already exists");
    const user = await one(db, `INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING *`, [input.email, input.name.trim(), passwordHash]);
    const orgId = await createOrgForUser(db, user.id, input.orgName?.trim() || `${input.name.trim() || "My"}'s workspace`);
    await sendVerification(db, user.id, user.email);
    await audit(db, { orgId, actorUserId: user.id, action: "user.registered", targetType: "user", targetId: user.id, ip: meta.ip });
    const tokens = await issueSession(db, user.id, meta);
    return { user: mapUser(user), orgId, ...tokens };
  });
}

export async function login(email: string, password: string, meta: { ua?: string; ip?: string }) {
  const user = await system((db) => one(db, `SELECT * FROM users WHERE email=$1`, [email]));
  const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) throw unauthorized("Incorrect email or password");
  if (user.disabled_at) throw unauthorized("This account has been disabled. Contact support.");
  return system(async (db) => {
    await db.query(`UPDATE users SET last_login_at = now() WHERE id=$1`, [user.id]);
    // Security notice when signing in from a browser/app not used in the last 90 days.
    const prior = await one(db, `SELECT count(*)::int AS n, count(*) FILTER (WHERE user_agent IS NOT DISTINCT FROM $2)::int AS same FROM sessions WHERE user_id=$1 AND created_at > now() - interval '90 days'`, [user.id, meta.ua?.slice(0, 300) ?? null]);
    if (prior.n > 0 && prior.same === 0)
      await notify(db, null, { userIds: [user.id] }, { type: "security.new_login", email: true, link: "/account", title: "New sign-in to your account", body: `Your account was signed in to from a new device or browser (${(meta.ua ?? "unknown").slice(0, 120)}) at ${new Date().toUTCString()}. If this wasn't you, reset your password now.` });
    const tokens = await issueSession(db, user.id, meta);
    return { user: mapUser(user), ...tokens };
  });
}

/** Rotate a refresh token. Presenting an already-rotated token revokes the whole session family (theft detection). */
export async function refresh(refreshToken: string, meta: { ua?: string; ip?: string }): Promise<TokenPair> {
  const result = await system(async (db) => {
    const s = await one(db, `SELECT s.*, u.disabled_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash=$1 FOR UPDATE OF s`, [sha256(refreshToken)]);
    if (!s) throw unauthorized("Invalid session");
    if (s.revoked_at) {
      // Commit the family revocation before reporting the failure.
      await db.query(`UPDATE sessions SET revoked_at = now() WHERE family_id=$1 AND revoked_at IS NULL`, [s.family_id]);
      return null;
    }
    if (new Date(s.expires_at) < new Date() || s.disabled_at) throw unauthorized("Session expired");
    await db.query(`UPDATE sessions SET revoked_at = now() WHERE id=$1`, [s.id]);
    return issueSession(db, s.user_id, meta, s.family_id);
  });
  if (!result) throw unauthorized("Session was revoked");
  return result;
}

export async function logout(refreshToken: string) {
  await system((db) => db.query(`UPDATE sessions SET revoked_at = now() WHERE token_hash=$1 AND revoked_at IS NULL`, [sha256(refreshToken)]));
}

export async function verifyEmail(token: string) {
  return system(async (db) => {
    const t = await one(db, `SELECT * FROM auth_tokens WHERE token_hash=$1 AND type='verify_email' FOR UPDATE`, [sha256(token)]);
    if (!t || t.used_at || new Date(t.expires_at) < new Date()) throw badRequest("This verification link is invalid or has expired");
    await db.query(`UPDATE auth_tokens SET used_at=now() WHERE id=$1`, [t.id]);
    await db.query(`UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id=$1`, [t.user_id]);
  });
}

export async function resendVerification(userId: string) {
  return system(async (db) => {
    const u = await one(db, `SELECT * FROM users WHERE id=$1`, [userId]);
    if (!u || u.email_verified_at) return;
    const recent = await one(db, `SELECT 1 FROM auth_tokens WHERE user_id=$1 AND type='verify_email' AND created_at > now() - interval '1 minute'`, [userId]);
    if (recent) throw badRequest("Please wait a minute before requesting another email");
    await sendVerification(db, u.id, u.email);
  });
}

export async function forgotPassword(email: string) {
  await system(async (db) => {
    const u = await one(db, `SELECT * FROM users WHERE email=$1 AND disabled_at IS NULL`, [email]);
    if (!u) return; // never reveal whether the account exists
    const token = randomToken();
    await db.query(`INSERT INTO auth_tokens (user_id, type, token_hash, expires_at) VALUES ($1,'reset_password',$2, now() + interval '1 hour')`, [u.id, sha256(token)]);
    await queueEmail(db, u.email, "reset_password", "Reset your password", "We received a request to reset your password. The link expires in one hour. If you didn't ask for this, ignore this email.", {
      label: "Reset password",
      url: `${config.APP_URL}/reset-password?token=${encodeURIComponent(token)}`,
    });
  });
}

export async function resetPassword(token: string, password: string) {
  const problem = passwordProblems(password);
  if (problem) throw badRequest(problem);
  const hash = await hashPassword(password);
  await system(async (db) => {
    const t = await one(db, `SELECT * FROM auth_tokens WHERE token_hash=$1 AND type='reset_password' FOR UPDATE`, [sha256(token)]);
    if (!t || t.used_at || new Date(t.expires_at) < new Date()) throw badRequest("This reset link is invalid or has expired");
    await db.query(`UPDATE auth_tokens SET used_at=now() WHERE id=$1`, [t.id]);
    await db.query(`UPDATE users SET password_hash=$2, email_verified_at = coalesce(email_verified_at, now()) WHERE id=$1`, [t.user_id, hash]);
    await db.query(`UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, [t.user_id]);
    await audit(db, { actorUserId: t.user_id, action: "user.password_reset", targetType: "user", targetId: t.user_id });
  });
}

/** Changes the password, signs out every session, and returns a fresh session for the device that made the change. */
export async function changePassword(userId: string, current: string, next: string, meta: { ua?: string; ip?: string }): Promise<TokenPair> {
  const problem = passwordProblems(next);
  if (problem) throw badRequest(problem);
  const u = await tx({ userId }, (db) => one(db, `SELECT password_hash FROM users WHERE id=$1`, [userId]));
  if (!u || !(await verifyPassword(current, u.password_hash))) throw badRequest("Current password is incorrect");
  const hash = await hashPassword(next);
  return tx({ userId }, async (db) => {
    await db.query(`UPDATE users SET password_hash=$2 WHERE id=$1`, [userId, hash]);
    await db.query(`UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, [userId]);
    await audit(db, { actorUserId: userId, action: "user.password_changed", targetType: "user", targetId: userId });
    const pair = await issueSession(db, userId, meta);
    await notify(db, null, { userIds: [userId] }, { type: "security.password_changed", email: true, link: "/account", title: "Your password was changed", body: "Your password was changed and other devices were signed out. If you didn't do this, reset your password immediately and contact support." });
    return pair;
  });
}

export async function getMe(userId: string) {
  // Explicitly filtered by userId; bypass is needed to read each org's subscription row.
  return system(async (db) => {
    const u = await one(db, `SELECT * FROM users WHERE id=$1`, [userId]);
    const orgs = await many(
      db,
      `SELECT o.*, m.role, m.scope_branch_ids, m.scope_client_ids, coalesce(CASE WHEN s.status IN ('active','trialing','past_due') THEN s.plan_id END, 'free') AS plan_id
       FROM memberships m JOIN organizations o ON o.id = m.org_id
       LEFT JOIN subscriptions s ON s.org_id = o.id
       WHERE m.user_id=$1 ORDER BY o.created_at`,
      [userId],
    );
    return { user: mapUser(u), organizations: orgs.map(mapOrg) };
  });
}
