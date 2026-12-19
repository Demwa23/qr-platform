import crypto from "node:crypto";
import UAParser from "ua-parser-js";
import type { ScanSummary } from "@qr/shared";
import { config } from "../config.js";
import { one, many, system, type Db } from "../db.js";

// ---------- geo (optional MaxMind GeoLite2 City database; falls back to CDN headers) ----------
let geoReader: any = null;
let geoInit: Promise<void> | null = null;
async function initGeo() {
  if (!config.GEOIP_DB_PATH) return;
  try {
    const maxmind = await import("maxmind");
    geoReader = await maxmind.open(config.GEOIP_DB_PATH);
  } catch (e) {
    console.warn("GeoIP database could not be opened:", (e as Error).message);
  }
}

export interface ScanMeta {
  ip: string;
  userAgent?: string;
  referer?: string;
  acceptLanguage?: string;
  headerCountry?: string;
  headerCity?: string;
  headerRegion?: string;
}

async function geo(meta: ScanMeta): Promise<{ country: string | null; region: string | null; city: string | null }> {
  geoInit ??= initGeo();
  await geoInit;
  if (geoReader) {
    try {
      const g = geoReader.get(meta.ip);
      if (g) return { country: g.country?.iso_code ?? null, region: g.subdivisions?.[0]?.names?.en ?? null, city: g.city?.names?.en ?? null };
    } catch { /* ignore */ }
  }
  const c = meta.headerCountry && /^[A-Z]{2}$/i.test(meta.headerCountry) && meta.headerCountry !== "XX" ? meta.headerCountry.toUpperCase() : null;
  return { country: c, region: meta.headerRegion?.slice(0, 80) ?? null, city: meta.headerCity ? decodeURIComponent(meta.headerCity).slice(0, 80) : null };
}

/** Crawlers, link-preview fetchers and monitoring tools: counted separately, never in analytics or quotas. */
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|facebot|whatsapp|telegram|discord|slack|skype|linkedin|embedly|vkshare|pinterest|bingpreview|headless|lighthouse|pingdom|uptime|monitor|curl\/|wget\/|python-requests|python-urllib|go-http-client|okhttp|java\/|axios\/|node-fetch|httpclient|scrapy|semrush|ahrefs|mj12|dataprovider|petalbot|yandex|baidu/i;
export const isBot = (ua: string | undefined) => !ua || ua.length < 12 || BOT_RE.test(ua);

export function parseDevice(ua: string | undefined) {
  const p = new UAParser(ua ?? "").getResult();
  const t = p.device.type;
  return {
    device_type: isBot(ua) ? "bot" : t === "mobile" ? "mobile" : t === "tablet" ? "tablet" : ua ? "desktop" : "unknown",
    os: p.os.name ?? "Unknown",
    browser: p.browser.name ?? "Unknown",
  };
}

export interface ScanTarget { id: string; org_id: string; campaign_id?: string | null; branch_id?: string | null; client_id?: string | null; product_id?: string | null }

/**
 * Record a scan. Unique visitors are counted once per code per day using a salted HMAC of IP + user agent: the raw
 * IP address is never stored (Kenya Data Protection Act, data minimisation). Bots only increment a daily counter.
 */
export async function recordScan(qr: ScanTarget, meta: ScanMeta & { source?: string }): Promise<"bot" | "scan"> {
  const day = new Date().toISOString().slice(0, 10);
  if (isBot(meta.userAgent)) {
    await system((db) => db.query(`INSERT INTO scan_bot_hits (org_id, day, hits) VALUES ($1,$2,1) ON CONFLICT (org_id, day) DO UPDATE SET hits = scan_bot_hits.hits + 1`, [qr.org_id, day]));
    return "bot";
  }
  const visitor = crypto.createHmac("sha256", config.SCAN_HASH_SALT).update(`${meta.ip}|${meta.userAgent ?? ""}|${qr.id}|${day}`).digest("hex").slice(0, 32);
  const g = await geo(meta);
  const d = parseDevice(meta.userAgent);
  let refHost: string | null = null;
  if (meta.referer) { try { refHost = new URL(meta.referer).hostname.toLowerCase().slice(0, 120); } catch { /* ignore */ } }
  const lang = meta.acceptLanguage?.split(",")[0]?.trim().slice(0, 16) ?? null;
  const source = meta.source?.replace(/[^\w.-]/g, "").slice(0, 40) || (refHost ? "referral" : "qr");
  await system(async (db) => {
    const vals = [qr.id, qr.org_id, visitor, g.country, g.region, g.city, d.device_type, d.os, d.browser, refHost, lang, qr.campaign_id ?? null, qr.branch_id ?? null, qr.client_id ?? null, qr.product_id ?? null, refHost, source];
    const cols = `qr_id, org_id, visitor_hash, is_unique, country, region, city, device_type, os, browser, referer, language, campaign_id, branch_id, client_id, product_id, referrer_host, source`;
    const r = await db.query(
      `INSERT INTO scan_events (${cols}) VALUES ($1,$2,$3,true,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       ON CONFLICT (qr_id, visitor_hash) WHERE is_unique DO NOTHING RETURNING id`,
      vals,
    );
    const unique = !!r.rowCount;
    if (!unique) await db.query(`INSERT INTO scan_events (${cols}) VALUES ($1,$2,$3,false,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`, vals);
    await db.query(`UPDATE qr_codes SET scan_count = scan_count + 1, unique_scan_count = unique_scan_count + $2 WHERE id=$1`, [qr.id, unique ? 1 : 0]);
  });
  return "scan";
}

export interface Range { from: Date; to: Date }

export function parseRange(q: { from?: string; to?: string; days?: string | number }): Range {
  const to = q.to ? new Date(q.to) : new Date();
  const days = Math.min(Math.max(Number(q.days ?? 30) || 30, 1), 730);
  const from = q.from ? new Date(q.from) : new Date(to.getTime() - days * 86400_000);
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || from > to) return { from: new Date(Date.now() - 30 * 86400_000), to: new Date() };
  return { from, to };
}

/** Aggregate scans for an org (and optionally a single code). RLS also restricts rows to the org. */
const knownZones = new Map<string, boolean>();
/** Only time zones Postgres knows (an unknown one would make the query fail); falls back to UTC. */
async function validTimeZone(db: Db, tz: string): Promise<string> {
  if (tz === "UTC" || !/^[A-Za-z0-9_+\-]+(\/[A-Za-z0-9_+\-]+)*$/.test(tz) || tz.length > 64) return "UTC";
  let ok = knownZones.get(tz);
  if (ok === undefined) {
    ok = !!(await one(db, "SELECT 1 AS ok FROM pg_timezone_names WHERE name = $1", [tz]));
    if (knownZones.size < 1000) knownZones.set(tz, ok);
  }
  return ok ? tz : "UTC";
}

export interface SummaryFilter { qrId?: string; campaignId?: string; branchId?: string; clientId?: string; productId?: string }

/**
 * Aggregate scans for an org (optionally one code, campaign, branch, client or product). RLS also restricts rows to
 * the org and to a scoped member's branches/clients. `advanced` adds the breakdowns that Business plans include.
 */
export async function summary(db: Db, orgId: string, range: Range, filterIn?: string | SummaryFilter, tz = "UTC", opts: { advanced?: boolean } = { advanced: true }): Promise<ScanSummary> {
  const f: SummaryFilter = typeof filterIn === "string" ? { qrId: filterIn } : filterIn ?? {};
  const params: unknown[] = [orgId, range.from, range.to];
  let filter = "org_id = $1 AND scanned_at >= $2 AND scanned_at <= $3";
  for (const [k, col] of [["qrId", "qr_id"], ["campaignId", "campaign_id"], ["branchId", "branch_id"], ["clientId", "client_id"], ["productId", "product_id"]] as const) {
    if (f[k]) { params.push(f[k]); filter += ` AND ${col} = $${params.length}`; }
  }
  const safeTz = await validTimeZone(db, tz);
  const base = [...params];
  params.push(safeTz);
  const tzP = `$${params.length}`;
  const totals = await one(db, `SELECT count(*)::int AS total, count(*) FILTER (WHERE is_unique)::int AS uniq FROM scan_events WHERE ${filter}`, base);
  const series = await many(
    db,
    `WITH days AS (
       SELECT generate_series(date_trunc('day', $2::timestamptz AT TIME ZONE ${tzP}), date_trunc('day', $3::timestamptz AT TIME ZONE ${tzP}), interval '1 day') AS d)
     SELECT to_char(days.d, 'YYYY-MM-DD') AS date,
            count(s.id)::int AS scans, count(s.id) FILTER (WHERE s.is_unique)::int AS uniq
     FROM days LEFT JOIN scan_events s ON date_trunc('day', s.scanned_at AT TIME ZONE ${tzP}) = days.d AND ${filter.replace(/\b(org_id|scanned_at|qr_id|campaign_id|branch_id|client_id|product_id)\b/g, "s.$1")}
     GROUP BY days.d ORDER BY days.d`,
    params,
  );
  const breakdown = (col: string, limit = 10) =>
    many(db, `SELECT coalesce(${col}, 'Unknown') AS key, count(*)::int AS count FROM scan_events WHERE ${filter} GROUP BY 1 ORDER BY 2 DESC LIMIT ${limit}`, base);
  // Sequential: these share one transaction connection.
  const byDevice = await breakdown("device_type");
  const result: ScanSummary = {
    total: totals.total,
    unique: totals.uniq,
    series: series.map((s) => ({ date: s.date, scans: s.scans, unique: s.uniq })),
    byCountry: [], byDevice, byOs: [], byBrowser: [], byCity: [],
  };
  if (opts.advanced) {
    result.byCountry = await breakdown("country");
    result.byRegion = await breakdown("region");
    result.byCity = await breakdown("city");
    result.byOs = await breakdown("os");
    result.byBrowser = await breakdown("browser");
    result.byReferrer = await breakdown("coalesce(referrer_host, 'Direct scan')");
    const hours = await many(db, `SELECT extract(hour FROM scanned_at AT TIME ZONE ${tzP})::int AS h, count(*)::int AS n FROM scan_events WHERE ${filter} GROUP BY 1`, params);
    result.byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, scans: hours.find((x) => x.h === h)?.n ?? 0 }));
    const wd = await many(db, `SELECT extract(isodow FROM scanned_at AT TIME ZONE ${tzP})::int AS d, count(*)::int AS n FROM scan_events WHERE ${filter} GROUP BY 1`, params);
    result.byWeekday = Array.from({ length: 7 }, (_, i) => ({ day: i + 1, scans: wd.find((x) => x.d === i + 1)?.n ?? 0 }));
    if (!f.qrId) {
      const bots = await one(db, `SELECT coalesce(sum(hits),0)::int AS n FROM scan_bot_hits WHERE org_id=$1 AND day BETWEEN $2::date AND $3::date`, [orgId, range.from, range.to]);
      result.botHits = bots.n;
    }
  } else result.locked = true;
  if (!f.qrId) {
    result.topCodes = await many(
      db,
      `SELECT q.id, q.name, count(*)::int AS scans FROM scan_events s JOIN qr_codes q ON q.id = s.qr_id
       WHERE ${filter.replace(/\b(org_id|scanned_at|campaign_id|branch_id|client_id|product_id)\b/g, "s.$1")} GROUP BY q.id, q.name ORDER BY 3 DESC LIMIT 10`,
      base,
    );
  }
  return result;
}

/** Scans grouped by branch, campaign, product or client (for org-wide performance reports). */
export async function performance(db: Db, orgId: string, range: Range, by: "branch" | "campaign" | "product" | "client") {
  const t = { branch: ["branches", "branch_id"], campaign: ["campaigns", "campaign_id"], product: ["products", "product_id"], client: ["clients", "client_id"] }[by];
  return many(
    db,
    `SELECT x.id, x.name,
       (SELECT count(*)::int FROM qr_codes q WHERE q.${t[1]} = x.id AND q.status <> 'archived') AS codes,
       count(s.id)::int AS scans, count(s.id) FILTER (WHERE s.is_unique)::int AS unique
     FROM ${t[0]} x LEFT JOIN scan_events s ON s.${t[1]} = x.id AND s.scanned_at BETWEEN $2 AND $3
     WHERE x.org_id = $1 GROUP BY x.id, x.name ORDER BY 4 DESC, x.name LIMIT 200`,
    [orgId, range.from, range.to],
  );
}

/** Clamp a requested range to the plan's analytics history. */
export function clampRange(range: Range, retentionDays: number): Range {
  if (retentionDays < 0) return range;
  const min = new Date(Date.now() - retentionDays * 86400_000);
  return { from: range.from < min ? min : range.from, to: range.to };
}

const csvCell = (v: unknown) => {
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // neutralise spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

export async function scansCsv(db: Db, orgId: string, range: Range, qrId?: string): Promise<string> {
  const params: unknown[] = [orgId, range.from, range.to];
  let filter = "s.org_id = $1 AND s.scanned_at >= $2 AND s.scanned_at <= $3";
  if (qrId) { params.push(qrId); filter += " AND s.qr_id = $4"; }
  const rows = await many(
    db,
    `SELECT s.scanned_at, q.name, q.short_code, s.is_unique, s.country, s.region, s.city, s.device_type, s.os, s.browser, s.referer, s.language
     FROM scan_events s JOIN qr_codes q ON q.id = s.qr_id WHERE ${filter} ORDER BY s.scanned_at DESC LIMIT 100000`,
    params,
  );
  return toCsv(
    ["scanned_at", "qr_name", "short_code", "unique", "country", "region", "city", "device", "os", "browser", "referer", "language"],
    rows.map((r) => [r.scanned_at, r.name, r.short_code, r.is_unique, r.country, r.region, r.city, r.device_type, r.os, r.browser, r.referer, r.language]),
  );
}
