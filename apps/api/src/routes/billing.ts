import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { mpesaEnabled, stripeEnabled } from "../config.js";
import { many, system } from "../db.js";
import { badRequest } from "../errors.js";
import { requireOrg } from "../lib/context.js";
import { parse, idParam } from "../lib/validate.js";
import {
  cancelSubscription, createStripeCheckout, handleMpesaCallback, handleStripeWebhook, mapPayment, refreshPayment, startMpesaPayment, stripePortal,
} from "../services/billing.js";
import { getOrgPlan, getUsage, listPlans } from "../services/plans.js";

export async function billingRoutes(app: FastifyInstance) {
  app.get("/billing/plans", async () => {
    const plans = await system((db) => listPlans(db));
    return { items: plans, providers: { stripe: stripeEnabled(), mpesa: mpesaEnabled() } };
  });

  app.get("/billing/subscription", async (req) => {
    const ctx = await requireOrg(req, "qr:read");
    return ctx.tx(async (db) => {
      const { plan, subscription } = await getOrgPlan(db, ctx.orgId);
      return { plan, subscription, usage: await getUsage(db, ctx.orgId), providers: { stripe: stripeEnabled(), mpesa: mpesaEnabled() } };
    });
  });

  app.post("/billing/checkout", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    const body = parse(z.object({ planId: z.string().min(1).max(40), provider: z.enum(["stripe", "mpesa"]), phone: z.string().max(20).optional() }), req.body);
    if (body.provider === "stripe") {
      const email = req.authInfo!.email!;
      return createStripeCheckout(ctx.orgId, ctx.userId!, body.planId, email);
    }
    if (!body.phone) throw badRequest("Enter the M-Pesa phone number to charge");
    return startMpesaPayment(ctx.orgId, ctx.userId!, body.planId, body.phone);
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
    return ctx.tx(async (db) => ({ items: (await many(db, `SELECT * FROM payments WHERE org_id=$1 ORDER BY created_at DESC LIMIT 100`, [ctx.orgId])).map(mapPayment) }));
  });

  app.get("/billing/payments/:id", async (req) => {
    const ctx = await requireOrg(req, "billing:manage");
    const { id } = parse(idParam, req.params);
    return ctx.tx((db) => refreshPayment(db, ctx.orgId, id));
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
