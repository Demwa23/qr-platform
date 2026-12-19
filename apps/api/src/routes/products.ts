import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Product, ProductMedia } from "@qr/shared";
import { config } from "../config.js";
import { many, one, type Db } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { assertInScope, requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { audit } from "../services/audit.js";
import { assertCountLimit } from "../services/plans.js";
import { assertRefs, createQr, shortUrl } from "../services/qr.js";
import { fileUrl, readSingleFile, storeUpload } from "../services/uploads.js";

const httpUrl = z.url({ protocol: /^https?$/, message: "Use a full http(s):// link" }).max(2000);
const optText = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v ? v : null));
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #1d4ed8");

export const productBody = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(5000).default(""),
  productCode: optText(80), sku: optText(80), barcode: optText(64), brand: optText(120), category: optText(120), manufacturer: optText(160),
  specs: z.array(z.object({ label: z.string().trim().min(1).max(80), value: z.string().trim().min(1).max(300) })).max(50).default([]),
  price: z.number().min(0).max(1_000_000_000).nullable().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).default("KES"),
  websiteUrl: httpUrl.nullable().optional(), purchaseUrl: httpUrl.nullable().optional(),
  warranty: optText(1000),
  contact: z.object({
    phone: z.string().trim().max(40).optional(), email: z.email().max(200).optional().or(z.literal("")), whatsapp: z.string().trim().max(40).optional(),
    address: z.string().trim().max(300).optional(), website: httpUrl.optional().or(z.literal("")),
  }).default({}),
  theme: z.object({ primaryColor: color.optional(), showLogo: z.boolean().optional() }).default({}),
  status: z.enum(["draft", "published", "archived"]).default("published"),
  branchId: z.uuid().nullable().optional(), clientId: z.uuid().nullable().optional(), campaignId: z.uuid().nullable().optional(),
});

const MAX_IMAGES = 10;
const MAX_DOCS = 10;

function mapMedia(m: any): ProductMedia {
  return { id: m.id, fileId: m.file_id, kind: m.kind, label: m.label, url: fileUrl(m.file_id), filename: m.filename, mime: m.mime, sizeBytes: Number(m.size_bytes) };
}

export async function loadProduct(db: Db, orgId: string, id: string): Promise<Product> {
  const r = await one(db, `SELECT p.*, q.short_code, q.scan_count FROM products p LEFT JOIN qr_codes q ON q.id = p.qr_id WHERE p.id=$1 AND p.org_id=$2`, [id, orgId]);
  if (!r) throw notFound("Product");
  const media = await many(db, `SELECT m.*, f.filename, f.mime, f.size_bytes FROM product_media m JOIN files f ON f.id = m.file_id WHERE m.product_id=$1 ORDER BY m.sort_order, m.created_at`, [id]);
  return mapProduct(r, media);
}

export function mapProduct(r: any, media: any[] = []): Product {
  return {
    id: r.id, name: r.name, description: r.description, productCode: r.product_code, sku: r.sku, barcode: r.barcode, brand: r.brand, category: r.category,
    manufacturer: r.manufacturer, specs: r.specs ?? [], price: r.price == null ? null : Number(r.price), currency: r.currency, websiteUrl: r.website_url,
    purchaseUrl: r.purchase_url, warranty: r.warranty, contact: r.contact ?? {}, theme: r.theme ?? {}, status: r.status, branchId: r.branch_id, clientId: r.client_id,
    campaignId: r.campaign_id, qrId: r.qr_id, shortUrl: r.short_code ? shortUrl(r.short_code) : null, scans: r.scan_count == null ? undefined : Number(r.scan_count),
    viewCount: Number(r.view_count ?? 0), images: media.filter((m) => m.kind === "image").map(mapMedia), documents: media.filter((m) => m.kind === "document").map(mapMedia),
    createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
  };
}

const COLS: [keyof z.infer<typeof productBody>, string, (v: any) => unknown][] = [
  ["name", "name", (v) => v], ["description", "description", (v) => v], ["productCode", "product_code", (v) => v], ["sku", "sku", (v) => v],
  ["barcode", "barcode", (v) => v], ["brand", "brand", (v) => v], ["category", "category", (v) => v], ["manufacturer", "manufacturer", (v) => v],
  ["specs", "specs", (v) => JSON.stringify(v)], ["price", "price", (v) => v], ["currency", "currency", (v) => v], ["websiteUrl", "website_url", (v) => v],
  ["purchaseUrl", "purchase_url", (v) => v], ["warranty", "warranty", (v) => v], ["contact", "contact", (v) => JSON.stringify(v)], ["theme", "theme", (v) => JSON.stringify(v)],
  ["status", "status", (v) => v], ["branchId", "branch_id", (v) => v], ["clientId", "client_id", (v) => v], ["campaignId", "campaign_id", (v) => v],
];

export async function productRoutes(app: FastifyInstance) {
  app.get("/products", async (req) => {
    const ctx = await requireOrg(req, "qr:read", "products:read");
    const q = parse(z.object({
      search: z.string().max(100).optional(), status: z.enum(["draft", "published", "archived"]).optional(), category: z.string().max(120).optional(),
      branchId: z.uuid().optional(), clientId: z.uuid().optional(), campaignId: z.uuid().optional(),
      page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20),
    }), req.query);
    return ctx.tx(async (db) => {
      const where = ["p.org_id=$1"];
      const vals: unknown[] = [ctx.orgId];
      const add = (sql: string, v: unknown) => { vals.push(v); where.push(sql.replace("?", `$${vals.length}`)); };
      if (q.search) add(`(p.name ILIKE '%' || ? || '%' OR p.sku ILIKE '%' || $${vals.length + 1} || '%' OR p.barcode = $${vals.length + 1} OR p.product_code = $${vals.length + 1})`, q.search.replace(/[%_\\]/g, "\\$&"));
      if (q.status) add("p.status = ?", q.status); else where.push("p.status <> 'archived'");
      if (q.category) add("p.category = ?", q.category);
      if (q.branchId) add("p.branch_id = ?", q.branchId);
      if (q.clientId) add("p.client_id = ?", q.clientId);
      if (q.campaignId) add("p.campaign_id = ?", q.campaignId);
      const w = where.join(" AND ");
      const total = (await one(db, `SELECT count(*)::int AS n FROM products p WHERE ${w}`, vals)).n;
      const rows = await many(db, `SELECT p.*, q.short_code, q.scan_count FROM products p LEFT JOIN qr_codes q ON q.id=p.qr_id WHERE ${w} ORDER BY p.updated_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, vals);
      const ids = rows.map((r) => r.id);
      const media = ids.length ? await many(db, `SELECT m.*, f.filename, f.mime, f.size_bytes FROM product_media m JOIN files f ON f.id=m.file_id WHERE m.product_id = ANY($1) AND m.kind='image' ORDER BY m.sort_order, m.created_at`, [ids]) : [];
      return { items: rows.map((r) => mapProduct(r, media.filter((m) => m.product_id === r.id).slice(0, 1))), total, page: q.page, pageSize: q.pageSize };
    });
  });

  app.post("/products", async (req, reply) => {
    const ctx = await requireOrg(req, "products:write");
    const b = parse(productBody, req.body);
    assertInScope(ctx, b.branchId, b.clientId);
    const product = await ctx.tx(async (db) => {
      await assertCountLimit(db, ctx.orgId, "maxProducts", "Product pages");
      await assertRefs(db, ctx.orgId, b);
      const cols = COLS.filter(([k]) => b[k] !== undefined);
      const row = await one(
        db,
        `INSERT INTO products (org_id, created_by, ${cols.map((c) => c[1]).join(",")}) VALUES ($1,$2,${cols.map((_, i) => `$${i + 3}`).join(",")}) RETURNING id`,
        [ctx.orgId, ctx.userId, ...cols.map(([k, , f]) => f(b[k]))],
      ).catch((e) => { if (e.code === "23505") throw badRequest("Another product already uses that SKU"); throw e; });
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, actorApiKeyId: ctx.apiKeyId, action: "product.created", targetType: "product", targetId: row.id, ip: ctx.ip });
      return loadProduct(db, ctx.orgId, row.id);
    });
    return reply.code(201).send(product);
  });

  app.get("/products/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:read", "products:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx((db) => loadProduct(db, ctx.orgId, id));
  });

  app.patch("/products/:id", async (req) => {
    const ctx = await requireOrg(req, "products:write");
    const { id } = parse(idParam, req.params);
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const b = parse(productBody.partial(), req.body);
    if (b.branchId !== undefined || b.clientId !== undefined) assertInScope(ctx, b.branchId ?? ctx.scopeBranchIds?.[0], b.clientId ?? ctx.scopeClientIds?.[0]);
    return ctx.tx(async (db) => {
      const cur = await loadProduct(db, ctx.orgId, id);
      if (b.status && b.status !== "archived" && cur.status === "archived") await assertCountLimit(db, ctx.orgId, "maxProducts", "Product pages");
      await assertRefs(db, ctx.orgId, b);
      // Only keys the client actually sent (zod defaults would otherwise reset omitted fields).
      const cols = COLS.filter(([k]) => k in raw && b[k] !== undefined);
      if (cols.length) {
        await db.query(`UPDATE products SET ${cols.map(([, c], i) => `${c}=$${i + 3}`).join(", ")} WHERE id=$1 AND org_id=$2`, [id, ctx.orgId, ...cols.map(([k, , f]) => f(b[k]))])
          .catch((e) => { if (e.code === "23505") throw badRequest("Another product already uses that SKU"); throw e; });
        await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, actorApiKeyId: ctx.apiKeyId, action: "product.updated", targetType: "product", targetId: id, meta: { fields: cols.map((c) => c[0]) }, ip: ctx.ip });
      }
      return loadProduct(db, ctx.orgId, id);
    });
  });

  app.delete("/products/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:delete");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      const p = await loadProduct(db, ctx.orgId, id);
      // The product's QR code stays (so printed labels keep resolving) but shows "not available" once the product is gone.
      await db.query(`DELETE FROM products WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "product.deleted", targetType: "product", targetId: id, meta: { name: p.name }, ip: ctx.ip });
      return { ok: true };
    });
  });

  /** Upload an image or document (PDF) to a product. */
  app.post("/products/:id/media", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = await requireOrg(req, "products:write");
    const { id } = parse(idParam, req.params);
    const up = await readSingleFile(req, Math.max(config.UPLOAD_MAX_DOCUMENT_BYTES, config.UPLOAD_MAX_IMAGE_BYTES));
    const kind = up.fields.kind === "document" ? "document" : "image";
    const media = await ctx.tx(async (db) => {
      await loadProduct(db, ctx.orgId, id);
      const n = (await one(db, `SELECT count(*)::int AS n FROM product_media WHERE product_id=$1 AND kind=$2`, [id, kind])).n;
      if (n >= (kind === "image" ? MAX_IMAGES : MAX_DOCS)) throw badRequest(`A product can have up to ${kind === "image" ? MAX_IMAGES : MAX_DOCS} ${kind}s`);
      const f = await storeUpload(db, ctx.orgId, ctx.userId, kind, up.filename, up.data);
      const m = await one(
        db,
        `INSERT INTO product_media (org_id, product_id, file_id, kind, label, sort_order) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [ctx.orgId, id, f.id, kind, (up.fields.label || "").slice(0, 120) || null, n],
      );
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "product.media_added", targetType: "product", targetId: id, meta: { kind, sha256: f.sha256 }, ip: ctx.ip });
      return mapMedia({ ...m, filename: f.filename, mime: f.mime, size_bytes: f.size_bytes });
    });
    return reply.code(201).send(media);
  });

  app.post("/products/:id/media/order", async (req) => {
    const ctx = await requireOrg(req, "products:write");
    const { id } = parse(idParam, req.params);
    const { ids } = parse(z.object({ ids: z.array(z.uuid()).max(40) }), req.body);
    return ctx.tx(async (db) => {
      await loadProduct(db, ctx.orgId, id);
      for (const [i, mid] of ids.entries()) await db.query(`UPDATE product_media SET sort_order=$3 WHERE id=$1 AND product_id=$2`, [mid, id, i]);
      return loadProduct(db, ctx.orgId, id);
    });
  });

  app.delete("/products/:id/media/:mediaId", async (req) => {
    const ctx = await requireOrg(req, "products:write");
    const { id, mediaId } = parse(z.object({ id: z.uuid(), mediaId: z.uuid() }), req.params);
    return ctx.tx(async (db) => {
      const m = await one(db, `DELETE FROM product_media WHERE id=$1 AND product_id=$2 AND org_id=$3 RETURNING file_id`, [mediaId, id, ctx.orgId]);
      if (!m) throw notFound("Media");
      await db.query(`DELETE FROM files WHERE id=$1 AND org_id=$2`, [m.file_id, ctx.orgId]);
      return { ok: true };
    });
  });

  /** Create the product's dynamic QR code (opens the hosted product page). */
  app.post("/products/:id/qr", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(1).max(120).optional(), style: z.unknown().optional(), folderId: z.uuid().nullable().optional() }), req.body ?? {});
    const qr = await ctx.tx(async (db) => {
      const p = await loadProduct(db, ctx.orgId, id);
      if (p.qrId) throw badRequest("This product already has a QR code");
      return createQr(db, ctx.orgId, { userId: ctx.userId, apiKeyId: ctx.apiKeyId, ip: ctx.ip }, {
        name: b.name ?? p.name, type: "product", kind: "dynamic", payload: { productId: id }, style: b.style, folderId: b.folderId,
        campaignId: p.campaignId, branchId: p.branchId, clientId: p.clientId, category: p.category,
      });
    });
    return reply.code(201).send(qr);
  });

  /** Generic secure upload: QR documents (PDF) and branding logos. */
  app.post("/uploads", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const up = await readSingleFile(req, Math.max(config.UPLOAD_MAX_DOCUMENT_BYTES, config.UPLOAD_MAX_IMAGE_BYTES));
    const purpose = up.fields.purpose === "logo" ? "logo" : up.fields.purpose === "image" ? "image" : "document";
    const f = await ctx.tx((db) => storeUpload(db, ctx.orgId, ctx.userId, purpose, up.filename, up.data));
    return reply.code(201).send({ id: f.id, filename: f.filename, mime: f.mime, sizeBytes: Number(f.size_bytes), url: fileUrl(f.id), width: f.width, height: f.height });
  });
}
