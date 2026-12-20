import crypto from "node:crypto";
import {
  maskPhone, normalizeMpesaPhone, payPayload, SHOP_PAYMENT_STATUS_LABELS,
  type PayPayload, type PaymentAccount, type PaymentAccountInput, type ShopPayment, type ShopPaymentQuery, type ShopPaymentSummary,
} from "@qr/shared";
import { config } from "../config.js";
import { many, one, system, type Db } from "../db.js";
import { AppError, badRequest, conflict, notFound, planLimit, unavailable } from "../errors.js";
import { randomToken, sha256 } from "../security.js";
import { audit } from "./audit.js";
import { getOrgPlan, unlimited } from "./plans.js";
import { decryptSecret, encryptSecret } from "./secrets.js";
import { afterPaymentSettled } from "./paymentHooks.js";

/**
 * Shop payments through Pay QR codes. Money goes straight from the customer to the shop's own Till or Paybill:
 * each workspace connects its own Safaricom Daraja app, and the platform only starts the STK push and records the result.
 */

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

export function mapAccount(r: any): PaymentAccount {
  return {
    id: r.id, name: r.name, provider: "mpesa", environment: r.environment, accountType: r.account_type,
    businessShortCode: r.business_short_code, tillNumber: r.till_number, defaultReference: r.default_reference ?? "",
    hasCredentials: !!(r.consumer_key_enc && r.consumer_secret_enc && r.passkey_enc), consumerKeyHint: r.consumer_key_hint,
    isActive: r.is_active, lastVerifiedAt: iso(r.last_verified_at), lastError: r.last_error,
    ...(r.code_count !== undefined ? { codeCount: Number(r.code_count) } : {}),
    createdAt: iso(r.created_at)!,
  };
}

export function mapShopPayment(r: any, opts: { maskPhone?: boolean } = {}): ShopPayment {
  return {
    id: r.id, qrId: r.qr_id, qrName: r.qr_name ?? null, accountId: r.account_id, accountName: r.account_name ?? null,
    amount: r.amount, currency: "KES", phone: opts.maskPhone ? maskPhone(r.phone) : r.phone, reference: r.reference,
    status: r.status, receipt: r.receipt, resultDesc: r.result_desc, branchId: r.branch_id,
    createdAt: iso(r.created_at)!, completedAt: iso(r.completed_at),
  };
}

// ======================= payment accounts (the shop's Till / Paybill) =======================

const ACCOUNT_LIST_SQL = `SELECT a.*, (SELECT count(*) FROM qr_codes q WHERE q.org_id=a.org_id AND q.type='pay' AND q.status <> 'archived' AND q.payload->>'accountId' = a.id::text) AS code_count
  FROM payment_accounts a`;

export async function listAccounts(db: Db, orgId: string): Promise<PaymentAccount[]> {
  return (await many(db, `${ACCOUNT_LIST_SQL} WHERE a.org_id=$1 ORDER BY a.created_at`, [orgId])).map(mapAccount);
}

async function getAccountRow(db: Db, orgId: string, id: string) {
  const r = await one(db, `SELECT * FROM payment_accounts WHERE id=$1 AND org_id=$2`, [id, orgId]);
  if (!r) throw notFound("Payment account");
  return r;
}

function cleanCredential(v: string | undefined, label: string): string | undefined {
  if (v === undefined) return undefined;
  const t = v.trim();
  if (!t) return undefined;
  if (t.length > 300 || /\s/.test(t)) throw badRequest(`The ${label} doesn't look right. Copy it again from the Daraja portal.`);
  return t;
}

function shapeAccount(input: PaymentAccountInput) {
  if (input.accountType === "till" && !input.tillNumber) throw badRequest("Enter the Till number customers pay into");
  return {
    tillNumber: input.accountType === "till" ? input.tillNumber!.trim() : null,
    key: cleanCredential(input.consumerKey, "consumer key"),
    secret: cleanCredential(input.consumerSecret, "consumer secret"),
    passkey: cleanCredential(input.passkey, "passkey"),
  };
}

export async function createAccount(db: Db, orgId: string, userId: string | null, input: PaymentAccountInput, ip?: string): Promise<PaymentAccount> {
  const { plan } = await getOrgPlan(db, orgId);
  const max = plan.limits.maxPaymentAccounts;
  const n = (await one(db, `SELECT count(*)::int AS n FROM payment_accounts WHERE org_id=$1`, [orgId]))!.n;
  if (!unlimited(max) && n >= max)
    throw planLimit(max === 0 ? `Pay codes are not included in your ${plan.name} plan. Upgrade your plan to unlock them.` : `Your ${plan.name} plan allows ${max} M-Pesa account${max === 1 ? "" : "s"}. Upgrade to add more.`, { feature: "maxPaymentAccounts", planId: plan.id });
  const s = shapeAccount(input);
  if (!s.key || !s.secret || !s.passkey) throw badRequest("Enter the consumer key, consumer secret and passkey from your Daraja app");
  const r = await one(
    db,
    `INSERT INTO payment_accounts (org_id, name, environment, account_type, business_short_code, till_number, default_reference,
       consumer_key_enc, consumer_secret_enc, passkey_enc, consumer_key_hint, callback_token, is_active, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [orgId, input.name, input.environment, input.accountType, input.businessShortCode, s.tillNumber, input.defaultReference ?? "",
      encryptSecret(s.key), encryptSecret(s.secret), encryptSecret(s.passkey), s.key.slice(-4), randomToken(24), input.isActive ?? true, userId],
  );
  await audit(db, { orgId, actorUserId: userId, action: "payment_account.created", targetType: "payment_account", targetId: r.id, meta: { name: input.name, type: input.accountType, shortCode: input.businessShortCode }, ip });
  return mapAccount({ ...r, code_count: 0 });
}

export async function updateAccount(db: Db, orgId: string, userId: string | null, id: string, input: Partial<PaymentAccountInput>, ip?: string): Promise<PaymentAccount> {
  const cur = await getAccountRow(db, orgId, id);
  const merged: PaymentAccountInput = {
    name: input.name ?? cur.name, environment: input.environment ?? cur.environment, accountType: input.accountType ?? cur.account_type,
    businessShortCode: input.businessShortCode ?? cur.business_short_code, tillNumber: input.tillNumber !== undefined ? input.tillNumber : cur.till_number,
    defaultReference: input.defaultReference ?? cur.default_reference, isActive: input.isActive ?? cur.is_active,
    consumerKey: input.consumerKey, consumerSecret: input.consumerSecret, passkey: input.passkey,
  };
  const s = shapeAccount(merged);
  const routingChanged = merged.environment !== cur.environment || merged.accountType !== cur.account_type || merged.businessShortCode !== cur.business_short_code || s.tillNumber !== cur.till_number;
  const credsChanged = !!(s.key || s.secret || s.passkey);
  const r = await one(
    db,
    `UPDATE payment_accounts SET name=$3, environment=$4, account_type=$5, business_short_code=$6, till_number=$7, default_reference=$8, is_active=$9,
       consumer_key_enc=coalesce($10, consumer_key_enc), consumer_secret_enc=coalesce($11, consumer_secret_enc), passkey_enc=coalesce($12, passkey_enc),
       consumer_key_hint=coalesce($13, consumer_key_hint),
       last_verified_at=CASE WHEN $14 THEN NULL ELSE last_verified_at END, last_error=CASE WHEN $14 THEN NULL ELSE last_error END
     WHERE id=$1 AND org_id=$2 RETURNING *`,
    [id, orgId, merged.name, merged.environment, merged.accountType, merged.businessShortCode, s.tillNumber, merged.defaultReference ?? "", merged.isActive,
      s.key ? encryptSecret(s.key) : null, s.secret ? encryptSecret(s.secret) : null, s.passkey ? encryptSecret(s.passkey) : null, s.key ? s.key.slice(-4) : null,
      routingChanged || credsChanged],
  );
  tokenCache.delete(id);
  await audit(db, { orgId, actorUserId: userId, action: "payment_account.updated", targetType: "payment_account", targetId: id, meta: { name: merged.name, routingChanged, credentialsChanged: credsChanged }, ip });
  return (await listAccounts(db, orgId)).find((a) => a.id === r.id)!;
}

export async function deleteAccount(db: Db, orgId: string, userId: string | null, id: string, ip?: string): Promise<void> {
  const cur = await getAccountRow(db, orgId, id);
  const used = await one(db, `SELECT count(*)::int AS n FROM qr_codes WHERE org_id=$1 AND type='pay' AND status <> 'archived' AND payload->>'accountId' = $2`, [orgId, id]);
  if (used!.n > 0) throw conflict(`${used!.n} Pay code${used!.n === 1 ? " uses" : "s use"} this account. Point ${used!.n === 1 ? "it" : "them"} at another account or archive ${used!.n === 1 ? "it" : "them"} first.`);
  await db.query(`DELETE FROM payment_accounts WHERE id=$1 AND org_id=$2`, [id, orgId]);
  tokenCache.delete(id);
  await audit(db, { orgId, actorUserId: userId, action: "payment_account.deleted", targetType: "payment_account", targetId: id, meta: { name: cur.name }, ip });
}

/** A Pay code must point at one of the workspace's own accounts. */
export async function assertPayAccount(db: Db, orgId: string, payload: any): Promise<void> {
  const a = await one(db, `SELECT id FROM payment_accounts WHERE id=$1 AND org_id=$2`, [payload?.accountId, orgId]);
  if (!a) throw badRequest("Choose one of your M-Pesa accounts (Payments → M-Pesa accounts)");
}

// ======================= Daraja client, per shop =======================

interface Daraja { base: string; shortCode: string; partyB: string; type: "CustomerBuyGoodsOnline" | "CustomerPayBillOnline"; key: string; secret: string; passkey: string; accountId: string }

const darajaBase = (env: string) => (env === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke");

function darajaFor(acct: any): Daraja {
  if (!acct.consumer_key_enc || !acct.consumer_secret_enc || !acct.passkey_enc) throw unavailable("This shop hasn't finished setting up M-Pesa payments.");
  let key: string, secret: string, passkey: string;
  try {
    key = decryptSecret(acct.consumer_key_enc); secret = decryptSecret(acct.consumer_secret_enc); passkey = decryptSecret(acct.passkey_enc);
  } catch {
    throw unavailable("This shop's M-Pesa settings need to be saved again.");
  }
  return {
    base: darajaBase(acct.environment), shortCode: acct.business_short_code, partyB: acct.account_type === "till" ? acct.till_number : acct.business_short_code,
    type: acct.account_type === "till" ? "CustomerBuyGoodsOnline" : "CustomerPayBillOnline", key, secret, passkey, accountId: acct.id,
  };
}

const tokenCache = new Map<string, { token: string; exp: number; keyHash: string }>();
export function resetShopDarajaTokens() { tokenCache.clear(); }

async function darajaToken(d: Daraja): Promise<string> {
  const keyHash = sha256(`${d.key}:${d.secret}:${d.base}`);
  const c = tokenCache.get(d.accountId);
  if (c && c.exp > Date.now() && c.keyHash === keyHash) return c.token;
  let res: Response;
  try {
    res = await fetch(`${d.base}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${Buffer.from(`${d.key}:${d.secret}`).toString("base64")}` }, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw unavailable("M-Pesa is not responding right now. Please try again in a moment.");
  }
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new AppError(502, "mpesa_auth", `M-Pesa rejected the shop's Daraja keys (${res.status}${j.errorMessage ? `: ${j.errorMessage}` : ""})`);
  tokenCache.set(d.accountId, { token: j.access_token, exp: Date.now() + (Number(j.expires_in ?? 3599) - 60) * 1000, keyHash });
  return j.access_token;
}

function darajaTimestamp(d = new Date()): string {
  const eat = new Date(d.getTime() + 3 * 3600_000); // Daraja uses East Africa Time, YYYYMMDDHHmmss
  return eat.toISOString().replace(/[-:TZ]/g, "").slice(0, 14);
}
const darajaPassword = (d: Daraja, ts: string) => Buffer.from(`${d.shortCode}${d.passkey}${ts}`).toString("base64");

/** Owner's "Test connection" button: checks the keys against Daraja's OAuth endpoint. */
export async function verifyAccount(orgId: string, id: string): Promise<PaymentAccount> {
  const acct = await system((db) => getAccountRow(db, orgId, id));
  let error: string | null = null;
  try {
    tokenCache.delete(id);
    await darajaToken(darajaFor(acct));
  } catch (e: any) {
    error = e?.message ?? "Could not reach M-Pesa";
  }
  await system((db) => db.query(`UPDATE payment_accounts SET last_verified_at=CASE WHEN $2::text IS NULL THEN now() ELSE last_verified_at END, last_error=$2 WHERE id=$1`, [id, error]));
  return system(async (db) => (await listAccounts(db, orgId)).find((a) => a.id === id)!);
}

const callbackUrl = (acct: any) => `${config.API_PUBLIC_URL.replace(/\/$/, "")}/api/v1/webhooks/shop-mpesa/${acct.callback_token}`;

// ======================= customer side =======================

export const ipHash = (ip: string) => crypto.createHmac("sha256", config.SCAN_HASH_SALT).update(`pay|${ip}`).digest("hex").slice(0, 32);

/** Signed form token: proves the payment form was loaded from this code a moment ago (stops scripted STK floods). */
export function signPayForm(code: string, now = Date.now()): string {
  const t = now.toString(36);
  const mac = crypto.createHmac("sha256", config.JWT_SECRET).update(`payform|${code}|${t}`).digest("base64url").slice(0, 32);
  return `${t}.${mac}`;
}
export function verifyPayForm(code: string, token: string | undefined, now = Date.now()): "ok" | "expired" | "too_fast" | "invalid" {
  const [t, mac] = String(token ?? "").split(".");
  if (!t || !mac) return "invalid";
  const want = crypto.createHmac("sha256", config.JWT_SECRET).update(`payform|${code}|${t}`).digest("base64url").slice(0, 32);
  if (want.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(mac))) return "invalid";
  const age = now - parseInt(t, 36);
  if (!(age >= 0)) return "invalid";
  if (age < 1200) return "too_fast";
  if (age > 2 * 3600_000) return "expired";
  return "ok";
}

export function readPay(qr: { payload: unknown }): PayPayload | null {
  const r = payPayload.safeParse(qr.payload);
  return r.success ? r.data : null;
}

export async function loadPayAccount(orgId: string, accountId: string) {
  return system((db) => one(db, `SELECT * FROM payment_accounts WHERE id=$1 AND org_id=$2`, [accountId, orgId]));
}

export type StartOutcome =
  | { ok: true; paymentId: string; viewToken: string; message: string }
  | { ok: false; status: number; title: string; message: string; field?: "phone" };

/** The customer pressed "Pay": record a pending payment and send the STK push to their phone. */
export async function startShopPayment(qr: any, pay: PayPayload, input: { amount: number; phone: string; reference: string }, ip: string): Promise<StartOutcome> {
  return startStkPush(qr, { accountId: pay.accountId, title: pay.title, amount: input.amount, phone: input.phone, reference: input.reference }, ip);
}

/** What an STK push pays for: a Pay code (default), a menu order or event tickets. */
export interface StkRequest {
  accountId: string;
  /** Shop or event name; becomes the M-Pesa transaction description. */
  title: string;
  amount: number;
  phone: string;
  reference: string;
  purpose?: "pay" | "order" | "tickets";
  purposeId?: string | null;
}

/** Record a pending shop payment for any purpose and send the STK push to the customer's phone. */
export async function startStkPush(qr: any, req: StkRequest, ip: string): Promise<StartOutcome> {
  const input = req;
  const acct = await loadPayAccount(qr.org_id, req.accountId);
  if (!acct || !acct.is_active) return { ok: false, status: 503, title: "Payments are paused", message: "This shop isn't taking payments through this code right now. Please pay at the counter." };
  let d: Daraja;
  try { d = darajaFor(acct); } catch (e: any) { return { ok: false, status: 503, title: "Payments are paused", message: e.message }; }
  const phone = normalizeMpesaPhone(input.phone);
  if (!phone) return { ok: false, status: 400, title: "Check your number", message: "Enter a valid Safaricom number, e.g. 0712 345 678", field: "phone" };
  const ipH = ipHash(ip);
  const viewToken = randomToken(24);

  const gate = await system(async (db) => {
    // Serialise per phone so two quick taps can't send two prompts.
    await db.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`shoppay:${phone}`]);
    const waiting = await one(db, `SELECT 1 FROM shop_payments WHERE phone=$1 AND status='pending' AND created_at > now() - interval '90 seconds'`, [phone]);
    if (waiting) return { ok: false as const, status: 409, title: "Check your phone", message: "An M-Pesa prompt is already waiting on this phone. Enter your PIN or cancel it, then try again.", field: "phone" as const };
    const perPhone = await one(db, `SELECT count(*)::int AS n FROM shop_payments WHERE phone=$1 AND created_at > now() - interval '15 minutes'`, [phone]);
    const perIp = await one(db, `SELECT count(*)::int AS n FROM shop_payments WHERE ip_hash=$1 AND created_at > now() - interval '10 minutes'`, [ipH]);
    if (perPhone!.n >= 5 || perIp!.n >= 15) return { ok: false as const, status: 429, title: "Too many payment requests", message: "Please wait a few minutes before trying again." };
    const { plan } = await getOrgPlan(db, qr.org_id);
    const max = plan.limits.paymentRequestsPerMonth;
    if (!unlimited(max)) {
      const used = await one(db, `SELECT count(*)::int AS n FROM shop_payments WHERE org_id=$1 AND created_at >= date_trunc('month', now())`, [qr.org_id]);
      if (used!.n >= max) return { ok: false as const, status: 503, title: "This code can't take payments right now", message: "The shop has reached its monthly limit for QR payments. Please pay at the counter and let them know." };
    }
    const p = await one(
      db,
      `INSERT INTO shop_payments (org_id, qr_id, account_id, branch_id, client_id, amount, phone, reference, view_token_hash, ip_hash, purpose, purpose_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [qr.org_id, qr.id, acct.id, qr.branch_id, qr.client_id, input.amount, phone, input.reference || null, sha256(viewToken), ipH, req.purpose ?? "pay", req.purposeId ?? null],
    );
    return { ok: true as const, id: p!.id as string };
  });
  if (!gate.ok) return gate;

  // Paybill: the customer's reference (or the shop's default) shows on the shop's statement. Till: Daraja ignores it.
  const accountRef = (input.reference || acct.default_reference || req.title).replace(/[^\w\- ]/g, "").slice(0, 12) || "QR";
  const ts = darajaTimestamp();
  let res: Response | null = null;
  let j: any = {};
  try {
    const token = await darajaToken(d);
    res = await fetch(`${d.base}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        BusinessShortCode: d.shortCode, Password: darajaPassword(d, ts), Timestamp: ts, TransactionType: d.type,
        Amount: input.amount, PartyA: phone, PartyB: d.partyB, PhoneNumber: phone, CallBackURL: callbackUrl(acct),
        AccountReference: accountRef, TransactionDesc: req.title.replace(/[^\w ]/g, "").slice(0, 13) || "Payment",
      }),
    });
    j = await res.json().catch(() => ({}));
  } catch (e: any) {
    j = { errorMessage: e?.message ?? "M-Pesa did not respond" };
  }
  if (!res?.ok || String(j.ResponseCode) !== "0" || !j.CheckoutRequestID) {
    const why = String(j.errorMessage ?? j.ResponseDescription ?? `STK push failed${res ? ` (${res.status})` : ""}`).slice(0, 300);
    await system(async (db) => {
      await db.query(`UPDATE shop_payments SET status='failed', result_desc=$2, raw=$3, completed_at=now() WHERE id=$1`, [gate.id, why, JSON.stringify({ push: j })]);
      await afterPaymentSettled(db, gate.id);
    });
    if (res && (res.status === 401 || res.status === 403 || /credential|auth|passkey|shortcode/i.test(why)))
      await system((db) => db.query(`UPDATE payment_accounts SET last_error=$2 WHERE id=$1`, [acct.id, `M-Pesa rejected a payment request: ${why}`]));
    return { ok: false, status: 502, title: "M-Pesa couldn't send the prompt", message: "Please check the number and try again, or pay at the counter." };
  }
  await system((db) => db.query(`UPDATE shop_payments SET checkout_request_id=$2, merchant_request_id=$3, raw=$4 WHERE id=$1`, [gate.id, j.CheckoutRequestID, j.MerchantRequestID ?? null, JSON.stringify({ push: j })]));
  return { ok: true, paymentId: gate.id, viewToken, message: j.CustomerMessage ?? "Check your phone and enter your M-Pesa PIN." };
}

/** Ask Daraja for the authoritative result of an STK push. resultCode null = still waiting for the customer. */
async function queryStk(acct: any, checkoutRequestId: string): Promise<{ resultCode: string | null; resultDesc: string; raw: any }> {
  const d = darajaFor(acct);
  const ts = darajaTimestamp();
  const token = await darajaToken(d);
  const res = await fetch(`${d.base}/mpesa/stkpushquery/v1/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ BusinessShortCode: d.shortCode, Password: darajaPassword(d, ts), Timestamp: ts, CheckoutRequestID: checkoutRequestId }),
  });
  const j: any = await res.json().catch(() => ({}));
  if (j.ResultCode === undefined) return { resultCode: null, resultDesc: j.errorMessage ?? "pending", raw: j };
  return { resultCode: String(j.ResultCode), resultDesc: j.ResultDesc ?? "", raw: j };
}

/** 1032 = the customer cancelled; 1037 = no answer from the phone. Everything else non-zero is a failure. */
const CANCEL_CODES = new Set(["1032", "1037", "1019"]);

async function settle(paymentId: string, q: { resultCode: string | null; resultDesc: string; raw: any }, extra: { receipt?: string | null; callback?: unknown; amountMismatch?: string } = {}) {
  return system(async (db) => {
    const p = await one(db, `SELECT * FROM shop_payments WHERE id=$1 FOR UPDATE`, [paymentId]);
    if (!p) return null;
    if (p.status !== "pending") {
      // A late callback can still fill in the receipt number for a payment the status query already confirmed.
      if (p.status === "succeeded" && !p.receipt && extra.receipt) await db.query(`UPDATE shop_payments SET receipt=$2 WHERE id=$1`, [paymentId, extra.receipt]);
      return p;
    }
    const raw = { ...(p.raw ?? {}), ...(extra.callback ? { callback: extra.callback } : {}), query: q.raw };
    if (extra.amountMismatch) {
      await db.query(`UPDATE shop_payments SET status='failed', result_code=$2, result_desc=$3, raw=$4, completed_at=now() WHERE id=$1`, [paymentId, q.resultCode, extra.amountMismatch, JSON.stringify(raw)]);
    } else if (q.resultCode === "0") {
      await db.query(`UPDATE shop_payments SET status='succeeded', result_code='0', result_desc=$2, receipt=coalesce($3, receipt), raw=$4, completed_at=now() WHERE id=$1`, [paymentId, q.resultDesc || "Paid", extra.receipt ?? null, JSON.stringify(raw)]);
    } else if (q.resultCode !== null) {
      const status = CANCEL_CODES.has(q.resultCode) ? "cancelled" : "failed";
      await db.query(`UPDATE shop_payments SET status=$2, result_code=$3, result_desc=$4, raw=$5, completed_at=now() WHERE id=$1`, [paymentId, status, q.resultCode, q.resultDesc || "Not completed", JSON.stringify(raw)]);
    }
    await afterPaymentSettled(db, paymentId);
    return one(db, `SELECT * FROM shop_payments WHERE id=$1`, [paymentId]);
  });
}

/** Daraja's result callback for a shop's STK push. The URL carries the account's secret token. */
export async function handleShopCallback(token: string, body: any): Promise<void> {
  const acct = await system((db) => one(db, `SELECT * FROM payment_accounts WHERE callback_token=$1`, [token]));
  if (!acct) throw notFound("Endpoint");
  const cb = body?.Body?.stkCallback;
  if (!cb?.CheckoutRequestID) throw badRequest("Malformed callback");
  const p = await system((db) => one(db, `SELECT id, amount, status, receipt FROM shop_payments WHERE checkout_request_id=$1 AND account_id=$2`, [String(cb.CheckoutRequestID), acct.id]));
  if (!p) return;
  if (p.status !== "pending" && (p.status !== "succeeded" || p.receipt)) return; // replay
  const items: any[] = cb.CallbackMetadata?.Item ?? [];
  const receipt = items.find((i) => i.Name === "MpesaReceiptNumber")?.Value;
  const amount = Number(items.find((i) => i.Name === "Amount")?.Value ?? NaN);
  const code = String(cb.ResultCode);
  if (p.status === "succeeded") {
    if (code === "0" && receipt) await settle(p.id, { resultCode: "0", resultDesc: "", raw: null }, { receipt: String(receipt) });
    return;
  }
  // Never trust an unsigned callback alone: confirm the result with Daraja using the shop's own keys.
  let q: { resultCode: string | null; resultDesc: string; raw: any };
  try { q = await queryStk(acct, String(cb.CheckoutRequestID)); } catch { q = { resultCode: null, resultDesc: "status query failed", raw: null }; }
  if (q.resultCode === null && code !== "0") q = { resultCode: code, resultDesc: String(cb.ResultDesc ?? ""), raw: { fromCallback: true } }; // a failure claim is safe to accept
  const mismatch = q.resultCode === "0" && code === "0" && amount !== p.amount ? `Amount mismatch: expected ${p.amount}, M-Pesa reported ${amount}` : undefined;
  await settle(p.id, q, { receipt: receipt ? String(receipt) : null, callback: body, amountMismatch: mismatch });
}

/** Status of a payment, settling it through STK Query if the callback is late. */
export async function refreshShopPayment(paymentId: string, minAgeMs = 12_000): Promise<any> {
  const p = await system((db) => one(db, `SELECT * FROM shop_payments WHERE id=$1`, [paymentId]));
  if (!p || p.status !== "pending" || !p.checkout_request_id || Date.now() - new Date(p.created_at).getTime() < minAgeMs) return p;
  const acct = p.account_id ? await system((db) => one(db, `SELECT * FROM payment_accounts WHERE id=$1`, [p.account_id])) : null;
  if (!acct) return p;
  try {
    const q = await queryStk(acct, p.checkout_request_id);
    return (await settle(p.id, q)) ?? p;
  } catch {
    return p;
  }
}

/** The customer's status page link: the payment id plus a token only their browser was given. */
export async function paymentForViewer(paymentId: string, token: string | undefined, qrId: string) {
  if (!token || token.length > 64) return null;
  const p = await system((db) => one(db, `SELECT * FROM shop_payments WHERE id=$1 AND qr_id=$2`, [paymentId, qrId]));
  if (!p) return null;
  const a = Buffer.from(sha256(token)); const b = Buffer.from(p.view_token_hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? p : null;
}

/** Worker: settle prompts whose callback never came, and close ones nobody answered. */
export async function sweepPendingShopPayments(): Promise<number> {
  const rows = await system((db) => many(db, `SELECT id FROM shop_payments WHERE status='pending' AND created_at < now() - interval '2 minutes' ORDER BY created_at LIMIT 200`));
  for (const r of rows) await refreshShopPayment(r.id, 0);
  const closed = await system(async (db) => {
    const ids = await many(db,
      `UPDATE shop_payments SET status='cancelled', result_desc=coalesce(result_desc, 'No response from the customer'), completed_at=now()
       WHERE status='pending' AND created_at < now() - interval '30 minutes' RETURNING id`);
    for (const r of ids) await afterPaymentSettled(db, r.id);
    return ids;
  });
  return rows.length + closed.length;
}

// ======================= shop dashboard =======================

function filters(orgId: string, q: ShopPaymentQuery) {
  const where = ["p.org_id=$1"];
  const vals: unknown[] = [orgId];
  const add = (sql: string, v: unknown) => { vals.push(v); where.push(sql.replace("?", `$${vals.length}`)); };
  if (q.qrId) add("p.qr_id=?", q.qrId);
  if (q.accountId) add("p.account_id=?", q.accountId);
  if (q.status) add("p.status=?", q.status);
  if (q.from) add("p.created_at >= ?::timestamptz", q.from);
  if (q.to) add("p.created_at < ?::timestamptz", q.to);
  if (q.search) {
    const s = q.search.trim();
    const digits = normalizeMpesaPhone(s) ?? s.replace(/^0/, "").replace(/\D/g, "");
    vals.push(`%${s}%`);
    const t = `$${vals.length}`;
    if (digits.length >= 3) {
      vals.push(`%${digits}%`);
      where.push(`(p.receipt ILIKE ${t} OR p.reference ILIKE ${t} OR p.phone LIKE $${vals.length})`);
    } else where.push(`(p.receipt ILIKE ${t} OR p.reference ILIKE ${t})`);
  }
  return { where: where.join(" AND "), vals };
}

const PAY_SELECT = `SELECT p.*, q.name AS qr_name, a.name AS account_name FROM shop_payments p LEFT JOIN qr_codes q ON q.id=p.qr_id LEFT JOIN payment_accounts a ON a.id=p.account_id`;

export async function listShopPayments(db: Db, orgId: string, q: ShopPaymentQuery) {
  const { where, vals } = filters(orgId, q);
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n, coalesce(sum(amount) FILTER (WHERE status='succeeded'),0)::int AS paid FROM shop_payments p WHERE ${where}`, vals))!;
  const rows = await many(db, `${PAY_SELECT} WHERE ${where} ORDER BY p.created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  return { items: rows.map((r) => mapShopPayment(r)), total: total.n, paidAmount: total.paid, page, pageSize };
}

export async function shopPaymentSummary(db: Db, orgId: string, q: { qrId?: string; tz?: string } = {}): Promise<ShopPaymentSummary> {
  const tz = q.tz && /^[A-Za-z_]+(\/[A-Za-z_+-]+){0,2}$/.test(q.tz) ? q.tz : "Africa/Nairobi";
  const vals: unknown[] = [orgId, tz];
  let extra = "";
  if (q.qrId) { vals.push(q.qrId); extra = ` AND qr_id=$3`; }
  const r = (await one(db,
    `SELECT
       coalesce(sum(amount) FILTER (WHERE status='succeeded' AND created_at >= (date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2)),0)::int AS today_amount,
       count(*) FILTER (WHERE status='succeeded' AND created_at >= (date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2))::int AS today_count,
       coalesce(sum(amount) FILTER (WHERE status='succeeded' AND created_at >= (date_trunc('month', now() AT TIME ZONE $2) AT TIME ZONE $2)),0)::int AS month_amount,
       count(*) FILTER (WHERE status='succeeded' AND created_at >= (date_trunc('month', now() AT TIME ZONE $2) AT TIME ZONE $2))::int AS month_count,
       count(*) FILTER (WHERE status='pending')::int AS pending,
       count(*) FILTER (WHERE status IN ('failed','cancelled') AND created_at >= (date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2))::int AS failed_today
     FROM shop_payments WHERE org_id=$1${extra}`, vals))!;
  const { plan } = await getOrgPlan(db, orgId);
  const used = (await one(db, `SELECT count(*)::int AS n FROM shop_payments WHERE org_id=$1 AND created_at >= date_trunc('month', now())`, [orgId]))!.n;
  return {
    today: { amount: r.today_amount, count: r.today_count }, month: { amount: r.month_amount, count: r.month_count },
    pending: r.pending, failedToday: r.failed_today, requestsThisMonth: used, requestsLimit: plan.limits.paymentRequestsPerMonth,
  };
}

const csvCell = (v: unknown) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheet formula injection
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function shopPaymentsCsv(db: Db, orgId: string, q: ShopPaymentQuery): Promise<string> {
  const { where, vals } = filters(orgId, q);
  const rows = await many(db, `${PAY_SELECT} WHERE ${where} ORDER BY p.created_at DESC LIMIT 100000`, vals);
  const head = ["Date (EAT)", "Status", "Amount (KSh)", "M-Pesa receipt", "Phone", "Reference", "QR code", "M-Pesa account", "Details"];
  const eat = (d: unknown) => (d ? new Date(new Date(d as string).getTime() + 3 * 3600_000).toISOString().replace("T", " ").slice(0, 19) : "");
  const lines = rows.map((r) => [eat(r.created_at), SHOP_PAYMENT_STATUS_LABELS[r.status as keyof typeof SHOP_PAYMENT_STATUS_LABELS] ?? r.status, r.amount, r.receipt, r.phone, r.reference, r.qr_name, r.account_name, r.status === "succeeded" ? "" : r.result_desc].map(csvCell).join(","));
  return `\uFEFF${[head.join(","), ...lines].join("\n")}\n`;
}

export async function getShopPayment(db: Db, orgId: string, id: string): Promise<ShopPayment> {
  let r = await one(db, `${PAY_SELECT} WHERE p.id=$1 AND p.org_id=$2`, [id, orgId]);
  if (!r) throw notFound("Payment");
  if (r.status === "pending") {
    await refreshShopPayment(id);
    r = await one(db, `${PAY_SELECT} WHERE p.id=$1 AND p.org_id=$2`, [id, orgId]);
  }
  return mapShopPayment(r);
}
