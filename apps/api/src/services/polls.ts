import crypto from "node:crypto";
import { pollCsv, pollPayload, summarizePoll, type PollAnswers, type PollPayload, type PollResults } from "@qr/shared";
import { config } from "../config.js";
import { many, one, system, type Db } from "../db.js";
import { badRequest, notFound, planLimit } from "../errors.js";
import { getOrgPlan, unlimited } from "./plans.js";
import { notify, once } from "./notifications.js";

/** Poll limits for a workspace's plan: questions per poll. */
export async function assertPollFitsPlan(db: Db, orgId: string, payload: any): Promise<void> {
  const { plan } = await getOrgPlan(db, orgId);
  const max = plan.limits.pollQuestions;
  const n = Array.isArray(payload?.questions) ? payload.questions.length : 0;
  if (!unlimited(max) && n > max)
    throw planLimit(`Your ${plan.name} plan allows ${max} questions per poll. Remove ${n - max} or upgrade for more.`, { feature: "pollQuestions", planId: plan.id });
}

export function parsePoll(payload: unknown): PollPayload {
  return pollPayload.parse(payload);
}

/** A poll code of the caller's org (RLS already limits what is visible). */
export async function getPollQr(db: Db, orgId: string, id: string) {
  const r = await one(db, `SELECT * FROM qr_codes WHERE id=$1 AND org_id=$2`, [id, orgId]);
  if (!r) throw notFound("QR code");
  if (r.type !== "poll") throw badRequest("This QR code is not a poll");
  return r;
}

type Row = { answers: PollAnswers; created_at: Date };
const toResp = (r: Row) => ({ answers: r.answers, createdAt: r.created_at });

export async function pollResults(db: Db, qr: any, opts: { includeText?: boolean } = {}): Promise<PollResults> {
  const rows = await many<Row>(db, `SELECT answers, created_at FROM poll_responses WHERE qr_id=$1 ORDER BY created_at DESC`, [qr.id]);
  return summarizePoll(parsePoll(qr.payload).questions, rows.map(toResp), { includeText: opts.includeText });
}

export async function pollResponsesCsv(db: Db, qr: any): Promise<string> {
  const rows = await many<Row>(db, `SELECT answers, created_at FROM poll_responses WHERE qr_id=$1 ORDER BY created_at ASC`, [qr.id]);
  return pollCsv(parsePoll(qr.payload).questions, rows.map(toResp));
}

// ---------------- anonymous participants ----------------

const hmac = (purpose: string, v: string) => crypto.createHmac("sha256", config.SCAN_HASH_SALT).update(`${purpose}|${v}`).digest("hex").slice(0, 40);
export const deviceHash = (qrId: string, deviceId: string) => hmac(`poll-device|${qrId}`, deviceId);
export const ipHash = (qrId: string, ip: string) => hmac(`poll-ip|${qrId}`, ip);

export const newDeviceId = () => crypto.randomBytes(16).toString("base64url");
export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** Minimum time between opening the page and submitting (humans can't answer faster; simple bots do). */
export const MIN_FILL_MS = 1500;
/** A form older than this must be reloaded. */
export const MAX_FORM_AGE_MS = 12 * 3600_000;
/** Submissions from one network (IP) per poll per 10 minutes. High enough for a room on one Wi-Fi, low enough to stop a flood. */
export const IP_WINDOW_MAX = 150;

const formKey = () => crypto.createHash("sha256").update(`poll-form|${config.JWT_SECRET}`).digest();

/** Signed form token: proves the submission came from a page we served for this code, and when. */
export function signFormToken(code: string, deviceId: string, now = Date.now()): string {
  const body = `${code}.${now}.${deviceId}`;
  const sig = crypto.createHmac("sha256", formKey()).update(body).digest("base64url");
  return `${now}.${deviceId}.${sig}`;
}

export function verifyFormToken(code: string, token: unknown, now = Date.now()): { ok: true; deviceId: string; issuedAt: number } | { ok: false; reason: "invalid" | "expired" | "too_fast" } {
  if (typeof token !== "string" || token.length > 200) return { ok: false, reason: "invalid" };
  const [ts, deviceId, sig] = token.split(".");
  if (!ts || !deviceId || !sig || !/^\d{10,16}$/.test(ts) || !DEVICE_ID_RE.test(deviceId)) return { ok: false, reason: "invalid" };
  const expect = crypto.createHmac("sha256", formKey()).update(`${code}.${ts}.${deviceId}`).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: "invalid" };
  const issuedAt = Number(ts);
  if (now - issuedAt > MAX_FORM_AGE_MS || issuedAt - now > 60_000) return { ok: false, reason: "expired" };
  if (now - issuedAt < MIN_FILL_MS) return { ok: false, reason: "too_fast" };
  return { ok: true, deviceId, issuedAt };
}

export async function hasResponded(qrId: string, deviceId: string): Promise<boolean> {
  return !!(await system((db) => one(db, `SELECT 1 FROM poll_responses WHERE qr_id=$1 AND device_hash=$2 LIMIT 1`, [qrId, deviceHash(qrId, deviceId)])));
}

export type SubmitOutcome = "ok" | "duplicate" | "closed" | "limit" | "flood";

/**
 * Store one submission. Runs as a trusted internal (participants have no account) but every check is explicit:
 * the poll is open, one answer per device when the owner asked for it, a per-network flood cap and the plan's monthly quota.
 */
export async function submitPollResponse(qr: { id: string; org_id: string; name: string; payload: any }, deviceId: string, ip: string, answers: PollAnswers): Promise<SubmitOutcome> {
  const poll = parsePoll(qr.payload);
  if (!poll.acceptingResponses) return "closed";
  const dHash = deviceHash(qr.id, deviceId);
  const iHash = ipHash(qr.id, ip);
  return system(async (db) => {
    // Serialise submissions from one device to one poll so a double-tap can't slip past the duplicate check.
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`poll|${qr.id}|${dHash}`]);
    if (poll.oneResponsePerDevice && (await one(db, `SELECT 1 FROM poll_responses WHERE qr_id=$1 AND device_hash=$2 LIMIT 1`, [qr.id, dHash]))) return "duplicate";
    const recent = await one(db, `SELECT count(*)::int AS n FROM poll_responses WHERE qr_id=$1 AND ip_hash=$2 AND created_at > now() - interval '10 minutes'`, [qr.id, iHash]);
    if (recent.n >= IP_WINDOW_MAX) return "flood";
    const { plan } = await getOrgPlan(db, qr.org_id);
    const quota = plan.limits.pollResponsesPerMonth;
    if (!unlimited(quota)) {
      const used = (await one(db, `SELECT count(*)::int AS n FROM poll_responses WHERE org_id=$1 AND created_at >= date_trunc('month', now())`, [qr.org_id])).n;
      if (used >= quota) {
        // Tell the owners once a month that participants are being turned away.
        await once(db, qr.org_id, `poll-quota-${new Date().toISOString().slice(0, 7)}`, () =>
          notify(db, qr.org_id, { roles: ["owner", "admin"] }, {
            type: "poll.quota_reached", email: true, link: "/billing", title: "Your polls reached this month's response limit",
            body: `"${qr.name}" turned a participant away because your ${plan.name} plan allows ${quota} poll responses a month. Upgrade to keep collecting answers.`,
          }));
        return "limit";
      }
    }
    await db.query(`INSERT INTO poll_responses (org_id, qr_id, answers, device_hash, ip_hash) VALUES ($1,$2,$3,$4,$5)`, [qr.org_id, qr.id, JSON.stringify(answers), dHash, iHash]);
    return "ok";
  });
}
