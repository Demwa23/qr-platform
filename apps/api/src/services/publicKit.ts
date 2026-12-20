import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { QrType } from "@qr/shared";
import { config } from "../config.js";
import { sha256 } from "../security.js";
import { getSetting, type BrandSettings } from "./settings.js";
import { PAY_CSS } from "./payPage.js";
import { CODE_RE, defaultLook, loadForScan, lookFor, message, type Look } from "../routes/public.js";
import { unavailable as unavailableReason } from "../routes/public.js";

/**
 * Building blocks shared by the hosted pages of the business tools (menus, reviews, loyalty, verification, attendance,
 * tickets, stock, queues). Every page works as plain HTML forms on any phone browser, with no JavaScript.
 */

export const esc = (s: unknown) => String(s ?? "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

/** First value of a urlencoded form field (the parser keeps every repeated value). */
export const field = (fields: Record<string, unknown>, name: string, max = 200): string => {
  const v = fields[name];
  return (Array.isArray(v) ? String(v[0] ?? "") : typeof v === "string" ? v : "").slice(0, max);
};
export const formFields = (req: FastifyRequest) => (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;

/** Anonymous per-purpose IP fingerprint for flood limits; never the raw address. */
export const ipHash = (purpose: string, ip: string) => crypto.createHmac("sha256", config.SCAN_HASH_SALT).update(`${purpose}|${ip}`).digest("hex").slice(0, 32);
export const deviceHash = (purpose: string, v: string) => crypto.createHmac("sha256", config.SCAN_HASH_SALT).update(`dev|${purpose}|${v}`).digest("hex").slice(0, 40);

/** Signed form token: proves the form was served for this code a moment ago (stops scripted floods). */
export function signForm(purpose: string, code: string, now = Date.now()): string {
  const t = now.toString(36);
  const mac = crypto.createHmac("sha256", config.JWT_SECRET).update(`${purpose}|${code}|${t}`).digest("base64url").slice(0, 32);
  return `${t}.${mac}`;
}
export function verifyForm(purpose: string, code: string, token: string | undefined, opts: { minMs?: number; maxMs?: number } = {}, now = Date.now()): "ok" | "expired" | "too_fast" | "invalid" {
  const [t, mac] = String(token ?? "").split(".");
  if (!t || !mac) return "invalid";
  const want = crypto.createHmac("sha256", config.JWT_SECRET).update(`${purpose}|${code}|${t}`).digest("base64url").slice(0, 32);
  if (want.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(mac))) return "invalid";
  const age = now - parseInt(t, 36);
  if (!(age >= -60_000)) return "invalid";
  if (age < (opts.minMs ?? 1200)) return "too_fast";
  if (age > (opts.maxMs ?? 6 * 3600_000)) return "expired";
  return "ok";
}
export const formAlert = (r: "expired" | "too_fast" | "invalid") =>
  r === "too_fast" ? "That was quick! Check the details and send again." : "This page had expired. Check the details and send again.";

/** Hidden token + honeypot inputs every public form carries. */
export const formGuards = (token: string) =>
  `<input type="hidden" name="t" value="${esc(token)}"><div class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>`;

/** Secret link tokens (order status, tickets, loyalty cards): only the hash is stored. */
export function tokenMatches(token: string | undefined, hash: string | null | undefined): boolean {
  if (!token || !hash || token.length > 80) return false;
  const a = Buffer.from(sha256(token));
  const b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const COOKIE_RE = /^[A-Za-z0-9_-]{16,64}$/;
/** A long-lived random id for this phone, scoped to one code's pages. */
export function deviceId(req: FastifyRequest, reply: FastifyReply, code: string, name: string): string {
  const c = req.cookies?.[name];
  if (c && COOKIE_RE.test(c)) return c;
  const id = crypto.randomBytes(16).toString("base64url");
  reply.setCookie(name, id, { path: `/r/${code}`, httpOnly: true, sameSite: "lax", secure: config.SHORT_URL_BASE.startsWith("https:"), maxAge: 365 * 86400 });
  return id;
}
export const readDeviceId = (req: FastifyRequest, name: string): string | null => {
  const c = req.cookies?.[name];
  return c && COOKIE_RE.test(c) ? c : null;
};

/** Load the code behind a POST or sub-page; renders the error page and returns null when it can't be used. */
export async function loadPublicCode(req: FastifyRequest, reply: FastifyReply, type: QrType, what: string): Promise<{ code: string; qr: any; look: Look } | null> {
  const { code } = req.params as { code: string };
  const brand = await getSetting<BrandSettings>("brand");
  if (!CODE_RE.test(code)) { message(reply, 404, "QR code not found", "This code doesn't exist.", defaultLook(brand.name)); return null; }
  const qr = await loadForScan(code);
  if (!qr || qr.type !== type) { message(reply, 404, `${what} not found`, "This code doesn't exist or was deleted.", defaultLook(brand.name)); return null; }
  const look = await lookFor(qr, code);
  const blocked = unavailableReason(qr);
  if (blocked) { message(reply, blocked[0], blocked[1], blocked[2], { ...look, reportUrl: qr.blocked_at ? null : look.reportUrl }); return null; }
  return { code, qr, look };
}

/** 2026-12-20 14:05 EAT */
export const eat = (d: Date | string) => new Date(new Date(d).getTime() + 3 * 3600_000).toISOString().replace("T", " ").slice(0, 16) + " EAT";
export const eatTime = (d: Date | string) => new Date(new Date(d).getTime() + 3 * 3600_000).toISOString().slice(11, 16);
/** Start of today in East Africa Time, as an instant. */
export const eatDayStart = (now = new Date()) => {
  const e = new Date(now.getTime() + 3 * 3600_000);
  return new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate()) - 3 * 3600_000);
};

/** Form and list styles for every business-tool page (on top of the Pay page styles they share). */
export const BIZ_CSS = `${PAY_CSS}
select.in,textarea.in{width:100%;border:1.5px solid #d1d5db;border-radius:12px;padding:12px;font:inherit;background:#fff}
textarea.in{min-height:80px;resize:vertical}
.sec{margin:22px 0 8px;font-size:1.05rem;color:var(--a)}.sec:first-child{margin-top:0}
.item{display:flex;gap:12px;align-items:flex-start;padding:12px 0;border-bottom:1px solid #eef0f4}.item:last-child{border-bottom:0}
.item .nm{font-weight:650}.item .ds{color:#6b7280;font-size:.85rem;margin-top:2px;white-space:normal}.item .pr{font-weight:700;color:var(--c);white-space:nowrap}
.item .grow{flex:1;min-width:0}.qty{width:64px;text-align:center;border:1.5px solid #d1d5db;border-radius:10px;padding:8px 4px;font:inherit;font-size:1rem}
.sold{color:#9ca3af}.sold .pr{color:#9ca3af;text-decoration:line-through}.tag{display:inline-block;font-size:.7rem;font-weight:700;border-radius:99px;padding:2px 8px;background:#f3f4f6;color:#6b7280}
.lines{width:100%;border-collapse:collapse;margin-top:6px}.lines td{padding:6px 2px;border-bottom:1px solid #eef0f4}.lines td:last-child{text-align:right;white-space:nowrap}.lines td:first-child{color:inherit;width:auto}
.lines tr.tot td{font-weight:800;border-bottom:0;color:var(--a)}
.steps{display:flex;gap:6px;margin:16px 0 4px}.steps span{flex:1;height:6px;border-radius:99px;background:#e5e7eb}.steps span.on{background:var(--c)}
.num{font-size:3rem;font-weight:800;color:var(--c);letter-spacing:-1px;line-height:1;margin:6px 0}
.pill{display:inline-block;border-radius:99px;padding:4px 12px;font-size:.8rem;font-weight:700;background:#eef2ff;color:var(--c)}
.pill.ok{background:#dcfce7;color:#166534}.pill.warn{background:#fef3c7;color:#92400e}.pill.bad{background:#fee2e2;color:#991b1b}
button.btn.sec2{background:#fff;color:var(--c);border:1.5px solid var(--c)}button.btn.danger{background:#fff;color:#b91c1c;border:1.5px solid #fca5a5}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:10px}.center{text-align:center}.muted{color:#6b7280}
.stars{display:flex;flex-direction:row-reverse;justify-content:center;gap:4px;margin:8px 0}.stars input{position:absolute;opacity:0;width:1px;height:1px}
.stars label{font-size:2.6rem;line-height:1;color:#d1d5db;cursor:pointer;padding:0 2px}.stars input:checked~label,.stars label:hover,.stars label:hover~label{color:#f59e0b}
.stars input:focus-visible+label{outline:2px solid var(--c);border-radius:6px}
.choice{display:flex;gap:8px}.choice label{flex:1}.choice input{position:absolute;opacity:0}.choice span{display:block;text-align:center;border:1.5px solid #d1d5db;border-radius:12px;padding:12px;font-weight:600}
.choice input:checked+span{border-color:var(--c);background:color-mix(in srgb,var(--c) 10%,#fff);color:var(--c)}.choice input:focus-visible+span{outline:2px solid var(--c)}
.stamps{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin:16px 0}.stamp{aspect-ratio:1;border-radius:50%;border:2px dashed #d1d5db;display:flex;align-items:center;justify-content:center;font-size:1.4rem;color:#d1d5db}
.stamp.on{border:2px solid var(--c);background:var(--c);color:#fff}
.qrimg{display:block;margin:12px auto;width:220px;max-width:100%;height:auto;background:#fff;padding:8px;border-radius:12px}
.ticket{border:2px dashed #d1d5db;border-radius:16px;padding:16px;margin-top:14px;text-align:center}.ticket .tt{font-weight:700;color:var(--a)}
.big2{font-size:1.8rem;font-weight:800;color:var(--a)}`;

/** Hosted pages post plain HTML forms. Content-type parsers are scoped to each plugin, so every public module adds it. */
export function ensureFormParser(app: import("fastify").FastifyInstance) {
  if (app.hasContentTypeParser("application/x-www-form-urlencoded")) return;
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 32 * 1024 }, (_req, body, done) => {
    try {
      const out: Record<string, string[]> = {};
      for (const [k, v] of new URLSearchParams(String(body))) (out[k] ??= []).push(v);
      done(null, out);
    } catch (e) { done(e as Error, undefined); }
  });
}
