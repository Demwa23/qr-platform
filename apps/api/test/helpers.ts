import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { PNG } from "pngjs";
import jsQR from "jsqr";
import { buildApp } from "../src/app.js";
import { system, one } from "../src/db.js";
import { activatePlan } from "../src/services/billing.js";

let appPromise: Promise<FastifyInstance> | null = null;
export function getApp(): Promise<FastifyInstance> {
  appPromise ??= buildApp({ logger: false }).then(async (a) => {
    await a.ready();
    return a;
  });
  return appPromise;
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
  token: string;
  refreshToken: string;
  orgId: string;
}

export const uniqueEmail = (p = "user") => `${p}-${crypto.randomBytes(5).toString("hex")}@example.com`;

export async function registerUser(opts: { email?: string; plan?: string; admin?: boolean } = {}): Promise<TestUser> {
  const app = await getApp();
  const email = opts.email ?? uniqueEmail();
  const password = "correct-horse-42";
  const res = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email, password, name: "Test User", orgName: "Test Org" } });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  const body = res.json();
  if (opts.plan && opts.plan !== "free") await system((db) => activatePlan(db, body.orgId, opts.plan!, "manual", { days: 30 }));
  if (opts.admin) await system((db) => db.query(`UPDATE users SET is_platform_admin=true WHERE id=$1`, [body.user.id]));
  return { id: body.user.id, email, password, token: body.accessToken, refreshToken: body.refreshToken, orgId: body.orgId };
}

export function authed(u: TestUser, orgId = u.orgId) {
  return { authorization: `Bearer ${u.token}`, "x-org-id": orgId };
}

export async function api(u: TestUser | null, method: string, url: string, payload?: unknown, extraHeaders: Record<string, string> = {}) {
  const app = await getApp();
  return app.inject({
    method: method as any,
    url: `/api/v1${url}`,
    headers: { ...(u ? authed(u) : {}), ...extraHeaders },
    ...(payload !== undefined ? { payload: payload as any } : {}),
  });
}

/** Decode a PNG buffer with jsQR, exactly as a phone camera would read the printed code. */
export function decodePng(buf: Buffer): string | null {
  const png = PNG.sync.read(buf);
  const result = jsQR(new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length), png.width, png.height);
  return result?.data ?? null;
}

export async function latestEmailToken(email: string, template: string): Promise<string> {
  const row = await system((db) => one(db, `SELECT text_body FROM email_outbox WHERE to_email=$1 AND template=$2 ORDER BY id DESC LIMIT 1`, [email, template]));
  const m = row?.text_body.match(/token=([A-Za-z0-9_%-]+)/);
  if (!m) throw new Error(`no ${template} email for ${email}`);
  return decodeURIComponent(m[1]);
}
