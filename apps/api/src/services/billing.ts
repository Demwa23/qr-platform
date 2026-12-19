import Stripe from "stripe";
import type { Payment } from "@qr/shared";
import { config, mpesaEnabled, stripeEnabled } from "../config.js";
import { one, system, type Db } from "../db.js";
import { badRequest, unavailable, notFound } from "../errors.js";
import { audit } from "./audit.js";
import { queueEmail } from "./email.js";
import { getPlan } from "./plans.js";

export function mapPayment(r: any): Payment {
  return {
    id: r.id,
    provider: r.provider,
    providerRef: r.receipt ?? r.provider_ref ?? "",
    amount: r.amount,
    currency: r.currency,
    status: r.status,
    planId: r.plan_id,
    createdAt: new Date(r.created_at).toISOString(),
    ...(r.failure_reason ? { failureReason: r.failure_reason } : {}),
  } as Payment;
}

// ======================= subscription state =======================

/** Activate or extend a plan for an org. Idempotent per payment because callers only invoke it on a pending→succeeded transition. */
export async function activatePlan(
  db: Db,
  orgId: string,
  planId: string,
  provider: "stripe" | "mpesa" | "manual",
  opts: { periodEnd?: Date; days?: number; customerId?: string | null; subscriptionId?: string | null; actorUserId?: string | null } = {},
) {
  const cur = await one(db, `SELECT * FROM subscriptions WHERE org_id=$1 FOR UPDATE`, [orgId]);
  let periodEnd = opts.periodEnd;
  if (!periodEnd) {
    // Prepaid (M-Pesa / manual): extend from the later of now or the current end when renewing the same plan.
    const base = cur && cur.plan_id === planId && cur.current_period_end && new Date(cur.current_period_end) > new Date() ? new Date(cur.current_period_end) : new Date();
    periodEnd = new Date(base.getTime() + (opts.days ?? 30) * 86400_000);
  }
  await db.query(
    `INSERT INTO subscriptions (org_id, plan_id, status, provider, provider_customer_id, provider_subscription_id, current_period_end, cancel_at_period_end, updated_at)
     VALUES ($1,$2,'active',$3,$4,$5,$6,false,now())
     ON CONFLICT (org_id) DO UPDATE SET plan_id=EXCLUDED.plan_id, status='active', provider=EXCLUDED.provider,
       provider_customer_id=coalesce(EXCLUDED.provider_customer_id, subscriptions.provider_customer_id),
       provider_subscription_id=coalesce(EXCLUDED.provider_subscription_id, CASE WHEN EXCLUDED.provider = 'stripe' THEN subscriptions.provider_subscription_id END),
       current_period_end=EXCLUDED.current_period_end, cancel_at_period_end=false, updated_at=now()`,
    [orgId, planId, provider, opts.customerId ?? null, opts.subscriptionId ?? null, periodEnd],
  );
  await audit(db, { orgId, actorUserId: opts.actorUserId ?? null, action: "billing.plan_activated", targetType: "subscription", targetId: orgId, meta: { planId, provider, periodEnd } });
}

export async function downgradeToFree(db: Db, orgId: string, reason: string) {
  await db.query(
    `UPDATE subscriptions SET plan_id='free', status='active', provider=NULL, provider_subscription_id=NULL, current_period_end=NULL, cancel_at_period_end=false, updated_at=now() WHERE org_id=$1`,
    [orgId],
  );
  await audit(db, { orgId, action: "billing.downgraded", targetType: "subscription", targetId: orgId, meta: { reason } });
}

async function notifyOwners(db: Db, orgId: string, subject: string, body: string) {
  const owners = await db.query(`SELECT u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=$1 AND m.role='owner'`, [orgId]);
  for (const o of owners.rows) await queueEmail(db, o.email, "billing", subject, body, { label: "Open billing", url: `${config.APP_URL}/billing` });
}

/** Called periodically by the worker: lapse prepaid plans past their end date plus the grace period. */
export async function expireSubscriptions(): Promise<number> {
  return system(async (db) => {
    const due = await db.query(
      `SELECT org_id, plan_id, status, current_period_end FROM subscriptions
       WHERE plan_id <> 'free' AND current_period_end IS NOT NULL AND current_period_end < now() FOR UPDATE`,
    );
    let n = 0;
    for (const s of due.rows) {
      const graceEnd = new Date(new Date(s.current_period_end).getTime() + config.SUBSCRIPTION_GRACE_DAYS * 86400_000);
      if (graceEnd < new Date()) {
        await downgradeToFree(db, s.org_id, "period_ended");
        await notifyOwners(db, s.org_id, "Your plan has ended", "Your paid plan has ended and your workspace is now on the Free plan. Your QR codes keep working; dynamic codes above the Free limit can't be edited until you renew.");
        n++;
      } else if (s.status === "active") {
        await db.query(`UPDATE subscriptions SET status='past_due', updated_at=now() WHERE org_id=$1`, [s.org_id]);
        await notifyOwners(db, s.org_id, "Your plan needs renewal", `Your plan expired on ${new Date(s.current_period_end).toDateString()}. Renew within ${config.SUBSCRIPTION_GRACE_DAYS} days to keep your paid features.`);
      }
    }
    return n;
  });
}

async function markPaymentSucceeded(db: Db, paymentId: string, fields: { receipt?: string | null; raw?: unknown; providerRef?: string }) {
  const r = await db.query(
    `UPDATE payments SET status='succeeded', receipt=coalesce($2, receipt), raw=coalesce($3, raw), provider_ref=coalesce($4, provider_ref)
     WHERE id=$1 AND status='pending' RETURNING *`,
    [paymentId, fields.receipt ?? null, fields.raw ? JSON.stringify(fields.raw) : null, fields.providerRef ?? null],
  );
  return r.rows[0] ?? null; // null when already processed: callers must not activate twice
}

async function markPaymentFailed(db: Db, paymentId: string, reason: string, raw?: unknown) {
  await db.query(`UPDATE payments SET status='failed', failure_reason=$2, raw=coalesce($3, raw) WHERE id=$1 AND status='pending'`, [paymentId, reason.slice(0, 300), raw ? JSON.stringify(raw) : null]);
}

/** Record a webhook delivery once; returns false if this event was already processed. */
async function claimWebhook(db: Db, provider: string, eventId: string, type: string, payload: unknown): Promise<boolean> {
  const r = await db.query(
    `INSERT INTO webhook_events (provider, event_id, type, payload) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING event_id`,
    [provider, eventId, type, JSON.stringify(payload)],
  );
  if (r.rowCount) return true;
  const prev = await one(db, `SELECT processed_at FROM webhook_events WHERE provider=$1 AND event_id=$2`, [provider, eventId]);
  return !prev?.processed_at;
}

// ======================= Stripe =======================

let stripeClient: Stripe | null = null;
export function stripe(): Stripe {
  if (!stripeEnabled()) throw unavailable("Card payments are not configured on this server");
  stripeClient ??= new Stripe(config.STRIPE_SECRET_KEY!);
  return stripeClient;
}

export async function createStripeCheckout(orgId: string, userId: string, planId: string, email: string) {
  const s = stripe();
  return system(async (db) => {
    const plan = await getPlan(db, planId);
    if (!plan || !plan.isActive || plan.priceUsdCents <= 0) throw badRequest("Choose a paid plan");
    const sub = await one(db, `SELECT * FROM subscriptions WHERE org_id=$1`, [orgId]);
    if (sub?.provider === "stripe" && sub.provider_subscription_id && sub.status === "active")
      throw badRequest("This workspace already has a card subscription. Use 'Manage subscription' to change plans.");
    const payment = await one(
      db,
      `INSERT INTO payments (org_id, plan_id, provider, amount, currency, status, created_by) VALUES ($1,$2,'stripe',$3,'usd','pending',$4) RETURNING *`,
      [orgId, planId, plan.priceUsdCents, userId],
    );
    const session = await s.checkout.sessions.create({
      mode: "subscription",
      customer: sub?.provider_customer_id ?? undefined,
      customer_email: sub?.provider_customer_id ? undefined : email,
      client_reference_id: orgId,
      line_items: [{
        quantity: 1,
        price_data: { currency: "usd", unit_amount: plan.priceUsdCents, recurring: { interval: "month" }, product_data: { name: `QR Platform ${plan.name}` } },
      }],
      metadata: { orgId, planId, paymentId: payment.id },
      subscription_data: { metadata: { orgId, planId } },
      success_url: `${config.APP_URL}/billing?status=success&payment=${payment.id}`,
      cancel_url: `${config.APP_URL}/billing?status=cancelled&payment=${payment.id}`,
    });
    await db.query(`UPDATE payments SET provider_ref=$2 WHERE id=$1`, [payment.id, session.id]);
    return { paymentId: payment.id as string, url: session.url! };
  });
}

export async function stripePortal(orgId: string) {
  const s = stripe();
  const sub = await system((db) => one(db, `SELECT provider_customer_id FROM subscriptions WHERE org_id=$1`, [orgId]));
  if (!sub?.provider_customer_id) throw badRequest("No card subscription to manage");
  const session = await s.billingPortal.sessions.create({ customer: sub.provider_customer_id, return_url: `${config.APP_URL}/billing` });
  return { url: session.url };
}

function periodEndOf(sub: Stripe.Subscription): Date {
  const item = (sub as any).items?.data?.[0];
  const end = item?.current_period_end ?? (sub as any).current_period_end;
  return end ? new Date(end * 1000) : new Date(Date.now() + 31 * 86400_000);
}

/** Verify the Stripe signature over the raw body, then apply the event exactly once. */
export async function handleStripeWebhook(rawBody: Buffer, signature: string | undefined): Promise<{ received: true; duplicate?: boolean }> {
  if (!signature) throw badRequest("Missing Stripe-Signature header");
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(rawBody, signature, config.STRIPE_WEBHOOK_SECRET!);
  } catch (e: any) {
    throw badRequest(`Webhook signature verification failed: ${e.message}`);
  }
  return system(async (db) => {
    if (!(await claimWebhook(db, "stripe", event.id, event.type, event))) return { received: true as const, duplicate: true };
    const obj: any = event.data.object;
    switch (event.type) {
      case "checkout.session.completed": {
        const { orgId, planId, paymentId } = obj.metadata ?? {};
        if (!orgId || !planId || !paymentId) break;
        if (obj.payment_status !== "paid" && obj.payment_status !== "no_payment_required") break;
        const pay = await markPaymentSucceeded(db, paymentId, { receipt: obj.invoice ?? obj.id, raw: { session: obj.id, subscription: obj.subscription } });
        if (!pay) break;
        let periodEnd: Date | undefined;
        if (obj.subscription) {
          try { periodEnd = periodEndOf(await stripe().subscriptions.retrieve(obj.subscription)); } catch { /* fall back to 30 days */ }
        }
        await activatePlan(db, orgId, planId, "stripe", { periodEnd, customerId: obj.customer, subscriptionId: obj.subscription });
        await notifyOwners(db, orgId, "Payment received", `Thanks! Your workspace is now on the ${planId} plan.`);
        break;
      }
      case "checkout.session.expired": {
        if (obj.metadata?.paymentId) await markPaymentFailed(db, obj.metadata.paymentId, "Checkout expired");
        break;
      }
      case "invoice.paid": {
        const subId = obj.subscription ?? obj.parent?.subscription_details?.subscription;
        if (!subId || obj.billing_reason === "subscription_create") break; // first invoice handled by checkout.session.completed
        const sub = await one(db, `SELECT org_id, plan_id FROM subscriptions WHERE provider_subscription_id=$1`, [subId]);
        if (!sub) break;
        await db.query(
          `INSERT INTO payments (org_id, plan_id, provider, provider_ref, receipt, amount, currency, status, raw) VALUES ($1,$2,'stripe',$3,$4,$5,$6,'succeeded',$7) ON CONFLICT (provider, provider_ref) DO NOTHING`,
          [sub.org_id, sub.plan_id, obj.id, obj.number ?? obj.id, obj.amount_paid ?? 0, obj.currency ?? "usd", JSON.stringify({ invoice: obj.id })],
        );
        const line = obj.lines?.data?.[0];
        const end = line?.period?.end ? new Date(line.period.end * 1000) : undefined;
        await activatePlan(db, sub.org_id, sub.plan_id, "stripe", { periodEnd: end, subscriptionId: subId });
        break;
      }
      case "invoice.payment_failed": {
        const subId = obj.subscription ?? obj.parent?.subscription_details?.subscription;
        const sub = subId ? await one(db, `SELECT org_id FROM subscriptions WHERE provider_subscription_id=$1`, [subId]) : null;
        if (sub) {
          await db.query(`UPDATE subscriptions SET status='past_due', updated_at=now() WHERE org_id=$1`, [sub.org_id]);
          await notifyOwners(db, sub.org_id, "Payment failed", "We couldn't charge your card for your QR Platform subscription. Update your payment method to keep your plan.");
        }
        break;
      }
      case "customer.subscription.updated": {
        const sub = await one(db, `SELECT org_id FROM subscriptions WHERE provider_subscription_id=$1`, [obj.id]);
        if (sub) {
          const status = obj.status === "active" || obj.status === "trialing" ? obj.status : obj.status === "past_due" || obj.status === "unpaid" ? "past_due" : "canceled";
          await db.query(`UPDATE subscriptions SET status=$2, cancel_at_period_end=$3, current_period_end=$4, updated_at=now() WHERE org_id=$1`, [
            sub.org_id, status, !!obj.cancel_at_period_end, periodEndOf(obj),
          ]);
        }
        break;
      }
      case "customer.subscription.deleted": {
        const sub = await one(db, `SELECT org_id FROM subscriptions WHERE provider_subscription_id=$1`, [obj.id]);
        if (sub) await downgradeToFree(db, sub.org_id, "stripe_subscription_deleted");
        break;
      }
    }
    await db.query(`UPDATE webhook_events SET processed_at=now() WHERE provider='stripe' AND event_id=$1`, [event.id]);
    return { received: true as const };
  });
}

export async function cancelSubscription(orgId: string, userId: string) {
  const sub = await system((db) => one(db, `SELECT * FROM subscriptions WHERE org_id=$1`, [orgId]));
  if (!sub || sub.plan_id === "free") throw badRequest("There is no paid plan to cancel");
  if (sub.provider === "stripe" && sub.provider_subscription_id) {
    await stripe().subscriptions.update(sub.provider_subscription_id, { cancel_at_period_end: true });
  }
  // Prepaid plans simply don't renew: they run to current_period_end and then lapse.
  await system(async (db) => {
    await db.query(`UPDATE subscriptions SET cancel_at_period_end=true, updated_at=now() WHERE org_id=$1`, [orgId]);
    await audit(db, { orgId, actorUserId: userId, action: "billing.cancel_requested", targetType: "subscription", targetId: orgId });
  });
}

// ======================= M-Pesa (Safaricom Daraja STK push) =======================

const darajaBase = () => (config.MPESA_ENV === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke");

let darajaToken: { token: string; exp: number } | null = null;
async function darajaAuth(): Promise<string> {
  if (darajaToken && darajaToken.exp > Date.now()) return darajaToken.token;
  const basic = Buffer.from(`${config.MPESA_CONSUMER_KEY}:${config.MPESA_CONSUMER_SECRET}`).toString("base64");
  const res = await fetch(`${darajaBase()}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${basic}` } });
  if (!res.ok) throw unavailable(`M-Pesa authentication failed (${res.status})`);
  const j: any = await res.json();
  darajaToken = { token: j.access_token, exp: Date.now() + (Number(j.expires_in ?? 3599) - 60) * 1000 };
  return darajaToken.token;
}

function darajaTimestamp(d = new Date()): string {
  // Daraja expects East Africa Time (UTC+3), formatted YYYYMMDDHHmmss.
  const eat = new Date(d.getTime() + 3 * 3600_000);
  return eat.toISOString().replace(/[-:TZ]/g, "").slice(0, 14);
}

export function normalizeKenyanPhone(input: string): string {
  const digits = input.replace(/\D/g, "");
  let p = digits;
  if (p.startsWith("0") && p.length === 10) p = `254${p.slice(1)}`;
  else if ((p.startsWith("7") || p.startsWith("1")) && p.length === 9) p = `254${p}`;
  if (!/^254(7|1)\d{8}$/.test(p)) throw badRequest("Enter a valid Safaricom number, e.g. 0712345678");
  return p;
}

export function resetDarajaTokenCache() { darajaToken = null; }

export async function startMpesaPayment(orgId: string, userId: string, planId: string, phoneInput: string) {
  if (!mpesaEnabled()) throw unavailable("M-Pesa payments are not configured on this server");
  const phone = normalizeKenyanPhone(phoneInput);
  const plan = await system((db) => getPlan(db, planId));
  if (!plan || !plan.isActive || plan.priceKes <= 0) throw badRequest("Choose a paid plan");
  const payment = await system((db) =>
    one(db, `INSERT INTO payments (org_id, plan_id, provider, amount, currency, status, phone, created_by) VALUES ($1,$2,'mpesa',$3,'KES','pending',$4,$5) RETURNING *`, [
      orgId, planId, plan.priceKes, phone, userId,
    ]),
  );
  const ts = darajaTimestamp();
  const token = await darajaAuth();
  const res = await fetch(`${darajaBase()}/mpesa/stkpush/v1/processrequest`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      BusinessShortCode: config.MPESA_SHORTCODE,
      Password: Buffer.from(`${config.MPESA_SHORTCODE}${config.MPESA_PASSKEY}${ts}`).toString("base64"),
      Timestamp: ts,
      TransactionType: "CustomerPayBillOnline",
      Amount: plan.priceKes,
      PartyA: phone,
      PartyB: config.MPESA_SHORTCODE,
      PhoneNumber: phone,
      CallBackURL: `${config.API_PUBLIC_URL.replace(/\/$/, "")}/api/v1/webhooks/mpesa/${config.MPESA_CALLBACK_SECRET}`,
      AccountReference: `QR-${plan.id}`.slice(0, 12),
      TransactionDesc: `QR ${plan.name}`.slice(0, 13),
    }),
  });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || j.ResponseCode !== "0" || !j.CheckoutRequestID) {
    await system((db) => markPaymentFailed(db, payment.id, j.errorMessage ?? j.ResponseDescription ?? `STK push failed (${res.status})`, j));
    throw badRequest(j.errorMessage ?? j.CustomerMessage ?? "Could not start the M-Pesa payment. Check the number and try again.");
  }
  await system((db) => db.query(`UPDATE payments SET provider_ref=$2 WHERE id=$1`, [payment.id, j.CheckoutRequestID]));
  return { paymentId: payment.id as string, status: "pending" as const, message: j.CustomerMessage ?? "Check your phone and enter your M-Pesa PIN to pay." };
}

/** Ask Daraja for the authoritative status of an STK push. */
async function queryStk(checkoutRequestId: string): Promise<{ resultCode: string | null; resultDesc: string; raw: any }> {
  const ts = darajaTimestamp();
  const token = await darajaAuth();
  const res = await fetch(`${darajaBase()}/mpesa/stkpushquery/v1/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      BusinessShortCode: config.MPESA_SHORTCODE,
      Password: Buffer.from(`${config.MPESA_SHORTCODE}${config.MPESA_PASSKEY}${ts}`).toString("base64"),
      Timestamp: ts,
      CheckoutRequestID: checkoutRequestId,
    }),
  });
  const j: any = await res.json().catch(() => ({}));
  // While the customer hasn't answered, Daraja returns an error such as "The transaction is being processed".
  if (j.ResultCode === undefined) return { resultCode: null, resultDesc: j.errorMessage ?? "pending", raw: j };
  return { resultCode: String(j.ResultCode), resultDesc: j.ResultDesc ?? "", raw: j };
}

async function settleMpesa(paymentId: string, checkoutRequestId: string, receipt: string | null, callbackRaw?: unknown): Promise<Payment> {
  // Never trust an unsigned callback alone: confirm with Daraja before granting the plan.
  const q = await queryStk(checkoutRequestId);
  return system(async (db) => {
    const p = await one(db, `SELECT * FROM payments WHERE id=$1 FOR UPDATE`, [paymentId]);
    if (!p) throw notFound("Payment");
    if (p.status !== "pending") return mapPayment(p);
    if (q.resultCode === "0") {
      const done = await markPaymentSucceeded(db, paymentId, { receipt, raw: { callback: callbackRaw, query: q.raw } });
      if (done) {
        await activatePlan(db, p.org_id, p.plan_id, "mpesa", { days: 30, actorUserId: p.created_by });
        await notifyOwners(db, p.org_id, "Payment received", `We received your M-Pesa payment of KES ${p.amount}${receipt ? ` (receipt ${receipt})` : ""}. Your plan is active for 30 days.`);
      }
    } else if (q.resultCode !== null) {
      await markPaymentFailed(db, paymentId, q.resultDesc || "Payment was not completed", { callback: callbackRaw, query: q.raw });
    }
    return mapPayment(await one(db, `SELECT * FROM payments WHERE id=$1`, [paymentId]));
  });
}

export async function handleMpesaCallback(secret: string, body: any): Promise<void> {
  if (!mpesaEnabled() || secret !== config.MPESA_CALLBACK_SECRET) throw notFound("Endpoint");
  const cb = body?.Body?.stkCallback;
  if (!cb?.CheckoutRequestID) throw badRequest("Malformed callback");
  const fresh = await system((db) => claimWebhook(db, "mpesa", `${cb.CheckoutRequestID}:${cb.ResultCode}`, "stkCallback", body));
  if (!fresh) return;
  const p = await system((db) => one(db, `SELECT id, amount FROM payments WHERE provider='mpesa' AND provider_ref=$1`, [cb.CheckoutRequestID]));
  if (p) {
    const items: any[] = cb.CallbackMetadata?.Item ?? [];
    const receipt = items.find((i) => i.Name === "MpesaReceiptNumber")?.Value ?? null;
    const amount = Number(items.find((i) => i.Name === "Amount")?.Value ?? NaN);
    if (String(cb.ResultCode) === "0" && amount !== p.amount) {
      await system((db) => markPaymentFailed(db, p.id, `Amount mismatch: expected ${p.amount}, got ${amount}`, body));
    } else {
      await settleMpesa(p.id, cb.CheckoutRequestID, receipt ? String(receipt) : null, body);
    }
  }
  await system((db) => db.query(`UPDATE webhook_events SET processed_at=now() WHERE provider='mpesa' AND event_id=$1`, [`${cb.CheckoutRequestID}:${cb.ResultCode}`]));
}

/** Polled by the client while an STK push is pending; settles the payment via the status API if the callback hasn't arrived. */
export async function refreshPayment(db: Db, orgId: string, paymentId: string): Promise<Payment> {
  const p = await one(db, `SELECT * FROM payments WHERE id=$1 AND org_id=$2`, [paymentId, orgId]);
  if (!p) throw notFound("Payment");
  if (p.provider === "mpesa" && p.status === "pending" && p.provider_ref && mpesaEnabled() && Date.now() - new Date(p.created_at).getTime() > 15_000) {
    return settleMpesa(p.id, p.provider_ref, null);
  }
  return mapPayment(p);
}
