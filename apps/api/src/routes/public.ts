import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { cardPage, cardVcf, readCard } from "../services/cardPage.js";
import { BUSINESS_IMAGE_SLOTS, businessImageId, businessPage, businessVcf, readBusiness, type BusinessImageSlot } from "../services/businessPage.js";
import { templateCss } from "../services/pageTemplates.js";
import { checkPollAnswers, encodeContent, fixWhatsappUrl, whatsappLink, isPageTemplate, pollPayload, type PageTemplate, type PollPayload, type QrType } from "@qr/shared";
import { config } from "../config.js";
import { many, one, pool, system } from "../db.js";
import { notFound } from "../errors.js";
import { parse } from "../lib/validate.js";
import { recordScan } from "../services/analytics.js";
import { effectiveBranding } from "../services/branding.js";
import { getOrgPlan } from "../services/plans.js";
import { getSetting, type BrandSettings } from "../services/settings.js";
import { storage } from "../services/storage.js";
import { notify } from "../services/notifications.js";
import { audit } from "../services/audit.js";
import { DEVICE_ID_RE, hasResponded, newDeviceId, pollResults, signFormToken, submitPollResponse, verifyFormToken } from "../services/polls.js";
import { formAnswers, pollFormBody, POLL_CSS, thanksBody, type FormState } from "../services/pollPage.js";
import { payPage } from "./payPublic.js";
import { menuPage } from "./menuPublic.js";
import { queuePage } from "./queuePublic.js";
import { inventoryPage } from "./inventoryPublic.js";
import { ticketPage } from "./ticketPublic.js";
import { attendancePage } from "./attendancePublic.js";
import { verifyPage } from "./verifyPublic.js";
import { loyaltyPage } from "./loyaltyPublic.js";
import { reviewPage } from "./reviewPublic.js";

const esc = (s: unknown) => String(s ?? "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Only http(s) links are ever rendered as hrefs. */
const safeHref = (u: unknown) => (typeof u === "string" && /^https?:\/\//i.test(u) ? esc(u) : "#");

interface Look { name: string; logoUrl: string | null; primaryColor: string; accentColor: string; poweredBy: boolean; platform: string; reportUrl: string | null; template?: PageTemplate }

const defaultLook = (platform: string): Look => ({ name: platform, logoUrl: null, primaryColor: "#1d4ed8", accentColor: "#0f172a", poweredBy: true, platform, reportUrl: null });

function page(reply: FastifyReply, status: number, title: string, body: string, look: Look, opts: { wide?: boolean; form?: boolean; css?: string; refresh?: number } = {}) {
  const color = /^#[0-9a-f]{6}$/i.test(look.primaryColor) ? look.primaryColor : "#1d4ed8";
  const accent = /^#[0-9a-f]{6}$/i.test(look.accentColor) ? look.accentColor : "#0f172a";
  const header = look.logoUrl || look.name !== look.platform
    ? `<header class="brand">${look.logoUrl ? `<img src="${esc(look.logoUrl)}" alt="" class="logo">` : ""}<span>${esc(look.name)}</span></header>` : "";
  const footer = [
    look.poweredBy ? `<span>Powered by <a href="${esc(config.APP_URL)}" rel="noopener">${esc(look.platform)}</a></span>` : "",
    look.reportUrl ? `<a href="${esc(look.reportUrl)}" rel="nofollow noopener">Report this QR code</a>` : "",
  ].filter(Boolean).join(" · ");
  return reply
    .code(status)
    .type("text/html; charset=utf-8")
    .header("Content-Security-Policy", `default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action ${opts.form ? "'self'" : "'none'"}; frame-ancestors 'none'`)
    .header("Cache-Control", "no-store")
    .header("X-Robots-Tag", "noindex")
    .header("Referrer-Policy", "no-referrer")
    .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${opts.refresh ? `<meta http-equiv="refresh" content="${Math.round(opts.refresh)}">` : ""}<title>${esc(title)}</title>
<style>:root{--c:${color};--a:${accent}}*{box-sizing:border-box}body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f6fb;margin:0;color:#111827}
.wrap{max-width:${opts.wide ? 720 : 440}px;margin:0 auto;padding:24px 16px 32px}.card{background:#fff;border-radius:18px;box-shadow:0 10px 30px rgba(0,0,0,.07);padding:24px;margin-bottom:16px}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;color:var(--a);margin-bottom:16px}.logo{max-height:40px;max-width:140px;object-fit:contain}
h1{font-size:1.4rem;margin:0 0 10px;color:var(--a)}h2{font-size:1rem;margin:0 0 10px;color:var(--a)}p{line-height:1.55;color:#374151;word-break:break-word;white-space:pre-line}
dl{margin:0}dt{font-size:.8rem;color:#6b7280;margin-top:12px}dd{margin:2px 0 0;font-weight:600;word-break:break-word}
a.btn{display:block;text-align:center;background:var(--c);color:#fff;text-decoration:none;padding:13px;border-radius:12px;margin-top:12px;font-weight:600}
a.btn.alt{background:#fff;color:var(--c);border:1.5px solid var(--c)}.price{font-size:1.5rem;font-weight:800;color:var(--c);margin:6px 0}
.gallery{display:flex;gap:8px;overflow-x:auto;scroll-snap-type:x mandatory;margin:-4px -4px 16px}.gallery img{scroll-snap-align:start;width:100%;max-height:340px;object-fit:contain;border-radius:12px;background:#f8fafc;flex:0 0 100%}
table{width:100%;border-collapse:collapse}td{padding:8px 4px;border-bottom:1px solid #eef0f4;vertical-align:top}td:first-child{color:#6b7280;width:40%}
.meta{color:#6b7280;font-size:.85rem}.chips{display:flex;gap:6px;flex-wrap:wrap}.chip{background:#eef2ff;color:var(--c);border-radius:99px;padding:3px 10px;font-size:.8rem}
footer{text-align:center;color:#6b7280;font-size:.8rem;margin-top:8px}footer a{color:inherit}${opts.css ?? ""}${templateCss(look.template)}</style></head>
<body class="pt-${esc(look.template ?? "classic")}"><main class="wrap">${header}${body}<footer>${footer}</footer></main></body></html>`);
}

const message = (reply: FastifyReply, status: number, title: string, text: string, look: Look) => page(reply, status, title, `<section class="card"><h1>${esc(title)}</h1><p>${esc(text)}</p></section>`, look);

const NETWORK_LABEL: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", x: "X", tiktok: "TikTok", linkedin: "LinkedIn", youtube: "YouTube", whatsapp: "WhatsApp", telegram: "Telegram", website: "Website", other: "Link" };

function money(v: number | null, cur: string) {
  if (v == null) return "";
  return `${cur === "KES" ? "KSh" : esc(cur)} ${Number(v).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`;
}

async function productPage(reply: FastifyReply, code: string, productId: string | null, look: Look) {
  const p = productId ? await system((db) => one(db, `SELECT * FROM products WHERE id=$1`, [productId])) : null;
  if (!p || p.status !== "published") return message(reply, 404, "Product not available", "This product page is not available right now.", look);
  const media = await system((db) => many(db, `SELECT m.id, m.kind, m.label, f.filename, f.size_bytes FROM product_media m JOIN files f ON f.id=m.file_id WHERE m.product_id=$1 ORDER BY m.sort_order, m.created_at`, [p.id]));
  await system((db) => db.query(`UPDATE products SET view_count = view_count + 1 WHERE id=$1`, [p.id]));
  const images = media.filter((m) => m.kind === "image");
  const docs = media.filter((m) => m.kind === "document");
  const c = p.contact ?? {};
  if (p.theme?.primaryColor && /^#[0-9a-f]{6}$/i.test(p.theme.primaryColor)) look = { ...look, primaryColor: p.theme.primaryColor };
  const specs: [string, string][] = [
    ["Brand", p.brand], ["Category", p.category], ["Manufacturer", p.manufacturer], ["Product ID", p.product_code], ["SKU", p.sku], ["Barcode", p.barcode],
    ...((p.specs ?? []) as { label: string; value: string }[]).map((s) => [s.label, s.value] as [string, string]),
  ].filter(([, v]) => v) as [string, string][];
  const contactRows = [
    c.phone ? `<a class="btn alt" href="tel:${esc(String(c.phone).replace(/[^\d+]/g, ""))}">Call ${esc(c.phone)}</a>` : "",
    whatsappLink(c.whatsapp) ? `<a class="btn alt" href="${esc(whatsappLink(c.whatsapp)!)}" rel="noopener">WhatsApp</a>` : "",
    c.email ? `<a class="btn alt" href="mailto:${esc(c.email)}">Email ${esc(c.email)}</a>` : "",
    c.website ? `<a class="btn alt" href="${safeHref(c.website)}" rel="noopener">Visit website</a>` : "",
  ].join("");
  const body = `
<section class="card">
  ${images.length ? `<div class="gallery">${images.map((m) => `<img src="/r/${esc(code)}/media/${m.id}" alt="${esc(m.label ?? p.name)}" loading="lazy">`).join("")}</div>` : ""}
  ${p.brand ? `<div class="meta">${esc(p.brand)}</div>` : ""}
  <h1>${esc(p.name)}</h1>
  ${p.price != null ? `<div class="price">${money(p.price, p.currency)}</div>` : ""}
  ${p.description ? `<p>${esc(p.description)}</p>` : ""}
  ${p.purchase_url ? `<a class="btn" href="${safeHref(p.purchase_url)}" rel="noopener">Buy now</a>` : ""}
  ${p.website_url ? `<a class="btn alt" href="${safeHref(p.website_url)}" rel="noopener">Product website</a>` : ""}
</section>
${specs.length ? `<section class="card"><h2>Specifications</h2><table>${specs.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table></section>` : ""}
${p.warranty ? `<section class="card"><h2>Warranty</h2><p>${esc(p.warranty)}</p></section>` : ""}
${docs.length ? `<section class="card"><h2>Documents and certificates</h2>${docs.map((d) => `<a class="btn alt" href="/r/${esc(code)}/media/${d.id}" rel="noopener">${esc(d.label || d.filename)} (${Math.max(1, Math.round(Number(d.size_bytes) / 1024))} KB)</a>`).join("")}</section>` : ""}
${contactRows || c.address ? `<section class="card"><h2>Contact</h2>${c.address ? `<p>${esc(c.address)}</p>` : ""}${contactRows}</section>` : ""}`;
  return page(reply, 200, p.name, body, look, { wide: true });
}

function landing(reply: FastifyReply, code: string, type: QrType, p: any, look: Look) {
  switch (type) {
    case "text":
      return page(reply, 200, "Message", `<section class="card"><h1>Message</h1><p>${esc(p.text)}</p></section>`, look);
    case "wifi":
      return page(reply, 200, `Wi-Fi: ${p.ssid}`, `<section class="card"><h1>Join Wi-Fi</h1><dl><dt>Network</dt><dd>${esc(p.ssid)}</dd>${p.encryption !== "nopass" ? `<dt>Password</dt><dd>${esc(p.password)}</dd>` : ""}<dt>Security</dt><dd>${esc(p.encryption)}</dd></dl></section>`, look);
    case "event":
      return page(reply, 200, p.title, `<section class="card"><h1>${esc(p.title)}</h1><dl><dt>Starts</dt><dd>${esc(new Date(p.start).toUTCString())}</dd><dt>Ends</dt><dd>${esc(new Date(p.end).toUTCString())}</dd>${p.location ? `<dt>Location</dt><dd>${esc(p.location)}</dd>` : ""}</dl>${p.description ? `<p>${esc(p.description)}</p>` : ""}<a class="btn" href="${esc(code)}?download=1">Add to calendar</a></section>`, look);
    case "social":
      return page(reply, 200, p.title, `<section class="card"><h1>${esc(p.title)}</h1>${p.description ? `<p>${esc(p.description)}</p>` : ""}${(p.links ?? []).map((l: any) => `<a class="btn" href="${safeHref(fixWhatsappUrl(l.url))}" rel="noopener">${esc(l.label || NETWORK_LABEL[l.network] || "Link")}</a>`).join("")}</section>`, look);
    case "document":
      return page(reply, 200, p.title, `<section class="card"><h1>${esc(p.title)}</h1>${p.description ? `<p>${esc(p.description)}</p>` : ""}<a class="btn" href="/r/${esc(code)}/file">Open document</a><a class="btn alt" href="/r/${esc(code)}/file?download=1">Download</a></section>`, look);
    default:
      return page(reply, 200, "QR code", `<section class="card"><p>${esc(encodeContent(type, p))}</p></section>`, look);
  }
}

// ---------- poll / feedback codes ----------

const POLL_COOKIE = "qrp";
const pollCookieOpts = (code: string) => ({
  path: `/r/${code}`, httpOnly: true, sameSite: "lax" as const, secure: config.SHORT_URL_BASE.startsWith("https:"), maxAge: 365 * 86400,
});

function pollDevice(req: FastifyRequest, reply: FastifyReply, code: string): string {
  const c = req.cookies?.[POLL_COOKIE];
  if (c && DEVICE_ID_RE.test(c)) return c;
  const id = newDeviceId();
  reply.setCookie(POLL_COOKIE, id, pollCookieOpts(code));
  return id;
}

function readPoll(qr: any): PollPayload | null {
  const r = pollPayload.safeParse(qr.payload);
  return r.success ? r.data : null;
}

async function publicResults(qr: any, poll: PollPayload) {
  if (!poll.showResultsToParticipants) return null;
  return system((db) => pollResults(db, qr, { includeText: false }));
}

function pollForm(reply: FastifyReply, code: string, poll: PollPayload, deviceId: string, look: Look, state: FormState = {}, status = 200) {
  return page(reply, status, poll.title, pollFormBody(code, poll, signFormToken(code, deviceId), state), look, { form: true, css: POLL_CSS });
}

async function pollPage(req: FastifyRequest, reply: FastifyReply, code: string, qr: any, look: Look) {
  const poll = readPoll(qr);
  if (!poll) return message(reply, 404, "Poll not available", "This poll can't be shown right now.", look);
  if (!poll.acceptingResponses) return page(reply, 200, poll.title, thanksBody(poll, "This poll is closed", "The host has stopped collecting answers.", await publicResults(qr, poll)), look, { css: POLL_CSS });
  const deviceId = pollDevice(req, reply, code);
  if (poll.oneResponsePerDevice && (await hasResponded(qr.id, deviceId)))
    return page(reply, 200, poll.title, thanksBody(poll, "You've already answered", "Thanks for taking part. Each device can answer once.", await publicResults(qr, poll)), look, { css: POLL_CSS });
  return pollForm(reply, code, poll, deviceId, look);
}

/** Parse application/x-www-form-urlencoded into name → all values (repeated names are kept). */
function parseForm(body: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, v] of new URLSearchParams(body)) (out[k] ??= []).push(v);
  return out;
}

export function scanMeta(req: FastifyRequest) {
  const h = req.headers;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const q = req.query as any;
  return {
    ip: req.ip,
    userAgent: first(h["user-agent"]),
    referer: first(h.referer),
    acceptLanguage: first(h["accept-language"]),
    headerCountry: first(h["cf-ipcountry"]) ?? first(h["x-vercel-ip-country"]) ?? first(h["cloudfront-viewer-country"]) ?? first(h["x-country-code"]),
    headerCity: first(h["cf-ipcity"]) ?? first(h["x-vercel-ip-city"]),
    headerRegion: first(h["cf-region"]) ?? first(h["x-vercel-ip-country-region"]),
    source: typeof q?.src === "string" ? q.src : typeof q?.utm_source === "string" ? q.utm_source : undefined,
  };
}

const CODE_RE = /^[0-9A-Za-z]{5,12}$/;

/** Load a dynamic code with everything a scan needs: org suspension, campaign window, branding inputs. */
async function loadForScan(code: string) {
  return system((db) =>
    one(
      db,
      `SELECT q.id, q.org_id, q.name, q.type, q.payload, q.status, q.page_template, o.page_template AS org_page_template, q.expires_at, q.blocked_at, q.campaign_id, q.branch_id, q.client_id, q.product_id,
              o.name AS org_name, o.branding AS org_branding, o.suspended_at AS org_suspended,
              c.status AS campaign_status, c.starts_at AS campaign_starts, c.ends_at AS campaign_ends, c.stop_scans_after_end,
              cl.name AS client_name, cl.branding AS client_branding
       FROM qr_codes q JOIN organizations o ON o.id = q.org_id
       LEFT JOIN campaigns c ON c.id = q.campaign_id LEFT JOIN clients cl ON cl.id = q.client_id
       WHERE q.short_code=$1 AND q.kind='dynamic'`,
      [code],
    ),
  );
}

async function lookFor(qr: any, code: string): Promise<Look> {
  const brand = await getSetting<BrandSettings>("brand");
  const { plan } = await system((db) => getOrgPlan(db, qr.org_id));
  const b = effectiveBranding(plan, { name: qr.org_name, branding: qr.org_branding }, qr.client_id ? { name: qr.client_name, branding: qr.client_branding } : null);
  const customised = plan.limits.customBranding || (qr.client_id && plan.limits.whiteLabel);
  return {
    name: customised ? b.name : brand.name, logoUrl: b.logoFileId ? `/r/${code}/logo` : null, primaryColor: b.primaryColor, accentColor: b.accentColor,
    poweredBy: b.poweredBy, platform: brand.name, reportUrl: `${config.APP_URL.replace(/\/$/, "")}/report?code=${encodeURIComponent(code)}`,
    // The code's own page design, else the workspace default.
    template: isPageTemplate(qr.page_template) ? qr.page_template : isPageTemplate(qr.org_page_template) ? qr.org_page_template : "classic",
  };
}

/** Why a code may not be opened right now, or null when it can. */
function unavailable(qr: any): [number, string, string] | null {
  const now = new Date();
  if (qr.blocked_at) return [410, "This QR code has been disabled", "The destination was blocked for violating our acceptable use policy."];
  if (qr.org_suspended) return [410, "This QR code is unavailable", "The account that owns this code is suspended."];
  if (qr.status !== "active") return [410, "This QR code is not active", "The owner has paused or archived it."];
  if (qr.expires_at && new Date(qr.expires_at) < now) return [410, "This QR code has expired", "The owner set an end date for this code."];
  if (qr.campaign_id && qr.stop_scans_after_end) {
    if (qr.campaign_ends && new Date(qr.campaign_ends) < now) return [410, "This campaign has ended", "Thanks for your interest. This promotion is over."];
    if (qr.campaign_starts && new Date(qr.campaign_starts) > now) return [410, "This campaign hasn't started yet", `Check back on ${new Date(qr.campaign_starts).toDateString()}.`];
    if (qr.campaign_status === "paused" || qr.campaign_status === "draft") return [410, "This campaign is paused", "Please check back later."];
  }
  return null;
}

async function sendStored(reply: FastifyReply, file: any, download: boolean) {
  const data = await storage.get(file.storage_key);
  const name = String(file.filename).replace(/[^\w.\- ]+/g, "_");
  return reply
    .type(file.mime)
    .header("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${name}"`)
    .header("X-Content-Type-Options", "nosniff")
    .header("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox")
    .header("Cache-Control", "public, max-age=300")
    .send(data);
}

// ---------- contact (vCard) digital business cards ----------

/**
 * The card's own photo, when it still exists in the owner's files and its bytes are still stored
 * (a photo whose bytes were lost shows initials instead of a broken image).
 */
async function cardPhoto(qr: any, photoFileId: string) {
  if (!photoFileId) return null;
  const f = await system((db) => one(db, `SELECT * FROM files WHERE id=$1 AND org_id=$2 AND kind IN ('image','logo')`, [photoFileId, qr.org_id]));
  return f && (await storage.exists(f.storage_key)) ? f : null;
}

async function contactCard(reply: FastifyReply, code: string, qr: any, look: Look) {
  const p = readCard(qr.payload);
  const photo = await cardPhoto(qr, p.photoFileId);
  const card = cardPage(p, {
    code, photoUrl: photo ? `/r/${code}/photo` : null, logoUrl: look.logoUrl, brandColor: look.primaryColor,
    shareUrl: `${config.SHORT_URL_BASE.replace(/\/$/, "")}/${code}`,
  });
  // The card shows the company logo itself, so the generic brand header is left out.
  return page(reply, 200, card.title, card.body, { ...look, logoUrl: null, name: look.platform, template: "classic" }, { css: card.css });
}

async function contactVcf(qr: any) {
  const p = readCard(qr.payload);
  const f = await cardPhoto(qr, p.photoFileId);
  const data = f && Number(f.size_bytes) <= 1024 * 1024 ? await storage.get(f.storage_key).catch(() => null) : null;
  const photo = f && data ? { mime: f.mime, data } : null;
  return cardVcf(p, photo);
}

// ---------- business pages ----------

/** An image of a business page (cover, logo, welcome screen) when the file is still the org's and its bytes still exist. */
async function businessImage(qr: any, slot: BusinessImageSlot) {
  const id = businessImageId(readBusiness(qr.payload), slot);
  return cardPhoto(qr, id);
}

async function businessCodePage(reply: FastifyReply, code: string, qr: any, look: Look) {
  const p = readBusiness(qr.payload);
  const images: Partial<Record<BusinessImageSlot, string>> = {};
  const files = await Promise.all(BUSINESS_IMAGE_SLOTS.map((slot) => cardPhoto(qr, businessImageId(p, slot))));
  BUSINESS_IMAGE_SLOTS.forEach((slot, i) => { if (files[i]) images[slot] = `/r/${code}/image/${slot}`; });
  const bp = businessPage(p, { code, images, brandColor: look.primaryColor, shareUrl: `${config.SHORT_URL_BASE.replace(/\/$/, "")}/${code}` });
  // The page carries its own logo and colours, so the generic brand header and page design are left out.
  return page(reply, 200, bp.title, bp.body, { ...look, logoUrl: null, name: look.platform, template: "classic" }, { css: bp.css });
}

/** Where a link-type code sends the scanner, or null when the code shows a page instead. */
export function redirectTarget(type: string, p: any): string | null {
  switch (type) {
    case "url": return typeof p?.url === "string" ? fixWhatsappUrl(p.url) : null;
    case "geo": return `https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`;
    case "email":
    case "phone":
    case "sms":
      return encodeContent(type, p).replace(/^SMSTO:([^:]*):(.*)$/s, (_m, n, b) => `sms:${n}${b ? `?body=${encodeURIComponent(b)}` : ""}`);
    default: return null;
  }
}

export async function publicRoutes(app: FastifyInstance) {
  app.get("/health", async () => {
    await pool.query("SELECT 1");
    return { status: "ok", time: new Date().toISOString() };
  });

  /** Dynamic QR redirect. Looked up on every scan so destination changes apply instantly. */
  app.get("/r/:code", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { code } = req.params as { code: string };
    const notFoundPage = async (text: string) => message(reply, 404, "QR code not found", text, defaultLook((await getSetting<BrandSettings>("brand")).name));
    if (!CODE_RE.test(code)) return notFoundPage("This code doesn't exist.");
    const qr = await loadForScan(code);
    if (!qr) return notFoundPage("This code doesn't exist or was deleted.");
    const blocked = unavailable(qr);
    if (blocked) {
      const look = await lookFor(qr, code);
      return message(reply, blocked[0], blocked[1], blocked[2], { ...look, reportUrl: qr.blocked_at ? null : look.reportUrl });
    }

    const download = (req.query as any)?.download === "1";
    if (download && (qr.type === "vcard" || qr.type === "event" || qr.type === "business")) {
      const body = qr.type === "event" ? `BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//QR Nexus//EN\n${encodeContent("event", qr.payload)}\nEND:VCALENDAR\n` : qr.type === "business" ? businessVcf(readBusiness(qr.payload)) : await contactVcf(qr);
      return reply
        .type(qr.type === "event" ? "text/calendar; charset=utf-8" : "text/vcard; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="${qr.type === "event" ? "event.ics" : "contact.vcf"}"`)
        .send(body);
    }
    // Record asynchronously so the redirect isn't delayed by analytics writes.
    recordScan(qr, scanMeta(req)).catch((e) => req.log.error({ err: e }, "failed to record scan"));
    reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer").header("X-Robots-Tag", "noindex");
    // Link-type codes go straight to their destination: one database lookup, no page, no branding queries.
    const target = redirectTarget(qr.type, qr.payload);
    if (target) return reply.redirect(target, 302);

    const look = await lookFor(qr, code);
    const p = qr.payload;
    switch (qr.type as QrType) {
      case "vcard":
        return contactCard(reply, code, qr, look);
      case "business":
        return businessCodePage(reply, code, qr, look);

      case "product":
        return productPage(reply, code, qr.product_id ?? p.productId, look);
      case "poll":
        return pollPage(req, reply, code, qr, look);
      case "pay":
        return payPage(reply, code, qr, look);
      case "menu":
        return menuPage(req, reply, code, qr, look);
      case "queue":
        return queuePage(req, reply, code, qr, look);
      case "inventory":
        return inventoryPage(req, reply, code, qr, look);
      case "ticket":
        return ticketPage(req, reply, code, qr, look);
      case "attendance":
        return attendancePage(req, reply, code, qr, look);
      case "verify":
        return verifyPage(req, reply, code, qr, look);
      case "loyalty":
        return loyaltyPage(req, reply, code, qr, look);
      case "review":
        return reviewPage(req, reply, code, qr, look);
      default:
        return landing(reply, code, qr.type, p, look);
    }
  });

  // Poll answers are posted as a plain HTML form (no JavaScript needed on the participant's phone).
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 64 * 1024 }, (_req, body, done) => {
    try { done(null, parseForm(String(body))); } catch (e) { done(e as Error, undefined); }
  });

  /** A participant submits a poll. Anonymous; protected by a signed form token, a device cookie, a honeypot and rate limits. */
  app.post("/r/:code/respond", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { code } = req.params as { code: string };
    const brand = await getSetting<BrandSettings>("brand");
    if (!CODE_RE.test(code)) return message(reply, 404, "QR code not found", "This code doesn't exist.", defaultLook(brand.name));
    const qr = await loadForScan(code);
    if (!qr || qr.type !== "poll") return message(reply, 404, "Poll not found", "This poll doesn't exist or was deleted.", defaultLook(brand.name));
    const look = await lookFor(qr, code);
    const blocked = unavailable(qr);
    if (blocked) return message(reply, blocked[0], blocked[1], blocked[2], { ...look, reportUrl: qr.blocked_at ? null : look.reportUrl });
    const poll = readPoll(qr);
    if (!poll) return message(reply, 404, "Poll not available", "This poll can't be shown right now.", look);
    const css = { css: POLL_CSS };
    if (!poll.acceptingResponses) return page(reply, 200, poll.title, thanksBody(poll, "This poll is closed", "The host stopped collecting answers before yours arrived.", await publicResults(qr, poll)), look, css);

    const fields = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, string[]>;
    const values = formAnswers(fields);
    const cookie = req.cookies?.[POLL_COOKIE];
    const token = verifyFormToken(code, fields.t?.[0]);
    const deviceId = cookie && DEVICE_ID_RE.test(cookie) ? cookie : token.ok ? token.deviceId : pollDevice(req, reply, code);
    if (!cookie || !DEVICE_ID_RE.test(cookie)) reply.setCookie(POLL_COOKIE, deviceId, pollCookieOpts(code));

    // Bots fill every field; people never see this one. Pretend it worked and store nothing.
    if (fields.website?.[0]) return page(reply, 200, poll.title, thanksBody(poll, "Thank you!", poll.thankYouMessage || "Your answers were recorded."), look, css);
    if (!token.ok) {
      const alert = token.reason === "too_fast" ? "That was quick! Check your answers and submit again." : "This form had expired. Your answers are still here, please submit again.";
      return pollForm(reply, code, poll, deviceId, look, { values, alert }, 400);
    }
    const { answers, errors } = checkPollAnswers(poll.questions, values);
    if (Object.keys(errors).length) return pollForm(reply, code, poll, deviceId, look, { values, errors, alert: errors._ ? undefined : "Some answers need attention." }, 400);

    const outcome = await submitPollResponse(qr, deviceId, req.ip, answers);
    switch (outcome) {
      case "ok":
        return page(reply, 200, poll.title, thanksBody(poll, "Thank you!", poll.thankYouMessage || "Your answers were recorded.", await publicResults(qr, poll)), look, css);
      case "duplicate":
        return page(reply, 409, poll.title, thanksBody(poll, "You've already answered", "Thanks for taking part. Each device can answer once.", await publicResults(qr, poll)), look, css);
      case "closed":
        return page(reply, 200, poll.title, thanksBody(poll, "This poll is closed", "The host stopped collecting answers before yours arrived."), look, css);
      case "limit":
        return message(reply, 503, "This poll can't take more answers", "The host's plan has reached its response limit for this month. Please let them know.", look);
      case "flood":
        return message(reply, 429, "Too many answers from your network", "Please wait a few minutes and try again.", look);
    }
  });

  /** Media on a published product page (images and documents), only through an active code that shows it. */
  app.get("/r/:code/media/:mediaId", async (req, reply) => {
    const { code, mediaId } = parse(z.object({ code: z.string().regex(CODE_RE), mediaId: z.uuid() }), req.params);
    const qr = await loadForScan(code);
    if (!qr || qr.type !== "product" || unavailable(qr)) throw notFound("File");
    const f = await system((db) => one(db,
      `SELECT f.* FROM product_media m JOIN products p ON p.id=m.product_id JOIN files f ON f.id=m.file_id WHERE m.id=$1 AND p.id=$2 AND p.status='published' AND p.org_id=$3`,
      [mediaId, qr.product_id ?? qr.payload.productId, qr.org_id]));
    if (!f) throw notFound("File");
    return sendStored(reply, f, (req.query as any)?.download === "1");
  });

  /** The document behind a document code. */
  app.get("/r/:code/file", async (req, reply) => {
    const { code } = parse(z.object({ code: z.string().regex(CODE_RE) }), req.params);
    const qr = await loadForScan(code);
    if (!qr || qr.type !== "document" || unavailable(qr)) throw notFound("File");
    const f = await system((db) => one(db, `SELECT * FROM files WHERE id=$1 AND org_id=$2 AND kind='document'`, [qr.payload.fileId, qr.org_id]));
    if (!f) throw notFound("File");
    return sendStored(reply, f, (req.query as any)?.download === "1");
  });

  /** Branding logo shown on the code's hosted pages. */
  app.get("/r/:code/logo", async (req, reply) => {
    const { code } = parse(z.object({ code: z.string().regex(CODE_RE) }), req.params);
    const qr = await loadForScan(code);
    if (!qr || unavailable(qr)) throw notFound("File");
    const { plan } = await system((db) => getOrgPlan(db, qr.org_id));
    const b = effectiveBranding(plan, { name: qr.org_name, branding: qr.org_branding }, qr.client_id ? { name: qr.client_name, branding: qr.client_branding } : null);
    if (!b.logoFileId) throw notFound("File");
    const f = await system((db) => one(db, `SELECT * FROM files WHERE id=$1 AND org_id=$2 AND kind IN ('logo','image')`, [b.logoFileId, qr.org_id]));
    if (!f) throw notFound("File");
    return sendStored(reply, f, false);
  });

  /** Photo on a contact code's business card page. */
  app.get("/r/:code/photo", async (req, reply) => {
    const { code } = parse(z.object({ code: z.string().regex(CODE_RE) }), req.params);
    const qr = await loadForScan(code);
    if (!qr || qr.type !== "vcard" || unavailable(qr)) throw notFound("File");
    const f = await cardPhoto(qr, readCard(qr.payload).photoFileId);
    if (!f) throw notFound("File");
    return sendStored(reply, f, false);
  });

  /** Cover, logo and welcome-screen images of a business page. */
  app.get("/r/:code/image/:slot", async (req, reply) => {
    const { code, slot } = parse(z.object({ code: z.string().regex(CODE_RE), slot: z.enum(BUSINESS_IMAGE_SLOTS) }), req.params);
    const qr = await loadForScan(code);
    if (!qr || qr.type !== "business" || unavailable(qr)) throw notFound("File");
    const f = await businessImage(qr, slot);
    if (!f) throw notFound("File");
    return sendStored(reply, f, false);
  });

  // ---------- public forms (no account needed) ----------

  /** Anyone who scanned a code can report it. Repeated reports auto-suspend the code for review. */
  app.post("/api/v1/public/abuse-reports", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req, reply) => {
    const b = parse(z.object({
      code: z.string().trim().max(300), category: z.enum(["phishing", "malware", "scam", "spam", "illegal", "copyright", "other"]),
      details: z.string().trim().max(2000).default(""), email: z.email().max(200).optional().or(z.literal("")),
    }), req.body);
    const short = b.code.match(/([0-9A-Za-z]{5,12})\/?$/)?.[1] ?? "";
    const reporter = crypto.createHmac("sha256", config.SCAN_HASH_SALT).update(`report|${req.ip}`).digest("hex").slice(0, 32);
    await system(async (db) => {
      const qr = CODE_RE.test(short) ? await one(db, `SELECT id, org_id, name, blocked_at FROM qr_codes WHERE short_code=$1`, [short]) : null;
      const dup = qr ? await one(db, `SELECT 1 FROM abuse_reports WHERE qr_id=$1 AND reporter_hash=$2 AND created_at > now() - interval '1 day'`, [qr.id, reporter]) : null;
      if (dup) return;
      await db.query(`INSERT INTO abuse_reports (qr_id, short_code, reporter_email, category, details, reporter_hash) VALUES ($1,$2,$3,$4,$5,$6)`,
        [qr?.id ?? null, short || b.code.slice(0, 60), b.email || null, b.category, b.details, reporter]);
      if (!qr || qr.blocked_at) return;
      const settings = await getSetting<{ autoSuspendReports: number }>("abuse", db);
      const open = await one(db, `SELECT count(DISTINCT reporter_hash)::int AS n FROM abuse_reports WHERE qr_id=$1 AND status IN ('open','reviewing')`, [qr.id]);
      if (settings.autoSuspendReports > 0 && open.n >= settings.autoSuspendReports) {
        await db.query(`UPDATE qr_codes SET blocked_at=now(), blocked_reason=$2 WHERE id=$1`, [qr.id, "Suspended automatically after multiple abuse reports, pending review"]);
        await audit(db, { orgId: qr.org_id, action: "qr.auto_suspended", targetType: "qr", targetId: qr.id, meta: { reports: open.n } });
        await notify(db, qr.org_id, { roles: ["owner", "admin"] }, { type: "qr.suspended", email: true, link: `/codes/${qr.id}`, title: "A QR code was suspended", body: `"${qr.name}" received several abuse reports and was suspended pending review. Contact support if this is a mistake.` });
      }
    });
    return reply.code(202).send({ ok: true });
  });

  /** "Contact Sales" form on the marketing site. */
  app.post("/api/v1/public/sales-leads", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req, reply) => {
    const b = parse(z.object({
      name: z.string().trim().min(1).max(120), email: z.email().max(200), company: z.string().trim().max(160).optional(), phone: z.string().trim().max(40).optional(),
      message: z.string().trim().max(3000).default(""), planInterest: z.string().trim().max(40).optional(),
    }), req.body);
    await system(async (db) => {
      await db.query(`INSERT INTO sales_leads (name, email, company, phone, message, plan_interest) VALUES ($1,$2,$3,$4,$5,$6)`, [b.name, b.email, b.company ?? null, b.phone ?? null, b.message, b.planInterest ?? null]);
      const brand = await getSetting<BrandSettings>("brand", db);
      const { queueEmail } = await import("../services/email.js");
      await queueEmail(db, brand.salesEmail, "sales_lead", `New sales enquiry from ${b.name}`, `${b.name} <${b.email}>${b.company ? ` at ${b.company}` : ""}${b.phone ? `, ${b.phone}` : ""} asked about ${b.planInterest ?? "QR Nexus"}:\n\n${b.message}`);
    });
    return reply.code(202).send({ ok: true });
  });

  /** Public site settings (brand, announcement banner, signup availability). */
  app.get("/api/v1/public/site", async () => {
    const [brand, announcement, signup] = await Promise.all([getSetting("brand"), getSetting("announcement"), getSetting("signup")]);
    return { brand, announcement, signup };
  });
}

/** Shared with the Pay code pages (routes/payPublic.ts). */
export { page, message, lookFor, loadForScan, unavailable, defaultLook, CODE_RE, type Look };
