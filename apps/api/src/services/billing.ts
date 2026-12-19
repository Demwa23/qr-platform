import Stripe from "stripe";
import type { BillingInterval, Invoice, Payment, Plan, Quote } from "@qr/shared";
import { config, mpesaEnabled, stripeEnabled } from "../config.js";
import { many, one, system, type Db } from "../db.js";
import { badRequest, conflict, unavailable, notFound } from "../errors.js";
import { audit } from "./audit.js";
import { notify, once } from "./notifications.js";
import { getPlan, PAID_STATUSES } from "./plans.js";

const DAY = 86400_000;
const periodDays = (interval: BillingInterval) => (interval === "year" ? 365 : 30);

export function mapPayment(r: any): Payment {
  return {
    id: r.id,
    reference: r.reference,
    provider: r.provider,
    providerRef: r.receipt ?? r.provider_ref ?? "",
    amount: r.amount,
    currency: r.currency,
    status: r.status,
    planId: r.plan_id,
    interval: r.billing_interval ?? "month",
    kind: r.kind ?? "new",
    listAmount: r.list_amount ?? null,
    discountAmount: r.discount_amount ?? 0,
    creditAmount: r.credit_amount ?? 0,
    refundedAmount: r.refunded_amount ?? 0,
    invoiceId: r.invoice_id ?? null,
    createdAt: new Date(r.created_at).toISOString(),
    ...(r.failure_reason ? { failureReason: r.failure_reason } : {}),
  };
}

export function mapInvoice(r: any): Invoice {
  const iso = (d: any) => (d ? new Date(d).toISOString() : null);
  return {
    id: r.id, number: r.number, paymentId: r.payment_id, planId: r.plan_id, interval: r.billing_interval,
    periodStart: iso(r.period_start), periodEnd: iso(r.period_end), currency: r.currency, subtotal: r.subtotal,
    discount: r.discount, credit: r.credit, total: r.total, refunded: r.refunded, status: r.status,
    provider: r.provider, providerReceipt: r.provider_receipt, issuedAt: new Date(r.issued_at).toISOString(),
  };
}

const owners = { roles: ["owner", "admin"] as ("owner" | "admin")[] };

// ======================= pricing =======================

export function listPrice(plan: Plan, interval: BillingInterval, currency: "KES" | "usd"): number {
  if (currency === "KES") return interval === "year" ? plan.priceKesAnnual || plan.priceKes * 10 : plan.priceKes;
  return interval === "year" ? plan.priceUsdCentsAnnual || plan.priceUsdCents * 10 : plan.priceUsdCents;
}

/** Per-day value of a plan, used to decide upgrade vs downgrade and to price unused time. */
const dailyValue = (plan: Plan, interval: BillingInterval, currency: "KES" | "usd") => listPrice(plan, interval, currency) / periodDays(interval);

async function findPromotion(db: Db, orgId: string, code: string, planId: string, interval: BillingInterval) {
  const p = await one(db, `SELECT * FROM promotions WHERE code=$1`, [code.trim()]);
  const now = new Date();
  if (!p || !p.is_active) throw badRequest("That promo code is not valid");
  if (p.valid_from && new Date(p.valid_from) > now) throw badRequest("That promo code is not active yet");
  if (p.valid_until && new Date(p.valid_until) < now) throw badRequest("That promo code has expired");
  if (p.max_redemptions != null && p.redemptions >= p.max_redemptions) throw badRequest("That promo code has been fully redeemed");
  if (p.plan_ids?.length && !p.plan_ids.includes(planId)) throw badRequest("That promo code doesn't apply to this plan");
  if (p.intervals?.length && !p.intervals.includes(interval)) throw badRequest(`That promo code doesn't apply to ${interval === "year" ? "annual" : "monthly"} billing`);
  if (p.first_payment_only) {
    const paid = await one(db, `SELECT 1 FROM payments WHERE org_id=$1 AND status IN ('succeeded','partially_refunded','refunded') AND amount > 0 LIMIT 1`, [orgId]);
    if (paid) throw badRequest("That promo code is only for a workspace's first payment");
  }
  const used = await one(db, `SELECT 1 FROM promotion_redemptions WHERE promotion_id=$1 AND org_id=$2`, [p.id, orgId]);
  if (used) throw badRequest("This workspace has already used that promo code");
  return p;
}

/**
 * Server-side price for changing to `planId`/`interval`: list price, promotion, and credit for the unused part of a
 * current higher-tier period. A move to a cheaper plan is scheduled for the end of the current period instead.
 */
export async function quote(db: Db, orgId: string, planId: string, interval: BillingInterval, currency: "KES" | "usd", promoCode?: string | null): Promise<Quote & { promotionId?: string }> {
  const plan = await getPlan(db, planId);
  if (!plan || !plan.isActive || plan.priceKes <= 0) throw badRequest("Choose a paid plan");
  const list = listPrice(plan, interval, currency);
  if (list <= 0) throw badRequest("This plan has no price for that billing period");
  const sub = await one(db, `SELECT * FROM subscriptions WHERE org_id=$1`, [orgId]);
  const now = Date.now();
  const active = sub && PAID_STATUSES.includes(sub.status) && sub.plan_id !== "free" && sub.current_period_end && new Date(sub.current_period_end).getTime() > now;
  let kind: Quote["kind"] = "new";
  let credit = 0;
  let periodEnd = new Date(now + periodDays(interval) * DAY);
  if (active) {
    const cur = (await getPlan(db, sub.plan_id))!;
    const curInterval: BillingInterval = sub.billing_interval;
    const end = new Date(sub.current_period_end).getTime();
    if (cur.id === plan.id && curInterval === interval) {
      kind = "renewal";
      periodEnd = new Date(end + periodDays(interval) * DAY);
    } else if (dailyValue(plan, interval, currency) > dailyValue(cur, curInterval, currency) || (cur.id === plan.id && interval === "year")) {
      kind = "upgrade";
      const remainingDays = Math.max(0, (end - now) / DAY);
      credit = Math.floor(dailyValue(cur, curInterval, currency) * remainingDays);
    } else {
      return { planId, interval, currency, listAmount: list, discountAmount: 0, creditAmount: 0, amount: 0, kind: "new", scheduledChange: true, periodEnd: new Date(end).toISOString(), promotion: null };
    }
  }
  let discount = 0;
  let promotion: { id: string; code: string; description: string } | null = null;
  if (promoCode?.trim()) {
    const p = await findPromotion(db, orgId, promoCode, planId, interval);
    if (p.percent_off) discount = Math.floor((list * p.percent_off) / 100);
    else if (currency === "KES") discount = p.amount_off_kes;
    else discount = Math.floor((p.amount_off_kes / Math.max(1, plan.priceKes)) * list);
    discount = Math.min(discount, list);
    promotion = { id: p.id, code: p.code, description: p.description };
  }
  credit = Math.min(credit, list - discount);
  const amount = Math.max(0, list - discount - credit);
  return {
    planId, interval, currency, listAmount: list, discountAmount: discount, creditAmount: credit, amount, kind, periodEnd: periodEnd.toISOString(),
    promotion: promotion ? { code: promotion.code, description: promotion.description } : null,
    ...(promotion ? { promotionId: promotion.id } : {}),
  };
}

// ======================= subscription state =======================

/** Activate or extend a plan. Callers only invoke it on a pending→succeeded transition, so it runs once per payment. */
export async function activatePlan(
  db: Db,
  orgId: string,
  planId: string,
  provider: "stripe" | "mpesa" | "manual",
  opts: { periodEnd?: Date; days?: number; interval?: BillingInterval; kind?: "new" | "renewal" | "upgrade" | "manual"; customerId?: string | null; subscriptionId?: string | null; actorUserId?: string | null } = {},
): Promise<Date> {
  const cur = await one(db, `SELECT * FROM subscriptions WHERE org_id=$1 FOR UPDATE`, [orgId]);
  const interval = opts.interval ?? "month";
  let periodEnd = opts.periodEnd;
  if (!periodEnd) {
    // Renewals extend from the later of now or the current end; new plans and upgrades start now.
    const curEnd = cur?.current_period_end ? new Date(cur.current_period_end) : null;
    const extend = opts.kind === "renewal" && cur && cur.plan_id === planId && curEnd && curEnd > new Date();
    const base = extend ? curEnd! : new Date();
    periodEnd = new Date(base.getTime() + (opts.days ?? periodDays(interval)) * DAY);
  }
  await db.query(
    `INSERT INTO subscriptions (org_id, plan_id, status, provider, provider_customer_id, provider_subscription_id, current_period_end, cancel_at_period_end, billing_interval, started_at, updated_at)
     VALUES ($1,$2,'active',$3,$4,$5,$6,false,$7,now(),now())
     ON CONFLICT (org_id) DO UPDATE SET plan_id=EXCLUDED.plan_id, status='active', provider=EXCLUDED.provider,
       provider_customer_id=coalesce(EXCLUDED.provider_customer_id, subscriptions.provider_customer_id),
       provider_subscription_id=coalesce(EXCLUDED.provider_subscription_id, CASE WHEN EXCLUDED.provider = 'stripe' THEN subscriptions.provider_subscription_id END),
       current_period_end=EXCLUDED.current_period_end, cancel_at_period_end=false, billing_interval=EXCLUDED.billing_interval,
       pending_plan_id=NULL, pending_interval=NULL,
       started_at=CASE WHEN subscriptions.plan_id = EXCLUDED.plan_id THEN coalesce(subscriptions.started_at, now()) ELSE now() END, updated_at=now()`,
    [orgId, planId, provider, opts.customerId ?? null, opts.subscriptionId ?? null, periodEnd, interval],
  );
  await audit(db, { orgId, actorUserId: opts.actorUserId ?? null, action: "billing.plan_activated", targetType: "subscription", targetId: orgId, meta: { planId, provider, periodEnd, interval } });
  return periodEnd;
}

export async function downgradeToFree(db: Db, orgId: string, reason: string) {
  await db.query(
    `UPDATE subscriptions SET plan_id='free', status='active', provider=NULL, provider_subscription_id=NULL, current_period_end=NULL,
       cancel_at_period_end=false, pending_plan_id=NULL, pending_interval=NULL, auto_renew=false, billing_interval='month', updated_at=now() WHERE org_id=$1`,
    [orgId],
  );
  await audit(db, { orgId, action: "billing.downgraded", targetType: "subscription", targetId: orgId, meta: { reason } });
}

/** Issue the invoice (which doubles as the receipt) for a successful payment. */
export async function issueInvoice(db: Db, paymentId: string, period: { start: Date; end: Date }): Promise<any> {
  const p = await one(db, `SELECT * FROM payments WHERE id=$1`, [paymentId]);
  const existing = await one(db, `SELECT * FROM invoices WHERE payment_id=$1`, [paymentId]);
  if (existing) return existing;
  const org = await one(db, `SELECT o.name, o.legal_name, o.email, o.tax_pin, o.address, o.country,
      (SELECT u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=o.id AND m.role='owner' ORDER BY m.created_at LIMIT 1) AS owner_email
    FROM organizations o WHERE o.id=$1`, [p.org_id]);
  const billTo = { name: org.legal_name || org.name, email: org.email || org.owner_email, taxPin: org.tax_pin, address: org.address, country: org.country };
  const inv = await one(
    db,
    `INSERT INTO invoices (org_id, payment_id, plan_id, billing_interval, period_start, period_end, currency, subtotal, discount, credit, total, bill_to, provider, provider_receipt)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [p.org_id, p.id, p.plan_id, p.billing_interval, period.start, period.end, p.currency, p.list_amount ?? p.amount + p.discount_amount + p.credit_amount,
     p.discount_amount, p.credit_amount, p.amount, JSON.stringify(billTo), p.provider, p.receipt ?? p.provider_ref],
  );
  if (p.promotion_id) {
    await db.query(`INSERT INTO promotion_redemptions (promotion_id, org_id, payment_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [p.promotion_id, p.org_id, p.id]);
    await db.query(`UPDATE promotions SET redemptions = redemptions + 1 WHERE id=$1`, [p.promotion_id]);
  }
  return inv;
}

/** Everything that happens once a payment is confirmed by the provider. */
async function fulfil(db: Db, p: any, opts: { periodEnd?: Date; customerId?: string | null; subscriptionId?: string | null } = {}) {
  const start = new Date();
  const end = await activatePlan(db, p.org_id, p.plan_id, p.provider, {
    periodEnd: opts.periodEnd, interval: p.billing_interval, kind: p.kind, customerId: opts.customerId, subscriptionId: opts.subscriptionId, actorUserId: p.created_by,
  });
  const inv = await issueInvoice(db, p.id, { start, end });
  const plan = await getPlan(db, p.plan_id);
  const amount = p.currency.toLowerCase() === "usd" ? `$${(p.amount / 100).toFixed(2)}` : `KSh ${Number(p.amount).toLocaleString("en-KE")}`;
  await notify(db, p.org_id, owners, {
    type: "payment.succeeded", email: true, link: "/billing",
    title: "Payment received",
    body: `We received ${amount} (ref ${p.reference}${p.receipt ? `, receipt ${p.receipt}` : ""}). Your ${plan?.name} plan is active until ${end.toDateString()}. Invoice ${inv.number} is in your billing history.`,
  });
}

/** Called periodically by the worker: reminders, M-Pesa auto-renewal, past-due and expiry. */
export async function runBillingLifecycle(now = new Date()): Promise<{ expired: number; pastDue: number; reminded: number; renewalsStarted: number }> {
  const out = { expired: 0, pastDue: 0, reminded: 0, renewalsStarted: 0 };
  const renewals: { orgId: string; planId: string; interval: BillingInterval; phone: string; userId: string | null }[] = [];
  await system(async (db) => {
    const settings = await one(db, `SELECT value FROM system_settings WHERE key='billing'`);
    const reminderDays: number[] = settings?.value?.renewalReminderDays ?? [7, 3, 1];
    const graceDays: number = Number(settings?.value?.graceDays ?? config.SUBSCRIPTION_GRACE_DAYS);
    const subs = await many(db, `SELECT * FROM subscriptions WHERE plan_id <> 'free' AND current_period_end IS NOT NULL FOR UPDATE`);
    for (const s of subs) {
      const end = new Date(s.current_period_end);
      const daysLeft = (end.getTime() - now.getTime()) / DAY;
      const plan = await getPlan(db, s.plan_id);
      // Upcoming renewal reminders (prepaid plans, or card plans that will not renew).
      if (daysLeft > 0 && (s.provider !== "stripe" || s.cancel_at_period_end)) {
        for (const d of reminderDays) {
          if (daysLeft <= d && daysLeft > d - 1) {
            const sent = await once(db, s.org_id, `renew:${end.toISOString()}:${d}`, () =>
              notify(db, s.org_id, owners, {
                type: "subscription.expiring", email: true, link: "/billing",
                title: `Your ${plan?.name} plan ends in ${d} day${d === 1 ? "" : "s"}`,
                body: s.cancel_at_period_end
                  ? `Your plan is set to end on ${end.toDateString()}. Your workspace will then move to the Free plan.`
                  : s.auto_renew ? `We'll send an M-Pesa payment request to renew on ${end.toDateString()}.` : `Renew before ${end.toDateString()} to keep your paid features.`,
              }),
            );
            if (sent) out.reminded++;
          }
        }
      }
      // M-Pesa auto-renewal: one STK push in the last day of the period (the customer approves it with their PIN).
      if (s.provider === "mpesa" && s.auto_renew && !s.cancel_at_period_end && s.renewal_phone && daysLeft <= 1 && daysLeft > -graceDays) {
        const recent = await one(db, `SELECT 1 FROM payments WHERE org_id=$1 AND provider='mpesa' AND kind='renewal' AND created_at > now() - interval '20 hours'`, [s.org_id]);
        if (!recent) renewals.push({ orgId: s.org_id, planId: s.pending_plan_id ?? s.plan_id, interval: s.pending_interval ?? s.billing_interval, phone: s.renewal_phone, userId: null });
      }
      if (end >= now) continue;
      // Period over. Scheduled downgrade to free / cancellation: end now. Otherwise grace, then free.
      const graceEnd = new Date(end.getTime() + graceDays * DAY);
      if (s.cancel_at_period_end || s.pending_plan_id === "free") {
        await downgradeToFree(db, s.org_id, "canceled_at_period_end");
        await notify(db, s.org_id, owners, { type: "subscription.ended", email: true, link: "/billing", title: "Your plan has ended", body: "Your workspace is now on the Free plan. Your QR codes keep working; features above the Free plan are paused until you upgrade again." });
        out.expired++;
      } else if (s.provider === "stripe" && s.status === "active") {
        continue; // Stripe renews itself; invoice.paid / payment_failed webhooks update the state.
      } else if (graceEnd < now) {
        await downgradeToFree(db, s.org_id, "period_ended");
        await notify(db, s.org_id, owners, { type: "subscription.ended", email: true, link: "/billing", title: "Your plan has ended", body: "We didn't receive a renewal payment, so your workspace moved to the Free plan. Your QR codes keep working. Renew any time to restore your paid features." });
        out.expired++;
      } else if (s.status === "active") {
        await db.query(`UPDATE subscriptions SET status='past_due', updated_at=now() WHERE org_id=$1`, [s.org_id]);
        await notify(db, s.org_id, owners, { type: "subscription.past_due", email: true, link: "/billing", title: "Your plan needs renewal", body: `Your plan expired on ${end.toDateString()}. Renew within ${graceDays} days to keep your paid features.` });
        out.pastDue++;
      }
    }
  });
  for (const r of renewals) {
    try {
      await startMpesaPayment(r.orgId, r.userId, r.planId, r.phone, { interval: r.interval, kindOverride: "renewal" });
      out.renewalsStarted++;
    } catch (e) {
      await system((db) => notify(db, r.orgId, owners, { type: "payment.failed", email: true, link: "/billing", title: "Automatic renewal could not start", body: `We couldn't send the M-Pesa renewal request: ${(e as Error).message}. Renew from the billing page.` }));
    }
  }
  return out;
}

/** Back-compat for the worker's maintenance loop. */
export async function expireSubscriptions(): Promise<number> {
  return (await runBillingLifecycle()).expired;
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
  const r = await db.query(`UPDATE payments SET status='failed', failure_reason=$2, raw=coalesce($3, raw) WHERE id=$1 AND status='pending' RETURNING *`, [paymentId, reason.slice(0, 300), raw ? JSON.stringify(raw) : null]);
  const p = r.rows[0];
  if (p) await notify(db, p.org_id, owners, { type: "payment.failed", link: "/billing", title: "Payment not completed", body: `Payment ${p.reference} did not go through: ${reason.slice(0, 200)}` });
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

async function insertPendingPayment(db: Db, orgId: string, userId: string | null, provider: "stripe" | "mpesa", q: Quote & { promotionId?: string }, phone?: string) {
  return one(
    db,
    `INSERT INTO payments (org_id, plan_id, provider, amount, currency, status, phone, created_by, billing_interval, kind, list_amount, discount_amount, credit_amount, promotion_id)
     VALUES ($1,$2,$3,$4,$5,'pending',$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [orgId, q.planId, provider, q.amount, q.currency, phone ?? null, userId, q.interval, q.kind, q.listAmount, q.discountAmount, q.creditAmount, q.promotionId ?? null],
  );
}

/** A downgrade (or move to a cheaper interval) takes effect at the end of the paid period. */
export async function scheduleChange(orgId: string, userId: string, planId: string, interval: BillingInterval) {
  return system(async (db) => {
    const sub = await one(db, `SELECT * FROM subscriptions WHERE org_id=$1 FOR UPDATE`, [orgId]);
    if (!sub || !PAID_STATUSES.includes(sub.status) || sub.plan_id === "free") throw badRequest("There is no paid plan to change");
    if (sub.provider === "stripe" && sub.provider_subscription_id && planId !== "free") {
      const plan = (await getPlan(db, planId))!;
      const s = stripe();
      const cur = await s.subscriptions.retrieve(sub.provider_subscription_id);
      const item = cur.items.data[0];
      await s.subscriptions.update(sub.provider_subscription_id, {
        items: [{ id: item.id, price_data: { currency: "usd", product: typeof item.price.product === "string" ? item.price.product : item.price.product.id, unit_amount: listPrice(plan, interval, "usd"), recurring: { interval } } }],
        proration_behavior: "none",
        metadata: { orgId, planId, interval },
      });
    }
    if (sub.provider === "stripe" && sub.provider_subscription_id && planId === "free") await stripe().subscriptions.update(sub.provider_subscription_id, { cancel_at_period_end: true });
    await db.query(`UPDATE subscriptions SET pending_plan_id=$2, pending_interval=$3, cancel_at_period_end=$4, updated_at=now() WHERE org_id=$1`, [orgId, planId, interval, planId === "free"]);
    await audit(db, { orgId, actorUserId: userId, action: "billing.change_scheduled", targetType: "subscription", targetId: orgId, meta: { planId, interval } });
    return { scheduled: true, effectiveAt: new Date(sub.current_period_end).toISOString() };
  });
}

/** Fully covered by promotion/credit: no provider charge needed. */
export async function activateWithoutCharge(orgId: string, userId: string, q: Quote & { promotionId?: string }) {
  return system(async (db) => {
    const p = await one(
      db,
      `INSERT INTO payments (org_id, plan_id, provider, amount, currency, status, created_by, billing_interval, kind, list_amount, discount_amount, credit_amount, promotion_id, receipt)
       VALUES ($1,$2,'manual',0,$3,'succeeded',$4,$5,$6,$7,$8,$9,$10,'NO-CHARGE') RETURNING *`,
      [orgId, q.planId, q.currency, userId, q.interval, q.kind, q.listAmount, q.discountAmount, q.creditAmount, q.promotionId ?? null],
    );
    await fulfil(db, p);
    return { paymentId: p.id as string, status: "succeeded" as const, message: "Your plan is active." };
  });
}

// ======================= Stripe =======================

let stripeClient: Stripe | null = null;
export function stripe(): Stripe {
  if (!stripeEnabled()) throw unavailable("Card payments are not configured on this server");
  // The fetch client keeps outbound calls on the platform's fetch (proxy-friendly and stubbable in tests).
  stripeClient ??= new Stripe(config.STRIPE_SECRET_KEY!, { httpClient: Stripe.createFetchHttpClient() });
  return stripeClient;
}
export function resetStripeClient() { stripeClient = null; }

export async function createStripeCheckout(orgId: string, userId: string, planId: string, email: string, interval: BillingInterval = "month", promoCode?: string | null) {
  const s = stripe();
  const prep = await system(async (db) => {
    const q = await quote(db, orgId, planId, interval, "usd", promoCode);
    if (q.scheduledChange) return { scheduled: true as const };
    const sub = await one(db, `SELECT * FROM subscriptions WHERE org_id=$1`, [orgId]);
    return { q, sub };
  });
  if ("scheduled" in prep) return scheduleChange(orgId, userId, planId, interval);
  const { q, sub } = prep;
  // Existing card subscription: switch the price with proration; Stripe invoices the difference and webhooks confirm it.
  if (sub?.provider === "stripe" && sub.provider_subscription_id && PAID_STATUSES.includes(sub.status)) {
    const plan = (await system((db) => getPlan(db, planId)))!;
    const cur = await s.subscriptions.retrieve(sub.provider_subscription_id);
    const item = cur.items.data[0];
    await s.subscriptions.update(sub.provider_subscription_id, {
      items: [{ id: item.id, price_data: { currency: "usd", product: typeof item.price.product === "string" ? item.price.product : item.price.product.id, unit_amount: listPrice(plan, interval, "usd"), recurring: { interval } } }],
      proration_behavior: "always_invoice",
      metadata: { orgId, planId, interval },
    });
    await system((db) => audit(db, { orgId, actorUserId: userId, action: "billing.stripe_plan_changed", targetType: "subscription", targetId: orgId, meta: { planId, interval } }));
    return { paymentId: null, url: null, message: "Your card subscription was updated. The prorated difference is charged to your card and your plan changes when the payment is confirmed." };
  }
  if (q.amount === 0) return activateWithoutCharge(orgId, userId, q);
  return system(async (db) => {
    const plan = (await getPlan(db, planId))!;
    const payment = await insertPendingPayment(db, orgId, userId, "stripe", q);
    let discounts: { coupon: string }[] | undefined;
    const off = q.listAmount - q.amount;
    if (off > 0) {
      const coupon = await s.coupons.create({ amount_off: off, currency: "usd", duration: "once", name: q.promotion?.code ?? "Upgrade credit", max_redemptions: 1 });
      discounts = [{ coupon: coupon.id }];
    }
    const session = await s.checkout.sessions.create({
      mode: "subscription",
      customer: sub?.provider_customer_id ?? undefined,
      customer_email: sub?.provider_customer_id ? undefined : email,
      client_reference_id: orgId,
      line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: q.listAmount, recurring: { interval }, product_data: { name: `QR Nexus ${plan.name} (${interval === "year" ? "annual" : "monthly"})` } } }],
      ...(discounts ? { discounts } : {}),
      metadata: { orgId, planId, paymentId: payment.id, interval },
      subscription_data: { metadata: { orgId, planId, interval } },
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
  return end ? new Date(end * 1000) : new Date(Date.now() + 31 * DAY);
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
        const pay = await markPaymentSucceeded(db, paymentId, { receipt: obj.invoice ?? obj.id, raw: { session: obj.id, subscription: obj.subscription, invoice: obj.invoice } });
        if (!pay) break;
        let periodEnd: Date | undefined;
        if (obj.subscription) {
          try { periodEnd = periodEndOf(await stripe().subscriptions.retrieve(obj.subscription)); } catch { /* fall back to the interval length */ }
        }
        await fulfil(db, pay, { periodEnd, customerId: obj.customer, subscriptionId: obj.subscription });
        break;
      }
      case "checkout.session.expired": {
        if (obj.metadata?.paymentId) await markPaymentFailed(db, obj.metadata.paymentId, "Checkout expired");
        break;
      }
      case "invoice.paid": {
        const subId = obj.subscription ?? obj.parent?.subscription_details?.subscription;
        if (!subId || obj.billing_reason === "subscription_create") break; // first invoice handled by checkout.session.completed
        const sub = await one(db, `SELECT * FROM subscriptions WHERE provider_subscription_id=$1`, [subId]);
        if (!sub) break;
        const meta = obj.parent?.subscription_details?.metadata ?? obj.subscription_details?.metadata ?? {};
        const isRenewal = obj.billing_reason === "subscription_cycle";
        // Renewals switch to a scheduled plan; prorated upgrades carry the new plan in the subscription metadata.
        const planId = isRenewal ? sub.pending_plan_id ?? sub.plan_id : meta.planId ?? sub.plan_id;
        const interval: BillingInterval = (isRenewal ? sub.pending_interval : meta.interval) ?? sub.billing_interval;
        const ins = await one(
          db,
          `INSERT INTO payments (org_id, plan_id, provider, provider_ref, receipt, amount, currency, status, raw, billing_interval, kind, list_amount)
           VALUES ($1,$2,'stripe',$3,$4,$5,$6,'succeeded',$7,$8,$9,$5) ON CONFLICT (provider, provider_ref) DO NOTHING RETURNING *`,
          [sub.org_id, planId, obj.id, obj.number ?? obj.id, obj.amount_paid ?? 0, obj.currency ?? "usd", JSON.stringify({ invoice: obj.id }), interval, isRenewal ? "renewal" : "upgrade"],
        );
        const line = obj.lines?.data?.find((l: any) => l.period?.end) ?? obj.lines?.data?.[0];
        const end = line?.period?.end ? new Date(line.period.end * 1000) : undefined;
        if (ins) await fulfil(db, ins, { periodEnd: end, subscriptionId: subId });
        break;
      }
      case "invoice.payment_failed": {
        const subId = obj.subscription ?? obj.parent?.subscription_details?.subscription;
        const sub = subId ? await one(db, `SELECT org_id FROM subscriptions WHERE provider_subscription_id=$1`, [subId]) : null;
        if (sub) {
          await db.query(`UPDATE subscriptions SET status='past_due', updated_at=now() WHERE org_id=$1`, [sub.org_id]);
          await notify(db, sub.org_id, owners, { type: "payment.failed", email: true, link: "/billing", title: "Card payment failed", body: "We couldn't charge your card for your QR Nexus subscription. Update your payment method within the grace period to keep your plan." });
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
        if (sub) {
          await downgradeToFree(db, sub.org_id, "stripe_subscription_deleted");
          await notify(db, sub.org_id, owners, { type: "subscription.ended", email: true, link: "/billing", title: "Your card subscription ended", body: "Your workspace is now on the Free plan. Your QR codes keep working." });
        }
        break;
      }
      case "charge.refunded": {
        const pi = obj.payment_intent;
        if (pi) await db.query(`UPDATE refunds SET status='succeeded' WHERE provider_ref=$1`, [pi]);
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
    await db.query(`UPDATE subscriptions SET cancel_at_period_end=true, auto_renew=false, updated_at=now() WHERE org_id=$1`, [orgId]);
    await audit(db, { orgId, actorUserId: userId, action: "billing.cancel_requested", targetType: "subscription", targetId: orgId });
    await notify(db, orgId, owners, { type: "subscription.canceled", email: true, link: "/billing", title: "Subscription canceled", body: `Your plan stays active until ${sub.current_period_end ? new Date(sub.current_period_end).toDateString() : "the end of the period"} and won't renew.` });
  });
}

/** Undo a cancellation or a scheduled downgrade before the period ends. */
export async function resumeSubscription(orgId: string, userId: string) {
  const sub = await system((db) => one(db, `SELECT * FROM subscriptions WHERE org_id=$1`, [orgId]));
  if (!sub || sub.plan_id === "free" || (!sub.cancel_at_period_end && !sub.pending_plan_id)) throw badRequest("Nothing to resume");
  if (sub.provider === "stripe" && sub.provider_subscription_id) {
    const s = stripe();
    const plan = (await system((db) => getPlan(db, sub.plan_id)))!;
    const cur = await s.subscriptions.retrieve(sub.provider_subscription_id);
    const item = cur.items.data[0];
    await s.subscriptions.update(sub.provider_subscription_id, {
      cancel_at_period_end: false,
      ...(sub.pending_plan_id && sub.pending_plan_id !== "free"
        ? { items: [{ id: item.id, price_data: { currency: "usd", product: typeof item.price.product === "string" ? item.price.product : item.price.product.id, unit_amount: listPrice(plan, sub.billing_interval, "usd"), recurring: { interval: sub.billing_interval } } }], proration_behavior: "none" as const, metadata: { orgId, planId: sub.plan_id, interval: sub.billing_interval } }
        : {}),
    });
  }
  await system(async (db) => {
    await db.query(`UPDATE subscriptions SET cancel_at_period_end=false, pending_plan_id=NULL, pending_interval=NULL, updated_at=now() WHERE org_id=$1`, [orgId]);
    await audit(db, { orgId, actorUserId: userId, action: "billing.resumed", targetType: "subscription", targetId: orgId });
  });
}

export async function setAutoRenew(orgId: string, userId: string, enabled: boolean, phoneInput?: string) {
  const phone = enabled ? normalizeKenyanPhone(phoneInput ?? "") : null;
  await system(async (db) => {
    const sub = await one(db, `SELECT * FROM subscriptions WHERE org_id=$1`, [orgId]);
    if (!sub || sub.plan_id === "free") throw badRequest("There is no paid plan to renew");
    if (sub.provider === "stripe") throw badRequest("Card subscriptions renew automatically");
    await db.query(`UPDATE subscriptions SET auto_renew=$2, renewal_phone=coalesce($3, renewal_phone), cancel_at_period_end=CASE WHEN $2 THEN false ELSE cancel_at_period_end END, updated_at=now() WHERE org_id=$1`, [orgId, enabled, phone]);
    await audit(db, { orgId, actorUserId: userId, action: "billing.auto_renew", targetType: "subscription", targetId: orgId, meta: { enabled } });
  });
}

// ======================= refunds (platform admin) =======================

export async function refundPayment(adminUserId: string, paymentId: string, amount: number, reason: string, recordOnly: boolean) {
  const p = await system((db) => one(db, `SELECT * FROM payments WHERE id=$1`, [paymentId]));
  if (!p) throw notFound("Payment");
  if (!["succeeded", "partially_refunded"].includes(p.status)) throw badRequest("Only successful payments can be refunded");
  if (amount <= 0 || amount > p.amount - p.refunded_amount) throw badRequest(`Refund must be between 1 and ${p.amount - p.refunded_amount}`);
  let providerRef: string | null = null;
  if (p.provider === "stripe" && !recordOnly) {
    const s = stripe();
    const invoiceId = p.raw?.invoice ?? (String(p.receipt ?? "").startsWith("in_") ? p.receipt : null) ?? (String(p.provider_ref ?? "").startsWith("in_") ? p.provider_ref : null);
    if (!invoiceId) throw badRequest("No Stripe invoice is linked to this payment; record the refund manually instead");
    const inv: any = await s.invoices.retrieve(invoiceId, { expand: ["payments"] });
    const pi = inv.payment_intent?.id ?? inv.payment_intent ?? inv.payments?.data?.[0]?.payment?.payment_intent;
    if (!pi) throw badRequest("Stripe has no payment for this invoice");
    const refund = await s.refunds.create({ payment_intent: typeof pi === "string" ? pi : pi.id, amount, reason: "requested_by_customer", metadata: { paymentId, reason: reason.slice(0, 200) } });
    providerRef = refund.id;
  } else if (p.provider === "mpesa" && !recordOnly) {
    throw badRequest("M-Pesa reversals are made from the M-Pesa org portal. Make the reversal there, then record it here with its transaction id.");
  }
  return system(async (db) => {
    const r = await one(
      db,
      `INSERT INTO refunds (org_id, payment_id, amount, currency, reason, provider_ref, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,'succeeded',$7) RETURNING *`,
      [p.org_id, p.id, amount, p.currency, reason, providerRef, adminUserId],
    );
    const refunded = p.refunded_amount + amount;
    const status = refunded >= p.amount ? "refunded" : "partially_refunded";
    await db.query(`UPDATE payments SET refunded_amount=$2, status=$3 WHERE id=$1`, [p.id, refunded, status]);
    await db.query(`UPDATE invoices SET refunded=$2, status=$3 WHERE payment_id=$1`, [p.id, refunded, status]);
    await audit(db, { orgId: p.org_id, actorUserId: adminUserId, action: "billing.refund", targetType: "payment", targetId: p.id, meta: { amount, reason, providerRef } });
    await notify(db, p.org_id, owners, { type: "payment.refunded", email: true, link: "/billing", title: "Refund issued", body: `A refund of ${p.currency.toUpperCase()} ${p.currency === "usd" ? (amount / 100).toFixed(2) : amount} for payment ${p.reference} was issued. Reason: ${reason}` });
    return r;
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

export async function startMpesaPayment(
  orgId: string,
  userId: string | null,
  planId: string,
  phoneInput: string,
  opts: { interval?: BillingInterval; promoCode?: string | null; autoRenew?: boolean; kindOverride?: "renewal" } = {},
) {
  if (!mpesaEnabled()) throw unavailable("M-Pesa payments are not configured on this server");
  const phone = normalizeKenyanPhone(phoneInput);
  const interval = opts.interval ?? "month";
  const prep = await system(async (db) => {
    const q = await quote(db, orgId, planId, interval, "KES", opts.promoCode);
    const pending = await one(db, `SELECT id FROM payments WHERE org_id=$1 AND provider='mpesa' AND status='pending' AND created_at > now() - interval '2 minutes'`, [orgId]);
    if (pending) throw conflict("An M-Pesa request is already waiting on your phone. Complete or cancel it, then try again.");
    return q;
  });
  if (prep.scheduledChange) return { ...(await scheduleChange(orgId, userId!, planId, interval)), paymentId: null, status: "scheduled" as const, message: "Your plan will change at the end of the current period." };
  if (prep.amount === 0) return activateWithoutCharge(orgId, userId!, prep);
  if (opts.kindOverride) prep.kind = opts.kindOverride;
  const plan = (await system((db) => getPlan(db, planId)))!;
  const payment = await system(async (db) => {
    const p = await insertPendingPayment(db, orgId, userId, "mpesa", prep, phone);
    if (opts.autoRenew !== undefined) await db.query(`UPDATE subscriptions SET auto_renew=$2, renewal_phone=$3 WHERE org_id=$1`, [orgId, opts.autoRenew, phone]);
    return p;
  });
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
      Amount: prep.amount,
      PartyA: phone,
      PartyB: config.MPESA_SHORTCODE,
      PhoneNumber: phone,
      CallBackURL: `${config.API_PUBLIC_URL.replace(/\/$/, "")}/api/v1/webhooks/mpesa/${config.MPESA_CALLBACK_SECRET}`,
      AccountReference: payment.reference.slice(0, 12),
      TransactionDesc: `QRNexus ${plan.name}`.slice(0, 13),
    }),
  });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || j.ResponseCode !== "0" || !j.CheckoutRequestID) {
    await system((db) => markPaymentFailed(db, payment.id, j.errorMessage ?? j.ResponseDescription ?? `STK push failed (${res.status})`, j));
    throw badRequest(j.errorMessage ?? j.CustomerMessage ?? "Could not start the M-Pesa payment. Check the number and try again.");
  }
  await system((db) => db.query(`UPDATE payments SET provider_ref=$2 WHERE id=$1`, [payment.id, j.CheckoutRequestID]));
  return { paymentId: payment.id as string, reference: payment.reference as string, amount: prep.amount, status: "pending" as const, message: j.CustomerMessage ?? "Check your phone and enter your M-Pesa PIN to pay." };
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
      if (done) await fulfil(db, done);
    } else if (q.resultCode !== null) {
      await markPaymentFailed(db, paymentId, q.resultDesc || "Payment was not completed", { callback: callbackRaw, query: q.raw });
    }
    return mapPayment(await one(db, `SELECT p.*, i.id AS invoice_id FROM payments p LEFT JOIN invoices i ON i.payment_id = p.id WHERE p.id=$1`, [paymentId]));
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
  const p = await one(db, `SELECT p.*, i.id AS invoice_id FROM payments p LEFT JOIN invoices i ON i.payment_id = p.id WHERE p.id=$1 AND p.org_id=$2`, [paymentId, orgId]);
  if (!p) throw notFound("Payment");
  if (p.provider === "mpesa" && p.status === "pending" && p.provider_ref && mpesaEnabled() && Date.now() - new Date(p.created_at).getTime() > 15_000) {
    return settleMpesa(p.id, p.provider_ref, null);
  }
  return mapPayment(p);
}

/** Admin: grant a plan without payment (e.g. bank transfer, partner deal). Records a manual payment and invoice. */
export async function grantPlan(adminUserId: string, orgId: string, planId: string, days: number, interval: BillingInterval, amount: number, note?: string) {
  return system(async (db) => {
    const plan = await getPlan(db, planId);
    if (!plan) throw notFound("Plan");
    if (planId === "free") { await downgradeToFree(db, orgId, "admin_grant"); return; }
    const p = await one(
      db,
      `INSERT INTO payments (org_id, plan_id, provider, amount, currency, status, created_by, billing_interval, kind, list_amount, receipt)
       VALUES ($1,$2,'manual',$3,'KES','succeeded',$4,$5,'manual',$3,$6) RETURNING *`,
      [orgId, planId, amount, adminUserId, interval, note?.slice(0, 60) ?? "ADMIN-GRANT"],
    );
    const end = await activatePlan(db, orgId, planId, "manual", { days, interval, kind: "manual", actorUserId: adminUserId });
    if (amount > 0) await issueInvoice(db, p.id, { start: new Date(), end });
    await notify(db, orgId, owners, { type: "subscription.granted", link: "/billing", email: true, title: `${plan.name} plan activated`, body: `Your workspace is on the ${plan.name} plan until ${end.toDateString()}.` });
  });
}
