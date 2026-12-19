import archiver from "archiver";
import { PassThrough } from "node:stream";
import { parse } from "csv-parse/sync";
import { QR_TYPES, normalizeStyle, payloadSchemas, type QrType, type BulkJob } from "@qr/shared";
import { one, many, system, tx, type Db } from "../db.js";
import { badRequest, planLimit } from "../errors.js";
import { audit } from "./audit.js";
import { enqueue } from "./jobs.js";
import { getOrgPlan, getUsage } from "./plans.js";
import { assertRefs, createQr, encodedFor } from "./qr.js";
import { renderExport, renderPdfSheet, MIME, type ExportFormat } from "./export.js";
import { storage } from "./storage.js";
import { toCsv } from "./analytics.js";

export function mapJob(r: any): BulkJob {
  return {
    id: r.id,
    status: r.status,
    total: r.total,
    processed: r.processed,
    failed: r.failed,
    format: r.format,
    kind: r.kind,
    resultFileId: r.result_file_id,
    error: r.error,
    createdAt: new Date(r.created_at).toISOString(),
    finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
  };
}

const NUMERIC = new Set(["latitude", "longitude"]);
const BOOL = new Set(["hidden"]);

/** Turn a CSV row into {name, type, payload, tags}. Column names match payload field names, e.g. `url`, `ssid`, `firstName`. */
export function rowToInput(row: Record<string, string>, defaultType: QrType, index: number) {
  const norm: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) norm[k.trim()] = typeof v === "string" ? v.trim() : v;
  const type = (norm.type || defaultType) as QrType;
  if (!QR_TYPES.includes(type)) throw new Error(`Unknown type "${norm.type}"`);
  const schema: any = payloadSchemas[type];
  const shape = schema.shape ?? {};
  const keys = Object.keys(shape);
  const payload: Record<string, unknown> = {};
  for (const key of keys) {
    const v = norm[key] ?? norm[key.toLowerCase()];
    if (v === undefined || v === "") continue;
    payload[key] = NUMERIC.has(key) ? Number(v) : BOOL.has(key) ? /^(true|yes|1)$/i.test(v) : v;
  }
  // Convenience: a single "content" column works for url/text.
  if (type === "url" && !payload.url && norm.content) payload.url = norm.content;
  if (type === "text" && !payload.text && norm.content) payload.text = norm.content;
  const name = norm.name || (payload.url as string) || (payload.title as string) || `Code ${index + 1}`;
  const tags = norm.tags ? norm.tags.split(/[;|]/).map((t) => t.trim()).filter(Boolean).slice(0, 20) : [];
  return { name: String(name).slice(0, 120), type, payload, tags, ...(norm.category ? { category: norm.category.slice(0, 60) } : {}) };
}

export function parseCsv(buf: Buffer): Record<string, string>[] {
  try {
    return parse(buf, { columns: true, skip_empty_lines: true, bom: true, relax_column_count: true, trim: true });
  } catch (e: any) {
    throw badRequest(`Could not read the CSV file: ${e.message}`);
  }
}

export interface BulkOptions {
  kind: "static" | "dynamic";
  format: ExportFormat;
  defaultType: QrType;
  style?: unknown;
  folderId?: string | null;
  size?: number;
  campaignId?: string | null;
  branchId?: string | null;
  clientId?: string | null;
  category?: string | null;
}

export async function createBulkJob(orgId: string, userId: string | null, rows: Record<string, string>[], opts: BulkOptions, ip?: string) {
  if (!rows.length) throw badRequest("The file has no rows");
  const style = normalizeStyle(opts.style ?? {});
  return tx({ orgId, userId }, async (db) => {
    const { plan } = await getOrgPlan(db, orgId);
    if (plan.limits.bulkMaxRows <= 0) throw planLimit(`Bulk generation is not included in the ${plan.name} plan. Upgrade to use it.`);
    if (rows.length > plan.limits.bulkMaxRows) throw planLimit(`Your ${plan.name} plan allows up to ${plan.limits.bulkMaxRows} rows per bulk job; this file has ${rows.length}.`);
    if (style.logo && !plan.limits.customLogo) throw planLimit("Logos are not included in your plan");
    const usage = await getUsage(db, orgId);
    const cap = opts.kind === "dynamic" ? plan.limits.maxDynamicQr : plan.limits.maxStaticQr;
    const used = opts.kind === "dynamic" ? usage.dynamicQr : usage.staticQr;
    if (cap >= 0 && used + rows.length > cap)
      throw planLimit(`This job would create ${rows.length} ${opts.kind} codes but your plan has room for ${Math.max(0, cap - used)} more.`);
    if (opts.folderId) {
      const f = await one(db, `SELECT 1 FROM folders WHERE id=$1 AND org_id=$2`, [opts.folderId, orgId]);
      if (!f) throw badRequest("Folder not found");
    }
    await assertRefs(db, orgId, opts);
    const job = await one(
      db,
      `INSERT INTO bulk_jobs (org_id, created_by, kind, format, options, total) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [orgId, userId, opts.kind, opts.format, JSON.stringify({ defaultType: opts.defaultType, style, folderId: opts.folderId ?? null, size: opts.size ?? 1024, campaignId: opts.campaignId ?? null, branchId: opts.branchId ?? null, clientId: opts.clientId ?? null, category: opts.category ?? null }), rows.length],
    );
    // Insert items in chunks to keep parameter counts bounded.
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const vals: unknown[] = [];
      const tuples = chunk.map((r, j) => {
        vals.push(job.id, orgId, i + j, JSON.stringify(r));
        const b = vals.length - 3;
        return `($${b},$${b + 1},$${b + 2},$${b + 3})`;
      });
      await db.query(`INSERT INTO bulk_job_items (job_id, org_id, row_index, input) VALUES ${tuples.join(",")}`, vals);
    }
    await audit(db, { orgId, actorUserId: userId, action: "bulk.created", targetType: "bulk_job", targetId: job.id, meta: { rows: rows.length, kind: opts.kind, format: opts.format }, ip });
    return job;
  }).then(async (job) => {
    // The job queue is internal-only under RLS, so it is written in a trusted transaction after the job commits.
    try {
      await system((db) => enqueue(db, "bulk.process", { jobId: job.id, orgId }));
    } catch (e) {
      await system((db) => db.query(`UPDATE bulk_jobs SET status='failed', error='Could not queue the job' WHERE id=$1`, [job.id]));
      throw e;
    }
    return mapJob(job);
  });
}

function zipBuffer(entries: { name: string; data: Buffer }[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const archive = archiver("zip", { zlib: { level: 6 } });
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on("data", (c) => chunks.push(c));
    out.on("end", () => resolve(Buffer.concat(chunks)));
    archive.on("error", reject);
    archive.pipe(out);
    for (const e of entries) archive.append(e.data, { name: e.name });
    archive.finalize();
  });
}

const safeName = (s: string) => s.replace(/[^a-zA-Z0-9._ -]+/g, "_").replace(/\s+/g, "-").slice(0, 60) || "qr";

/** Worker entry point: create every code, render the images and package a ZIP (with a manifest and a printable PDF sheet). */
export async function processBulkJob(jobId: string, orgId: string): Promise<void> {
  const job = await system((db) => one(db, `SELECT * FROM bulk_jobs WHERE id=$1 AND org_id=$2`, [jobId, orgId]));
  if (!job || job.status === "completed") return;
  await system((db) => db.query(`UPDATE bulk_jobs SET status='processing', started_at=coalesce(started_at, now()), error=NULL WHERE id=$1`, [jobId]));
  const opts = job.options as { defaultType: QrType; style: unknown; folderId: string | null; size: number; campaignId?: string | null; branchId?: string | null; clientId?: string | null; category?: string | null };
  const style = normalizeStyle(opts.style);
  const items = await system((db) => many(db, `SELECT * FROM bulk_job_items WHERE job_id=$1 ORDER BY row_index`, [jobId]));
  const files: { name: string; data: Buffer }[] = [];
  const sheet: { name: string; content: string; style: any; caption: string | null }[] = [];
  const manifest: unknown[][] = [];
  const usedNames = new Set<string>();
  let processed = 0, failed = 0;

  try {
    for (const item of items) {
      let qrRow: any = null;
      try {
        if (item.qr_id) {
          qrRow = await system((db) => one(db, `SELECT * FROM qr_codes WHERE id=$1`, [item.qr_id]));
        } else {
          const input = rowToInput(item.input, opts.defaultType, item.row_index);
          const qr = await tx({ orgId, userId: job.created_by }, (db) =>
            createQr(db, orgId, { userId: job.created_by }, { ...input, kind: job.kind, style, folderId: opts.folderId, campaignId: opts.campaignId ?? null, branchId: opts.branchId ?? null, clientId: opts.clientId ?? null, category: (input as any).category ?? opts.category ?? null }, { skipLimitCheck: true, bulkJobId: jobId }),
          );
          await system((db) => db.query(`UPDATE bulk_job_items SET qr_id=$2, error=NULL WHERE id=$1`, [item.id, qr.id]));
          qrRow = await system((db) => one(db, `SELECT * FROM qr_codes WHERE id=$1`, [qr.id]));
        }
        const content = encodedFor(qrRow);
        let base = `${String(item.row_index + 1).padStart(4, "0")}-${safeName(qrRow.name)}`;
        while (usedNames.has(base)) base += "_";
        usedNames.add(base);
        const fmt = job.format as ExportFormat;
        files.push({ name: `codes/${base}.${fmt}`, data: await renderExport(content, style, fmt, opts.size ?? 1024, qrRow.name) });
        sheet.push({ name: qrRow.name, content, style, caption: qrRow.short_code ? content : null });
        manifest.push([item.row_index + 1, qrRow.id, qrRow.name, qrRow.type, qrRow.kind, qrRow.kind === "dynamic" ? content : "", `codes/${base}.${fmt}`, "ok", ""]);
        processed++;
      } catch (e: any) {
        failed++;
        const msg = e?.details ? `${e.message}: ${JSON.stringify(e.details).slice(0, 300)}` : String(e?.message ?? e);
        await system((db) => db.query(`UPDATE bulk_job_items SET error=$2 WHERE id=$1`, [item.id, msg.slice(0, 500)]));
        manifest.push([item.row_index + 1, "", item.input?.name ?? "", item.input?.type ?? opts.defaultType, job.kind, "", "", "error", msg]);
      }
      if ((processed + failed) % 25 === 0)
        await system((db) => db.query(`UPDATE bulk_jobs SET processed=$2, failed=$3 WHERE id=$1`, [jobId, processed, failed]));
    }
    files.push({ name: "manifest.csv", data: Buffer.from(toCsv(["row", "qr_id", "name", "type", "kind", "short_url", "file", "status", "error"], manifest)) });
    if (sheet.length) files.push({ name: "print-sheet.pdf", data: await renderPdfSheet(sheet) });
    const zip = await zipBuffer(files);
    const key = `orgs/${orgId}/bulk/${jobId}.zip`;
    await storage.put(key, zip, "application/zip");
    await system(async (db) => {
      const file = await one(
        db,
        `INSERT INTO files (org_id, kind, filename, mime, size_bytes, storage_key, created_by) VALUES ($1,'bulk_export',$2,'application/zip',$3,$4,$5) RETURNING id`,
        [orgId, `qr-bulk-${jobId.slice(0, 8)}.zip`, zip.length, key, job.created_by],
      );
      await db.query(
        `UPDATE bulk_jobs SET status=$2, processed=$3, failed=$4, result_file_id=$5, finished_at=now(), error=$6 WHERE id=$1`,
        [jobId, processed === 0 ? "failed" : "completed", processed, failed, file.id, processed === 0 ? "No rows could be converted. See manifest.csv for details." : null],
      );
    });
  } catch (e: any) {
    await system((db) => db.query(`UPDATE bulk_jobs SET status='failed', processed=$2, failed=$3, error=$4, finished_at=now() WHERE id=$1`, [jobId, processed, failed, String(e?.message ?? e).slice(0, 500)]));
    throw e;
  }
}

export { MIME };
