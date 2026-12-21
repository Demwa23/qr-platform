import archiver from "archiver";
import PDFDocument from "pdfkit";
import {
  barcodeLayout, checkBarcode, customLayoutInput, DEFAULT_BAR_HEIGHT, guessSymbology, LABEL_LAYOUTS, labelPadding, renderBarcodeSvg, resolveCustomLayout, scanCandidates, SYMBOLOGIES, SYMBOLOGY_INFO,
  type Barcode, type BarcodeImportResult, type BarcodeLookup, type BarcodeSummary, type CustomLayoutInput, type LabelLayout, type LinkableItem, type SavedLabelLayout, type Symbology,
} from "@qr/shared";
import { many, one, type Db } from "../db.js";
import { badRequest, conflict, notFound } from "../errors.js";
import type { OrgCtx } from "../lib/context.js";
import { allPages, toCsv } from "./csv.js";
import { pdfToBuffer, svgToPng } from "./export.js";
import { getOrgPlan, unlimited } from "./plans.js";
import { assertCount } from "./toolkit.js";
import { planLimit } from "../errors.js";

const iso = (d: unknown) => new Date(d as string).toISOString();

const SELECT = `SELECT b.*, i.name AS item_name, i.qr_id AS item_qr_id, q.name AS item_qr_name, i.kind AS item_kind, i.quantity AS item_quantity,
    i.unit AS item_unit, i.sku AS item_sku, i.tag AS item_tag
  FROM barcodes b LEFT JOIN inventory_items i ON i.id = b.item_id AND i.active LEFT JOIN qr_codes q ON q.id = i.qr_id`;

export function mapBarcode(r: any): Barcode {
  return {
    id: r.id, symbology: r.symbology, value: r.value, name: r.name, extra: r.extra, batch: r.batch, itemId: r.item_id,
    item: r.item_name && r.item_qr_name
      ? { id: r.item_id, name: r.item_name, qrId: r.item_qr_id, qrName: r.item_qr_name, kind: r.item_kind, quantity: r.item_quantity, unit: r.item_unit, sku: r.item_sku, tag: r.item_tag }
      : null,
    createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
  };
}

export interface BarcodeQuery { search?: string; symbology?: Symbology; batch?: string; linked?: boolean; itemId?: string; page?: number; pageSize?: number }

function where(orgId: string, q: BarcodeQuery) {
  const w = ["b.org_id=$1"];
  const vals: unknown[] = [orgId];
  if (q.symbology) { vals.push(q.symbology); w.push(`b.symbology=$${vals.length}`); }
  if (q.batch) { vals.push(q.batch); w.push(`b.batch=$${vals.length}`); }
  if (q.itemId) { vals.push(q.itemId); w.push(`b.item_id=$${vals.length}`); }
  if (q.linked === true) w.push("b.item_id IS NOT NULL");
  if (q.linked === false) w.push("b.item_id IS NULL");
  if (q.search?.trim()) {
    vals.push(`%${q.search.trim()}%`);
    const n = vals.length;
    w.push(`(b.value ILIKE $${n} OR b.name ILIKE $${n} OR b.extra ILIKE $${n} OR b.batch ILIKE $${n})`);
  }
  return { sql: w.join(" AND "), vals };
}

export async function listBarcodes(db: Db, orgId: string, q: BarcodeQuery) {
  const { sql, vals } = where(orgId, q);
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 500);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM barcodes b WHERE ${sql}`, vals))!.n;
  const rows = await many(db, `${SELECT} WHERE ${sql} ORDER BY b.created_at DESC, b.value LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  return { items: rows.map(mapBarcode), total, page, pageSize };
}

/** Ids of every barcode matching a filter (for "print all" / "download all"). */
export async function barcodeIds(db: Db, orgId: string, q: BarcodeQuery, max = 5000): Promise<string[]> {
  const { sql, vals } = where(orgId, q);
  return (await many(db, `SELECT b.id FROM barcodes b WHERE ${sql} ORDER BY b.created_at DESC, b.value LIMIT ${max}`, vals)).map((r) => r.id);
}

export async function getBarcode(db: Db, orgId: string, id: string): Promise<Barcode> {
  const r = await one(db, `${SELECT} WHERE b.org_id=$1 AND b.id=$2`, [orgId, id]);
  if (!r) throw notFound("Barcode");
  return mapBarcode(r);
}

/** Barcodes in the order asked for (labels print in this order). */
export async function barcodesByIds(db: Db, orgId: string, ids: string[]): Promise<Barcode[]> {
  const rows = await many(db, `${SELECT} WHERE b.org_id=$1 AND b.id = ANY($2::uuid[])`, [orgId, ids]);
  const byId = new Map(rows.map((r) => [r.id, mapBarcode(r)]));
  return ids.map((id) => byId.get(id)).filter((b): b is Barcode => !!b);
}

export async function barcodeSummary(db: Db, orgId: string): Promise<BarcodeSummary> {
  const r = (await one(db, `SELECT count(*)::int AS total, count(*) FILTER (WHERE item_id IS NOT NULL)::int AS linked FROM barcodes WHERE org_id=$1`, [orgId]))!;
  const by = await many(db, `SELECT symbology, count(*)::int AS n FROM barcodes WHERE org_id=$1 GROUP BY 1`, [orgId]);
  const { plan } = await getOrgPlan(db, orgId);
  return { total: r.total, linked: r.linked, bySymbology: Object.fromEntries(by.map((x) => [x.symbology, x.n])), limit: plan.limits.barcodes, bulkRows: plan.limits.barcodeBulkRows };
}

async function countAll(db: Db, orgId: string) {
  // Counted without RLS scoping limits would be ideal, but members only add within their scope; the plan counts the workspace.
  return (await one(db, `SELECT count(*)::int AS n FROM barcodes WHERE org_id=$1`, [orgId]))!.n;
}

async function linkableItem(db: Db, itemId: string) {
  const it = await one(db, `SELECT i.id, q.branch_id, q.client_id FROM inventory_items i JOIN qr_codes q ON q.id=i.qr_id WHERE i.id=$1 AND i.active`, [itemId]);
  if (!it) throw badRequest("That stock item wasn't found. It may have been removed.");
  return it;
}

/** Branch / client a new barcode belongs to: the linked item's register, else the member's own scope. */
function scopeFor(ctx: OrgCtx, item?: { branch_id: string | null; client_id: string | null } | null) {
  return { branch: item?.branch_id ?? ctx.scopeBranchIds?.[0] ?? null, client: item?.client_id ?? ctx.scopeClientIds?.[0] ?? null };
}

export async function createBarcode(db: Db, ctx: OrgCtx, input: { symbology: Symbology; value: string; name?: string; extra?: string; itemId?: string | null; batch?: string }): Promise<Barcode> {
  const c = checkBarcode(input.symbology, input.value);
  if (!c.ok) throw badRequest(c.error);
  await assertCount(db, ctx.orgId, "barcodes", await countAll(db, ctx.orgId), 1, "Saved barcodes");
  const item = input.itemId ? await linkableItem(db, input.itemId) : null;
  const sc = scopeFor(ctx, item);
  const r = await one(db,
    `INSERT INTO barcodes (org_id, symbology, value, name, extra, batch, item_id, branch_id, client_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (org_id, symbology, value) DO NOTHING RETURNING id`,
    [ctx.orgId, input.symbology, c.value, input.name || null, input.extra || null, input.batch || null, item?.id ?? null, sc.branch, sc.client, ctx.userId]);
  if (!r) throw conflict(`${SYMBOLOGY_INFO[input.symbology].name} ${c.value} is already saved in this workspace`);
  return getBarcode(db, ctx.orgId, r.id);
}

export async function updateBarcode(db: Db, orgId: string, id: string, b: { name?: string; extra?: string; batch?: string; itemId?: string | null }): Promise<Barcode> {
  await getBarcode(db, orgId, id);
  if (b.itemId) await linkableItem(db, b.itemId);
  await db.query(
    `UPDATE barcodes SET name=CASE WHEN $3::text IS NULL THEN name ELSE nullif($3,'') END, extra=CASE WHEN $4::text IS NULL THEN extra ELSE nullif($4,'') END,
       batch=CASE WHEN $5::text IS NULL THEN batch ELSE nullif($5,'') END, item_id=CASE WHEN $6 THEN $7::uuid ELSE item_id END
     WHERE id=$1 AND org_id=$2`,
    [id, orgId, b.name ?? null, b.extra ?? null, b.batch ?? null, b.itemId !== undefined, b.itemId ?? null]);
  return getBarcode(db, orgId, id);
}

export async function deleteBarcodes(db: Db, orgId: string, ids: string[]): Promise<number> {
  const r = await db.query(`DELETE FROM barcodes WHERE org_id=$1 AND id = ANY($2::uuid[])`, [orgId, ids]);
  return r.rowCount ?? 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Bulk: spreadsheet rows and numbered sequences

export async function assertBulk(db: Db, orgId: string, rows: number) {
  const { plan } = await getOrgPlan(db, orgId);
  const max = plan.limits.barcodeBulkRows;
  if (max === 0) throw planLimit(`Bulk barcodes from Excel or CSV are not included in your ${plan.name} plan. Upgrade your plan to unlock them.`, { feature: "barcodeBulkRows", planId: plan.id });
  if (!unlimited(max) && rows > max) throw planLimit(`Your ${plan.name} plan allows ${max.toLocaleString("en-KE")} barcodes per import. Split the file or upgrade.`, { feature: "barcodeBulkRows", planId: plan.id });
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const COLS = {
  value: ["barcode", "barcodenumber", "barcodevalue", "code", "value", "number", "ean", "ean13", "gtin", "upc", "upca", "itf14", "data"],
  name: ["name", "product", "productname", "description", "item", "itemname", "title", "document", "label"],
  extra: ["price", "extra", "text", "subtitle", "note", "notes", "line2", "caption"],
  type: ["type", "symbology", "format", "barcodetype"],
  sku: ["sku", "itemsku", "stocksku", "stockitem", "itemcode", "itemtag", "tag"],
  batch: ["batch", "group", "set"],
};
function column(headers: string[], want: keyof typeof COLS): string | null {
  for (const alias of COLS[want]) { const h = headers.find((x) => squash(x) === alias); if (h) return h; }
  return null;
}
export function parseSymbology(raw: string | undefined): Symbology | null {
  if (!raw) return null;
  const s = squash(raw);
  if (s === "upc") return "upca";
  if (s === "itf") return "itf14";
  if (s === "code128" || s === "c128" || s === "gs1128") return "code128";
  if (s === "code39" || s === "c39") return "code39";
  return (SYMBOLOGIES as readonly string[]).includes(s) ? (s as Symbology) : null;
}

/**
 * Validate (and unless `dryRun`, save) barcodes from spreadsheet rows. Rows with errors are skipped and reported;
 * values already saved in the workspace are counted as duplicates.
 */
export async function importBarcodes(db: Db, ctx: OrgCtx, rows: Record<string, string>[], o: { symbology?: Symbology | "auto"; dryRun: boolean; batch?: string }): Promise<BarcodeImportResult> {
  if (!rows.length) throw badRequest("The file has no rows");
  await assertBulk(db, ctx.orgId, rows.length);
  const headers = [...new Set(rows.slice(0, 500).flatMap((r) => Object.keys(r)))];
  let vCol = column(headers, "value");
  const skuCol = column(headers, "sku");
  if (!vCol && skuCol) vCol = skuCol;
  if (!vCol) throw badRequest(`Add a column called "Barcode" (or Code, Value, EAN, GTIN or SKU). Found: ${headers.join(", ") || "no headings"}`);
  const nameCol = column(headers, "name"), extraCol = column(headers, "extra"), typeCol = column(headers, "type"), batchCol = column(headers, "batch");

  // Stock items by SKU and label tag, to link rows to.
  const items = skuCol ? await many(db, `SELECT i.id, i.name, lower(i.sku) AS sku, i.tag, q.branch_id, q.client_id FROM inventory_items i JOIN qr_codes q ON q.id=i.qr_id WHERE i.org_id=$1 AND i.active`, [ctx.orgId]) : [];
  const bySku = new Map<string, any>(), byTag = new Map<string, any>();
  for (const it of items) { if (it.sku && !bySku.has(it.sku)) bySku.set(it.sku, it); byTag.set(it.tag, it); }

  const res: BarcodeImportResult = { dryRun: o.dryRun, total: rows.length, created: 0, duplicates: 0, errors: [], preview: [] };
  const valid: { symbology: Symbology; value: string; name: string; extra: string; batch: string; item: any }[] = [];
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    const n = i + 2; // spreadsheet row number (row 1 holds the headings)
    const raw = (row[vCol!] ?? "").trim();
    if (!raw) { res.errors.push({ row: n, value: "", error: "No barcode value" }); return; }
    const typed = typeCol ? parseSymbology(row[typeCol]) : null;
    if (typeCol && row[typeCol]?.trim() && !typed) { res.errors.push({ row: n, value: raw, error: `Unknown barcode type "${row[typeCol]}"` }); return; }
    const sym = typed ?? (o.symbology && o.symbology !== "auto" ? o.symbology : guessSymbology(raw));
    const c = checkBarcode(sym, raw);
    if (!c.ok) { res.errors.push({ row: n, value: raw, error: c.error }); return; }
    const key = `${sym}:${c.value}`;
    if (seen.has(key)) { res.errors.push({ row: n, value: raw, error: "Repeated in this file" }); return; }
    seen.add(key);
    const skuRaw = skuCol ? (row[skuCol] ?? "").trim() : "";
    const item = skuRaw ? bySku.get(skuRaw.toLowerCase()) ?? byTag.get(skuRaw.toUpperCase()) ?? null : null;
    const v = { symbology: sym, value: c.value, name: (nameCol ? row[nameCol] ?? "" : "").trim().slice(0, 100), extra: (extraCol ? row[extraCol] ?? "" : "").trim().slice(0, 60), batch: ((batchCol ? row[batchCol] : "") || o.batch || "").trim().slice(0, 60), item };
    valid.push(v);
    if (res.preview.length < 50) res.preview.push({ row: n, symbology: sym, value: c.value, name: v.name, extra: v.extra, item: item?.name ?? null, addedCheckDigit: c.addedCheckDigit });
  });

  // Already saved?
  const existing = new Set<string>();
  for (let k = 0; k < valid.length; k += 5000) {
    const chunk = valid.slice(k, k + 5000);
    const found = await many(db, `SELECT symbology || ':' || value AS k FROM barcodes WHERE org_id=$1 AND (symbology, value) IN (SELECT * FROM unnest($2::text[], $3::text[]))`,
      [ctx.orgId, chunk.map((v) => v.symbology), chunk.map((v) => v.value)]);
    for (const f of found) existing.add(f.k);
  }
  const fresh = valid.filter((v) => !existing.has(`${v.symbology}:${v.value}`));
  res.duplicates = valid.length - fresh.length;
  if (o.dryRun) { res.created = fresh.length; return res; }
  if (fresh.length) await assertCount(db, ctx.orgId, "barcodes", await countAll(db, ctx.orgId), fresh.length, "Saved barcodes");
  for (let k = 0; k < fresh.length; k += 1000) {
    const chunk = fresh.slice(k, k + 1000);
    const sc = chunk.map((v) => scopeFor(ctx, v.item));
    const r = await db.query(
      `INSERT INTO barcodes (org_id, symbology, value, name, extra, batch, item_id, branch_id, client_id, created_by)
       SELECT $1, s, v, nullif(n,''), nullif(e,''), nullif(b,''), it, br, cl, $2
         FROM unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::uuid[], $9::uuid[], $10::uuid[]) AS t(s, v, n, e, b, it, br, cl)
       ON CONFLICT (org_id, symbology, value) DO NOTHING`,
      [ctx.orgId, ctx.userId, chunk.map((v) => v.symbology), chunk.map((v) => v.value), chunk.map((v) => v.name), chunk.map((v) => v.extra), chunk.map((v) => v.batch),
        chunk.map((v) => v.item?.id ?? null), sc.map((s) => s.branch), sc.map((s) => s.client)]);
    res.created += r.rowCount ?? 0;
  }
  return res;
}

/** Save a list of already-validated values (numbered sequences). */
export async function saveValues(db: Db, ctx: OrgCtx, symbology: Symbology, values: string[], o: { name?: string; extra?: string; batch?: string }) {
  await assertBulk(db, ctx.orgId, values.length);
  const rows = values.map((v) => ({ Barcode: v, Name: o.name ?? "", Extra: o.extra ?? "" }));
  return importBarcodes(db, ctx, rows, { symbology, dryRun: false, batch: o.batch });
}

/**
 * Give stock items that have no barcode a Code 128 barcode: their SKU when it fits, otherwise their label tag.
 * Returns how many were made.
 */
export async function barcodesForItems(db: Db, ctx: OrgCtx, o: { qrId?: string; itemIds?: string[] }) {
  const vals: unknown[] = [ctx.orgId];
  let w = "i.org_id=$1 AND i.active AND NOT EXISTS (SELECT 1 FROM barcodes b WHERE b.item_id=i.id)";
  if (o.qrId) { vals.push(o.qrId); w += ` AND i.qr_id=$${vals.length}`; }
  if (o.itemIds?.length) { vals.push(o.itemIds); w += ` AND i.id = ANY($${vals.length}::uuid[])`; }
  const items = await many(db, `SELECT i.id, i.name, i.sku, i.tag, q.branch_id, q.client_id FROM inventory_items i JOIN qr_codes q ON q.id=i.qr_id WHERE ${w} ORDER BY i.name LIMIT 20000`, vals);
  if (!items.length) return { created: 0, skipped: 0 };
  await assertCount(db, ctx.orgId, "barcodes", await countAll(db, ctx.orgId), items.length, "Saved barcodes");
  let created = 0, skipped = 0;
  for (const it of items) {
    const fromSku = it.sku && checkBarcode("code128", it.sku).ok ? checkBarcode("code128", it.sku) : null;
    const value = fromSku && fromSku.ok ? fromSku.value : it.tag;
    const sc = scopeFor(ctx, it);
    const r = await db.query(
      `INSERT INTO barcodes (org_id, symbology, value, name, item_id, branch_id, client_id, created_by) VALUES ($1,'code128',$2,$3,$4,$5,$6,$7)
       ON CONFLICT (org_id, symbology, value) DO NOTHING`, [ctx.orgId, value, it.name, it.id, sc.branch, sc.client, ctx.userId]);
    if (r.rowCount) created++; else skipped++;
  }
  return { created, skipped };
}

/** Items that barcodes can be linked to. */
export async function linkableItems(db: Db, orgId: string, search?: string): Promise<LinkableItem[]> {
  const vals: unknown[] = [orgId];
  let w = "i.org_id=$1 AND i.active";
  if (search?.trim()) { vals.push(`%${search.trim()}%`); w += ` AND (i.name ILIKE $2 OR i.sku ILIKE $2 OR i.tag ILIKE $2)`; }
  const rows = await many(db,
    `SELECT i.id, i.name, i.sku, i.tag, i.kind, i.qr_id, q.name AS qr_name, (SELECT count(*)::int FROM barcodes b WHERE b.item_id=i.id) AS barcodes
       FROM inventory_items i JOIN qr_codes q ON q.id=i.qr_id WHERE ${w} ORDER BY i.name LIMIT 50`, vals);
  return rows.map((r) => ({ id: r.id, name: r.name, sku: r.sku, tag: r.tag, kind: r.kind, qrId: r.qr_id, qrName: r.qr_name, barcodes: r.barcodes }));
}

// ---------------------------------------------------------------------------------------------------------------
// Scanning

/** Find what a scanned code refers to: a saved barcode (and its item), else a stock item with that SKU or label tag. */
export async function lookupCode(db: Db, orgId: string, code: string): Promise<BarcodeLookup> {
  const cands = scanCandidates(code);
  const b = await one(db, `${SELECT} WHERE b.org_id=$1 AND b.value = ANY($2::text[]) ORDER BY (b.item_id IS NULL), b.created_at LIMIT 1`, [orgId, cands]);
  const barcode = b ? mapBarcode(b) : null;
  let itemRow: any = null;
  let matchedBy: BarcodeLookup["matchedBy"] = null;
  if (barcode?.item) { itemRow = await itemDetails(db, barcode.item.id); matchedBy = "barcode"; }
  if (!itemRow) {
    itemRow = await one(db, `SELECT i.*, q.name AS qr_name FROM inventory_items i JOIN qr_codes q ON q.id=i.qr_id WHERE i.org_id=$1 AND i.active AND lower(i.sku) = ANY($2::text[]) ORDER BY i.updated_at DESC LIMIT 1`,
      [orgId, cands.map((c) => c.toLowerCase())]);
    if (itemRow) matchedBy = "sku";
  }
  if (!itemRow) {
    // Item labels: the tag on its own or the label link ending in /i/<tag>.
    const tag = /(?:\/i\/)?([0-9A-HJKMNP-TV-Z]{8})$/i.exec(code.trim())?.[1]?.toUpperCase();
    if (tag) {
      itemRow = await one(db, `SELECT i.*, q.name AS qr_name FROM inventory_items i JOIN qr_codes q ON q.id=i.qr_id WHERE i.org_id=$1 AND i.active AND i.tag=$2`, [orgId, tag]);
      if (itemRow) matchedBy = "tag";
    }
  }
  return {
    code, barcode, matchedBy: barcode && !itemRow ? "barcode" : matchedBy,
    item: itemRow ? {
      id: itemRow.id, name: itemRow.name, qrId: itemRow.qr_id, qrName: itemRow.qr_name, kind: itemRow.kind, quantity: itemRow.quantity, unit: itemRow.unit, sku: itemRow.sku, tag: itemRow.tag,
      low: itemRow.kind === "stock" && itemRow.reorder_level > 0 && itemRow.quantity <= itemRow.reorder_level, reorderLevel: itemRow.reorder_level,
      location: itemRow.location, status: itemRow.kind === "asset" ? itemRow.status : null, assignedTo: itemRow.assigned_to,
    } : null,
  };
}
const itemDetails = (db: Db, id: string) => one(db, `SELECT i.*, q.name AS qr_name FROM inventory_items i JOIN qr_codes q ON q.id=i.qr_id WHERE i.id=$1 AND i.active`, [id]);

// ---------------------------------------------------------------------------------------------------------------
// Files: PNG, SVG, ZIP, PDF labels, CSV

export function barcodeSvgFile(b: { symbology: Symbology; value: string }, o: { scale?: number; showText?: boolean } = {}) {
  const { svg } = renderBarcodeSvg(b.symbology, b.value, { moduleWidth: o.scale ?? 3, showText: o.showText ?? true });
  return `<?xml version="1.0" encoding="UTF-8"?>\n${svg}`;
}
export function barcodePngFile(b: { symbology: Symbology; value: string }, o: { scale?: number; showText?: boolean } = {}) {
  const { svg, width } = renderBarcodeSvg(b.symbology, b.value, { moduleWidth: o.scale ?? 4, showText: o.showText ?? true });
  return svgToPng(svg, Math.ceil(width));
}
export const barcodeFileName = (b: { symbology: Symbology; value: string; name?: string | null }, ext: string) =>
  `${(b.name ? `${b.name}-` : "") + b.value}`.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) + `.${ext}`;

export async function barcodesZip(list: Barcode[], format: "png" | "svg"): Promise<Buffer> {
  const archive = archiver("zip", { zlib: { level: 6 } });
  const chunks: Buffer[] = [];
  archive.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((res, rej) => { archive.on("end", () => res()); archive.on("error", rej); });
  const used = new Set<string>();
  for (const b of list) {
    let name = barcodeFileName(b, format);
    for (let k = 2; used.has(name); k++) name = barcodeFileName({ ...b, value: `${b.value}-${k}` }, format);
    used.add(name);
    archive.append(format === "png" ? barcodePngFile(b) : barcodeSvgFile(b), { name });
  }
  await archive.finalize();
  await done;
  return Buffer.concat(chunks);
}

const MM = 72 / 25.4;

/** Draw one barcode into a box (points). Bars are vector rectangles so they print sharp at any size. */
function drawBarcode(doc: PDFKit.PDFDocument, b: { symbology: Symbology; value: string }, x: number, y: number, w: number, h: number, showText: boolean) {
  const D = DEFAULT_BAR_HEIGHT[b.symbology];
  const base = barcodeLayout(b.symbology, b.value, { showText });
  const nonBar = base.height - D; // text and bearer bars
  // Width decides the module size (capped at the largest size scanners expect); the bars then fill the height left.
  let m = Math.min(w / base.width, (b.symbology === "ean13" || b.symbology === "upca" ? 0.66 : 1) * MM);
  let barH = h / m - nonBar;
  if (barH < 10) { m = h / (nonBar + 10); barH = 10; }
  barH = Math.min(barH, D * 1.2);
  const L = barcodeLayout(b.symbology, b.value, { showText, barHeight: barH });
  m = Math.min(m, w / L.width, h / L.height);
  const ox = x + (w - L.width * m) / 2, oy = y + (h - L.height * m) / 2;
  doc.save().fillColor("#000000");
  for (const r of L.rects) doc.rect(ox + r.x * m, oy + r.y * m, r.w * m, r.h * m);
  doc.fill();
  doc.font("Courier");
  for (const t of L.texts) {
    const size = t.size * m;
    doc.fontSize(size);
    const tw = doc.widthOfString(t.text);
    const tx = ox + t.x * m - (t.anchor === "middle" ? tw / 2 : t.anchor === "end" ? tw : 0);
    doc.text(t.text, tx, oy + t.y * m - size * 0.63, { lineBreak: false }); // Courier ascent: put the baseline where the layout says
  }
  doc.restore();
}

function fitText(doc: PDFKit.PDFDocument, text: string, width: number, size: number, bold: boolean): number {
  doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size);
  let s = size;
  while (s > 4 && doc.widthOfString(text) > width) { s -= 0.5; doc.fontSize(s); }
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Label sizes saved by the workspace

const MAX_SAVED_LAYOUTS = 50;

function mapSaved(r: any): SavedLabelLayout {
  const input = { ...customLayoutInput.parse(r.spec), name: r.name };
  const res = resolveCustomLayout(input, r.id);
  // Specs are checked on save. If the rules ever tighten, the size is still listed (so it can be fixed or deleted)
  // and printing with it reports the problem.
  const layout: LabelLayout = "layout" in res ? res.layout : {
    id: r.id, name: r.name, kind: input.kind, pageW: input.pageW ?? input.labelW, pageH: input.pageH ?? input.labelH, cols: input.cols, rows: input.rows,
    labelW: input.labelW, labelH: input.labelH, marginTop: input.marginTop, marginLeft: input.marginLeft, gapX: input.gapX, gapY: input.gapY, hint: res.error, padding: input.padding, custom: true,
  };
  return { ...layout, name: r.name, input, createdAt: iso(r.created_at) };
}

export async function listSavedLayouts(db: Db, orgId: string): Promise<SavedLabelLayout[]> {
  return (await many(db, `SELECT * FROM label_layouts WHERE org_id=$1 ORDER BY lower(name)`, [orgId])).map(mapSaved);
}

function checkedLayout(input: CustomLayoutInput, id?: string) {
  const c = customLayoutInput.parse(input);
  const res = resolveCustomLayout(c, id);
  if ("error" in res) throw badRequest(res.error);
  return { c, layout: res.layout };
}

export async function saveLayout(db: Db, ctx: OrgCtx, input: CustomLayoutInput, id?: string): Promise<SavedLabelLayout> {
  const { c, layout } = checkedLayout(input);
  const name = (c.name || layout.name).slice(0, 60);
  const { name: _n, ...spec } = c;
  if (id) {
    const r = await one(db, `UPDATE label_layouts SET name=$3, spec=$4 WHERE id=$1 AND org_id=$2 RETURNING *`, [id, ctx.orgId, name, spec]).catch(dupe);
    if (!r) throw notFound("Label size");
    return mapSaved(r);
  }
  const n = (await one(db, `SELECT count(*)::int AS n FROM label_layouts WHERE org_id=$1`, [ctx.orgId]))!.n;
  if (n >= MAX_SAVED_LAYOUTS) throw badRequest(`A workspace can save up to ${MAX_SAVED_LAYOUTS} label sizes. Delete one you no longer use.`);
  const r = await one(db, `INSERT INTO label_layouts (org_id, name, spec, created_by) VALUES ($1,$2,$3,$4) RETURNING *`, [ctx.orgId, name, spec, ctx.userId]).catch(dupe);
  return mapSaved(r);
}
function dupe(e: any): never {
  if (e?.code === "23505") throw conflict("A label size with that name already exists. Choose another name.");
  throw e;
}

export async function deleteLayout(db: Db, orgId: string, id: string) {
  const r = await db.query(`DELETE FROM label_layouts WHERE id=$1 AND org_id=$2`, [id, orgId]);
  if (!r.rowCount) throw notFound("Label size");
}

/** The layout a print request asks for: a built-in size, a saved one, or a one-off custom size. */
export async function resolveLayout(db: Db, orgId: string, layoutId: string, custom?: CustomLayoutInput): Promise<LabelLayout> {
  if (layoutId === "custom") {
    if (!custom) throw badRequest("Enter the label size");
    return checkedLayout(custom, "custom").layout;
  }
  const preset = LABEL_LAYOUTS.find((l) => l.id === layoutId);
  if (preset) return preset;
  if (/^[0-9a-f-]{36}$/i.test(layoutId)) {
    const r = await one(db, `SELECT * FROM label_layouts WHERE id=$1 AND org_id=$2`, [layoutId, orgId]);
    if (r) {
      const s = mapSaved(r);
      return checkedLayout(s.input, s.id).layout;
    }
  }
  throw badRequest("Choose a label size");
}

export interface LabelOptions { copies: number; skip: number; showName: boolean; showExtra: boolean; showText: boolean; outline: boolean }

/** A printable PDF of labels in the chosen sheet or roll size, at 100% scale. */
export async function renderLabelsPdf(list: Barcode[], o: LabelOptions, L: LabelLayout): Promise<Buffer> {
  const labels: Barcode[] = [];
  for (const b of list) for (let k = 0; k < o.copies; k++) labels.push(b);
  if (labels.length > 20000) throw badRequest("That is more than 20,000 labels. Print fewer copies or fewer barcodes at a time.");
  const perPage = L.cols * L.rows;
  const doc = new PDFDocument({ size: [L.pageW * MM, L.pageH * MM], margin: 0, autoFirstPage: false, info: { Title: "Barcode labels", Producer: "QR Nexus" } });
  const skip = L.kind === "sheet" ? Math.min(o.skip, perPage - 1) : 0;
  labels.forEach((b, idx) => {
    const slot = idx + skip;
    const pos = slot % perPage;
    if (idx === 0 || pos === 0) doc.addPage({ size: [L.pageW * MM, L.pageH * MM], margin: 0 });
    const col = pos % L.cols, row = Math.floor(pos / L.cols);
    const x = (L.marginLeft + col * (L.labelW + L.gapX)) * MM;
    const y = (L.marginTop + row * (L.labelH + L.gapY)) * MM;
    const w = L.labelW * MM, h = L.labelH * MM;
    if (o.outline) doc.save().lineWidth(0.3).strokeColor("#bbbbbb").dash(2, { space: 2 }).rect(x, y, w, h).stroke().undash().restore();
    const pad = labelPadding(L) * MM;
    let top = y + pad, bottom = y + h - pad;
    const inner = w - pad * 2;
    const nameSize = Math.max(5, Math.min(11, h / 7));
    if (o.showName && b.name) {
      const s = fitText(doc, b.name, inner, nameSize, true);
      doc.fillColor("#000000").text(b.name, x + pad, top, { width: inner, align: "center", lineBreak: false, height: s * 1.2, ellipsis: true });
      top += s * 1.25;
    }
    if (o.showExtra && b.extra) {
      const s = fitText(doc, b.extra, inner, nameSize * 0.95, false);
      doc.fillColor("#000000").text(b.extra, x + pad, bottom - s * 1.05, { width: inner, align: "center", lineBreak: false, height: s * 1.2, ellipsis: true });
      bottom -= s * 1.25;
    }
    drawBarcode(doc, b, x + pad, top, inner, Math.max(4, bottom - top), o.showText);
  });
  if (!labels.length) { doc.addPage(); doc.fontSize(12).text("No barcodes were selected.", 36, 36); }
  return pdfToBuffer(doc);
}

export async function barcodesCsv(db: Db, orgId: string, q: BarcodeQuery) {
  const all = await allPages((page) => listBarcodes(db, orgId, { ...q, page, pageSize: 500 }));
  return toCsv(["Type", "Barcode", "Name", "Extra", "Batch", "Stock item", "Stock register", "Quantity", "Created"],
    all.map((b) => [SYMBOLOGY_INFO[b.symbology].name, b.value, b.name, b.extra, b.batch, b.item?.name ?? "", b.item?.qrName ?? "", b.item?.kind === "stock" ? b.item.quantity : "", b.createdAt]));
}
