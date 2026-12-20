import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { can, formatSerial, normalizeSerial, normalizeStyle, REPORT_STATUSES, VERIFY_RESULTS, verifyBatchInput } from "@qr/shared";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { badRequest } from "../errors.js";
import { audit } from "../services/audit.js";
import { assertFeature } from "../services/plans.js";
import { renderPdfSheet } from "../services/export.js";
import { csvName, getTypedQr, sendCsv } from "../services/toolkit.js";
import {
  batchCsv, batchLabels, checksCsv, createBatch, listBatches, listChecks, listReports, readVerify, serialDetail, setBatchVoided, setReportStatus, setSerialVoided, verifySummary,
} from "../services/verify.js";

const T = ["verify", "a product verification code"] as const;
const batchParams = z.object({ id: z.uuid(), batchId: z.uuid() });
const serialParams = z.object({ id: z.uuid(), serial: z.string().max(20) });
const serialOf = (raw: string) => {
  const s = normalizeSerial(raw);
  if (!s) throw badRequest("A serial has 10 letters and numbers, like 7KQ2M-9XD4P");
  return s;
};

/** The brand's side of product verification: label batches, printing files, serial lookup, suspicious checks, reports. */
export async function verifyRoutes(app: FastifyInstance) {
  app.get("/qr/:id/verify/summary", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => verifySummary(db, await getTypedQr(db, ctx.orgId, id, ...T)));
  });

  app.get("/qr/:id/verify/batches", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx(async (db) => ({ items: await listBatches(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id) }));
  });

  app.post("/qr/:id/verify/batches", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id } = parse(idParam, req.params);
    const input = parse(verifyBatchInput, req.body);
    const b = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const batch = await createBatch(db, qr, input as any, ctx.userId!);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "verify.batch_created", targetType: "verify_batch", targetId: batch.id, meta: { quantity: input.quantity, withPin: input.withPin }, ip: ctx.ip });
      return batch;
    });
    return reply.code(201).send(b);
  });

  app.patch("/qr/:id/verify/batches/:batchId", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id, batchId } = parse(batchParams, req.params);
    const { voided } = parse(z.object({ voided: z.boolean() }), req.body);
    return ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const b = await setBatchVoided(db, qr.id, batchId, voided);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: voided ? "verify.batch_voided" : "verify.batch_restored", targetType: "verify_batch", targetId: batchId, ip: ctx.ip });
      return b;
    });
  });

  /** Printable A4 label sheets. PINs are printed only for owners and admins who ask for them (`pins=1`). */
  app.get("/qr/:id/verify/batches/:batchId/labels.pdf", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id, batchId } = parse(batchParams, req.params);
    const q = parse(z.object({ part: z.coerce.number().int().min(1).default(1), pins: z.enum(["0", "1"]).default("0") }), req.query);
    const withPins = q.pins === "1";
    if (withPins && !can(ctx.role, "qr:delete")) throw badRequest("Only owners and admins can print scratch PINs");
    const { qr, data } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const data = await batchLabels(db, qr, batchId, q.part, withPins);
      if (withPins) await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "verify.pins_exported", targetType: "verify_batch", targetId: batchId, meta: { part: q.part }, ip: ctx.ip });
      return { qr, data };
    });
    if (q.part > data.parts) throw badRequest(`This batch has ${data.parts} part${data.parts === 1 ? "" : "s"}`);
    const p = readVerify(qr);
    const style = normalizeStyle(qr.style);
    const pdf = await renderPdfSheet(data.labels.map((l) => ({
      name: formatSerial(l.serial), content: l.url, style,
      caption: l.pin ? `PIN ${l.pin} (hide under scratch panel)` : `Scan to check it's genuine · ${p?.brand || p?.title || qr.name}`,
    })));
    const file = csvName(`${qr.name}-${data.batch.label}${data.parts > 1 ? `-part${q.part}` : ""}`, "labels").replace(/\.csv$/, ".pdf");
    return reply.type("application/pdf").header("Content-Disposition", `attachment; filename="${file}"`).header("X-Label-Parts", String(data.parts)).send(pdf);
  });

  /** Serial list for a printing house (all plans: you need it to print). */
  app.get("/qr/:id/verify/batches/:batchId/serials.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id, batchId } = parse(batchParams, req.params);
    const { pins } = parse(z.object({ pins: z.enum(["0", "1"]).default("0") }), req.query);
    if (pins === "1" && !can(ctx.role, "qr:delete")) throw badRequest("Only owners and admins can export scratch PINs");
    const { csv, label, name } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const r = await batchCsv(db, qr, batchId, pins === "1");
      if (pins === "1") await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "verify.pins_exported", targetType: "verify_batch", targetId: batchId, ip: ctx.ip });
      return { ...r, name: qr.name };
    });
    return sendCsv(reply, `${name}-${label}`, "serials", csv);
  });

  app.get("/qr/:id/verify/serials/:serial", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id, serial } = parse(serialParams, req.params);
    return ctx.tx(async (db) => serialDetail(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, serialOf(serial)));
  });

  app.patch("/qr/:id/verify/serials/:serial", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id, serial } = parse(serialParams, req.params);
    const { voided } = parse(z.object({ voided: z.boolean() }), req.body);
    const s = serialOf(serial);
    return ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      const r = await setSerialVoided(db, qr.id, s, voided);
      await audit(db, { orgId: ctx.orgId, actorUserId: ctx.userId, action: voided ? "verify.serial_voided" : "verify.serial_restored", targetType: "qr", targetId: qr.id, meta: { serial: s }, ip: ctx.ip });
      return r;
    });
  });

  app.get("/qr/:id/verify/checks", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ result: z.enum([...VERIFY_RESULTS, "flagged"]).optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(200).optional() }), req.query);
    return ctx.tx(async (db) => listChecks(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, q));
  });

  app.get("/qr/:id/verify/checks.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const { csv, name } = await ctx.tx(async (db) => {
      const qr = await getTypedQr(db, ctx.orgId, id, ...T);
      await assertFeature(db, ctx.orgId, "solutionsExport", "Exporting verification checks");
      return { csv: await checksCsv(db, qr.id), name: qr.name };
    });
    return sendCsv(reply, name, "checks", csv);
  });

  app.get("/qr/:id/verify/reports", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ status: z.enum(REPORT_STATUSES).optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(200).optional() }), req.query);
    return ctx.tx(async (db) => listReports(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, q));
  });

  app.patch("/qr/:id/verify/reports/:reportId", async (req) => {
    const ctx = await requireOrg(req, "qr:write");
    const { id, reportId } = parse(z.object({ id: z.uuid(), reportId: z.uuid() }), req.params);
    const { status } = parse(z.object({ status: z.enum(REPORT_STATUSES) }), req.body);
    return ctx.tx(async (db) => setReportStatus(db, (await getTypedQr(db, ctx.orgId, id, ...T)).id, reportId, status));
  });
}
