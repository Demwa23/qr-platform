import { z } from "zod";
import { encodeContent, normalizeStyle, parsePayload, QR_TYPES, type QrCode, type QrType } from "@qr/shared";
import { config } from "../config.js";
import { one, many, type Db } from "../db.js";
import { badRequest, conflict, notFound, planLimit, forbidden } from "../errors.js";
import { randomShortCode } from "../security.js";
import { audit } from "./audit.js";
import { assertCanCreateQr, getOrgPlan } from "./plans.js";

export const shortUrl = (code: string) => `${config.SHORT_URL_BASE.replace(/\/$/, "")}/${code}`;

/** What is physically encoded in the image: the short URL for dynamic codes, the content itself for static ones. */
export function encodedFor(row: { kind: string; type: QrType; payload: any; short_code: string | null }): string {
  return row.kind === "dynamic" ? shortUrl(row.short_code!) : encodeContent(row.type, row.payload);
}

export function mapQr(r: any): QrCode {
  return {
    id: r.id,
    orgId: r.org_id,
    folderId: r.folder_id,
    name: r.name,
    type: r.type,
    kind: r.kind,
    shortCode: r.short_code,
    shortUrl: r.short_code ? shortUrl(r.short_code) : null,
    payload: r.payload,
    encodedContent: encodedFor(r),
    style: normalizeStyle(r.style),
    status: r.blocked_at ? "paused" : r.status,
    scanCount: r.scan_count,
    tags: r.tags ?? [],
    expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
    ...(r.blocked_at ? { blocked: true, blockedReason: r.blocked_reason } : {}),
  } as QrCode;
}

export const createQrSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.enum(QR_TYPES),
  kind: z.enum(["static", "dynamic"]),
  payload: z.record(z.string(), z.unknown()),
  style: z.unknown().optional(),
  folderId: z.uuid().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
});
export type CreateQrInput = z.infer<typeof createQrSchema>;

export const updateQrSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  style: z.unknown().optional(),
  status: z.enum(["active", "paused", "archived"]).optional(),
  folderId: z.uuid().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
});

/** Reject destinations on the platform blocklist (phishing/malware domains managed by platform admins). */
export async function assertDestinationAllowed(db: Db, type: QrType, payload: any): Promise<void> {
  const urls: string[] = [];
  if (type === "url") urls.push(payload.url);
  if (type === "vcard" && payload.website) urls.push(payload.website);
  for (const u of urls) {
    let host: string;
    try {
      host = new URL(u).hostname.toLowerCase();
    } catch {
      continue;
    }
    const parts = host.split(".");
    const candidates = parts.map((_, i) => parts.slice(i).join(".")).filter((d) => d.includes("."));
    const hit = await one(db, `SELECT domain FROM blocked_domains WHERE domain = ANY($1::citext[])`, [candidates]);
    if (hit) throw badRequest(`Destinations on ${hit.domain} are blocked on this platform`);
    // Never let a dynamic code redirect back into the redirector itself (redirect loops).
    if (u.startsWith(config.SHORT_URL_BASE)) throw badRequest("A QR code cannot point at another short link of this platform");
  }
}

async function validateStyle(db: Db, orgId: string, styleInput: unknown) {
  let style;
  try {
    style = normalizeStyle(styleInput);
  } catch (e: any) {
    throw badRequest("Invalid style", e?.issues ?? String(e));
  }
  if (style.logo) {
    const { plan } = await getOrgPlan(db, orgId);
    if (!plan.limits.customLogo) throw planLimit(`Logos are not included in the ${plan.name} plan. Upgrade to add a logo.`);
  }
  return style;
}

function validatePayload(type: QrType, payload: unknown) {
  try {
    return parsePayload(type, payload);
  } catch (e: any) {
    throw badRequest("Invalid content for this QR type", e?.issues ?? String(e));
  }
}

async function assertFolder(db: Db, orgId: string, folderId: string | null | undefined) {
  if (!folderId) return;
  const f = await one(db, `SELECT id FROM folders WHERE id=$1 AND org_id=$2`, [folderId, orgId]);
  if (!f) throw badRequest("Folder not found");
}

async function uniqueShortCode(db: Db): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const code = randomShortCode(i < 4 ? 7 : 9);
    const taken = await one(db, `SELECT 1 FROM qr_codes WHERE short_code=$1`, [code]);
    if (!taken) return code;
  }
  throw conflict("Could not allocate a short code, try again");
}

export async function createQr(
  db: Db,
  orgId: string,
  actor: { userId: string | null; apiKeyId?: string | null; ip?: string },
  input: CreateQrInput,
  opts: { skipLimitCheck?: boolean; bulkJobId?: string } = {},
): Promise<QrCode> {
  const payload = validatePayload(input.type, input.payload);
  const style = await validateStyle(db, orgId, input.style);
  await assertDestinationAllowed(db, input.type, payload);
  await assertFolder(db, orgId, input.folderId);
  if (!opts.skipLimitCheck) await assertCanCreateQr(db, orgId, input.kind);
  // Static codes must fit in a QR image; check now rather than at download time.
  if (input.kind === "static") {
    const { createMatrix, effectiveErrorCorrection } = await import("@qr/shared");
    try {
      createMatrix(encodeContent(input.type, payload), effectiveErrorCorrection(style));
    } catch (e: any) {
      throw badRequest(e.message);
    }
  }
  const shortCode = input.kind === "dynamic" ? await uniqueShortCode(db) : null;
  const row = await one(
    db,
    `INSERT INTO qr_codes (org_id, folder_id, name, type, kind, short_code, payload, style, tags, expires_at, created_by, bulk_job_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [orgId, input.folderId ?? null, input.name, input.type, input.kind, shortCode, JSON.stringify(payload), JSON.stringify(style), input.tags ?? [], input.expiresAt ?? null, actor.userId, opts.bulkJobId ?? null],
  );
  if (input.kind === "dynamic") {
    await db.query(`INSERT INTO qr_destination_history (qr_id, org_id, old_payload, new_payload, changed_by) VALUES ($1,$2,NULL,$3,$4)`, [row.id, orgId, JSON.stringify(payload), actor.userId]);
  }
  if (!opts.bulkJobId)
    await audit(db, { orgId, actorUserId: actor.userId, actorApiKeyId: actor.apiKeyId, action: "qr.created", targetType: "qr", targetId: row.id, meta: { kind: input.kind, type: input.type }, ip: actor.ip });
  return mapQr(row);
}

export async function getQrRow(db: Db, orgId: string, id: string) {
  const r = await one(db, `SELECT * FROM qr_codes WHERE id=$1 AND org_id=$2`, [id, orgId]);
  if (!r) throw notFound("QR code");
  return r;
}

export async function updateQr(db: Db, orgId: string, actor: { userId: string | null; apiKeyId?: string | null; ip?: string }, id: string, input: z.infer<typeof updateQrSchema>): Promise<QrCode> {
  const cur = await getQrRow(db, orgId, id);
  if (cur.blocked_at && input.status && input.status !== "archived") throw forbidden("This code was blocked by the platform and cannot be re-activated");
  const sets: string[] = [];
  const vals: unknown[] = [];
  const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col}=$${vals.length + 2}`); };
  let newPayload: any = null;
  if (input.name !== undefined) set("name", input.name);
  if (input.payload !== undefined) {
    newPayload = validatePayload(cur.type, input.payload);
    await assertDestinationAllowed(db, cur.type, newPayload);
    if (cur.kind === "static") {
      const { createMatrix, effectiveErrorCorrection } = await import("@qr/shared");
      try { createMatrix(encodeContent(cur.type, newPayload), effectiveErrorCorrection(normalizeStyle(input.style ?? cur.style))); } catch (e: any) { throw badRequest(e.message); }
    }
    set("payload", JSON.stringify(newPayload));
  }
  if (input.style !== undefined) set("style", JSON.stringify(await validateStyle(db, orgId, input.style)));
  if (input.status !== undefined) {
    if (input.status === "active" && cur.status === "archived") await assertCanCreateQr(db, orgId, cur.kind);
    set("status", input.status);
  }
  if (input.folderId !== undefined) { await assertFolder(db, orgId, input.folderId); set("folder_id", input.folderId); }
  if (input.tags !== undefined) set("tags", input.tags);
  if (input.expiresAt !== undefined) set("expires_at", input.expiresAt);
  if (!sets.length) return mapQr(cur);
  const row = await one(db, `UPDATE qr_codes SET ${sets.join(", ")} WHERE id=$1 AND org_id=$2 RETURNING *`, [id, orgId, ...vals]);
  const payloadChanged = newPayload && JSON.stringify(newPayload) !== JSON.stringify(cur.payload);
  if (payloadChanged && cur.kind === "dynamic") {
    await db.query(`INSERT INTO qr_destination_history (qr_id, org_id, old_payload, new_payload, changed_by) VALUES ($1,$2,$3,$4,$5)`, [id, orgId, JSON.stringify(cur.payload), JSON.stringify(newPayload), actor.userId]);
  }
  await audit(db, {
    orgId, actorUserId: actor.userId, actorApiKeyId: actor.apiKeyId, ip: actor.ip,
    action: payloadChanged && cur.kind === "dynamic" ? "qr.destination_changed" : "qr.updated",
    targetType: "qr", targetId: id, meta: { fields: Object.keys(input) },
  });
  return mapQr(row);
}

export async function deleteQr(db: Db, orgId: string, actor: { userId: string | null; apiKeyId?: string | null; ip?: string }, id: string) {
  const cur = await getQrRow(db, orgId, id);
  await db.query(`DELETE FROM qr_codes WHERE id=$1 AND org_id=$2`, [id, orgId]);
  await audit(db, { orgId, actorUserId: actor.userId, actorApiKeyId: actor.apiKeyId, ip: actor.ip, action: "qr.deleted", targetType: "qr", targetId: id, meta: { name: cur.name, kind: cur.kind } });
}

export const listQuerySchema = z.object({
  search: z.string().max(100).optional(),
  type: z.enum(QR_TYPES).optional(),
  kind: z.enum(["static", "dynamic"]).optional(),
  status: z.enum(["active", "paused", "archived"]).optional(),
  folderId: z.uuid().optional(),
  tag: z.string().max(40).optional(),
  sort: z.enum(["created_desc", "created_asc", "name_asc", "scans_desc", "updated_desc"]).default("created_desc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const SORTS = {
  created_desc: "created_at DESC",
  created_asc: "created_at ASC",
  name_asc: "lower(name) ASC",
  scans_desc: "scan_count DESC",
  updated_desc: "updated_at DESC",
} as const;

export async function listQr(db: Db, orgId: string, q: z.infer<typeof listQuerySchema>) {
  const where = ["org_id = $1"];
  const vals: unknown[] = [orgId];
  const add = (sql: string, v: unknown) => { vals.push(v); where.push(sql.replace("?", `$${vals.length}`)); };
  if (q.search) {
    vals.push(q.search.replace(/[%_\\]/g, "\\$&"), q.search);
    const a = `$${vals.length - 1}`, b = `$${vals.length}`;
    where.push(`(name ILIKE '%' || ${a} || '%' OR payload::text ILIKE '%' || ${a} || '%' OR short_code = ${b})`);
  }
  if (q.type) add("type = ?", q.type);
  if (q.kind) add("kind = ?", q.kind);
  if (q.status) add("status = ?", q.status);
  else where.push("status <> 'archived'");
  if (q.folderId) add("folder_id = ?", q.folderId);
  if (q.tag) add("? = ANY(tags)", q.tag);
  const w = where.join(" AND ");
  const total = (await one(db, `SELECT count(*)::int AS n FROM qr_codes WHERE ${w}`, vals))!.n;
  const rows = await many(db, `SELECT * FROM qr_codes WHERE ${w} ORDER BY ${SORTS[q.sort]}, id LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, vals);
  return { items: rows.map(mapQr), total, page: q.page, pageSize: q.pageSize };
}
