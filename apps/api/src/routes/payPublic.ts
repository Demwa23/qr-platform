import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { checkPayInput, type PayPayload } from "@qr/shared";
import { parse } from "../lib/validate.js";
import { getSetting, type BrandSettings } from "../services/settings.js";
import { PAY_CSS, payFormBody, payStatusBody, type PayAccountView, type PayFormState } from "../services/payPage.js";
import { loadPayAccount, paymentForViewer, readPay, refreshShopPayment, signPayForm, startShopPayment, verifyPayForm } from "../services/shopPayments.js";
import { CODE_RE, defaultLook, loadForScan, lookFor, message, page, unavailable, type Look } from "./public.js";

/** Customer side of Pay codes: the payment form, the STK push request and the self-refreshing status page. */

/** A getter: the shared CSS lives in a module that is still loading when this one is first evaluated. */
const css = { get css() { return PAY_CSS; } };

function accountView(acct: any): PayAccountView {
  return { accountType: acct.account_type, number: acct.account_type === "till" ? acct.till_number : acct.business_short_code, defaultReference: acct.default_reference ?? "" };
}

async function payable(qr: any, look: Look, reply: FastifyReply): Promise<{ pay: PayPayload; acct: any } | null> {
  const pay = readPay(qr);
  if (!pay) { message(reply, 404, "Payment page not available", "This payment code can't be used right now. Please pay at the counter.", look); return null; }
  const acct = await loadPayAccount(qr.org_id, pay.accountId);
  if (!pay.acceptingPayments || !acct || !acct.is_active) {
    message(reply, 200, `${pay.title}: payments paused`, "This code isn't taking payments right now. Please pay at the counter.", look);
    return null;
  }
  return { pay, acct };
}

function form(reply: FastifyReply, code: string, pay: PayPayload, acct: any, look: Look, state: PayFormState = {}, status = 200) {
  return page(reply, status, `Pay ${pay.title}`, payFormBody(code, pay, accountView(acct), signPayForm(code), state), look, { form: true, ...css });
}

/** GET /r/:code for a Pay code (called from the main redirect route after the scan is recorded). */
export async function payPage(reply: FastifyReply, code: string, qr: any, look: Look) {
  const ok = await payable(qr, look, reply);
  if (!ok) return reply;
  return form(reply, code, ok.pay, ok.acct, look);
}

const first = (v: unknown): string => (Array.isArray(v) ? String(v[0] ?? "") : typeof v === "string" ? v : "");

/** Load the code for a POST or status request; renders the error page and returns null when it can't be used. */
async function codeFor(req: FastifyRequest, reply: FastifyReply) {
  const { code } = req.params as { code: string };
  const brand = await getSetting<BrandSettings>("brand");
  if (!CODE_RE.test(code)) { message(reply, 404, "QR code not found", "This code doesn't exist.", defaultLook(brand.name)); return null; }
  const qr = await loadForScan(code);
  if (!qr || qr.type !== "pay") { message(reply, 404, "Payment page not found", "This code doesn't exist or was deleted.", defaultLook(brand.name)); return null; }
  const look = await lookFor(qr, code);
  const blocked = unavailable(qr);
  if (blocked) { message(reply, blocked[0], blocked[1], blocked[2], { ...look, reportUrl: qr.blocked_at ? null : look.reportUrl }); return null; }
  return { code, qr, look };
}

export async function payPublicRoutes(app: FastifyInstance) {
  // The payment form is a plain HTML form post. Another module may already have registered this parser.
  if (!app.hasContentTypeParser("application/x-www-form-urlencoded")) {
    app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 16 * 1024 }, (_req, body, done) => {
      try {
        const out: Record<string, string[]> = {};
        for (const [k, v] of new URLSearchParams(String(body))) (out[k] ??= []).push(v);
        done(null, out);
      } catch (e) { done(e as Error, undefined); }
    });
  }

  /** The customer pressed Pay: validate, then send the STK push and go to the status page. */
  app.post("/r/:code/pay", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await codeFor(req, reply);
    if (!c) return reply;
    const ok = await payable(c.qr, c.look, reply);
    if (!ok) return reply;
    const fields = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const values = { amount: first(fields.amount).slice(0, 20), phone: first(fields.phone).slice(0, 20), reference: first(fields.reference).slice(0, 40) };
    // Bots fill every field; people never see this one. Show the form again and send nothing.
    if (first(fields.website)) return form(reply, c.code, ok.pay, ok.acct, c.look, { values }, 400);
    const t = verifyPayForm(c.code, first(fields.t));
    if (t !== "ok") {
      const alert = t === "too_fast" ? "That was quick! Check the details and press Pay again." : "This page had expired. Check the details and press Pay again.";
      return form(reply, c.code, ok.pay, ok.acct, c.look, { values, alert }, 400);
    }
    const input = checkPayInput(ok.pay, values);
    if (!input.ok) return form(reply, c.code, ok.pay, ok.acct, c.look, { values, errors: input.errors }, 400);
    const r = await startShopPayment(c.qr, ok.pay, { amount: input.amount, phone: values.phone, reference: input.reference }, req.ip);
    if (!r.ok) {
      if (r.field === "phone") return form(reply, c.code, ok.pay, ok.acct, c.look, { values, errors: { phone: r.message } }, r.status);
      return message(reply, r.status, r.title, r.message, c.look);
    }
    return reply.header("Cache-Control", "no-store").redirect(`/r/${c.code}/pay/${r.paymentId}?k=${encodeURIComponent(r.viewToken)}`, 303);
  });

  /** The customer's status page: waits for the PIN, then shows the receipt. Only the browser that paid has the link token. */
  app.get("/r/:code/pay/:paymentId", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { paymentId } = parse(z.object({ code: z.string(), paymentId: z.uuid() }), req.params);
    const c = await codeFor(req, reply);
    if (!c) return reply;
    const pay = readPay(c.qr);
    const p0 = await paymentForViewer(paymentId, first((req.query as any)?.k), c.qr.id);
    if (!pay || !p0) return message(reply, 404, "Payment not found", "This payment link isn't valid. Your M-Pesa SMS is your receipt.", c.look);
    const p = p0.status === "pending" ? (await refreshShopPayment(p0.id)) ?? p0 : p0;
    const view = payStatusBody(c.code, pay, {
      status: p.status, amount: p.amount, receipt: p.receipt, reference: p.reference, resultDesc: p.result_desc,
      createdAt: new Date(p.created_at), completedAt: p.completed_at ? new Date(p.completed_at) : null,
    });
    if (view.refresh) reply.header("Refresh", String(view.refresh));
    const refreshMeta = view.refresh ? `<meta http-equiv="refresh" content="${view.refresh}">` : "";
    return page(reply, 200, p.status === "succeeded" ? "Payment received" : `Pay ${pay.title}`, refreshMeta + view.body, c.look, css);
  });
}
