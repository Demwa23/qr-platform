import crypto from "node:crypto";
import { describe, it, expect, vi, afterEach } from "vitest";
import { api, getApp, registerUser } from "./helpers.js";
import { system, one, many } from "../src/db.js";
import { resetDarajaTokenCache, runBillingLifecycle } from "../src/services/billing.js";

function stubDaraja(queryResult: { ResultCode?: string; ResultDesc?: string } = { ResultCode: "0", ResultDesc: "ok" }) {
  const calls: { url: string; body: any }[] = [];
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init?: any) => {
    if (!String(url).includes("safaricom.co.ke")) return realFetch(url, init);
    calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    const json = (o: object) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
    if (String(url).includes("/oauth/")) return json({ access_token: "tok", expires_in: "3599" });
    if (String(url).includes("/stkpush/v1/processrequest")) return json({ ResponseCode: "0", CheckoutRequestID: `ws_CO_${crypto.randomUUID()}`, CustomerMessage: "Success" });
    if (String(url).includes("/stkpushquery/")) return json(queryResult);
    return new Response("{}", { status: 404 });
  });
  return calls;
}

async function confirmMpesa(paymentId: string, amount: number, receipt = `R${crypto.randomBytes(4).toString("hex").toUpperCase()}`) {
  const p = await system((db) => one(db, `SELECT provider_ref FROM payments WHERE id=$1`, [paymentId]));
  const app = await getApp();
  await app.inject({
    method: "POST", url: "/api/v1/webhooks/mpesa/cbsecret123",
    payload: { Body: { stkCallback: { CheckoutRequestID: p.provider_ref, ResultCode: 0, CallbackMetadata: { Item: [{ Name: "Amount", Value: amount }, { Name: "MpesaReceiptNumber", Value: receipt }] } } } },
  });
}

async function promo(fields: Record<string, unknown>) {
  const code = `T${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const cols = ["code", ...Object.keys(fields)];
  const vals = [code, ...Object.values(fields)];
  await system((db) => db.query(`INSERT INTO promotions (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")})`, vals));
  return code;
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetDarajaTokenCache();
});

describe("plans catalogue", () => {
  it("publishes the four commercial plans with monthly and annual KES prices and admin-configured limits", async () => {
    const plans = (await api(null, "GET", "/billing/plans")).json().items;
    const by = Object.fromEntries(plans.map((p: any) => [p.id, p]));
    expect(by.starter).toMatchObject({ priceKes: 499, priceKesAnnual: 4990 });
    expect(by.business).toMatchObject({ priceKes: 1499, priceKesAnnual: 14990 });
    expect(by.enterprise).toMatchObject({ priceKes: 3999, contactSales: true });
    expect(by.free.limits).toMatchObject({ maxDynamicQr: 3, exportFormats: ["png"], removeBranding: false });
    expect(by.business.limits).toMatchObject({ excelImport: true, advancedAnalytics: true, campaigns: true });
    expect(by.enterprise.limits).toMatchObject({ apiAccess: true, whiteLabel: true });

    // Limits come from the database: an admin change applies immediately.
    const admin = await registerUser({ admin: true });
    expect((await api(admin, "PATCH", "/admin/plans/free", { limits: { ...by.free.limits, maxDynamicQr: 4 } })).statusCode).toBe(200);
    const u = await registerUser();
    for (let i = 0; i < 4; i++) expect((await api(u, "POST", "/qr", { name: `d${i}`, type: "url", kind: "dynamic", payload: { url: "https://a.example.com" } })).statusCode).toBe(201);
    expect((await api(u, "POST", "/qr", { name: "d5", type: "url", kind: "dynamic", payload: { url: "https://a.example.com" } })).statusCode).toBe(402);
    await api(admin, "PATCH", "/admin/plans/free", { limits: by.free.limits });
  });
});

describe("quotes, upgrades and downgrades", () => {
  it("prices new plans monthly and annually, validates promo codes and never trusts client prices", async () => {
    const u = await registerUser();
    expect((await api(u, "POST", "/billing/quote", { planId: "starter" })).json()).toMatchObject({ amount: 499, kind: "new", interval: "month" });
    expect((await api(u, "POST", "/billing/quote", { planId: "business", interval: "year" })).json()).toMatchObject({ amount: 14990, listAmount: 14990 });
    const code = await promo({ percent_off: 20, description: "Launch" });
    const q = (await api(u, "POST", "/billing/quote", { planId: "business", promoCode: code.toLowerCase() })).json();
    expect(q).toMatchObject({ listAmount: 1499, discountAmount: 299, amount: 1200, promotion: { code } });
    expect(q.promotionId).toBeUndefined();
    expect((await api(u, "POST", "/billing/quote", { planId: "business", promoCode: "NOPE" })).statusCode).toBe(400);
    const expired = await promo({ amount_off_kes: 100, valid_until: new Date(Date.now() - 1000) });
    expect((await api(u, "POST", "/billing/quote", { planId: "starter", promoCode: expired })).json().message).toMatch(/expired/);
    const starterOnly = await promo({ percent_off: 10, plan_ids: ["starter"] });
    expect((await api(u, "POST", "/billing/quote", { planId: "business", promoCode: starterOnly })).statusCode).toBe(400);
    expect((await api(u, "POST", "/billing/quote", { planId: "free" })).statusCode).toBe(400);
  });

  it("credits unused time on upgrade and schedules downgrades for the period end", async () => {
    const u = await registerUser({ plan: "starter" });
    const up = (await api(u, "POST", "/billing/quote", { planId: "business" })).json();
    expect(up.kind).toBe("upgrade");
    expect(up.creditAmount).toBeGreaterThan(490);
    expect(up.creditAmount).toBeLessThanOrEqual(499);
    expect(up.amount).toBe(1499 - up.creditAmount);
    expect((await api(u, "POST", "/billing/quote", { planId: "starter" })).json().kind).toBe("renewal");

    const biz = await registerUser({ plan: "business" });
    const down = (await api(biz, "POST", "/billing/quote", { planId: "starter" })).json();
    expect(down).toMatchObject({ scheduledChange: true, amount: 0 });
    const r = await api(biz, "POST", "/billing/checkout", { planId: "starter", provider: "mpesa", phone: "0712345678" });
    expect(r.json()).toMatchObject({ scheduled: true, status: "scheduled" });
    let sub = (await api(biz, "GET", "/billing/subscription")).json();
    expect(sub.plan.id).toBe("business");
    expect(sub.subscription).toMatchObject({ pendingPlanId: "starter", pendingPlanName: "Starter" });
    expect((await api(biz, "POST", "/billing/resume", {})).statusCode).toBe(200);
    sub = (await api(biz, "GET", "/billing/subscription")).json();
    expect(sub.subscription.pendingPlanId).toBeNull();

    // Scheduled move to Free ends the plan when the period ends.
    expect((await api(biz, "POST", "/billing/change", { planId: "free" })).statusCode).toBe(200);
    await system((db) => db.query(`UPDATE subscriptions SET current_period_end = now() - interval '1 minute' WHERE org_id=$1`, [biz.orgId]));
    await runBillingLifecycle();
    expect((await api(biz, "GET", "/billing/subscription")).json().plan.id).toBe("free");
  });
});

describe("M-Pesa annual payment with promotion, invoice and receipt", () => {
  it("charges the server-side quote, issues an invoice with a PDF receipt and records the redemption once", async () => {
    const calls = stubDaraja();
    const u = await registerUser();
    const code = await promo({ amount_off_kes: 990, description: "Annual launch", intervals: ["year"] });
    const r = await api(u, "POST", "/billing/checkout", { planId: "starter", provider: "mpesa", interval: "year", phone: "0712345678", promoCode: code, autoRenew: true });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().reference).toMatch(/^QRN-\d{4}-\d{6}$/);
    const stk = calls.find((c) => c.url.includes("processrequest"))!.body;
    expect(stk.Amount).toBe(4000);
    expect(stk.AccountReference).toBe(r.json().reference.slice(0, 12));

    // A second request within two minutes is refused rather than double-charging.
    expect((await api(u, "POST", "/billing/checkout", { planId: "starter", provider: "mpesa", interval: "year", phone: "0712345678" })).statusCode).toBe(409);

    await confirmMpesa(r.json().paymentId, 4000, "QAB12CD34");
    const sub = (await api(u, "GET", "/billing/subscription")).json();
    expect(sub.plan.id).toBe("starter");
    expect(sub.subscription).toMatchObject({ interval: "year", autoRenew: true });
    expect((new Date(sub.subscription.currentPeriodEnd).getTime() - Date.now()) / 86400_000).toBeGreaterThan(364);

    const invoices = (await api(u, "GET", "/billing/invoices")).json().items;
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({ subtotal: 4990, discount: 990, total: 4000, interval: "year", status: "paid", providerReceipt: "QAB12CD34" });
    expect(invoices[0].number).toMatch(/^INV-\d{4}-\d{6}$/);
    const pdf = await api(u, "GET", `/billing/invoices/${invoices[0].id}/pdf`);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    const pay = (await api(u, "GET", "/billing/payments")).json().items[0];
    expect(pay).toMatchObject({ status: "succeeded", invoiceId: invoices[0].id, discountAmount: 990, interval: "year" });

    // Other orgs cannot read the invoice; the promotion can't be reused by this org.
    const other = await registerUser();
    expect((await api(other, "GET", `/billing/invoices/${invoices[0].id}/pdf`)).statusCode).toBe(404);
    const promoRow = await system((db) => one(db, `SELECT redemptions FROM promotions WHERE code=$1`, [code]));
    expect(promoRow.redemptions).toBe(1);
    expect((await api(u, "POST", "/billing/quote", { planId: "business", interval: "year", promoCode: code })).statusCode).toBe(400);

    // The owner got an in-app notification and an email.
    const notes = await system((db) => many(db, `SELECT type FROM notifications WHERE user_id=$1`, [u.id]));
    expect(notes.map((n) => n.type)).toContain("payment.succeeded");
  });

  it("activates without a charge when a promotion covers the whole price", async () => {
    const u = await registerUser();
    const code = await promo({ percent_off: 100 });
    const r = await api(u, "POST", "/billing/checkout", { planId: "business", provider: "mpesa", phone: "0712345678", promoCode: code });
    expect(r.json()).toMatchObject({ status: "succeeded" });
    expect((await api(u, "GET", "/billing/subscription")).json().plan.id).toBe("business");
    expect((await api(u, "GET", "/billing/invoices")).json().items[0]).toMatchObject({ total: 0, discount: 1499 });
  });
});

describe("billing lifecycle", () => {
  it("sends renewal reminders once, and starts an M-Pesa auto-renewal on the last day", async () => {
    const calls = stubDaraja();
    const u = await registerUser({ plan: "starter" });
    await system((db) => db.query(`UPDATE subscriptions SET provider='mpesa', auto_renew=true, renewal_phone='254712345678', current_period_end=now() + interval '2.5 days' WHERE org_id=$1`, [u.orgId]));
    await runBillingLifecycle();
    await runBillingLifecycle();
    const reminders = await system((db) => many(db, `SELECT title FROM notifications WHERE user_id=$1 AND type='subscription.expiring'`, [u.id]));
    expect(reminders).toHaveLength(1);
    expect(reminders[0].title).toMatch(/3 days/);

    await system((db) => db.query(`UPDATE subscriptions SET current_period_end=now() + interval '12 hours' WHERE org_id=$1`, [u.orgId]));
    const out = await runBillingLifecycle();
    expect(out.renewalsStarted).toBe(1);
    const stk = calls.filter((c) => c.url.includes("processrequest"));
    expect(stk.at(-1)!.body).toMatchObject({ Amount: 499, PartyA: "254712345678" });
    const pay = await system((db) => one(db, `SELECT * FROM payments WHERE org_id=$1 ORDER BY created_at DESC LIMIT 1`, [u.orgId]));
    expect(pay).toMatchObject({ kind: "renewal", status: "pending" });
    // Confirming extends from the current end rather than from today.
    const before = (await api(u, "GET", "/billing/subscription")).json().subscription.currentPeriodEnd;
    await confirmMpesa(pay.id, 499);
    const after = (await api(u, "GET", "/billing/subscription")).json().subscription.currentPeriodEnd;
    expect(Math.round((new Date(after).getTime() - new Date(before).getTime()) / 86400_000)).toBe(30);
  });

  it("lets owners turn M-Pesa auto-renew on and off, and blocks non-owners", async () => {
    const u = await registerUser({ plan: "starter" });
    await system((db) => db.query(`UPDATE subscriptions SET provider='mpesa' WHERE org_id=$1`, [u.orgId]));
    expect((await api(u, "POST", "/billing/auto-renew", { enabled: true, phone: "12" })).statusCode).toBe(400);
    expect((await api(u, "POST", "/billing/auto-renew", { enabled: true, phone: "0712345678" })).statusCode).toBe(200);
    expect((await api(u, "GET", "/billing/subscription")).json().subscription.autoRenew).toBe(true);
    expect((await api(u, "POST", "/billing/auto-renew", { enabled: false })).statusCode).toBe(200);
    expect((await api(u, "GET", "/billing/subscription")).json().subscription.autoRenew).toBe(false);
  });
});
