import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  barcodeInput, barcodeSequenceInput, checkBarcode, customLayoutInput, LABEL_LAYOUTS, resolveCustomLayout, labelPrintInput, movementInput, sequenceValues, SYMBOLOGIES, type Symbology,
} from "@qr/shared";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { badRequest } from "../errors.js";
import { config } from "../config.js";
import { one } from "../db.js";
import { audit } from "../services/audit.js";
import { assertFeature } from "../services/plans.js";
import { parseSpreadsheet } from "../services/spreadsheet.js";
import { getTypedQr } from "../services/toolkit.js";
import { applyMovement } from "../services/inventory.js";
import {
  barcodeFileName, barcodeIds, barcodePngFile, barcodesByIds, barcodesCsv, barcodesForItems, barcodeSummary, barcodesZip, barcodeSvgFile, createBarcode,
  deleteBarcodes, deleteLayout, getBarcode, listSavedLayouts, resolveLayout, saveLayout, importBarcodes, linkableItems, listBarcodes, lookupCode, renderLabelsPdf, saveValues, updateBarcode,
  type BarcodeQuery,
} from "../services/barcodes.js";

const bool = z.enum(["true", "false"]).transform((v) => v === "true");
const filterSchema = z.object({
  search: z.string().max(60).optional(), symbology: z.enum(SYMBOLOGIES).optional(), batch: z.string().max(60).optional(),
  linked: z.boolean().optional(), itemId: z.uuid().optional(),
});
const listQuery = z.object({
  search: z.string().max(60).optional(), symbology: z.enum(SYMBOLOGIES).optional(), batch: z.string().max(60).optional(),
  linked: bool.optional(), itemId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(500).optional(),
});
const imageQuery = z.object({ scale: z.coerce.number().min(1).max(12).optional(), text: bool.optional(), download: bool.optional() });
/** Either explicit ids or "everything matching this filter". */
const selection = z.object({ ids: z.array(z.uuid()).min(1).max(5000).optional(), filter: filterSchema.optional() });

/** Barcodes (Code 128, EAN-13, UPC-A, Code 39, ITF-14): create, import, print and scan. */
export async function barcodeRoutes(app: FastifyInstance) {
  async function selected(ctx: Awaited<ReturnType<typeof requireOrg>>, s: z.infer<typeof selection>) {
    return ctx.tx(async (db) => {
      const ids = s.ids ?? (s.filter ? await barcodeIds(db, ctx.orgId, s.filter as BarcodeQuery) : null);
      if (!ids?.length) throw badRequest("Choose the barcodes first");
      const list = await barcodesByIds(db, ctx.orgId, ids);
      if (!list.length) throw badRequest("Choose the barcodes first");
      return list;
    });
  }

  app.get("/barcodes", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const q = parse(listQuery, req.query);
    return ctx.tx((db) => listBarcodes(db, ctx.orgId, q));
  });

  app.get("/barcodes/summary", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return ctx.tx((db) => barcodeSummary(db, ctx.orgId));
  });

  /** Built-in label sizes plus the workspace's own. */
  app.get("/barcodes/layouts", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return { layouts: LABEL_LAYOUTS, saved: await ctx.tx((db) => listSavedLayouts(db, ctx.orgId)) };
  });

  /** Check a custom size without saving it (returns the resolved layout or the reason it can't print). */
  app.post("/barcodes/layouts/check", async (req) => {
    await requireOrg(req, "qr:read");
    const r = resolveCustomLayout(parse(customLayoutInput, req.body));
    return "error" in r ? { ok: false, error: r.error } : { ok: true, layout: r.layout };
  });

  app.post("/barcodes/layouts", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const b = parse(customLayoutInput, req.body);
    const saved = await ctx.tx(async (db) => {
      const r = await saveLayout(db, ctx, b);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "barcode.layout_saved", targetType: "label_layout", targetId: r.id, meta: { name: r.name }, ip: ctx.ip });
      return r;
    });
    return reply.code(201).send(saved);
  });

  app.put("/barcodes/layouts/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const b = parse(customLayoutInput, req.body);
    return ctx.tx((db) => saveLayout(db, ctx, b, id));
  });

  app.delete("/barcodes/layouts/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    await ctx.tx((db) => deleteLayout(db, ctx.orgId, id));
    return { ok: true };
  });

  /** Check a value without saving it (also returns the value with its check digit). */
  app.post("/barcodes/check", async (req) => {
    await requireOrg(req, "qr:read");
    const b = parse(z.object({ symbology: z.enum(SYMBOLOGIES), value: z.string().max(200) }), req.body);
    return checkBarcode(b.symbology, b.value);
  });

  app.post("/barcodes", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const b = parse(barcodeInput, req.body);
    const bc = await ctx.tx(async (db) => {
      const r = await createBarcode(db, ctx, b);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "barcode.created", targetType: "barcode", targetId: r.id, meta: { symbology: r.symbology, value: r.value }, ip: ctx.ip });
      return r;
    });
    return reply.code(201).send(bc);
  });

  app.patch("/barcodes/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().max(100).optional(), extra: z.string().trim().max(60).optional(), batch: z.string().trim().max(60).optional(), itemId: z.uuid().nullable().optional() }), req.body);
    return ctx.tx((db) => updateBarcode(db, ctx.orgId, id, b));
  });

  app.delete("/barcodes/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      const b = await getBarcode(db, ctx.orgId, id);
      await deleteBarcodes(db, ctx.orgId, [id]);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "barcode.deleted", targetType: "barcode", targetId: id, meta: { value: b.value }, ip: ctx.ip });
      return { ok: true };
    });
  });

  app.post("/barcodes/delete", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const b = parse(z.object({ ids: z.array(z.uuid()).min(1).max(5000) }), req.body);
    return ctx.tx(async (db) => {
      const deleted = await deleteBarcodes(db, ctx.orgId, b.ids);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "barcode.bulk_deleted", targetType: "barcode", meta: { count: deleted }, ip: ctx.ip });
      return { deleted };
    });
  });

  /**
   * Bulk from Excel or CSV: multipart (`file`, plus `options` JSON) or JSON `{ rows, options }`. With `dryRun` nothing is
   * saved and the result previews what would happen.
   */
  app.post("/barcodes/import", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = await requireOrg(req, "bulk:run");
    let rows: Record<string, string>[];
    let raw: unknown = {};
    if (req.isMultipart()) {
      let buf: Buffer | null = null, fileName = "";
      for await (const part of req.parts({ limits: { fileSize: config.BULK_MAX_UPLOAD_BYTES, files: 1 } })) {
        if (part.type === "file") {
          if (!/\.(csv|txt|xlsx)$/i.test(part.filename) && !/csv|text\/plain|excel|spreadsheet/.test(part.mimetype)) throw badRequest("Upload a .csv or .xlsx file");
          buf = await part.toBuffer();
          fileName = part.filename;
          if ((part.file as any).truncated) throw badRequest(`File exceeds ${Math.round(config.BULK_MAX_UPLOAD_BYTES / 1024 / 1024)} MB`);
        } else if (part.fieldname === "options") {
          try { raw = JSON.parse(String(part.value)); } catch { throw badRequest("options must be JSON"); }
        }
      }
      if (!buf) throw badRequest("Attach a CSV or Excel file");
      rows = (await parseSpreadsheet(buf, fileName, 20_001)).rows;
    } else {
      const b = parse(z.object({ rows: z.array(z.record(z.string(), z.union([z.string(), z.number()]).transform(String))).min(1).max(20_000), options: z.unknown().optional() }), req.body);
      rows = b.rows;
      raw = b.options ?? {};
    }
    const o = parse(z.object({ symbology: z.union([z.enum(SYMBOLOGIES), z.literal("auto")]).optional().default("auto"), dryRun: z.boolean().optional().default(false), batch: z.string().trim().max(60).optional().default("") }), raw);
    if (rows.length > 20_000) throw badRequest("Import up to 20,000 rows at a time");
    return ctx.tx(async (db) => {
      const r = await importBarcodes(db, ctx, rows, o);
      if (!o.dryRun) await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "barcode.imported", targetType: "barcode", meta: { created: r.created, rows: r.total, batch: o.batch }, ip: ctx.ip });
      return r;
    });
  });

  /** Numbered barcodes: prefix + running number (GS1 check digits added for retail types). */
  app.post("/barcodes/sequence", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = await requireOrg(req, "bulk:run");
    const s = parse(barcodeSequenceInput, req.body);
    let values: string[];
    try { values = sequenceValues(s); } catch (e: any) { throw badRequest(e.message); }
    return ctx.tx(async (db) => {
      const r = await saveValues(db, ctx, s.symbology, values, s);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "barcode.sequence", targetType: "barcode", meta: { created: r.created, first: values[0], last: values[values.length - 1] }, ip: ctx.ip });
      return r;
    });
  });

  /** Code 128 barcodes for stock items that have none (their SKU, or their label tag). */
  app.post("/barcodes/from-inventory", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const b = parse(z.object({ qrId: z.uuid().optional(), itemIds: z.array(z.uuid()).max(20_000).optional() }), req.body);
    return ctx.tx(async (db) => {
      if (b.qrId) await getTypedQr(db, ctx.orgId, b.qrId, "inventory", "a stock and asset register");
      return barcodesForItems(db, ctx, b);
    });
  });

  app.get("/barcodes/items", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const q = parse(z.object({ search: z.string().max(60).optional() }), req.query);
    return ctx.tx(async (db) => ({ items: await linkableItems(db, ctx.orgId, q.search) }));
  });

  /** What a scanned code is in this workspace (barcode, stock item by SKU, or item label). */
  app.get("/barcodes/lookup", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const q = parse(z.object({ code: z.string().trim().min(1).max(300) }), req.query);
    return ctx.tx((db) => lookupCode(db, ctx.orgId, q.code));
  });

  /** Update a stock item after scanning its barcode (receive, issue, count, move…). Logged as a barcode scan. */
  app.post("/barcodes/stock", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const b = parse(z.object({ itemId: z.uuid(), movement: movementInput }), req.body);
    const r = await ctx.tx(async (db) => {
      const it = await one(db, `SELECT qr_id FROM inventory_items WHERE id=$1 AND org_id=$2 AND active`, [b.itemId, ctx.orgId]);
      if (!it) throw badRequest("That stock item wasn't found. It may have been removed.");
      const qr = await getTypedQr(db, ctx.orgId, it.qr_id, "inventory", "a stock and asset register");
      return applyMovement(db, qr, b.itemId, b.movement, { via: "barcode", userId: ctx.userId });
    });
    return reply.code(201).send(r);
  });

  /** Image of an unsaved value (preview and quick downloads). */
  app.get("/barcodes/render.:format", async (req, reply) => {
    await requireOrg(req, "qr:read");
    const { format } = parse(z.object({ format: z.enum(["png", "svg"]) }), req.params);
    const q = parse(imageQuery.extend({ symbology: z.enum(SYMBOLOGIES), value: z.string().max(200) }), req.query);
    const c = checkBarcode(q.symbology, q.value);
    if (!c.ok) throw badRequest(c.error);
    return sendImage(reply, { symbology: q.symbology, value: c.value }, format, q);
  });

  app.get("/barcodes/:id/image.:format", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id, format } = parse(z.object({ id: z.uuid(), format: z.enum(["png", "svg"]) }), req.params);
    const q = parse(imageQuery, req.query);
    const b = await ctx.tx((db) => getBarcode(db, ctx.orgId, id));
    return sendImage(reply, b, format, q);
  });

  app.post("/barcodes/labels.pdf", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const b = parse(labelPrintInput.extend(selection.shape), req.body);
    const layout = await ctx.tx((db) => resolveLayout(db, ctx.orgId, b.layout, b.custom));
    const list = await selected(ctx, b);
    const pdf = await renderLabelsPdf(list, b, layout);
    const file = layout.custom ? `${layout.labelW}x${layout.labelH}mm` : layout.id;
    return reply.type("application/pdf").header("Content-Disposition", `attachment; filename="barcode-labels-${file}.pdf"`).send(pdf);
  });

  app.post("/barcodes/download.zip", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const b = parse(selection.extend({ format: z.enum(["png", "svg"]) }), req.body);
    const list = await selected(ctx, b);
    if (list.length > 2000) throw badRequest("Download up to 2,000 barcode images at a time, or print them as a PDF");
    const zip = await barcodesZip(list, b.format);
    return reply.type("application/zip").header("Content-Disposition", `attachment; filename="barcodes-${b.format}.zip"`).send(zip);
  });

  app.get("/barcodes/export.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const q = parse(listQuery, req.query);
    const csv = await ctx.tx(async (db) => {
      await assertFeature(db, ctx.orgId, "solutionsExport", "Exporting barcodes");
      return barcodesCsv(db, ctx.orgId, q);
    });
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="barcodes.csv"`).send(csv);
  });
}

function sendImage(reply: any, b: { symbology: Symbology; value: string; name?: string | null }, format: "png" | "svg", q: { scale?: number; text?: boolean; download?: boolean }) {
  const body = format === "png" ? barcodePngFile(b, { scale: q.scale, showText: q.text }) : barcodeSvgFile(b, { scale: q.scale, showText: q.text });
  reply.type(format === "png" ? "image/png" : "image/svg+xml").header("Cache-Control", "private, max-age=300");
  if (q.download) reply.header("Content-Disposition", `attachment; filename="${barcodeFileName(b, format)}"`);
  return reply.send(body);
}

