import crypto from "node:crypto";
import {
  formatSerial, LABELS_PER_PDF, SERIAL_ALPHABET, SERIAL_LENGTH, verifyPayload,
  type ReportStatus, type VerifyBatch, type VerifyBatchInput, type VerifyCheck, type VerifyPayload, type VerifyReport, type VerifyResult, type VerifySerial, type VerifySummary,
} from "@qr/shared";
import { many, one, system, type Db } from "../db.js";
import { notFound } from "../errors.js";
import { allPages, toCsv } from "./csv.js";
import { decryptSecret, encryptSecret } from "./secrets.js";
import { getOrgPlan } from "./plans.js";
import { assertCount } from "./toolkit.js";
import { shortUrl } from "./qr.js";
import { notify, once } from "./notifications.js";
import { ipHash } from "./publicKit.js";

export function readVerify(qr: { payload: unknown }): VerifyPayload | null {
  const r = verifyPayload.safeParse(qr.payload);
  return r.success ? r.data : null;
}

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
const day = (d: unknown) => (d ? new Date(d as string).toISOString().slice(0, 10) : null);

/** Uniform random serial from the Crockford alphabet (rejection-free: 32 symbols = 5 bits per byte). */
export function newSerial(): string {
  const b = crypto.randomBytes(SERIAL_LENGTH);
  let s = "";
  for (let i = 0; i < SERIAL_LENGTH; i++) s += SERIAL_ALPHABET[b[i]! & 31];
  return s;
}
const newPin = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");

/** The link printed in each label's QR code. */
export const labelUrl = (shortCode: string, serial: string) => `${shortUrl(shortCode)}/v/${serial}`;

function mapBatch(r: any): VerifyBatch {
  return { id: r.id, label: r.label, quantity: r.quantity, withPin: r.with_pin, lot: r.lot, expiresOn: day(r.expires_on), voided: !!r.voided_at, checked: r.checked ?? 0, flagged: r.flagged ?? 0, createdAt: iso(r.created_at)! };
}

export async function listBatches(db: Db, qrId: string): Promise<VerifyBatch[]> {
  const rows = await many(db,
    `SELECT b.*, (SELECT count(*)::int FROM verify_serials s WHERE s.batch_id=b.id AND s.checks > 0) AS checked,
            (SELECT count(DISTINCT c.serial_id)::int FROM verify_checks c JOIN verify_serials s ON s.id=c.serial_id WHERE s.batch_id=b.id AND c.result='warning') AS flagged
       FROM verify_batches b WHERE b.qr_id=$1 ORDER BY b.created_at DESC LIMIT 500`, [qrId]);
  return rows.map(mapBatch);
}

/** Create a batch of labels; serials are random and unique per code (a clash is simply retried). */
export async function createBatch(db: Db, qr: any, input: Required<VerifyBatchInput>, userId: string): Promise<VerifyBatch> {
  const used = (await one(db, `SELECT count(*)::int AS n FROM verify_serials WHERE org_id=$1`, [qr.org_id]))!.n;
  await assertCount(db, qr.org_id, "verifySerials", used, input.quantity, "Product verification labels");
  const b = (await one(db,
    `INSERT INTO verify_batches (org_id, qr_id, label, quantity, with_pin, lot, expires_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [qr.org_id, qr.id, input.label, input.quantity, input.withPin, input.lot || null, input.expiresOn || null, userId]))!;
  let left = input.quantity;
  for (let guard = 0; left > 0 && guard < 20; guard++) {
    const n = Math.min(left, 1000);
    const serials = Array.from({ length: n }, newSerial);
    const pins = input.withPin ? serials.map(() => encryptSecret(newPin())) : serials.map(() => null);
    const r = await db.query(
      `INSERT INTO verify_serials (org_id, qr_id, batch_id, serial, pin_enc) SELECT $1, $2, $3, s, p FROM unnest($4::text[], $5::text[]) AS t(s, p) ON CONFLICT (qr_id, serial) DO NOTHING`,
      [qr.org_id, qr.id, b.id, serials, pins]);
    left -= r.rowCount ?? 0;
  }
  return mapBatch(b);
}

export async function setBatchVoided(db: Db, qrId: string, batchId: string, voided: boolean): Promise<VerifyBatch> {
  const b = await one(db, `UPDATE verify_batches SET voided_at = CASE WHEN $3 THEN coalesce(voided_at, now()) ELSE NULL END WHERE id=$1 AND qr_id=$2 RETURNING *`, [batchId, qrId, voided]);
  if (!b) throw notFound("Batch");
  return mapBatch(b);
}

export async function getBatch(db: Db, qrId: string, batchId: string) {
  const b = await one(db, `SELECT * FROM verify_batches WHERE id=$1 AND qr_id=$2`, [batchId, qrId]);
  if (!b) throw notFound("Batch");
  return b;
}

/** Labels for one PDF part (LABELS_PER_PDF per part, in serial order). */
export async function batchLabels(db: Db, qr: any, batchId: string, part: number, withPins: boolean) {
  const b = await getBatch(db, qr.id, batchId);
  const rows = await many(db, `SELECT serial, pin_enc FROM verify_serials WHERE batch_id=$1 ORDER BY serial LIMIT ${LABELS_PER_PDF} OFFSET ${(part - 1) * LABELS_PER_PDF}`, [batchId]);
  return {
    batch: b,
    parts: Math.max(1, Math.ceil(b.quantity / LABELS_PER_PDF)),
    labels: rows.map((r) => ({ serial: r.serial, url: labelUrl(qr.short_code, r.serial), pin: withPins && r.pin_enc ? decryptSecret(r.pin_enc) : null })),
  };
}

/** The printing-house file: serial, link and (for owners and admins) the scratch PIN. */
export async function batchCsv(db: Db, qr: any, batchId: string, withPins: boolean): Promise<{ csv: string; label: string }> {
  const b = await getBatch(db, qr.id, batchId);
  const rows = await many(db, `SELECT serial, pin_enc FROM verify_serials WHERE batch_id=$1 ORDER BY serial`, [batchId]);
  const head = ["Serial", "Link", ...(b.with_pin && withPins ? ["PIN"] : []), "Lot", "Expires"];
  return {
    label: b.label,
    csv: toCsv(head, rows.map((r) => [formatSerial(r.serial), labelUrl(qr.short_code, r.serial), ...(b.with_pin && withPins ? [r.pin_enc ? decryptSecret(r.pin_enc) : ""] : []), b.lot, day(b.expires_on)])),
  };
}

function mapSerial(r: any): VerifySerial {
  return { serial: r.serial, batchId: r.batch_id, batchLabel: r.batch_label, withPin: !!r.pin_enc || r.with_pin === true, voided: !!(r.voided_at || r.batch_voided_at), checks: r.checks, devices: r.devices, firstCheckedAt: iso(r.first_checked_at), lastCheckedAt: iso(r.last_checked_at), pinUsedAt: iso(r.pin_used_at) };
}

export async function serialDetail(db: Db, qrId: string, serial: string): Promise<{ serial: VerifySerial; checks: VerifyCheck[] }> {
  const r = await one(db, `SELECT s.*, b.label AS batch_label, b.with_pin, b.voided_at AS batch_voided_at FROM verify_serials s JOIN verify_batches b ON b.id=s.batch_id WHERE s.qr_id=$1 AND s.serial=$2`, [qrId, serial]);
  if (!r) throw notFound("Serial");
  const checks = await many(db, `SELECT * FROM verify_checks WHERE serial_id=$1 ORDER BY created_at DESC LIMIT 100`, [r.id]);
  return { serial: mapSerial(r), checks: checks.map((c) => ({ id: c.id, serial: c.serial, result: c.result, batchLabel: r.batch_label, country: c.country, createdAt: iso(c.created_at)! })) };
}

export async function setSerialVoided(db: Db, qrId: string, serial: string, voided: boolean) {
  const r = await one(db, `UPDATE verify_serials SET voided_at = CASE WHEN $3 THEN coalesce(voided_at, now()) ELSE NULL END WHERE qr_id=$1 AND serial=$2 RETURNING id`, [qrId, serial, voided]);
  if (!r) throw notFound("Serial");
  return serialDetail(db, qrId, serial);
}

export async function listChecks(db: Db, qrId: string, q: { result?: VerifyResult | "flagged"; page?: number; pageSize?: number }) {
  const where = ["c.qr_id=$1"];
  const vals: unknown[] = [qrId];
  if (q.result === "flagged") where.push(`c.result IN ('warning','void','unknown','pin_wrong')`);
  else if (q.result) { vals.push(q.result); where.push(`c.result=$${vals.length}`); }
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM verify_checks c WHERE ${where.join(" AND ")}`, vals))!.n;
  const rows = await many(db, `SELECT c.*, b.label AS batch_label FROM verify_checks c LEFT JOIN verify_serials s ON s.id=c.serial_id LEFT JOIN verify_batches b ON b.id=s.batch_id WHERE ${where.join(" AND ")} ORDER BY c.created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  const items: VerifyCheck[] = rows.map((c) => ({ id: c.id, serial: c.serial, result: c.result, batchLabel: c.batch_label, country: c.country, createdAt: iso(c.created_at)! }));
  return { items, total, page, pageSize };
}

export async function checksCsv(db: Db, qrId: string) {
  const all = await allPages((page) => listChecks(db, qrId, { page, pageSize: 200 }));
  return toCsv(["Time", "Serial", "Result", "Batch", "Country"], all.map((c) => [c.createdAt, formatSerial(c.serial), c.result, c.batchLabel, c.country]));
}

const mapReport = (r: any): VerifyReport => ({ id: r.id, serial: r.serial, place: r.place, phone: r.phone, comment: r.comment, status: r.status, createdAt: iso(r.created_at)! });

export async function listReports(db: Db, qrId: string, q: { status?: ReportStatus; page?: number; pageSize?: number }) {
  const vals: unknown[] = [qrId];
  let where = "qr_id=$1";
  if (q.status) { vals.push(q.status); where += ` AND status=$2`; }
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM verify_reports WHERE ${where}`, vals))!.n;
  const rows = await many(db, `SELECT * FROM verify_reports WHERE ${where} ORDER BY created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  return { items: rows.map(mapReport), total, page, pageSize };
}

export async function setReportStatus(db: Db, qrId: string, id: string, status: ReportStatus) {
  const r = await one(db, `UPDATE verify_reports SET status=$3 WHERE id=$1 AND qr_id=$2 RETURNING *`, [id, qrId, status]);
  if (!r) throw notFound("Report");
  return mapReport(r);
}

export async function verifySummary(db: Db, qr: any): Promise<VerifySummary> {
  const r = (await one(db,
    `SELECT (SELECT count(*)::int FROM verify_serials WHERE qr_id=$1) AS serials,
            (SELECT count(*)::int FROM verify_serials WHERE org_id=$2) AS org_serials,
            (SELECT count(*)::int FROM verify_batches WHERE qr_id=$1) AS batches,
            (SELECT count(*)::int FROM verify_serials WHERE qr_id=$1 AND checks > 0) AS checked,
            (SELECT count(*)::int FROM verify_checks WHERE qr_id=$1 AND created_at >= date_trunc('month', now())) AS month,
            (SELECT count(*)::int FROM verify_checks WHERE qr_id=$1 AND result='genuine' AND created_at >= now() - interval '30 days') AS genuine,
            (SELECT count(*)::int FROM verify_checks WHERE qr_id=$1 AND result IN ('warning','void','pin_wrong') AND created_at >= now() - interval '30 days') AS flagged,
            (SELECT count(*)::int FROM verify_checks WHERE qr_id=$1 AND result='unknown' AND created_at >= now() - interval '30 days') AS unknown,
            (SELECT count(*)::int FROM verify_reports WHERE qr_id=$1 AND status <> 'closed') AS reports`, [qr.id, qr.org_id]))!;
  const { plan } = await getOrgPlan(db, qr.org_id);
  return { serials: r.serials, serialsLimit: plan.limits.verifySerials, batches: r.batches, checked: r.checked, checksThisMonth: r.month, genuine30d: r.genuine, flagged30d: r.flagged, unknown30d: r.unknown, openReports: r.reports };
}

// ---------------------------------------------------------------- public side

/** Wrong scratch PINs per serial in an hour before it stops accepting guesses. */
export const PIN_TRIES_PER_HOUR = 5;

export type CheckOutcome =
  | { result: "unknown" }
  | { result: "void"; batch: any }
  | { result: "needs_pin"; batch: any; serial: any }
  | { result: "pin_wrong"; batch: any; serial: any; locked: boolean }
  | { result: "genuine" | "warning"; batch: any; serial: any; reason: "first" | "repeat_same_phone" | "few_phones" | "many_phones" | "pin_first" | "pin_same_phone" | "pin_reused" };

/**
 * Look up a serial for a buyer. GET (no PIN given) shows the result directly for batches without PINs and asks for
 * the PIN otherwise; each answer is recorded so the brand sees suspicious patterns.
 */
export async function checkSerial(qr: any, p: VerifyPayload, serial: string, ctx: { device: string; ip: string; country: string | null; pin?: string }): Promise<CheckOutcome> {
  return system(async (db) => {
    const s = await one(db, `SELECT * FROM verify_serials WHERE qr_id=$1 AND serial=$2 FOR UPDATE`, [qr.id, serial]);
    const record = (result: VerifyResult, serialId: string | null) =>
      db.query(`INSERT INTO verify_checks (org_id, qr_id, serial_id, serial, result, device_hash, ip_hash, country) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [qr.org_id, qr.id, serialId, serial, result, ctx.device, ipHash("verify", ctx.ip), ctx.country]);
    if (!s) { await record("unknown", null); return { result: "unknown" }; }
    const batch = (await one(db, `SELECT * FROM verify_batches WHERE id=$1`, [s.batch_id]))!;
    if (s.voided_at || batch.voided_at) { await record("void", s.id); return { result: "void", batch }; }

    const seenBefore = !!(await one(db, `SELECT 1 FROM verify_checks WHERE serial_id=$1 AND device_hash=$2 LIMIT 1`, [s.id, ctx.device]));
    const touch = async (result: VerifyResult, claimPin = false) => {
      await db.query(`UPDATE verify_serials SET checks=checks+1, devices=devices+$2, first_checked_at=coalesce(first_checked_at, now()), last_checked_at=now()${claimPin ? ", pin_used_at=now(), pin_device_hash=$3" : ""} WHERE id=$1`, claimPin ? [s.id, seenBefore ? 0 : 1, ctx.device] : [s.id, seenBefore ? 0 : 1]);
      await record(result, s.id);
      return (await one(db, `SELECT * FROM verify_serials WHERE id=$1`, [s.id]))!;
    };

    if (s.pin_enc) {
      if (ctx.pin === undefined) return { result: "needs_pin", batch, serial: s };
      const fails = (await one(db, `SELECT count(*)::int AS n FROM verify_checks WHERE serial_id=$1 AND result='pin_wrong' AND created_at > now() - interval '1 hour'`, [s.id]))!.n;
      if (fails >= PIN_TRIES_PER_HOUR) return { result: "pin_wrong", batch, serial: s, locked: true };
      const want = decryptSecret(s.pin_enc);
      const given = ctx.pin.replace(/\D/g, "");
      const ok = given.length === want.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want));
      if (!ok) { await record("pin_wrong", s.id); return { result: "pin_wrong", batch, serial: s, locked: fails + 1 >= PIN_TRIES_PER_HOUR }; }
      if (!s.pin_used_at) {
        const row = await touch("genuine", true);
        return { result: "genuine", batch, serial: row, reason: "pin_first" };
      }
      if (s.pin_device_hash === ctx.device) return { result: "genuine", batch, serial: await touch("genuine"), reason: "pin_same_phone" };
      const row = await touch("warning");
      await alertOnce(db, qr, serial);
      return { result: "warning", batch, serial: row, reason: "pin_reused" };
    }

    const devicesAfter = s.devices + (seenBefore ? 0 : 1);
    if (devicesAfter > p.warnAfterDevices) {
      const row = await touch("warning");
      await alertOnce(db, qr, serial);
      return { result: "warning", batch, serial: row, reason: "many_phones" };
    }
    const reason = s.checks === 0 ? "first" : seenBefore && s.devices <= 1 ? "repeat_same_phone" : "few_phones";
    return { result: "genuine", batch, serial: await touch("genuine"), reason };
  });
}

/** Tell owners and admins (at most once a day per code) that a label looks copied. */
async function alertOnce(db: Db, qr: any, serial: string) {
  await once(db, qr.org_id, `verify-warn-${qr.id}-${new Date().toISOString().slice(0, 10)}`, () =>
    notify(db, qr.org_id, { roles: ["owner", "admin"] }, {
      type: "verify.suspicious", email: true, link: `/codes/${qr.id}`, title: `Possible copied label on "${qr.name}"`,
      body: `Serial ${formatSerial(serial)} was checked in a way that suggests the label was copied (a reused PIN or many different phones). Open the code to see all suspicious checks.`,
    }));
}

export async function addReport(qr: any, r: { serial: string | null; place: string; phone: string | null; comment: string; ip: string }): Promise<"ok" | "too_many"> {
  return system(async (db) => {
    const ih = ipHash("verify-report", r.ip);
    const recent = (await one(db, `SELECT count(*)::int AS n FROM verify_reports WHERE qr_id=$1 AND ip_hash=$2 AND created_at > now() - interval '1 day'`, [qr.id, ih]))!.n;
    if (recent >= 5) return "too_many";
    await db.query(`INSERT INTO verify_reports (org_id, qr_id, serial, place, phone, comment, ip_hash) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [qr.org_id, qr.id, r.serial, r.place || null, r.phone, r.comment || null, ih]);
    await once(db, qr.org_id, `verify-report-${qr.id}-${new Date().toISOString().slice(0, 13)}`, () =>
      notify(db, qr.org_id, { roles: ["owner", "admin"] }, {
        type: "verify.report", email: true, link: `/codes/${qr.id}`, title: `Counterfeit report on "${qr.name}"`,
        body: `A buyer reported a suspected fake${r.serial ? ` (serial ${formatSerial(r.serial)})` : ""}${r.place ? ` bought at ${r.place}` : ""}.`,
      }));
    return "ok";
  });
}
