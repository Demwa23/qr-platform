import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { QR_TYPES } from "@qr/shared";
import { config } from "../config.js";
import { one, many } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { assertInScope, requireOrg } from "../lib/context.js";
import { parse, idParam } from "../lib/validate.js";
import { createBulkJob, mapJob } from "../services/bulk.js";
import { applyMapping, headersOf, mappableFields, parseSpreadsheet, previewRows, suggestMapping, toXlsx } from "../services/spreadsheet.js";
import { assertFeature } from "../services/plans.js";
import { toCsv } from "../services/analytics.js";
import { listQr, listQuerySchema } from "../services/qr.js";
import { readSingleFile } from "../services/uploads.js";
import type { OrgCtx } from "../lib/context.js";
import { storage } from "../services/storage.js";

const optionsSchema = z.object({
  kind: z.enum(["static", "dynamic"]).default("dynamic"),
  format: z.enum(["png", "svg", "pdf"]).default("png"),
  defaultType: z.enum(QR_TYPES).default("url"),
  style: z.unknown().optional(),
  folderId: z.uuid().nullable().optional(),
  size: z.coerce.number().int().min(256).max(2048).default(1024),
  campaignId: z.uuid().nullable().optional(),
  branchId: z.uuid().nullable().optional(),
  clientId: z.uuid().nullable().optional(),
  category: z.string().trim().max(60).nullable().optional(),
});
const mappingSchema = z.record(z.string().max(40), z.string().max(200)).optional().nullable();

/** Read a stored spreadsheet upload (from /bulk/parse) for this org. */
async function loadUpload(ctx: OrgCtx, uploadId: string) {
  const f = await ctx.tx((db) => one(db, `SELECT * FROM files WHERE id=$1 AND org_id=$2 AND kind='bulk_upload'`, [uploadId, ctx.orgId]));
  if (!f) throw notFound("Upload");
  return parseSpreadsheet(await storage.get(f.storage_key), f.filename);
}

export async function bulkRoutes(app: FastifyInstance) {
  /**
   * Create a bulk job either from a multipart upload (field `file` = CSV, field `options` = JSON)
   * or from JSON `{ rows: [...], options: {...} }` (used by the mobile app and API clients).
   */
  app.post("/bulk", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = await requireOrg(req, "bulk:run");
    let rows: Record<string, string>[];
    let rawOptions: unknown = {};
    let skip: Set<number> | null = null;
    if (req.isMultipart()) {
      let fileBuf: Buffer | null = null;
      let fileName = "";
      for await (const part of req.parts({ limits: { fileSize: config.BULK_MAX_UPLOAD_BYTES, files: 1 } })) {
        if (part.type === "file") {
          if (!/\.(csv|txt|xlsx)$/i.test(part.filename) && !/csv|text\/plain|excel|spreadsheet/.test(part.mimetype)) throw badRequest("Upload a .csv or .xlsx file");
          fileBuf = await part.toBuffer();
          fileName = part.filename;
          if ((part.file as any).truncated) throw badRequest(`File exceeds ${Math.round(config.BULK_MAX_UPLOAD_BYTES / 1024 / 1024)} MB`);
        } else if (part.fieldname === "options") {
          try { rawOptions = JSON.parse(String(part.value)); } catch { throw badRequest("options must be JSON"); }
        }
      }
      if (!fileBuf) throw badRequest("Attach a CSV or Excel file in the `file` field");
      const sheet = await parseSpreadsheet(fileBuf, fileName);
      if (sheet.format === "xlsx") await ctx.tx((db) => assertFeature(db, ctx.orgId, "excelImport", "Excel import"));
      rows = sheet.rows;
    } else {
      const body = parse(z.object({
        rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]).transform(String))).min(1).max(20000).optional(),
        uploadId: z.uuid().optional(), mapping: mappingSchema, skipRows: z.array(z.number().int().min(1)).max(20000).optional(), options: z.unknown().optional(),
      }), req.body);
      if (body.uploadId) rows = applyMapping((await loadUpload(ctx, body.uploadId)).rows, body.mapping);
      else if (body.rows) rows = applyMapping(body.rows as Record<string, string>[], body.mapping);
      else throw badRequest("Send rows or an uploadId");
      if (body.skipRows?.length) skip = new Set(body.skipRows);
      rawOptions = body.options ?? {};
    }
    if (skip) rows = rows.filter((_, i) => !skip!.has(i + 1));
    const opts = parse(optionsSchema, rawOptions);
    assertInScope(ctx, opts.branchId, opts.clientId);
    const job = await createBulkJob(ctx.orgId, ctx.userId, rows, opts, ctx.ip);
    return reply.code(202).send(job);
  });

  /** Step 1 of an import: upload a CSV/XLSX, get its columns, a sample and a suggested column mapping. */
  app.post("/bulk/parse", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = await requireOrg(req, "bulk:run");
    const up = await readSingleFile(req, config.BULK_MAX_UPLOAD_BYTES);
    const sheet = await parseSpreadsheet(up.data, up.filename);
    const file = await ctx.tx(async (db) => {
      const { plan } = await assertFeature(db, ctx.orgId, "bulkMaxRows", "Bulk generation");
      if (sheet.format === "xlsx") await assertFeature(db, ctx.orgId, "excelImport", "Excel import");
      if (!sheet.rows.length) throw badRequest("The file has no data rows");
      if (sheet.rows.length > plan.limits.bulkMaxRows) throw badRequest(`This file has ${sheet.rows.length} rows; your plan allows ${plan.limits.bulkMaxRows} per job.`);
      const key = `${ctx.orgId}/bulk-uploads/${crypto.randomUUID()}.${sheet.format}`;
      await storage.put(key, up.data, sheet.format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv");
      return one(db, `INSERT INTO files (org_id, kind, filename, mime, size_bytes, storage_key, created_by) VALUES ($1,'bulk_upload',$2,$3,$4,$5,$6) RETURNING id`,
        [ctx.orgId, up.filename.replace(/[^\w.\- ]+/g, "_").slice(0, 100) || `import.${sheet.format}`, sheet.format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv", up.data.length, key, ctx.userId]);
    });
    const headers = headersOf(sheet.rows);
    return reply.code(201).send({ uploadId: file.id, format: sheet.format, rowCount: sheet.rows.length, headers, sample: sheet.rows.slice(0, 10), suggestedMapping: suggestMapping(headers), fields: mappableFields() });
  });

  /** Step 2: validate every row with a mapping; reports invalid rows and duplicates before anything is created. */
  app.post("/bulk/preview", async (req) => {
    const ctx = await requireOrg(req, "bulk:run");
    const b = parse(z.object({ uploadId: z.uuid(), mapping: mappingSchema, defaultType: z.enum(QR_TYPES).default("url") }), req.body);
    const rows = applyMapping((await loadUpload(ctx, b.uploadId)).rows, b.mapping);
    const result = previewRows(rows, b.defaultType);
    // Destinations that already exist in the workspace (URL codes) are flagged too.
    const urls = rows.map((r) => r.url || r.content).filter(Boolean).slice(0, 20000);
    const existing = urls.length ? await ctx.tx((db) => many(db, `SELECT DISTINCT payload->>'url' AS url FROM qr_codes WHERE org_id=$1 AND type='url' AND payload->>'url' = ANY($2)`, [ctx.orgId, urls])) : [];
    return { ...result, existingDestinations: existing.map((e) => e.url).slice(0, 200) };
  });

  app.get("/bulk", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return ctx.tx(async (db) => ({ items: (await many(db, `SELECT * FROM bulk_jobs WHERE org_id=$1 ORDER BY created_at DESC LIMIT 50`, [ctx.orgId])).map(mapJob) }));
  });

  app.get("/bulk/:id", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => {
      const job = await one(db, `SELECT * FROM bulk_jobs WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      if (!job) throw notFound("Bulk job");
      const errors = await many(db, `SELECT row_index AS "row", input, error FROM bulk_job_items WHERE job_id=$1 AND error IS NOT NULL ORDER BY row_index LIMIT 200`, [id]);
      return { ...mapJob(job), errors: errors.map((e) => ({ ...e, row: e.row + 1 })) };
    });
  });

  app.get("/files/:id/download", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const file = await ctx.tx((db) => one(db, `SELECT * FROM files WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]));
    if (!file) throw notFound("File");
    const data = await storage.get(file.storage_key);
    return reply.type(file.mime).header("Content-Disposition", `attachment; filename="${file.filename.replace(/[^\w.\- ]+/g, "_")}"`).header("Cache-Control", "private, no-store").send(data);
  });

  /** Rows that failed in a job, as a CSV to fix and re-upload. */
  app.get("/bulk/:id/errors.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const rows = await ctx.tx(async (db) => {
      const job = await one(db, `SELECT id FROM bulk_jobs WHERE id=$1 AND org_id=$2`, [id, ctx.orgId]);
      if (!job) throw notFound("Bulk job");
      return many(db, `SELECT row_index, input, error FROM bulk_job_items WHERE job_id=$1 AND error IS NOT NULL ORDER BY row_index`, [id]);
    });
    // jsonb doesn't keep key order: put the usual columns first.
    const first = ["name", "type", "url", "content"];
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r.input ?? {})))].sort((a, b) => (first.indexOf(a) + 1 || 99) - (first.indexOf(b) + 1 || 99) || a.localeCompare(b));
    const csv = toCsv(["row", "error", ...cols], rows.map((r) => [r.row_index + 1, r.error, ...cols.map((c) => r.input?.[c] ?? "")]));
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="failed-rows-${id.slice(0, 8)}.csv"`).send(csv);
  });

  /** Export QR records (with the same filters as the list) to CSV or Excel. */
  app.get("/qr-export", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { format, ...rest } = req.query as any;
    const fmt = format === "xlsx" ? "xlsx" : "csv";
    const header = ["id", "name", "type", "kind", "status", "short_url", "destination", "category", "tags", "campaign_id", "branch_id", "client_id", "scans", "unique_scans", "expires_at", "created_at"];
    const rows: unknown[][] = [];
    await ctx.tx(async (db) => {
      if (fmt === "xlsx") await assertFeature(db, ctx.orgId, "excelImport", "Excel export");
      for (let page = 1; page <= 200; page++) {
        const q = parse(listQuerySchema, { ...rest, page, pageSize: 100 });
        const res = await listQr(db, ctx.orgId, q);
        for (const c of res.items) rows.push([c.id, c.name, c.type, c.kind, c.status, c.shortUrl ?? "", c.encodedContent, c.category ?? "", c.tags.join(";"), c.campaignId ?? "", c.branchId ?? "", c.clientId ?? "", c.scanCount, c.uniqueScanCount ?? 0, c.expiresAt ?? "", c.createdAt]);
        if (page * 100 >= res.total) break;
      }
    });
    if (fmt === "xlsx") return reply.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").header("Content-Disposition", `attachment; filename="qr-codes.xlsx"`).send(await toXlsx("QR codes", header, rows));
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="qr-codes.csv"`).send(toCsv(header, rows));
  });

  /** CSV template listing every supported column. */
  app.get("/bulk/template.csv", async (_req, reply) => {
    const csv =
      "name,type,url,text,to,subject,body,number,message,ssid,password,encryption,firstName,lastName,organization,title,phone,mobile,email,website,address,note,latitude,longitude,label,start,end,location,description,tags\n" +
      "Homepage,url,https://example.com,,,,,,,,,,,,,,,,,,,,,,,,,,,marketing;web\n" +
      "Front desk Wi-Fi,wifi,,,,,,,,Guest,welcome123,WPA,,,,,,,,,,,,,,,,,,\n" +
      "Jane Doe,vcard,,,,,,,,,,,Jane,Doe,Acme,CEO,+254700000000,,jane@example.com,https://example.com,,,,,,,,,,\n";
    return reply.type("text/csv").header("Content-Disposition", 'attachment; filename="bulk-template.csv"').send(csv);
  });
}
