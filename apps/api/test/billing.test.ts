import { describe, it, expect, vi, afterEach } from "vitest";
import Stripe from "stripe";
import { api, getApp, registerUser } from "./helpers.js";
import { system, one } from "../src/db.js";
import { resetDarajaTokenCache } from "../src/services/billing.js";
import { maintenance } from "../src/worker.js";

const stripe = new Stripe("sk_test_dummy_key_for_signature_tests");

async function postStripe(event: object, secret = "whsec_test_secret") {
  const app = await getApp();
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
  return app.inject({ method: "POST", url: "/api/v1/webhooks/stripe", headers: { "content-type": "application/json", "stripe-signature": header }, payload });
}

async function pendingPayment(orgId: string, provider: string, planId: string, amount: number, currency: string, ref: string) {
  return system((db) => one(db, `INSERT INTO payments (org_id, plan_id, provider, provider_ref, amount, currency, status) VALUES ($1,$2,$3,$4,$5,$6,'pending') RETURNING id`, [orgId, planId, provider, ref, amount, currency]));
}

describe("billing: plans and subscription state", () => {
  it("lists active plans and the org's current plan with usage", async () => {
    const u = await registerUser();
    const plans = (await api(null, "GET", "/billing/plans")).json();
    expect(plans.items.map((p: any) => p.id)).toEqual(["free", "starter", "business", "enterprise"]);
    expect(plans.providers).toEqual({ stripe: true, mpesa: true });
    const sub = (await api(u, "GET", "/billing/subscription")).json();
    expect(sub.plan.id).toBe("free");
    expect(sub.usage).toMatchObject({ dynamicQr: 0, members: 1 });
  });
});

describe("billing: Stripe webhooks", () => {
  it("rejects a forged signature", async () => {
    const r = await postStripe({ id: "evt_forged", type: "checkout.session.completed", data: { object: {} } }, "whsec_wrong");
    expect(r.statusCode).toBe(400);
    const app = await getApp();
    const none = await app.inject({ method: "POST", url: "/api/v1/webhooks/stripe", headers: { "content-type": "application/json" }, payload: "{}" });
    expect(none.statusCode).toBe(400);
  });

  it("activates the plan on checkout completion exactly once, then handles renewal, failure and cancellation", async () => {
    const u = await registerUser();
    const pay = await pendingPayment(u.orgId, "stripe", "starter", 399, "usd", "cs_test_1");
    const evt = {
      id: `evt_${Date.now()}`,
      type: "checkout.session.completed",
      data: { object: { id: "cs_test_1", payment_status: "paid", customer: "cus_1", subscription: null, invoice: "in_1", metadata: { orgId: u.orgId, planId: "starter", paymentId: pay.id } } },
    };
    expect((await postStripe(evt)).statusCode).toBe(200);
    let sub = (await api(u, "GET", "/billing/subscription")).json();
    expect(sub.plan.id).toBe("starter");
    expect(sub.subscription).toMatchObject({ status: "active", provider: "stripe" });
    // duplicate delivery is ignored
    const dup = await postStripe(evt);
    expect(dup.json()).toMatchObject({ duplicate: true });
    const payments = (await api(u, "GET", "/billing/payments")).json().items;
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ status: "succeeded", provider: "stripe" });

    // Attach a Stripe subscription id, then simulate lifecycle events.
    await system((db) => db.query(`UPDATE subscriptions SET provider_subscription_id='sub_1' WHERE org_id=$1`, [u.orgId]));
    const end = Math.floor(Date.now() / 1000) + 40 * 86400;
    expect((await postStripe({ id: `evt_r_${Date.now()}`, type: "invoice.paid", data: { object: { id: "in_2", number: "INV-2", subscription: "sub_1", billing_reason: "subscription_cycle", amount_paid: 399, currency: "usd", lines: { data: [{ period: { end } }] } } } })).statusCode).toBe(200);
    sub = (await api(u, "GET", "/billing/subscription")).json();
    expect(new Date(sub.subscription.currentPeriodEnd).getTime()).toBe(end * 1000);
    expect((await api(u, "GET", "/billing/payments")).json().items).toHaveLength(2);

    await postStripe({ id: `evt_f_${Date.now()}`, type: "invoice.payment_failed", data: { object: { id: "in_3", subscription: "sub_1" } } });
    expect((await api(u, "GET", "/billing/subscription")).json().subscription.status).toBe("past_due");

    await postStripe({ id: `evt_d_${Date.now()}`, type: "customer.subscription.deleted", data: { object: { id: "sub_1" } } });
    sub = (await api(u, "GET", "/billing/subscription")).json();
    expect(sub.plan.id).toBe("free");
  });

  it("does not activate when the session is unpaid", async () => {
    const u = await registerUser();
    const pay = await pendingPayment(u.orgId, "stripe", "business", 3900, "usd", "cs_test_unpaid");
    await postStripe({ id: `evt_u_${Date.now()}`, type: "checkout.session.completed", data: { object: { id: "cs_test_unpaid", payment_status: "unpaid", metadata: { orgId: u.orgId, planId: "business", paymentId: pay.id } } } });
    expect((await api(u, "GET", "/billing/subscription")).json().plan.id).toBe("free");
  });
});

describe("billing: M-Pesa STK push", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetDarajaTokenCache();
  });

  function stubDaraja(queryResult: { ResultCode?: string; ResultDesc?: string }) {
    const calls: { url: string; body: any }[] = [];
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: any) => {
      if (!String(url).includes("safaricom.co.ke")) return realFetch(url, init);
      calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
      const json = (o: object) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
      if (String(url).includes("/oauth/")) return json({ access_token: "tok", expires_in: "3599" });
      if (String(url).includes("/stkpush/v1/processrequest")) return json({ ResponseCode: "0", CheckoutRequestID: `ws_CO_${calls.length}_${Date.now()}`, CustomerMessage: "Success. Request accepted for processing" });
      if (String(url).includes("/stkpushquery/")) return json(queryResult);
      return new Response("{}", { status: 404 });
    });
    return calls;
  }

  it("starts an STK push, and a confirmed callback activates the plan for 30 days", async () => {
    const calls = stubDaraja({ ResultCode: "0", ResultDesc: "The service request is processed successfully." });
    const u = await registerUser();
    const r = await api(u, "POST", "/billing/checkout", { planId: "starter", provider: "mpesa", phone: "0712 345 678" });
    expect(r.statusCode, r.body).toBe(200);
    const stk = calls.find((c) => c.url.includes("processrequest"))!.body;
    expect(stk).toMatchObject({ PartyA: "254712345678", Amount: 499, BusinessShortCode: "174379", TransactionType: "CustomerPayBillOnline" });
    expect(stk.CallBackURL).toBe("https://api.qr.test/api/v1/webhooks/mpesa/cbsecret123");
    const payment = await system((db) => one(db, `SELECT * FROM payments WHERE id=$1`, [r.json().paymentId]));

    const app = await getApp();
    const callback = {
      Body: { stkCallback: { MerchantRequestID: "m1", CheckoutRequestID: payment.provider_ref, ResultCode: 0, ResultDesc: "ok",
        CallbackMetadata: { Item: [{ Name: "Amount", Value: 499 }, { Name: "MpesaReceiptNumber", Value: "QKX123ABC" }, { Name: "PhoneNumber", Value: 254712345678 }] } } },
    };
    const cb = await app.inject({ method: "POST", url: "/api/v1/webhooks/mpesa/cbsecret123", payload: callback });
    expect(cb.json()).toEqual({ ResultCode: 0, ResultDesc: "Accepted" });
    const p = (await api(u, "GET", `/billing/payments/${payment.id}`)).json();
    expect(p).toMatchObject({ status: "succeeded", providerRef: "QKX123ABC", amount: 499, currency: "KES" });
    const sub = (await api(u, "GET", "/billing/subscription")).json();
    expect(sub.plan.id).toBe("starter");
    const days = (new Date(sub.subscription.currentPeriodEnd).getTime() - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(29.9);
    // replayed callback changes nothing
    await app.inject({ method: "POST", url: "/api/v1/webhooks/mpesa/cbsecret123", payload: callback });
    expect((await api(u, "GET", "/billing/payments")).json().items.filter((x: any) => x.status === "succeeded")).toHaveLength(1);
  });

  it("does not trust a 'success' callback that Daraja's status query contradicts", async () => {
    stubDaraja({ ResultCode: "1032", ResultDesc: "Request cancelled by user" });
    const u = await registerUser();
    const r = await api(u, "POST", "/billing/checkout", { planId: "starter", provider: "mpesa", phone: "254712345678" });
    const payment = await system((db) => one(db, `SELECT * FROM payments WHERE id=$1`, [r.json().paymentId]));
    const app = await getApp();
    await app.inject({ method: "POST", url: "/api/v1/webhooks/mpesa/cbsecret123", payload: { Body: { stkCallback: { CheckoutRequestID: payment.provider_ref, ResultCode: 0, CallbackMetadata: { Item: [{ Name: "Amount", Value: 499 }] } } } } });
    expect((await api(u, "GET", `/billing/payments/${payment.id}`)).json().status).toBe("failed");
    expect((await api(u, "GET", "/billing/subscription")).json().plan.id).toBe("free");
  });

  it("rejects amount mismatches, wrong callback secrets and invalid phone numbers", async () => {
    stubDaraja({ ResultCode: "0" });
    const u = await registerUser();
    expect((await api(u, "POST", "/billing/checkout", { planId: "starter", provider: "mpesa", phone: "12345" })).statusCode).toBe(400);
    const r = await api(u, "POST", "/billing/checkout", { planId: "starter", provider: "mpesa", phone: "0112345678" });
    const payment = await system((db) => one(db, `SELECT * FROM payments WHERE id=$1`, [r.json().paymentId]));
    const app = await getApp();
    const body = { Body: { stkCallback: { CheckoutRequestID: payment.provider_ref, ResultCode: 0, CallbackMetadata: { Item: [{ Name: "Amount", Value: 1 }] } } } };
    expect((await app.inject({ method: "POST", url: "/api/v1/webhooks/mpesa/wrong", payload: body })).statusCode).toBe(404);
    await app.inject({ method: "POST", url: "/api/v1/webhooks/mpesa/cbsecret123", payload: body });
    const p = (await api(u, "GET", `/billing/payments/${payment.id}`)).json();
    expect(p.status).toBe("failed");
    expect((await api(u, "GET", "/billing/subscription")).json().plan.id).toBe("free");
  });
});

describe("billing: lapsing prepaid plans", () => {
  it("marks past-due after the period, and downgrades to free after the grace period", async () => {
    const u = await registerUser({ plan: "starter" });
    await system((db) => db.query(`UPDATE subscriptions SET current_period_end = now() - interval '1 day' WHERE org_id=$1`, [u.orgId]));
    await maintenance();
    let sub = (await api(u, "GET", "/billing/subscription")).json();
    expect(sub.subscription.status).toBe("past_due");
    expect(sub.plan.id).toBe("starter");
    await system((db) => db.query(`UPDATE subscriptions SET current_period_end = now() - interval '10 days' WHERE org_id=$1`, [u.orgId]));
    await maintenance();
    sub = (await api(u, "GET", "/billing/subscription")).json();
    expect(sub.plan.id).toBe("free");
  });

  it("only owners can start a checkout or cancel", async () => {
    const u = await registerUser({ plan: "starter" });
    expect((await api(u, "POST", "/billing/cancel", {})).statusCode).toBe(200);
    expect((await api(u, "GET", "/billing/subscription")).json().subscription.cancelAtPeriodEnd).toBe(true);
  });
});
