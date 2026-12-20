import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { MPESA_ACCOUNT_TYPES, SHOP_PAYMENT_STATUSES } from "@qr/shared";
import { requireOrg } from "../lib/context.js";
import { idParam, parse } from "../lib/validate.js";
import { assertFeature } from "../services/plans.js";
import {
  createAccount, deleteAccount, getShopPayment, handleShopCallback, listAccounts, listShopPayments, shopPaymentsCsv, shopPaymentSummary,
  updateAccount, verifyAccount,
} from "../services/shopPayments.js";

const shortCode = z.string().trim().regex(/^[0-9]{5,8}$/, "Enter the 5 to 8 digit M-Pesa number");
const accountBody = z.object({
  name: z.string().trim().min(1, "Give the account a name").max(80),
  environment: z.enum(["sandbox", "production"]).default("production"),
  accountType: z.enum(MPESA_ACCOUNT_TYPES),
  businessShortCode: shortCode,
  tillNumber: shortCode.nullable().optional(),
  defaultReference: z.string().trim().max(12).regex(/^[\w\- ]*$/, "Use letters, numbers, spaces or dashes").optional(),
  consumerKey: z.string().max(300).optional(),
  consumerSecret: z.string().max(300).optional(),
  passkey: z.string().max(300).optional(),
  isActive: z.boolean().optional(),
});

const listQuery = z.object({
  qrId: z.uuid().optional(),
  accountId: z.uuid().optional(),
  status: z.enum(SHOP_PAYMENT_STATUSES).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  search: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
});

/** The shop's side of Pay codes: connect Till/Paybill accounts, see payments as they come in, export them. */
export async function shopPaymentRoutes(app: FastifyInstance) {
  // ---------- M-Pesa accounts ----------
  app.get("/payment-accounts", async (req) => {
    const ctx = await requireOrg(req, "payments:read");
    return ctx.tx(async (db) => ({ items: await listAccounts(db, ctx.orgId) }));
  });

  app.post("/payment-accounts", async (req, reply) => {
    const ctx = await requireOrg(req, "payments:manage");
    const b = parse(accountBody, req.body);
    const a = await ctx.tx((db) => createAccount(db, ctx.orgId, ctx.userId, b, ctx.ip));
    return reply.code(201).send(a);
  });

  app.patch("/payment-accounts/:id", async (req) => {
    const ctx = await requireOrg(req, "payments:manage");
    const { id } = parse(idParam, req.params);
    const b = parse(accountBody.partial(), req.body);
    return ctx.tx((db) => updateAccount(db, ctx.orgId, ctx.userId, id, b, ctx.ip));
  });

  app.delete("/payment-accounts/:id", async (req) => {
    const ctx = await requireOrg(req, "payments:manage");
    const { id } = parse(idParam, req.params);
    await ctx.tx((db) => deleteAccount(db, ctx.orgId, ctx.userId, id, ctx.ip));
    return { ok: true };
  });

  /** Check the saved Daraja keys with Safaricom (no money moves). */
  app.post("/payment-accounts/:id/verify", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = await requireOrg(req, "payments:manage");
    const { id } = parse(idParam, req.params);
    return verifyAccount(ctx.orgId, id);
  });

  // ---------- payments ----------
  app.get("/shop-payments", async (req) => {
    const ctx = await requireOrg(req, "payments:read");
    const q = parse(listQuery, req.query);
    return ctx.tx((db) => listShopPayments(db, ctx.orgId, q));
  });

  app.get("/shop-payments/summary", async (req) => {
    const ctx = await requireOrg(req, "payments:read");
    const q = parse(z.object({ qrId: z.uuid().optional(), tz: z.string().max(60).optional() }), req.query);
    return ctx.tx((db) => shopPaymentSummary(db, ctx.orgId, q));
  });

  app.get("/shop-payments/export.csv", async (req, reply) => {
    const ctx = await requireOrg(req, "payments:read");
    const q = parse(listQuery, req.query);
    const csv = await ctx.tx(async (db) => {
      await assertFeature(db, ctx.orgId, "paymentsExport", "Exporting payments");
      return shopPaymentsCsv(db, ctx.orgId, q);
    });
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="payments-${new Date().toISOString().slice(0, 10)}.csv"`).send(csv);
  });

  app.get("/shop-payments/:id", async (req) => {
    const ctx = await requireOrg(req, "payments:read");
    const { id } = parse(idParam, req.params);
    return ctx.tx((db) => getShopPayment(db, ctx.orgId, id));
  });

  // ---------- Daraja result callback (no auth header; secret token in the path + confirmation by STK Query) ----------
  app.post("/webhooks/shop-mpesa/:token", { config: { rateLimit: false } }, async (req) => {
    const { token } = parse(z.object({ token: z.string().min(16).max(100) }), req.params);
    await handleShopCallback(token, req.body);
    return { ResultCode: 0, ResultDesc: "Accepted" };
  });
}
