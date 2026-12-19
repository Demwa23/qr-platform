import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { mpesaEnabled, stripeEnabled } from "../config.js";
import { many, one, system } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { requireOrg } from "../lib/context.js";
import { parse, idParam } from "../lib/validate.js";
import {
  activateWithoutCharge, cancelSubscription, createStripeCheckout, handleMpesaCallback, handleStripeWebhook, mapInvoice, mapPayment, quote,
  refreshPayment, resumeSubscription, scheduleChange, setAutoRenew, startMpesaPayment, stripePortal,
} from "../services/billing.js";
import { renderInvoicePdf } from "../services/invoicePdf.js";
import { getOrgPlan, getUsage, listPlans } from "../services/plans.js";

const interval = z.enum(["month", "year"]).default("month");
const promo = z.string().trim().max(40).optional().nullable();

export async function billingRoutes(app: FastifyInstance) {
  const providers = () => ({ stripe: stripeEnabled(), mpesa: mpesaEnabled() });

  app.get("/billing/plans", async () => {
    const plans = await system((db) => listPlans(db));
    return { items: plans, providers: providers() };
  });

  app.get("/billing/subscription", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return ctx.tx(async (db) => {
      const { plan, subscription } = await getOrgPlan(db, ctx.orgId);
      const pending = subscription.pendingPlanId ? await one(db, `SELECT name FROM plans WHERE id=$1`, [subscription.pendingPlanId]) : null;
      return { plan, subscription: { ...subscription, pendingPlanName: pending?.name ?? null }, usage: await getUsage(db, ctx.orgId), providers: providers() };
    });
  });

  /** Server-side price for a plan change, including promotion and unused-time credit. */
  app.post("/billing/quote", async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    const b = parse(z.object({ planId: z.string().min(1).max(40), interval, currency: z.enum(["KES", "usd"]).default("KES"), promoCode: promo }), req.body);
    const { promotionId: _p, ...q } = await system((db) => quote(db, ctx.orgId, b.planId, b.interval, b.currency, b.promoCode || null));
    return q;
  });

  app.post("/billing/checkout", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    const body = parse(z.object({
      planId: z.string().min(1).max(40), provider: z.enum(["stripe", "mpesa"]), interval,
      phone: z.string().max(20).optional(), promoCode: promo, autoRenew: z.boolean().optional(),
    }), req.body);
    const promoCode = body.promoCode || null;
    // Downgrades are scheduled; fully discounted changes activate without a provider charge.
    const q = await system((db) => quote(db, ctx.orgId, body.planId, body.interval, body.provider === "stripe" ? "usd" : "KES", promoCode));
    if (q.scheduledChange) return { ...(await scheduleChange(ctx.orgId, ctx.userId!, body.planId, body.interval)), status: "scheduled" as const };
    if (q.amount === 0) return activateWithoutCharge(ctx.orgId, ctx.userId!, q);
    if (body.provider === "stripe") return createStripeCheckout(ctx.orgId, ctx.userId!, body.planId, req.authInfo!.email!, body.interval, promoCode);
    if (!body.phone) throw badRequest("Enter the M-Pesa phone number to charge");
    return startMpesaPayment(ctx.orgId, ctx.userId!, body.planId, body.phone, { interval: body.interval, promoCode, autoRenew: body.autoRenew });
  });

  /** Schedule a downgrade (or a move to free) for the end of the paid period. */
  app.post("/billing/change", async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    const b = parse(z.object({ planId: z.string().min(1).max(40), interval }), req.body);
    return scheduleChange(ctx.orgId, ctx.userId!, b.planId, b.interval);
  });

  app.post("/billing/resume", async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    await resumeSubscription(ctx.orgId, ctx.userId!);
    return { ok: true };
  });

  app.post("/billing/auto-renew", async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    const b = parse(z.object({ enabled: z.boolean(), phone: z.string().max(20).optional() }), req.body);
    await setAutoRenew(ctx.orgId, ctx.userId!, b.enabled, b.phone);
    return { ok: true };
  });

  app.post("/billing/portal", async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    return stripePortal(ctx.orgId);
  });

  app.post("/billing/cancel", async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    await cancelSubscription(ctx.orgId, ctx.userId!);
    return { ok: true };
  });

  app.get("/billing/payments", async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    return ctx.tx(async (db) => ({
      items: (await many(db, `SELECT p.*, i.id AS invoice_id FROM payments p LEFT JOIN invoices i ON i.payment_id=p.id WHERE p.org_id=$1 ORDER BY p.created_at DESC LIMIT 200`, [ctx.orgId])).map(mapPayment),
    }));
  });

  app.get("/billing/payments/:id", async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    const { id } = parse(idParam, req.params);
    return ctx.tx((db) => refreshPayment(db, ctx.orgId, id));
  });

  app.get("/billing/invoices", async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    return ctx.tx(async (db) => ({ items: (await many(db, `SELECT * FROM invoices WHERE org_id=$1 ORDER BY issued_at DESC LIMIT 200`, [ctx.orgId])).map(mapInvoice) }));
  });

  app.get("/billing/invoices/:id/pdf", async (req, reply) => {
    const ctx = await requireOrg(req, "billing:manage");
    const { id } = parse(idParam, req.params);
    const inv = await ctx.tx((db) => one(db, `SELECT i.*, p.reference, pl.name AS plan_name FROM invoices i LEFT JOIN payments p ON p.id=i.payment_id JOIN plans pl ON pl.id=i.plan_id WHERE i.id=$1 AND i.org_id=$2`, [id, ctx.orgId]));
    if (!inv) throw notFound("Invoice");
    const pdf = await renderInvoicePdf(inv, inv.plan_name);
    return reply.header("Content-Type", "application/pdf").header("Content-Disposition", `attachment; filename="${inv.number}.pdf"`).send(pdf);
  });

  // ---------- provider webhooks (no auth header; verified by signature / secret path + status query) ----------
  app.register(async (scope) => {
    scope.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    scope.post("/webhooks/stripe", { config: { rateLimit: false } }, async (req) => {
      return handleStripeWebhook(req.body as Buffer, req.headers["stripe-signature"] as string | undefined);
    });
  });

  app.post("/webhooks/mpesa/:secret", { config: { rateLimit: false } }, async (req) => {
    const { secret } = parse(z.object({ secret: z.string().min(1).max(200) }), req.params);
    await handleMpesaCallback(secret, req.body);
    // Daraja expects this acknowledgement shape.
    return { ResultCode: 0, ResultDesc: "Accepted" };
  });
}
