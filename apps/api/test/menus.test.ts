import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { api, registerUser, type TestUser } from "./helpers.js";
import { one, system } from "../src/db.js";
import { signForm } from "../src/services/publicKit.js";
import { daraja, darajaCallback, getPage, installDaraja, postForm, TILL, uninstallDaraja } from "./daraja-stub.js";

beforeEach(installDaraja);
afterEach(uninstallDaraja);

const MENU = {
  title: "Mama Oliech Restaurant",
  description: "Fresh fish daily",
  sections: [
    { id: "mains", name: "Mains", items: [
      { id: "fish01", name: "Whole tilapia", description: "With ugali", price: 850 },
      { id: "nyama1", name: "Nyama choma", price: 1200 },
      { id: "sold01", name: "Pilau", price: 400, available: false },
    ] },
    { id: "drinks", name: "Drinks", items: [{ id: "soda01", name: "Soda", price: 100 }] },
  ],
  ordering: "table",
  tables: ["1", "2", "Patio"],
};

async function menuCode(u: TestUser, extra: object = {}) {
  const r = await api(u, "POST", "/qr", { name: "Dinner menu", type: "menu", kind: "dynamic", payload: { ...MENU, ...extra } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
}

const token = (code: string, purpose = "order") => signForm(purpose, code, Date.now() - 5000);

async function order(code: string, fields: Record<string, string>) {
  return postForm(`/r/${code}/order`, { t: token(code), ...fields });
}

describe("menu codes", () => {
  it("validates menus and enforces the dish limit per plan", async () => {
    const u = await registerUser();
    const dup = await api(u, "POST", "/qr", { name: "M", type: "menu", kind: "dynamic", payload: { ...MENU, sections: [{ id: "s1", name: "A", items: [{ id: "x1x", name: "A", price: 1 }, { id: "x1x", name: "B", price: 2 }] }] } });
    expect(dup.statusCode).toBe(400);
    const noAcct = await api(u, "POST", "/qr", { name: "M", type: "menu", kind: "dynamic", payload: { ...MENU, payment: "required" } });
    expect(noAcct.statusCode).toBe(400);
    expect(JSON.stringify(noAcct.json().details)).toMatch(/M-Pesa account/);
    const other = await registerUser();
    const foreign = (await api(other, "POST", "/payment-accounts", TILL)).json();
    const stolen = await api(u, "POST", "/qr", { name: "M", type: "menu", kind: "dynamic", payload: { ...MENU, payment: "optional", accountId: foreign.id } });
    expect(stolen.statusCode).toBe(400);
    const many = { id: "big", name: "Big", items: Array.from({ length: 31 }, (_, i) => ({ id: `d${i}xx`, name: `Dish ${i}`, price: 10 })) };
    const big = await api(u, "POST", "/qr", { name: "M", type: "menu", kind: "dynamic", payload: { ...MENU, sections: [many] } });
    expect(big.statusCode).toBe(402);
    const staticMenu = await api(u, "POST", "/qr", { name: "M", type: "menu", kind: "static", payload: MENU });
    expect(staticMenu.statusCode).toBe(400);
  });

  it("shows the menu, takes a table order priced on the server and follows it through the kitchen", async () => {
    const u = await registerUser();
    const qr = await menuCode(u);
    const code = qr.shortCode;
    const pageRes = await getPage(`/r/${code}?t=Patio`);
    expect(pageRes.statusCode).toBe(200);
    expect(pageRes.body).toContain("Whole tilapia");
    expect(pageRes.body).toContain("KSh 850");
    expect(pageRes.body).toContain("Sold out");
    expect(pageRes.body).toContain("<option selected>Patio</option>");
    expect(pageRes.body).not.toContain('name="q_sold01"');

    // Missing table and an empty basket are refused with the answers kept.
    const bad = await order(code, { q_fish01: "0", table: "", name: "Achieng" });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("Choose your table");
    expect(bad.body).toContain('value="Achieng"');
    const soldOut = await order(code, { q_sold01: "1", table: "1" });
    expect(soldOut.statusCode).toBe(400);
    expect(soldOut.body).toContain("Pilau is sold out");

    // A tampered "price" field is ignored: the total comes from the menu.
    const ok = await order(code, { q_fish01: "2", q_soda01: "3", price_fish01: "1", table: "patio", name: "Achieng", notes: "No chilli" });
    expect(ok.statusCode, ok.body).toBe(303);
    const loc = ok.headers.location as string;
    expect(loc).toMatch(new RegExp(`^/r/${code}/order/[0-9a-f-]{36}\\?k=`));
    const status = await getPage(loc);
    expect(status.statusCode).toBe(200);
    expect(status.body).toContain("#1");
    expect(status.body).toContain("KSh 2,000");
    expect(status.body).toContain("Table Patio");
    expect(status.headers.refresh).toBe("10");
    // Someone else's link (wrong key) shows nothing.
    expect((await getPage(loc.replace(/k=.*/, "k=wrong"))).statusCode).toBe(404);

    const list = await api(u, "GET", `/qr/${qr.id}/orders?open=true`);
    expect(list.statusCode).toBe(200);
    const o = list.json().items[0];
    expect(o).toMatchObject({ number: 1, tableLabel: "Patio", customerName: "Achieng", notes: "No chilli", total: 2000, status: "new", paymentStatus: "unpaid" });
    expect(o.items).toEqual([{ id: "fish01", name: "Whole tilapia", price: 850, qty: 2 }, { id: "soda01", name: "Soda", price: 100, qty: 3 }]);

    expect((await api(u, "PATCH", `/qr/${qr.id}/orders/${o.id}`, { status: "served" })).statusCode).toBe(409);
    expect((await api(u, "PATCH", `/qr/${qr.id}/orders/${o.id}`, { status: "preparing" })).json().status).toBe("preparing");
    expect((await getPage(loc)).body).toContain("Being prepared");
    await api(u, "PATCH", `/qr/${qr.id}/orders/${o.id}`, { status: "ready" });
    const cash = await api(u, "PATCH", `/qr/${qr.id}/orders/${o.id}`, { paidCash: true });
    expect(cash.json()).toMatchObject({ paymentStatus: "paid", paymentMethod: "cash" });
    await api(u, "PATCH", `/qr/${qr.id}/orders/${o.id}`, { status: "served" });
    const done = await getPage(loc);
    expect(done.body).toContain("Served");
    expect(done.headers.refresh).toBeUndefined();

    // The next order of the day is #2; the summary counts both.
    const second = await order(code, { q_nyama1: "1", table: "2" });
    expect((await getPage(second.headers.location as string)).body).toContain("#2");
    const sum = (await api(u, "GET", `/qr/${qr.id}/orders/summary`)).json();
    expect(sum.today).toMatchObject({ orders: 2, revenue: 3200, paid: 2000, open: 1 });
    expect(sum.byStatus.new).toBe(1);
    expect((await api(u, "GET", "/org")).json().usage.menuOrdersThisMonth).toBe(2);
  });

  it("takes M-Pesa payment for an order through the restaurant's own till", async () => {
    const u = await registerUser({ plan: "starter" });
    const acct = (await api(u, "POST", "/payment-accounts", TILL)).json();
    const qr = await menuCode(u, { payment: "required", accountId: acct.id, ordering: "pickup", tables: [] });
    const code = qr.shortCode;
    const noPhone = await order(code, { q_fish01: "1", name: "Otieno" });
    expect(noPhone.statusCode).toBe(400);
    expect(noPhone.body).toContain("M-Pesa number");

    const r = await order(code, { q_fish01: "1", q_soda01: "1", name: "Otieno", phone: "0712 345 678", pay: "1" });
    expect(r.statusCode, r.body).toBe(303);
    const push = daraja.calls.find((c) => c.url.includes("processrequest"))!;
    expect(push.body).toMatchObject({ Amount: 950, PartyA: "254712345678", PartyB: "600980", TransactionType: "CustomerBuyGoodsOnline", AccountReference: "Order 1" });
    const o = (await api(u, "GET", `/qr/${qr.id}/orders`)).json().items[0];
    expect(o.paymentStatus).toBe("pending");
    const pending = await getPage(r.headers.location as string);
    expect(pending.body).toContain("Check your phone");
    expect(pending.headers.refresh).toBe("4");

    const pay = await system((db) => one(db, `SELECT * FROM shop_payments WHERE purpose='order' AND purpose_id=$1`, [o.id]));
    const cb = await darajaCallback((await system((db) => one(db, `SELECT callback_token FROM payment_accounts WHERE id=$1`, [acct.id]))).callback_token, pay.checkout_request_id, 0, [{ Name: "Amount", Value: 950 }, { Name: "MpesaReceiptNumber", Value: "SLK4ORDER1" }]);
    expect(cb.statusCode).toBe(200);
    const paid = (await api(u, "GET", `/qr/${qr.id}/orders`)).json().items[0];
    expect(paid).toMatchObject({ paymentStatus: "paid", paymentMethod: "mpesa", receipt: "SLK4ORDER1" });
    const page = await getPage(r.headers.location as string);
    expect(page.body).toContain("SLK4ORDER1");
    expect(page.body).not.toContain("Pay KSh");
    // The payment also shows in the workspace's payments list, linked to the menu code.
    const pays = (await api(u, "GET", `/shop-payments?qrId=${qr.id}`)).json();
    expect(pays.items[0]).toMatchObject({ amount: 950, status: "succeeded", receipt: "SLK4ORDER1" });
  });

  it("keeps the order when the M-Pesa prompt fails and lets the guest pay again", async () => {
    const u = await registerUser();
    const acct = (await api(u, "POST", "/payment-accounts", TILL)).json();
    const qr = await menuCode(u, { payment: "optional", accountId: acct.id });
    const code = qr.shortCode;
    daraja.pushFails = true;
    const r = await order(code, { q_soda01: "2", table: "1", phone: "0712000111", pay: "1" });
    expect(r.statusCode).toBe(303);
    expect(r.headers.location).toContain("&e=pay");
    const failed = await getPage(r.headers.location as string);
    expect(failed.body).toContain("couldn&#39;t send the payment prompt");
    expect(failed.body).toContain("Pay KSh 200 with M-Pesa");
    daraja.pushFails = false;
    const key = new URL(`http://x${r.headers.location}`).searchParams.get("k")!;
    const orderId = (r.headers.location as string).match(/order\/([0-9a-f-]{36})/)![1];
    const retry = await postForm(`/r/${code}/order/${orderId}/pay`, { t: token(code, "orderpay"), k: key, phone: "0712000111" });
    expect(retry.statusCode, retry.body).toBe(303);
    expect(daraja.calls.filter((c) => c.url.includes("processrequest"))).toHaveLength(2);
    expect((await api(u, "GET", `/qr/${qr.id}/orders`)).json().items[0].paymentStatus).toBe("pending");
    // A guest choosing to pay at the counter sends no prompt at all.
    const counter = await order(code, { q_soda01: "1", table: "2", pay: "0" });
    expect(counter.statusCode).toBe(303);
    expect(daraja.calls.filter((c) => c.url.includes("processrequest"))).toHaveLength(2);
  });

  it("respects menu-only mode, paused ordering, the monthly order quota and workspace isolation", async () => {
    const u = await registerUser();
    const view = await menuCode(u, { ordering: "off" });
    const vp = await getPage(`/r/${view.shortCode}`);
    expect(vp.body).toContain("Nyama choma");
    expect(vp.body).not.toContain("<form");
    expect((await order(view.shortCode, { q_fish01: "1" })).statusCode).toBe(409);

    const qr = await menuCode(u);
    await api(u, "PATCH", `/qr/${qr.id}`, { payload: { ...MENU, acceptingOrders: false } });
    expect((await getPage(`/r/${qr.shortCode}`)).body).toContain("not taking orders");
    expect((await order(qr.shortCode, { q_fish01: "1", table: "1" })).statusCode).toBe(409);
    await api(u, "PATCH", `/qr/${qr.id}`, { payload: MENU });

    // Free plan: 100 orders a month.
    await system((db) => db.query(
      `INSERT INTO menu_orders (org_id, qr_id, number, items, total, view_token_hash, ip_hash) SELECT $1, $2, g, '[]', 0, 'x', 'y' FROM generate_series(1, 100) g`, [u.orgId, qr.id]));
    const over = await order(qr.shortCode, { q_fish01: "1", table: "1" });
    expect(over.statusCode).toBe(503);
    expect(over.body).toContain("can&#39;t take more orders");

    const intruder = await registerUser();
    expect((await api(intruder, "GET", `/qr/${qr.id}/orders`)).statusCode).toBe(404);
    expect((await api(intruder, "GET", `/qr/${qr.id}/orders/summary`)).statusCode).toBe(404);
  });

  it("exports orders on paid plans and prints table cards", async () => {
    const free = await registerUser();
    const fq = await menuCode(free);
    expect((await api(free, "GET", `/qr/${fq.id}/orders.csv`)).statusCode).toBe(402);
    const u = await registerUser({ plan: "starter" });
    const qr = await menuCode(u);
    await order(qr.shortCode, { q_fish01: "1", table: "1", name: "=cmd()" });
    const csv = await api(u, "GET", `/qr/${qr.id}/orders.csv`);
    expect(csv.statusCode).toBe(200);
    expect(csv.body.split("\r\n")[0]).toContain("Order,Table,Customer");
    expect(csv.body).toContain("1 x Whole tilapia");
    expect(csv.body).toContain("'=cmd()");
    const pdf = await api(u, "GET", `/qr/${qr.id}/menu/table-cards.pdf`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe("%PDF");
    // Viewers can watch the kitchen board but not change orders.
    const viewer = await registerUser();
    await system((db) => db.query(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,'viewer')`, [u.orgId, viewer.id]));
    const v = { ...viewer, orgId: u.orgId };
    const o = (await api(v, "GET", `/qr/${qr.id}/orders`)).json().items[0];
    expect((await api(v, "PATCH", `/qr/${qr.id}/orders/${o.id}`, { status: "accepted" })).statusCode).toBe(403);
  });
});
