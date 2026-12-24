import { z } from "zod";
import { businessPayload, DYNAMIC_ONLY_TYPES, encodeContent, normalizeStyle, parsePayload, PAGE_TEMPLATE_IDS, QR_TYPES, vcardPayload, type QrCode, type QrType } from "@qr/shared";
import { config } from "../config.js";
import { one, many, type Db } from "../db.js";
import { badRequest, conflict, notFound, planLimit, forbidden } from "../errors.js";
import { randomShortCode } from "../security.js";
import { audit } from "./audit.js";
import { assertCanCreateQr, assertFeature, getOrgPlan } from "./plans.js";
import { assertPollFitsPlan } from "./polls.js";
import { assertSolutionPayload, SOLUTION_TYPES } from "./solutions.js";
import { assertPayAccount } from "./shopPayments.js";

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
    uniqueScanCount: Number(r.unique_scan_count ?? 0),
    campaignId: r.campaign_id ?? null,
    branchId: r.branch_id ?? null,
    clientId: r.client_id ?? null,
    productId: r.product_id ?? null,
    category: r.category ?? null,
    pageTemplate: r.page_template ?? null,
    createdBy: r.created_by ?? null,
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
  campaignId: z.uuid().nullable().optional(),
  branchId: z.uuid().nullable().optional(),
  clientId: z.uuid().nullable().optional(),
  category: z.string().trim().max(60).nullable().optional(),
  pageTemplate: z.enum(PAGE_TEMPLATE_IDS).nullable().optional(),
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
  campaignId: z.uuid().nullable().optional(),
  branchId: z.uuid().nullable().optional(),
  clientId: z.uuid().nullable().optional(),
  category: z.string().trim().max(60).nullable().optional(),
  pageTemplate: z.enum(PAGE_TEMPLATE_IDS).nullable().optional(),
});

/** Reject destinations on the platform blocklist (phishing/malware domains managed by platform admins). */
export async function assertDestinationAllowed(db: Db, type: QrType, payload: any): Promise<void> {
  const urls: string[] = [];
  if (type === "url") urls.push(payload.url);
  if (type === "vcard" && payload.website) urls.push(payload.website);
  if (type === "social") for (const l of payload.links ?? []) urls.push(l.url);
  if (type === "business") {
    urls.push(payload.button?.url, payload.contact?.website, payload.location?.url);
    for (const l of payload.socials ?? []) urls.push(l.url);
  }
  for (let i = urls.length - 1; i >= 0; i--) if (!urls[i]) urls.splice(i, 1);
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
  await assertFeature(db, orgId, "folders", "Folders");
  const f = await one(db, `SELECT id FROM folders WHERE id=$1 AND org_id=$2`, [folderId, orgId]);
  if (!f) throw badRequest("Folder not found");
}

/** Campaign / branch / client references must belong to the org (RLS also hides ones outside a member's scope). */
export async function assertRefs(db: Db, orgId: string, r: { campaignId?: string | null; branchId?: string | null; clientId?: string | null }) {
  if (r.campaignId) {
    await assertFeature(db, orgId, "campaigns", "Campaigns");
    if (!(await one(db, `SELECT 1 FROM campaigns WHERE id=$1 AND org_id=$2`, [r.campaignId, orgId]))) throw badRequest("Campaign not found");
  }
  if (r.branchId && !(await one(db, `SELECT 1 FROM branches WHERE id=$1 AND org_id=$2`, [r.branchId, orgId]))) throw badRequest("Branch not found");
  if (r.clientId && !(await one(db, `SELECT 1 FROM clients WHERE id=$1 AND org_id=$2`, [r.clientId, orgId]))) throw badRequest("Client not found");
}

/** Product and document codes point at records of the same org. Returns the product id to link. */
async function assertContentRefs(db: Db, orgId: string, type: QrType, payload: any): Promise<string | null> {
  if (type === "product") {
    const p = await one(db, `SELECT id FROM products WHERE id=$1 AND org_id=$2 AND status <> 'archived'`, [payload.productId, orgId]);
    if (!p) throw badRequest("Product not found");
    return p.id;
  }
  if (type === "document") {
    const f = await one(db, `SELECT id FROM files WHERE id=$1 AND org_id=$2 AND kind='document'`, [payload.fileId, orgId]);
    if (!f) throw badRequest("Upload the document first");
  }
  if (type === "vcard" && payload.photoFileId) {
    const f = await one(db, `SELECT id FROM files WHERE id=$1 AND org_id=$2 AND kind IN ('image','logo')`, [payload.photoFileId, orgId]);
    if (!f) throw badRequest("Upload the photo first");
  }
  if (type === "business") {
    for (const [key, what] of [["coverFileId", "cover image"], ["logoFileId", "logo"], ["welcomeFileId", "welcome screen image"]] as const) {
      if (!payload[key]) continue;
      const f = await one(db, `SELECT id FROM files WHERE id=$1 AND org_id=$2 AND kind IN ('image','logo')`, [payload[key], orgId]);
      if (!f) throw badRequest(`Upload the ${what} first`);
    }
  }
  return null;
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
  if (input.kind === "static" && DYNAMIC_ONLY_TYPES.includes(input.type)) throw badRequest("This type opens a hosted page, so it must be a dynamic QR code");
  const payload = validatePayload(input.type, input.payload);
  const style = await validateStyle(db, orgId, input.style);
  await assertDestinationAllowed(db, input.type, payload);
  await assertFolder(db, orgId, input.folderId);
  await assertRefs(db, orgId, input);
  const productId = await assertContentRefs(db, orgId, input.type, payload);
  if (input.type === "poll") await assertPollFitsPlan(db, orgId, payload);
  if (input.type === "pay") await assertPayAccount(db, orgId, payload);
  if (SOLUTION_TYPES.includes(input.type)) await assertSolutionPayload(db, orgId, input.type, payload);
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
    `INSERT INTO qr_codes (org_id, folder_id, name, type, kind, short_code, payload, style, tags, expires_at, created_by, bulk_job_id, campaign_id, branch_id, client_id, product_id, category, page_template)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [orgId, input.folderId ?? null, input.name, input.type, input.kind, shortCode, JSON.stringify(payload), JSON.stringify(style), input.tags ?? [], input.expiresAt ?? null, actor.userId, opts.bulkJobId ?? null,
     input.campaignId ?? null, input.branchId ?? null, input.clientId ?? null, productId, input.category || null, input.pageTemplate ?? null],
  );
  if (productId) await db.query(`UPDATE products SET qr_id=$2 WHERE id=$1 AND qr_id IS NULL`, [productId, row.id]);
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

/** The part of a payload that counts as its destination. A business card's design (template, colour, photo) is not. */
function destinationOf(type: QrType, payload: any) {
  // A business page's wording, hours, images and colours are page content every plan can edit; its links are its destinations.
  if (type === "business" && payload) {
    const p = businessPayload.safeParse(payload);
    const d: any = p.success ? p.data : payload;
    return { button: d.button?.url ?? "", website: d.contact?.website ?? "", map: d.location?.url ?? "", socials: (d.socials ?? []).map((s: any) => s.url) };
  }
  if (type !== "vcard" || !payload) return payload;
  // Codes saved before card designs existed lack the newer fields; fill defaults so they compare equal.
  const parsed = vcardPayload.safeParse(payload);
  const { template: _t, color: _c, photoFileId: _p, ...rest } = parsed.success ? parsed.data : payload;
  return rest;
}

export async function updateQr(db: Db, orgId: string, actor: { userId: string | null; apiKeyId?: string | null; ip?: string }, id: string, input: z.infer<typeof updateQrSchema>): Promise<QrCode> {
  const cur = await getQrRow(db, orgId, id);
  if (cur.blocked_at && input.status && input.status !== "archived") throw forbidden("This code was blocked by the platform and cannot be re-activated");
  const sets: string[] = [];
  const vals: unknown[] = [];
  const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col}=$${vals.length + 2}`); };
  let newPayload: any = null;
  if (input.name !== undefined) set("name", input.name);
  if (input.pageTemplate !== undefined) set("page_template", input.pageTemplate);
  if (input.payload !== undefined) {
    newPayload = validatePayload(cur.type, input.payload);
    // A poll's questions are its content, not a destination: every plan can edit them (within its poll limits).
    if (cur.type === "poll") await assertPollFitsPlan(db, orgId, newPayload);
    else if (SOLUTION_TYPES.includes(cur.type)) await assertSolutionPayload(db, orgId, cur.type, newPayload);
    else if (cur.type === "pay") {
      // A Pay code's amount and wording are shop settings every plan can change; the receiving account is its destination.
      await assertPayAccount(db, orgId, newPayload);
      if (newPayload.accountId !== cur.payload?.accountId) await assertFeature(db, orgId, "editableDestinations", "Moving a Pay code to another M-Pesa account");
    } else if (cur.kind === "dynamic" && JSON.stringify(destinationOf(cur.type, newPayload)) !== JSON.stringify(destinationOf(cur.type, cur.payload))) await assertFeature(db, orgId, "editableDestinations", "Editing the destination of a dynamic QR code");
    await assertDestinationAllowed(db, cur.type, newPayload);
    const pid = await assertContentRefs(db, orgId, cur.type, newPayload);
    if (pid) set("product_id", pid);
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
  await assertRefs(db, orgId, input);
  if (input.campaignId !== undefined) set("campaign_id", input.campaignId);
  if (input.branchId !== undefined) set("branch_id", input.branchId);
  if (input.clientId !== undefined) set("client_id", input.clientId);
  if (input.category !== undefined) set("category", input.category || null);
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
  campaignId: z.uuid().optional(),
  branchId: z.uuid().optional(),
  clientId: z.uuid().optional(),
  productId: z.uuid().optional(),
  category: z.string().max(60).optional(),
  expiry: z.enum(["expired", "expiring", "none"]).optional(),
  blocked: z.enum(["1", "true"]).optional(),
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
  if (q.campaignId) add("campaign_id = ?", q.campaignId);
  if (q.branchId) add("branch_id = ?", q.branchId);
  if (q.clientId) add("client_id = ?", q.clientId);
  if (q.productId) add("product_id = ?", q.productId);
  if (q.category) add("category = ?", q.category);
  if (q.expiry === "expired") where.push("expires_at IS NOT NULL AND expires_at < now()");
  if (q.expiry === "expiring") where.push("expires_at >= now() AND expires_at < now() + interval '14 days'");
  if (q.expiry === "none") where.push("expires_at IS NULL");
  if (q.blocked) where.push("blocked_at IS NOT NULL");
  const w = where.join(" AND ");
  const total = (await one(db, `SELECT count(*)::int AS n FROM qr_codes WHERE ${w}`, vals))!.n;
  const rows = await many(db, `SELECT * FROM qr_codes WHERE ${w} ORDER BY ${SORTS[q.sort]}, id LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, vals);
  return { items: rows.map(mapQr), total, page: q.page, pageSize: q.pageSize };
}
