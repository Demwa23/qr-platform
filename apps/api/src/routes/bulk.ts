import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { QR_TYPES } from "@qr/shared";
import { config } from "../config.js";
import { one, many } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { requireOrg } from "../lib/context.js";
import { parse, idParam } from "../lib/validate.js";
import { createBulkJob, mapJob, parseCsv } from "../services/bulk.js";
import { storage } from "../services/storage.js";

const optionsSchema = z.object({
  kind: z.enum(["static", "dynamic"]).default("dynamic"),
  format: z.enum(["png", "svg", "pdf"]).default("png"),
  defaultType: z.enum(QR_TYPES).default("url"),
  style: z.unknown().optional(),
  folderId: z.uuid().nullable().optional(),
  size: z.coerce.number().int().min(256).max(2048).default(1024),
});

export async function bulkRoutes(app: FastifyInstance) {
  /**
   * Create a bulk job either from a multipart upload (field `file` = CSV, field `options` = JSON)
   * or from JSON `{ rows: [...], options: {...} }` (used by the mobile app and API clients).
   */
  app.post("/bulk", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = await requireOrg(req, "bulk:run");
    let rows: Record<string, string>[];
    let rawOptions: unknown = {};
    if (req.isMultipart()) {
      let fileBuf: Buffer | null = null;
      for await (const part of req.parts({ limits: { fileSize: config.BULK_MAX_UPLOAD_BYTES, files: 1 } })) {
        if (part.type === "file") {
          if (!/\.(csv|txt)$/i.test(part.filename) && !/csv|text\/plain|excel/.test(part.mimetype)) throw badRequest("Upload a .csv file");
          fileBuf = await part.toBuffer();
          if ((part.file as any).truncated) throw badRequest(`File exceeds ${Math.round(config.BULK_MAX_UPLOAD_BYTES / 1024 / 1024)} MB`);
        } else if (part.fieldname === "options") {
          try { rawOptions = JSON.parse(String(part.value)); } catch { throw badRequest("options must be JSON"); }
        }
      }
      if (!fileBuf) throw badRequest("Attach a CSV file in the `file` field");
      rows = parseCsv(fileBuf);
    } else {
      const body = parse(z.object({ rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]).transform(String))).min(1).max(10000), options: z.unknown().optional() }), req.body);
      rows = body.rows as Record<string, string>[];
      rawOptions = body.options ?? {};
    }
    const opts = parse(optionsSchema, rawOptions);
    const job = await createBulkJob(ctx.orgId, ctx.userId, rows, opts, ctx.ip);
    return reply.code(202).send(job);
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
