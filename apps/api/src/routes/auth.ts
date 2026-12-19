import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { config } from "../config.js";
import { badRequest, unauthorized } from "../errors.js";
import { requireUser, userTx } from "../lib/context.js";
import { parse, emailSchema } from "../lib/validate.js";
import * as auth from "../services/auth.js";
import { mapUser } from "../services/auth.js";
import { one } from "../db.js";

const COOKIE = "qr_rt";

function setRefreshCookie(reply: FastifyReply, token: string) {
  reply.setCookie(COOKIE, token, {
    httpOnly: true,
    secure: config.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/v1/auth",
    maxAge: config.REFRESH_TOKEN_TTL_DAYS * 86400,
  });
}

const meta = (req: FastifyRequest) => ({ ua: req.headers["user-agent"], ip: req.ip });

export async function authRoutes(app: FastifyInstance) {
  const strict = { config: { rateLimit: { max: config.AUTH_RATE_LIMIT_MAX, timeWindow: "1 minute" } } };

  app.post("/auth/register", strict, async (req, reply) => {
    const body = parse(
      z.object({ email: emailSchema, password: z.string(), name: z.string().trim().min(1).max(100), orgName: z.string().trim().max(100).optional() }),
      req.body,
    );
    const r = await auth.register(body, meta(req));
    setRefreshCookie(reply, r.refreshToken);
    return reply.code(201).send(r);
  });

  app.post("/auth/login", strict, async (req, reply) => {
    const body = parse(z.object({ email: emailSchema, password: z.string().min(1).max(200) }), req.body);
    const r = await auth.login(body.email, body.password, meta(req));
    setRefreshCookie(reply, r.refreshToken);
    return r;
  });

  // Web clients use the httpOnly cookie (plus a custom header as CSRF protection); mobile clients send the token in the body.
  // Refresh runs on every page load, so it gets a looser limit than credential endpoints (offices share one IP).
  app.post("/auth/refresh", { config: { rateLimit: { max: Math.max(120, config.AUTH_RATE_LIMIT_MAX), timeWindow: "1 minute" } } }, async (req, reply) => {
    const bodyToken = (req.body as any)?.refreshToken;
    let token: string | undefined = typeof bodyToken === "string" ? bodyToken : undefined;
    if (!token) {
      if (req.headers["x-requested-with"] !== "qr-web") throw badRequest("Missing X-Requested-With header");
      token = req.cookies[COOKIE];
    }
    if (!token) throw unauthorized("No session");
    const r = await auth.refresh(token, meta(req));
    setRefreshCookie(reply, r.refreshToken);
    return r;
  });

  app.post("/auth/logout", async (req, reply) => {
    const token = (req.body as any)?.refreshToken ?? req.cookies[COOKIE];
    if (typeof token === "string") await auth.logout(token);
    reply.clearCookie(COOKIE, { path: "/api/v1/auth" });
    return { ok: true };
  });

  app.post("/auth/verify-email", strict, async (req) => {
    const { token } = parse(z.object({ token: z.string().min(10).max(200) }), req.body);
    await auth.verifyEmail(token);
    return { ok: true };
  });

  app.post("/auth/resend-verification", strict, async (req) => {
    const u = requireUser(req);
    await auth.resendVerification(u.userId);
    return { ok: true };
  });

  app.post("/auth/forgot-password", strict, async (req) => {
    const { email } = parse(z.object({ email: emailSchema }), req.body);
    await auth.forgotPassword(email);
    return { ok: true, message: "If an account exists for that email, a reset link has been sent." };
  });

  app.post("/auth/reset-password", strict, async (req) => {
    const body = parse(z.object({ token: z.string().min(10).max(200), password: z.string() }), req.body);
    await auth.resetPassword(body.token, body.password);
    return { ok: true };
  });

  app.get("/me", async (req) => {
    const u = requireUser(req);
    return auth.getMe(u.userId);
  });

  app.patch("/me", async (req) => {
    const body = parse(z.object({ name: z.string().trim().min(1).max(100) }), req.body);
    const u = requireUser(req);
    const row = await userTx(req, (db) => one(db, `UPDATE users SET name=$2 WHERE id=$1 RETURNING *`, [u.userId, body.name]));
    return { user: mapUser(row) };
  });

  app.post("/me/password", strict, async (req, reply) => {
    const body = parse(z.object({ currentPassword: z.string().min(1), newPassword: z.string() }), req.body);
    const u = requireUser(req);
    const r = await auth.changePassword(u.userId, body.currentPassword, body.newPassword, meta(req));
    setRefreshCookie(reply, r.refreshToken);
    return { ok: true, ...r };
  });
}
