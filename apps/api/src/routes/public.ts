import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { encodeContent, type QrType } from "@qr/shared";
import { one, pool, system } from "../db.js";
import { recordScan } from "../services/analytics.js";

const esc = (s: unknown) => String(s ?? "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(reply: FastifyReply, status: number, title: string, body: string) {
  return reply
    .code(status)
    .type("text/html; charset=utf-8")
    .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
    .header("Cache-Control", "no-store")
    .header("X-Robots-Tag", "noindex")
    .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f6fb;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;color:#111827}
.card{background:#fff;border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,.08);padding:28px;max-width:420px;width:calc(100% - 32px)}
h1{font-size:1.35rem;margin:0 0 12px}p{line-height:1.5;color:#374151;word-break:break-word}dl{margin:0}dt{font-size:.8rem;color:#6b7280;margin-top:12px}dd{margin:2px 0 0;font-weight:600;word-break:break-all}
a.btn{display:block;text-align:center;background:#2563eb;color:#fff;text-decoration:none;padding:12px;border-radius:10px;margin-top:18px;font-weight:600}</style></head>
<body><main class="card">${body}</main></body></html>`);
}

function landing(reply: FastifyReply, code: string, type: QrType, p: any) {
  switch (type) {
    case "text":
      return page(reply, 200, "Message", `<h1>Message</h1><p>${esc(p.text).replace(/\n/g, "<br>")}</p>`);
    case "wifi":
      return page(reply, 200, `Wi-Fi: ${p.ssid}`, `<h1>Join Wi-Fi</h1><dl><dt>Network</dt><dd>${esc(p.ssid)}</dd>${p.encryption !== "nopass" ? `<dt>Password</dt><dd>${esc(p.password)}</dd>` : ""}<dt>Security</dt><dd>${esc(p.encryption)}</dd></dl>`);
    case "vcard": {
      const name = [p.firstName, p.lastName].filter(Boolean).join(" ") || p.organization;
      const rows = [["Organization", p.organization], ["Title", p.title], ["Phone", p.phone], ["Mobile", p.mobile], ["Email", p.email], ["Website", p.website], ["Address", p.address]]
        .filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
      return page(reply, 200, name, `<h1>${esc(name)}</h1><dl>${rows}</dl><a class="btn" href="${esc(code)}?download=1">Save contact</a>`);
    }
    case "event":
      return page(reply, 200, p.title, `<h1>${esc(p.title)}</h1><dl><dt>Starts</dt><dd>${esc(new Date(p.start).toUTCString())}</dd><dt>Ends</dt><dd>${esc(new Date(p.end).toUTCString())}</dd>${p.location ? `<dt>Location</dt><dd>${esc(p.location)}</dd>` : ""}</dl>${p.description ? `<p>${esc(p.description)}</p>` : ""}<a class="btn" href="${esc(code)}?download=1">Add to calendar</a>`);
    default:
      return page(reply, 200, "QR code", `<p>${esc(encodeContent(type, p))}</p>`);
  }
}

function scanMeta(req: FastifyRequest) {
  const h = req.headers;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  return {
    ip: req.ip,
    userAgent: first(h["user-agent"]),
    referer: first(h.referer),
    acceptLanguage: first(h["accept-language"]),
    headerCountry: first(h["cf-ipcountry"]) ?? first(h["x-vercel-ip-country"]) ?? first(h["cloudfront-viewer-country"]) ?? first(h["x-country-code"]),
    headerCity: first(h["cf-ipcity"]) ?? first(h["x-vercel-ip-city"]),
    headerRegion: first(h["cf-region"]) ?? first(h["x-vercel-ip-country-region"]),
  };
}

export async function publicRoutes(app: FastifyInstance) {
  app.get("/health", async () => {
    await pool.query("SELECT 1");
    return { status: "ok", time: new Date().toISOString() };
  });

  /** Dynamic QR redirect. Looked up on every scan so destination changes apply instantly. */
  app.get("/r/:code", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { code } = req.params as { code: string };
    if (!/^[0-9A-Za-z]{5,12}$/.test(code)) return page(reply, 404, "Not found", "<h1>QR code not found</h1><p>This code doesn't exist.</p>");
    const qr = await system((db) => one(db, `SELECT id, org_id, type, payload, status, expires_at, blocked_at FROM qr_codes WHERE short_code=$1 AND kind='dynamic'`, [code]));
    if (!qr) return page(reply, 404, "Not found", "<h1>QR code not found</h1><p>This code doesn't exist or was deleted.</p>");
    if (qr.blocked_at) return page(reply, 410, "Unavailable", "<h1>This QR code has been disabled</h1><p>The destination was blocked for violating our acceptable use policy.</p>");
    if (qr.status !== "active") return page(reply, 410, "Inactive", "<h1>This QR code is not active</h1><p>The owner has paused or archived it.</p>");
    if (qr.expires_at && new Date(qr.expires_at) < new Date()) return page(reply, 410, "Expired", "<h1>This QR code has expired</h1>");

    const download = (req.query as any)?.download === "1";
    if (download && (qr.type === "vcard" || qr.type === "event")) {
      const body = qr.type === "event" ? `BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//QR Platform//EN\n${encodeContent("event", qr.payload)}\nEND:VCALENDAR\n` : encodeContent("vcard", qr.payload);
      return reply
        .type(qr.type === "event" ? "text/calendar; charset=utf-8" : "text/vcard; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="${qr.type === "event" ? "event.ics" : "contact.vcf"}"`)
        .send(body);
    }
    // Record asynchronously so the redirect isn't delayed by analytics writes.
    recordScan(qr, scanMeta(req)).catch((e) => req.log.error({ err: e }, "failed to record scan"));
    reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer").header("X-Robots-Tag", "noindex");
    const p = qr.payload;
    switch (qr.type as QrType) {
      case "url": return reply.redirect(p.url, 302);
      case "geo": return reply.redirect(`https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`, 302);
      case "email":
      case "phone":
      case "sms": {
        const target = encodeContent(qr.type, p).replace(/^SMSTO:([^:]*):(.*)$/s, (_m, n, b) => `sms:${n}${b ? `?body=${encodeURIComponent(b)}` : ""}`);
        return reply.redirect(target, 302);
      }
      default:
        return landing(reply, code, qr.type, p);
    }
  });
}
