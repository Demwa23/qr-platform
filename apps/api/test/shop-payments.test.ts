import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { api, authed, getApp, registerUser, type TestUser } from "./helpers.js";
import { one, system, tx } from "../src/db.js";
import { resetShopDarajaTokens, signPayForm, sweepPendingShopPayments } from "../src/services/shopPayments.js";

// ---------- Daraja stub: records every call, answers like Safaricom's sandbox ----------
interface Call { url: string; body: any; auth: string | null }
let calls: Call[] = [];
let queryResult: { ResultCode?: string; ResultDesc?: string; errorMessage?: string } = { ResultCode: "0", ResultDesc: "The service request is processed successfully." };
let pushResponse: { status: number; body: any } | null = null;
let oauthStatus = 200;
let seq = 0;

beforeEach(() => {
  calls = [];
  queryResult = { ResultCode: "0", ResultDesc: "The service request is processed successfully." };
  pushResponse = null;
  oauthStatus = 200;
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init?: any) => {
    if (!String(url).includes("safaricom.co.ke")) return realFetch(url, init);
    calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null, auth: init?.headers?.Authorization ?? null });
    const json = (o: object, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    if (String(url).includes("/oauth/")) return oauthStatus === 200 ? json({ access_token: `tok_${seq}`, expires_in: "3599" }) : json({ errorMessage: "Invalid Authentication passed" }, oauthStatus);
    if (String(url).includes("/stkpush/v1/processrequest")) {
      if (pushResponse) return json(pushResponse.body, pushResponse.status);
      return json({ MerchantRequestID: `m_${++seq}`, ResponseCode: "0", CheckoutRequestID: `ws_CO_shop_${++seq}_${Date.now()}`, CustomerMessage: "Success. Request accepted for processing" });
    }
    if (String(url).includes("/stkpushquery/")) return json(queryResult);
    return new Response("{}", { status: 404 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetShopDarajaTokens();
});

// ---------- helpers ----------
let ipN = 0;
const freshIp = () => `10.9.${Math.floor(++ipN / 250)}.${(ipN % 250) + 1}`;
let phoneN = 0;
const freshPhone = () => `07${String(10_000_000 + (++phoneN * 7919 + Math.floor(Math.random() * 1000)) % 89_999_999).padStart(8, "0")}`;
const intl = (local: string) => `254${local.slice(1)}`;

const TILL = { name: "Main till", environment: "sandbox", accountType: "till", businessShortCode: "174379", tillNumber: "600980", consumerKey: "shop-key-ABCD", consumerSecret: "shop-secret-1", passkey: "shop-passkey-xyz" };
const PAYBILL = { name: "Paybill", environment: "production", accountType: "paybill", businessShortCode: "888880", defaultReference: "SHOP", consumerKey: "pb-key-WXYZ", consumerSecret: "pb-secret", passkey: "pb-pass" };

async function shopWithCode(opts: { plan?: string; account?: object; payload?: object } = {}) {
  const u = await registerUser({ plan: opts.plan });
  const acct = await api(u, "POST", "/payment-accounts", opts.account ?? TILL);
  expect(acct.statusCode, acct.body).toBe(201);
  const qr = await api(u, "POST", "/qr", { name: "Counter 1", type: "pay", kind: "dynamic", payload: { accountId: acct.json().id, title: "Mama Mboga Shop", ...(opts.payload ?? {}) } });
  expect(qr.statusCode, qr.body).toBe(201);
  return { u, account: acct.json(), qr: qr.json(), code: qr.json().shortCode as string };
}

async function postPay(code: string, fields: Record<string, string>, opts: { ip?: string; token?: string } = {}) {
  const app = await getApp();
  const body = new URLSearchParams({ t: opts.token ?? signPayForm(code, Date.now() - 5000), ...fields }).toString();
  return app.inject({ method: "POST", url: `/r/${code}/pay`, headers: { "content-type": "application/x-www-form-urlencoded" }, payload: body, remoteAddress: opts.ip ?? freshIp() });
}

async function callback(token: string, checkoutId: string, resultCode: number, items: { Name: string; Value: unknown }[] = []) {
  const app = await getApp();
  return app.inject({
    method: "POST", url: `/api/v1/webhooks/shop-mpesa/${token}`,
    payload: { Body: { stkCallback: { MerchantRequestID: "m", CheckoutRequestID: checkoutId, ResultCode: resultCode, ResultDesc: resultCode === 0 ? "ok" : "Request cancelled by user", ...(items.length ? { CallbackMetadata: { Item: items } } : {}) } } },
  });
}

const accountRow = (id: string) => system((db) => one(db, `SELECT * FROM payment_accounts WHERE id=$1`, [id]));
const paymentRow = (id: string) => system((db) => one(db, `SELECT * FROM shop_payments WHERE id=$1`, [id]));

async function addMember(owner: TestUser, role: string): Promise<TestUser> {
  const m = await registerUser();
  await system((db) => db.query(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,$3)`, [owner.orgId, m.id, role]));
  return { ...m, orgId: owner.orgId };
}

/** Start a payment through the public form; returns the payment row and the customer's status URL. */
async function pay(code: string, fields: Record<string, string>) {
  const r = await postPay(code, fields);
  expect(r.statusCode, r.body).toBe(303);
  const loc = r.headers.location as string;
  const id = loc.match(/\/pay\/([0-9a-f-]{36})\?k=/)![1];
  return { row: await paymentRow(id), statusUrl: loc };
}

// ---------- tests ----------
describe("shop payments: M-Pesa accounts", () => {
  it("stores Daraja keys encrypted, never returns them, and enforces the plan's account limit", async () => {
    const u = await registerUser();
    const r = await api(u, "POST", "/payment-accounts", TILL);
    expect(r.statusCode, r.body).toBe(201);
    const a = r.json();
    expect(a).toMatchObject({ name: "Main till", accountType: "till", tillNumber: "600980", hasCredentials: true, consumerKeyHint: "ABCD" });
    expect(JSON.stringify(a)).not.toContain("shop-secret");
    expect(JSON.stringify((await api(u, "GET", "/payment-accounts")).json())).not.toMatch(/shop-(key|secret|passkey)/);
    const row = await accountRow(a.id);
    for (const col of ["consumer_key_enc", "consumer_secret_enc", "passkey_enc"]) {
      expect(row[col]).toMatch(/^v1:/);
      expect(row[col]).not.toContain("shop-");
    }
    // Free plan: one account
    const second = await api(u, "POST", "/payment-accounts", { ...TILL, name: "Second" });
    expect(second.statusCode).toBe(402);
    // Updating without credentials keeps them; a till needs a till number
    const upd = await api(u, "PATCH", `/payment-accounts/${a.id}`, { name: "Front counter" });
    expect(upd.json()).toMatchObject({ name: "Front counter", hasCredentials: true });
    expect((await accountRow(a.id)).passkey_enc).toBe(row.passkey_enc);
    expect((await api(u, "PATCH", `/payment-accounts/${a.id}`, { tillNumber: null })).statusCode).toBe(400);
    expect((await api(u, "POST", "/payment-accounts", { ...TILL, businessShortCode: "12" })).statusCode).toBe(400);
  });

  it("tests the connection with Safaricom using the shop's own keys", async () => {
    const u = await registerUser();
    const a = (await api(u, "POST", "/payment-accounts", TILL)).json();
    const ok = (await api(u, "POST", `/payment-accounts/${a.id}/verify`)).json();
    expect(ok.lastVerifiedAt).toBeTruthy();
    expect(ok.lastError).toBeNull();
    expect(calls[0].url).toContain("sandbox.safaricom.co.ke/oauth/");
    expect(calls[0].auth).toBe(`Basic ${Buffer.from("shop-key-ABCD:shop-secret-1").toString("base64")}`);
    oauthStatus = 400;
    const bad = (await api(u, "POST", `/payment-accounts/${a.id}/verify`)).json();
    expect(bad.lastError).toMatch(/rejected/);
  });

  it("limits who can see and manage accounts and payments", async () => {
    const { u } = await shopWithCode();
    const viewer = await addMember(u, "viewer");
    const editor = await addMember(u, "editor");
    expect((await api(viewer, "GET", "/shop-payments")).statusCode).toBe(403);
    expect((await api(editor, "GET", "/shop-payments")).statusCode).toBe(200);
    expect((await api(editor, "GET", "/payment-accounts")).statusCode).toBe(200);
    expect((await api(editor, "POST", "/payment-accounts", TILL)).statusCode).toBe(403);
  });

  it("refuses to delete an account that a Pay code uses", async () => {
    const { u, account, qr } = await shopWithCode();
    expect((await api(u, "DELETE", `/payment-accounts/${account.id}`)).statusCode).toBe(409);
    await api(u, "PATCH", `/qr/${qr.id}`, { status: "archived" });
    expect((await api(u, "DELETE", `/payment-accounts/${account.id}`)).statusCode).toBe(200);
  });
});

describe("shop payments: Pay codes", () => {
  it("must be dynamic and must use one of the workspace's own accounts", async () => {
    const a = await shopWithCode();
    const b = await registerUser();
    expect((await api(b, "POST", "/qr", { name: "X", type: "pay", kind: "dynamic", payload: { accountId: a.account.id, title: "Steal" } })).statusCode).toBe(400);
    expect((await api(a.u, "POST", "/qr", { name: "S", type: "pay", kind: "static", payload: { accountId: a.account.id, title: "Static" } })).statusCode).toBe(400);
    expect((await api(a.u, "POST", "/qr", { name: "F", type: "pay", kind: "dynamic", payload: { accountId: a.account.id, title: "Fixed", amountMode: "fixed" } })).statusCode).toBe(400);
  });

  it("lets every plan change the amount, but moving to another account needs editable destinations", async () => {
    const { u, qr, account } = await shopWithCode({ plan: "free" });
    const r = await api(u, "PATCH", `/qr/${qr.id}`, { payload: { ...qr.payload, amountMode: "fixed", amount: 350 } });
    expect(r.statusCode, r.body).toBe(200);
    // Free plan has one account; give it a second one directly to test the move.
    const other = await system((db) => one(db, `INSERT INTO payment_accounts (org_id, name, account_type, business_short_code, callback_token) VALUES ($1,'Other','paybill','400200',$2) RETURNING id`, [u.orgId, `tok-${Date.now()}-other-acct`]));
    expect((await api(u, "PATCH", `/qr/${qr.id}`, { payload: { ...qr.payload, accountId: other.id } })).statusCode).toBe(402);
    expect(account.id).toBeTruthy();
  });

  it("shows the payment page with the shop name, amount and a manual Till fallback", async () => {
    const { code } = await shopWithCode({ payload: { amountMode: "fixed", amount: 1250, description: "Pay at the counter" } });
    const app = await getApp();
    const r = await app.inject({ method: "GET", url: `/r/${code}` });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-security-policy"]).toContain("form-action 'self'");
    expect(r.body).toContain("Mama Mboga Shop");
    expect(r.body).toContain("KSh 1,250");
    expect(r.body).toContain("Till <b>600980</b>");
    expect(r.body).toContain(`action="/r/${code}/pay"`);
    expect(r.body).not.toContain("<script");
  });

  it("shows a paused page when the code stops accepting payments", async () => {
    const { u, qr, code } = await shopWithCode();
    await api(u, "PATCH", `/qr/${qr.id}`, { payload: { ...qr.payload, acceptingPayments: false } });
    const app = await getApp();
    const r = await app.inject({ method: "GET", url: `/r/${code}` });
    expect(r.body).toContain("payments paused");
    expect(r.body).not.toContain("<form");
    const p = await postPay(code, { amount: "100", phone: freshPhone() });
    expect(p.body).toContain("payments paused");
    expect(calls).toHaveLength(0);
  });
});

describe("shop payments: customer pays", () => {
  it("sends a Buy Goods STK push to the shop's till, and a confirmed callback marks it paid", async () => {
    const { u, code, account, qr } = await shopWithCode();
    const phone = freshPhone();
    const { row, statusUrl } = await pay(code, { amount: "1,500", phone });
    expect(row).toMatchObject({ status: "pending", amount: 1500, phone: intl(phone), qr_id: qr.id, account_id: account.id });

    const push = calls.find((c) => c.url.includes("processrequest"))!;
    expect(push.url).toContain("sandbox.safaricom.co.ke");
    expect(push.body).toMatchObject({ TransactionType: "CustomerBuyGoodsOnline", BusinessShortCode: "174379", PartyB: "600980", PartyA: intl(phone), PhoneNumber: intl(phone), Amount: 1500 });
    expect(Buffer.from(push.body.Password, "base64").toString()).toBe(`174379shop-passkey-xyz${push.body.Timestamp}`);
    const acct = await accountRow(account.id);
    expect(push.body.CallBackURL).toBe(`https://api.qr.test/api/v1/webhooks/shop-mpesa/${acct.callback_token}`);

    // The customer's page waits and refreshes itself
    const app = await getApp();
    let page = await app.inject({ method: "GET", url: statusUrl });
    expect(page.body).toContain("Check your phone");
    expect(page.headers.refresh).toBe("4");

    // Callback, confirmed by the status query with the shop's keys
    const items = [{ Name: "Amount", Value: 1500 }, { Name: "MpesaReceiptNumber", Value: "SLK4H7Q2XP" }, { Name: "PhoneNumber", Value: Number(intl(phone)) }];
    expect((await callback(acct.callback_token, row.checkout_request_id, 0, items)).json()).toEqual({ ResultCode: 0, ResultDesc: "Accepted" });
    expect(calls.some((c) => c.url.includes("stkpushquery") && c.body.CheckoutRequestID === row.checkout_request_id)).toBe(true);
    expect(await paymentRow(row.id)).toMatchObject({ status: "succeeded", receipt: "SLK4H7Q2XP" });

    page = await app.inject({ method: "GET", url: statusUrl });
    expect(page.body).toContain("Payment received");
    expect(page.body).toContain("SLK4H7Q2XP");
    expect(page.headers.refresh).toBeUndefined();

    // The shop sees it
    const list = (await api(u, "GET", "/shop-payments")).json();
    expect(list.items[0]).toMatchObject({ id: row.id, status: "succeeded", amount: 1500, receipt: "SLK4H7Q2XP", qrName: "Counter 1", accountName: "Main till" });
    expect(list.paidAmount).toBe(1500);
    const sum = (await api(u, "GET", "/shop-payments/summary")).json();
    expect(sum).toMatchObject({ today: { amount: 1500, count: 1 }, month: { amount: 1500, count: 1 }, requestsThisMonth: 1, requestsLimit: 50 });
    expect((await api(u, "GET", `/shop-payments?search=SLK4H`)).json().total).toBe(1);
    expect((await api(u, "GET", `/shop-payments?search=${phone}`)).json().total).toBe(1);
    expect((await api(u, "GET", `/shop-payments?qrId=${qr.id}&status=failed`)).json().total).toBe(0);

    // Replays change nothing
    await callback(acct.callback_token, row.checkout_request_id, 0, items);
    expect((await api(u, "GET", "/shop-payments")).json().items.filter((p: any) => p.status === "succeeded")).toHaveLength(1);
  });

  it("uses the customer's reference as the Paybill account number", async () => {
    const { code } = await shopWithCode({ account: PAYBILL, payload: { askReference: true, referenceLabel: "Table number", referenceRequired: true } });
    const missing = await postPay(code, { amount: "200", phone: freshPhone() });
    expect(missing.statusCode).toBe(400);
    expect(missing.body).toContain("Enter your table number");
    const { row } = await pay(code, { amount: "200", phone: freshPhone(), reference: "T12" });
    const push = calls.find((c) => c.url.includes("processrequest"))!;
    expect(push.url).toContain("//api.safaricom.co.ke");
    expect(push.body).toMatchObject({ TransactionType: "CustomerPayBillOnline", BusinessShortCode: "888880", PartyB: "888880", AccountReference: "T12" });
    expect(row.reference).toBe("T12");
  });

  it("does not trust a success callback that the status query contradicts", async () => {
    const { code, account } = await shopWithCode();
    const { row } = await pay(code, { amount: "300", phone: freshPhone() });
    queryResult = { ResultCode: "1032", ResultDesc: "Request cancelled by user" };
    const acct = await accountRow(account.id);
    await callback(acct.callback_token, row.checkout_request_id, 0, [{ Name: "Amount", Value: 300 }, { Name: "MpesaReceiptNumber", Value: "FAKE123" }]);
    const p = await paymentRow(row.id);
    expect(p.status).toBe("cancelled");
    expect(p.receipt).toBeNull();
  });

  it("fails a payment whose amount doesn't match, and rejects unknown callback tokens", async () => {
    const { code, account } = await shopWithCode({ payload: { amountMode: "fixed", amount: 999 } });
    const { row } = await pay(code, { phone: freshPhone() });
    expect(row.amount).toBe(999);
    const acct = await accountRow(account.id);
    expect((await callback("x".repeat(32), row.checkout_request_id, 0, [{ Name: "Amount", Value: 999 }])).statusCode).toBe(404);
    await callback(acct.callback_token, row.checkout_request_id, 0, [{ Name: "Amount", Value: 1 }, { Name: "MpesaReceiptNumber", Value: "LOW1" }]);
    expect(await paymentRow(row.id)).toMatchObject({ status: "failed" });
    expect((await paymentRow(row.id)).result_desc).toMatch(/Amount mismatch/);
  });

  it("ignores a callback sent to another shop's URL", async () => {
    const a = await shopWithCode();
    const b = await shopWithCode();
    const { row } = await pay(a.code, { amount: "50", phone: freshPhone() });
    const bAcct = await accountRow(b.account.id);
    await callback(bAcct.callback_token, row.checkout_request_id, 0, [{ Name: "Amount", Value: 50 }]);
    expect((await paymentRow(row.id)).status).toBe("pending");
  });

  it("settles through the status query when the callback never arrives", async () => {
    const { code } = await shopWithCode();
    const { row } = await pay(code, { amount: "75", phone: freshPhone() });
    await system((db) => db.query(`UPDATE shop_payments SET created_at = now() - interval '3 minutes' WHERE id=$1`, [row.id]));
    await sweepPendingShopPayments();
    expect((await paymentRow(row.id)).status).toBe("succeeded");
  });

  it("validates the form: amount bounds, phone, expired or too-fast tokens, honeypot", async () => {
    const { code } = await shopWithCode({ payload: { minAmount: 10, maxAmount: 5000 } });
    let r = await postPay(code, { amount: "5", phone: freshPhone() });
    expect(r.statusCode).toBe(400);
    expect(r.body).toContain("The minimum is KSh 10");
    r = await postPay(code, { amount: "6000", phone: freshPhone() });
    expect(r.body).toContain("The maximum is KSh 5,000");
    r = await postPay(code, { amount: "12.50", phone: freshPhone() });
    expect(r.body).toContain("whole shillings");
    r = await postPay(code, { amount: "100", phone: "12345" });
    expect(r.body).toContain("valid Safaricom number");
    r = await postPay(code, { amount: "100", phone: freshPhone() }, { token: signPayForm(code) });
    expect(r.body).toContain("That was quick");
    r = await postPay(code, { amount: "100", phone: freshPhone() }, { token: signPayForm(code, Date.now() - 3 * 3600_000) });
    expect(r.body).toContain("expired");
    r = await postPay(code, { amount: "100", phone: freshPhone() }, { token: signPayForm("OTHER12", Date.now() - 5000) });
    expect(r.statusCode).toBe(400);
    r = await postPay(code, { amount: "100", phone: freshPhone(), website: "http://spam" });
    expect(r.statusCode).toBe(400);
    expect(calls.filter((c) => c.url.includes("processrequest"))).toHaveLength(0);
  });

  it("won't send a second prompt while one is waiting on the same phone", async () => {
    const { code } = await shopWithCode();
    const phone = freshPhone();
    await pay(code, { amount: "100", phone });
    const again = await postPay(code, { amount: "100", phone });
    expect(again.statusCode).toBe(409);
    expect(again.body).toContain("already waiting on this phone");
    expect(calls.filter((c) => c.url.includes("processrequest"))).toHaveLength(1);
  });

  it("records a failed push and tells the customer", async () => {
    const { code } = await shopWithCode();
    pushResponse = { status: 400, body: { errorCode: "400.002.02", errorMessage: "Bad Request - Invalid PhoneNumber" } };
    const r = await postPay(code, { amount: "100", phone: freshPhone() });
    expect(r.statusCode).toBe(502);
    expect(r.body).toContain("couldn&#39;t send the prompt");
    const row = await system((db) => one(db, `SELECT * FROM shop_payments ORDER BY created_at DESC LIMIT 1`));
    expect(row).toMatchObject({ status: "failed" });
  });

  it("stops at the plan's monthly payment limit", async () => {
    const { u, code, qr, account } = await shopWithCode();
    await system((db) => db.query(
      `INSERT INTO shop_payments (org_id, qr_id, account_id, amount, phone, status, view_token_hash, ip_hash)
       SELECT $1, $2, $3, 10, '254700000000', 'succeeded', 'h', 'i' FROM generate_series(1, 50)`, [u.orgId, qr.id, account.id]));
    const r = await postPay(code, { amount: "100", phone: freshPhone() });
    expect(r.statusCode).toBe(503);
    expect(r.body).toContain("monthly limit");
    expect(calls.filter((c) => c.url.includes("processrequest"))).toHaveLength(0);
  });

  it("only shows the status page to the browser that paid", async () => {
    const { code } = await shopWithCode();
    const { statusUrl } = await pay(code, { amount: "100", phone: freshPhone() });
    const app = await getApp();
    const forged = statusUrl.replace(/k=[^&]+/, "k=wrongtoken");
    expect((await app.inject({ method: "GET", url: forged })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: statusUrl.replace(/\?.*$/, "") })).statusCode).toBe(404);
  });
});

describe("shop payments: dashboard", () => {
  it("keeps each workspace's payments private (RLS)", async () => {
    const a = await shopWithCode();
    const b = await registerUser();
    const { row } = await pay(a.code, { amount: "120", phone: freshPhone() });
    expect((await api(b, "GET", "/shop-payments")).json().total).toBe(0);
    expect((await api(b, "GET", `/shop-payments/${row.id}`)).statusCode).toBe(404);
    expect((await api(b, "GET", "/payment-accounts")).json().items).toHaveLength(0);
    // Even forcing another org id header is refused
    const app = await getApp();
    expect((await app.inject({ method: "GET", url: "/api/v1/shop-payments", headers: authed(b, a.u.orgId) })).statusCode).toBe(403);
    // Directly in the database, the app role sees nothing outside its org
    const seen = await tx({ orgId: b.orgId }, (db) => one(db, `SELECT (SELECT count(*) FROM shop_payments WHERE id=$1)::int AS p, (SELECT count(*) FROM payment_accounts WHERE id=$2)::int AS a`, [row.id, a.account.id]));
    expect(seen).toEqual({ p: 0, a: 0 });
    const own = await tx({ orgId: a.u.orgId }, (db) => one(db, `SELECT count(*)::int AS n FROM shop_payments WHERE id=$1`, [row.id]));
    expect(own!.n).toBe(1);
    // A branch manager scoped to another branch sees none of the org's payments, nor its M-Pesa accounts
    const scoped = await tx({ orgId: a.u.orgId, scopeBranches: ["00000000-0000-0000-0000-000000000001"] }, (db) => one(db, `SELECT (SELECT count(*) FROM shop_payments WHERE id=$1)::int AS p, (SELECT count(*) FROM payment_accounts)::int AS a`, [row.id]));
    expect(scoped).toEqual({ p: 0, a: 0 });
  });

  it("exports CSV on paid plans only", async () => {
    const free = await shopWithCode();
    expect((await api(free.u, "GET", "/shop-payments/export.csv")).statusCode).toBe(402);
    const paid = await shopWithCode({ plan: "starter" });
    const { row } = await pay(paid.code, { amount: "640", phone: freshPhone(), reference: "=HYPERLINK()" });
    const acct = await accountRow(paid.account.id);
    await callback(acct.callback_token, row.checkout_request_id, 0, [{ Name: "Amount", Value: 640 }, { Name: "MpesaReceiptNumber", Value: "CSV123" }]);
    const r = await api(paid.u, "GET", "/shop-payments/export.csv");
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toContain("text/csv");
    const lines = r.body.replace(/^\uFEFF/, "").trim().split("\n");
    expect(lines[0]).toBe("Date (EAT),Status,Amount (KSh),M-Pesa receipt,Phone,Reference,QR code,M-Pesa account,Details");
    expect(lines[1]).toContain("Paid,640,CSV123");
  });

  it("refreshes a pending payment when the shop opens it", async () => {
    const { u, code } = await shopWithCode();
    const { row } = await pay(code, { amount: "90", phone: freshPhone() });
    await system((db) => db.query(`UPDATE shop_payments SET created_at = now() - interval '30 seconds' WHERE id=$1`, [row.id]));
    queryResult = { ResultCode: "1", ResultDesc: "The balance is insufficient for the transaction." };
    const p = (await api(u, "GET", `/shop-payments/${row.id}`)).json();
    expect(p).toMatchObject({ status: "failed", resultDesc: "The balance is insufficient for the transaction." });
  });

  it("Pay pages follow the workspace scan page design and a per-code override", async () => {
    const { u, qr, code } = await shopWithCode();
    const app = await getApp();
    await api(u, "PATCH", "/org", { pageTemplate: "dark" });
    const dark = (await app.inject({ method: "GET", url: `/r/${code}` })).body;
    expect(dark).toContain('<body class="pt-dark">');
    expect(dark).toContain(".pt-dark input.in");
    expect(dark).toContain("Mama Mboga Shop");
    await api(u, "PATCH", `/qr/${qr.id}`, { pageTemplate: "elegant" });
    expect((await app.inject({ method: "GET", url: `/r/${code}` })).body).toContain('<body class="pt-elegant">');
  });
});
