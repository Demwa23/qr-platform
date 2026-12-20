import { normalizeMpesaPhone, type SmsLog } from "@qr/shared";
import { many, one, system, type Db } from "../db.js";
import { config } from "../config.js";
import { getOrgPlan, unlimited } from "./plans.js";

/**
 * Outgoing SMS through the platform's Africa's Talking account (SMS_PROVIDER=africastalking). Every message is
 * logged per workspace and metered by the plan's smsPerMonth limit. Sending never throws: a message that can't go
 * out is logged as skipped or failed so the feature that asked (e.g. a queue) carries on.
 */

export const smsConfigured = () => config.SMS_PROVIDER === "africastalking" && !!config.AT_USERNAME && !!config.AT_API_KEY;

const AT_URL = () => (config.AT_USERNAME === "sandbox" ? "https://api.sandbox.africastalking.com/version1/messaging" : "https://api.africastalking.com/version1/messaging");

export async function smsUsedThisMonth(db: Db, orgId: string): Promise<number> {
  return (await one(db, `SELECT count(*)::int AS n FROM sms_messages WHERE org_id=$1 AND status IN ('pending','sent') AND created_at >= date_trunc('month', now())`, [orgId]))!.n;
}

export type SmsOutcome = "sent" | "failed" | "skipped";

export async function sendSms(o: { orgId: string; qrId?: string | null; refId?: string | null; to: string; message: string }): Promise<SmsOutcome> {
  const phone = normalizeMpesaPhone(o.to);
  const text = o.message.slice(0, 459);
  // Reserve the message (and its place in the month's quota) first, so parallel sends can't overshoot the limit.
  const reserved = await system(async (db) => {
    const log = (status: "pending" | "skipped", error: string | null) =>
      one(db, `INSERT INTO sms_messages (org_id, qr_id, ref_id, to_phone, message, provider, status, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [o.orgId, o.qrId ?? null, o.refId ?? null, phone ?? o.to, text, config.SMS_PROVIDER, status, error]);
    if (!phone) { await log("skipped", "Not a valid Kenyan mobile number"); return null; }
    if (!smsConfigured()) { await log("skipped", "SMS is not set up on this platform"); return null; }
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`sms|${o.orgId}`]);
    const { plan } = await getOrgPlan(db, o.orgId);
    const max = plan.limits.smsPerMonth;
    if (!unlimited(max) && (await smsUsedThisMonth(db, o.orgId)) >= max) { await log("skipped", max === 0 ? `SMS isn't included in the ${plan.name} plan` : "Monthly SMS limit reached"); return null; }
    return (await log("pending", null))!.id as string;
  });
  if (!reserved) return "skipped";

  let status: "sent" | "failed" = "failed";
  let error: string | null = null;
  let messageId: string | null = null;
  let cost: string | null = null;
  try {
    const body = new URLSearchParams({ username: config.AT_USERNAME!, to: `+${phone}`, message: text });
    if (config.AT_SENDER_ID) body.set("from", config.AT_SENDER_ID);
    const res = await fetch(AT_URL(), {
      method: "POST",
      headers: { apiKey: config.AT_API_KEY!, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const json: any = await res.json().catch(() => null);
    const r = json?.SMSMessageData?.Recipients?.[0];
    if (res.ok && r && (r.statusCode === 100 || r.statusCode === 101 || r.statusCode === 102 || /^success$/i.test(r.status))) {
      status = "sent"; messageId = r.messageId ?? null; cost = r.cost ?? null;
    } else {
      error = String(r?.status ?? json?.SMSMessageData?.Message ?? `HTTP ${res.status}`).slice(0, 200);
    }
  } catch (e: any) {
    error = String(e?.message ?? e).slice(0, 200);
  }
  await system((db) => db.query(`UPDATE sms_messages SET status=$2, provider_message_id=$3, cost=$4, error=$5 WHERE id=$1`, [reserved, status, messageId, cost, error]));
  return status;
}

export async function smsLog(db: Db, qrId: string, limit = 50): Promise<SmsLog[]> {
  const rows = await many(db, `SELECT * FROM sms_messages WHERE qr_id=$1 ORDER BY created_at DESC LIMIT ${Math.min(limit, 200)}`, [qrId]);
  return rows.map((r) => ({ id: r.id, to: r.to_phone, message: r.message, status: r.status === "pending" ? "sent" : r.status, error: r.error, cost: r.cost, createdAt: new Date(r.created_at).toISOString() }));
}
