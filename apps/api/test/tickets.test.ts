import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { api, registerUser, type TestUser } from "./helpers.js";
import { one, system } from "../src/db.js";
import { signForm } from "../src/services/publicKit.js";
import { daraja, darajaCallback, getPage, installDaraja, postForm, TILL, uninstallDaraja } from "./daraja-stub.js";

beforeEach(installDaraja);
afterEach(uninstallDaraja);

const soon = new Date(Date.now() + 7 * 86400_000 + 3 * 3600_000).toISOString().slice(0, 16);
const EVENT = { title: "Sauti Jazz Night", venue: "Alliance Française, Nairobi", startsAt: soon };

async function event(u: TestUser, extra: object) {
  const r = await api(u, "POST", "/qr", { name: "Jazz night", type: "ticket", kind: "dynamic", payload: { ...EVENT, ...extra } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
}
const tok = (code: string, p: string) => signForm(p, code, Date.now() - 5000);
const buy = (code: string, f: Record<string, string>) => postForm(`/r/${code}/tickets`, { t: tok(code, "tickets"), name: "Wanjiru", phone: "0712345678", ...f });
const ticketLinks = (html: string) => [...html.matchAll(/href="(\/r\/[^"]+\/k\/[0-9A-Z]{12})"/g)].map((m) => m[1]!);

describe("event tickets", () => {
  it("free tickets: issues QR tickets, enforces capacity, admits each ticket once at the gate", async () => {
    const u = await registerUser();
    const qr = await event(u, { ticketTypes: [{ id: "free01", name: "Free entry", price: 0, quantity: 3, maxPerOrder: 4 }] });
    const page = await getPage(`/r/${qr.shortCode}`);
    expect(page.body).toContain("Sauti Jazz Night");
    expect(page.body).toContain("Alliance Française");
    expect(page.body).toContain("3 left");

    expect((await buy(qr.shortCode, { q_free01: "0" })).body).toContain("Choose at least one ticket");
    expect((await buy(qr.shortCode, { q_free01: "1", phone: "123" })).statusCode).toBe(400);
    const ok = await buy(qr.shortCode, { q_free01: "2" });
    expect(ok.statusCode, ok.body).toBe(303);
    const order = await getPage(ok.headers.location as string);
    expect(order.body).toContain("Confirmed");
    expect(order.body).toContain("T-0001");
    expect(order.body).toContain("T-0002");
    expect(order.body).toContain("data:image/svg+xml;base64,");
    const links = ticketLinks(order.body);
    expect(links).toHaveLength(2);
    expect((await getPage((ok.headers.location as string).replace(/k=.*/, "k=nope"))).statusCode).toBe(404);
    const over = await buy(qr.shortCode, { q_free01: "2" });
    expect(over.statusCode).toBe(409);
    expect(over.body).toContain("Only 1 Free entry ticket left");

    // Gate scanner (dashboard / app) with the scanned link.
    const first = await api(u, "POST", `/qr/${qr.id}/tickets/checkin`, { code: `https://x.example/r/${qr.shortCode}${links[0]!.slice(links[0]!.indexOf("/k/"))}` });
    expect(first.json()).toMatchObject({ ok: true, ticket: { holderName: "Wanjiru", typeName: "Free entry" } });
    const again = (await api(u, "POST", `/qr/${qr.id}/tickets/checkin`, { code: links[0]! })).json();
    expect(again).toMatchObject({ ok: false, reason: "already" });
    expect(again.message).toMatch(/Already checked in at \d\d:\d\d/);
    expect((await api(u, "POST", `/qr/${qr.id}/tickets/checkin`, { code: "ABCDEFGHJKMN" })).json().reason).toBe("unknown");
    expect((await api(u, "POST", `/qr/${qr.id}/tickets/checkin`, { code: "hello" })).json().reason).toBe("unknown");

    // Phone camera + gate PIN on the ticket page.
    await api(u, "PUT", `/qr/${qr.id}/staff-pin`, { pin: "7350" });
    const tp = await getPage(links[1]!);
    expect(tp.body).toContain("Valid");
    expect(tp.body).toContain("For gate staff");
    const wrong = await postForm(`${links[1]}/checkin`, { t: tok(qr.shortCode, "checkin"), pin: "1111" });
    expect(wrong.statusCode).toBe(403);
    const admit = await postForm(`${links[1]}/checkin`, { t: tok(qr.shortCode, "checkin"), pin: "7350" });
    expect(admit.statusCode, admit.body).toBe(200);
    expect(admit.body).toContain("Admit Wanjiru");
    expect(admit.body).toContain("Checked in");
    const replay = await postForm(`${links[1]}/checkin`, { t: tok(qr.shortCode, "checkin"), pin: "7350" });
    expect(replay.statusCode).toBe(409);
    expect(replay.body).toContain("Already checked in");
    const s = (await api(u, "GET", `/qr/${qr.id}/tickets/summary`)).json();
    expect(s).toMatchObject({ sold: 2, checkedIn: 2, revenue: 0, thisMonth: 2, limit: 100 });

    // Complimentary ticket takes the last seat; cancelling a ticket blocks it at the gate.
    const comp = await api(u, "POST", `/qr/${qr.id}/tickets/comp`, { typeId: "free01", qty: 1, name: "Press", phone: "0722000111" });
    expect(comp.statusCode, comp.body).toBe(201);
    expect(comp.json().link).toContain("/t/");
    expect((await api(u, "POST", `/qr/${qr.id}/tickets/comp`, { typeId: "free01", qty: 1, name: "More", phone: "0722000111" })).statusCode).toBe(400);
    const list = (await api(u, "GET", `/qr/${qr.id}/tickets?search=press`)).json();
    expect(list.items).toHaveLength(1);
    expect((await api(u, "PATCH", `/qr/${qr.id}/tickets/${list.items[0].id}`, { voided: true })).json().status).toBe("void");
    const code = (await system((db) => one(db, `SELECT code FROM tickets WHERE id=$1`, [list.items[0].id]))).code;
    expect((await api(u, "POST", `/qr/${qr.id}/tickets/checkin`, { code })).json().reason).toBe("void");
    expect((await api(u, "GET", `/qr/${qr.id}/tickets/attendees.csv`)).statusCode).toBe(402);

    // Another event's ticket is refused; another workspace sees nothing.
    const qr2 = await event(u, { ticketTypes: [{ id: "free02", name: "Free", price: 0, quantity: 5 }] });
    expect((await api(u, "POST", `/qr/${qr2.id}/tickets/checkin`, { code })).json().reason).toBe("other_event");
    const other = await registerUser();
    expect((await api(other, "GET", `/qr/${qr.id}/tickets`)).statusCode).toBe(404);
  });

  it("paid tickets: holds seats during M-Pesa, issues tickets on success, frees them on failure and lets the buyer retry", async () => {
    const u = await registerUser({ plan: "starter" });
    const acct = (await api(u, "POST", "/payment-accounts", TILL)).json();
    const noAcct = await api(u, "POST", "/qr", { name: "E", type: "ticket", kind: "dynamic", payload: { ...EVENT, ticketTypes: [{ id: "vip001", name: "VIP", price: 1500, quantity: 2 }] } });
    expect(noAcct.statusCode).toBe(400);
    const qr = await event(u, { accountId: acct.id, ticketTypes: [{ id: "vip001", name: "VIP", price: 1500, quantity: 2 }, { id: "reg001", name: "Regular", price: 500, quantity: 50 }] });

    const r = await buy(qr.shortCode, { q_vip001: "1", q_reg001: "2", price_vip001: "1" });
    expect(r.statusCode, r.body).toBe(303);
    const push = daraja.calls.find((c) => c.url.includes("processrequest"))!;
    expect(push.body).toMatchObject({ Amount: 2500, PhoneNumber: "254712345678", AccountReference: "Tickets 1" });
    const pending = await getPage(r.headers.location as string);
    expect(pending.body).toContain("Check your phone");
    expect(pending.headers.refresh).toBe("4");
    // The held VIP seat counts: only one left for the next buyer.
    const next = await buy(qr.shortCode, { q_vip001: "2", phone: "0733000000" });
    expect(next.statusCode).toBe(409);
    expect(next.body).toContain("Only 1 VIP ticket left");

    const o = (await api(u, "GET", `/qr/${qr.id}/tickets/orders`)).json().items[0];
    expect(o).toMatchObject({ status: "pending", total: 2500, tickets: 0 });
    const token = (await system((db) => one(db, `SELECT callback_token FROM payment_accounts WHERE id=$1`, [acct.id]))).callback_token;
    const pay = await system((db) => one(db, `SELECT * FROM shop_payments WHERE purpose='tickets' AND purpose_id=$1`, [o.id]));
    expect((await darajaCallback(token, pay.checkout_request_id, 0, [{ Name: "Amount", Value: 2500 }, { Name: "MpesaReceiptNumber", Value: "SLK7TICKET" }])).statusCode).toBe(200);
    const paid = await getPage(r.headers.location as string);
    expect(paid.body).toContain("M-Pesa SLK7TICKET");
    expect(ticketLinks(paid.body)).toHaveLength(3);
    expect(paid.headers.refresh).toBeUndefined();
    const s = (await api(u, "GET", `/qr/${qr.id}/tickets/summary`)).json();
    expect(s).toMatchObject({ sold: 3, revenue: 2500 });
    expect(s.types.find((t: any) => t.id === "vip001")).toMatchObject({ sold: 1, held: 0 });

    // A cancelled payment frees the seat; the buyer can try again from the order page.
    const r2 = await buy(qr.shortCode, { q_vip001: "1", phone: "0733000000", name: "Otieno" });
    const o2 = (await api(u, "GET", `/qr/${qr.id}/tickets/orders?search=Otieno`)).json().items[0];
    const pay2 = await system((db) => one(db, `SELECT * FROM shop_payments WHERE purpose='tickets' AND purpose_id=$1`, [o2.id]));
    daraja.queryResult = { ResultCode: "1032", ResultDesc: "Request cancelled by user" };
    await darajaCallback(token, pay2.checkout_request_id, 1032);
    const failed = await getPage(r2.headers.location as string);
    expect(failed.body).toContain("didn't go through");
    expect(failed.body).toContain("Try paying again");
    const key = new URL(`http://x${r2.headers.location}`).searchParams.get("k")!;
    const retry = await postForm(`/r/${qr.shortCode}/t/${o2.id}/pay`, { t: tok(qr.shortCode, "ticketpay"), k: key, phone: "0733000000" });
    expect(retry.statusCode, retry.body).toBe(303);
    expect(daraja.calls.filter((c) => c.url.includes("processrequest"))).toHaveLength(3);
    expect((await api(u, "GET", `/qr/${qr.id}/tickets/orders?search=Otieno`)).json().items[0].status).toBe("pending");

    // Pending orders past their hold (no payment in flight) expire.
    await system((db) => db.query(`UPDATE ticket_orders SET hold_until = now() - interval '1 minute' WHERE id=$1`, [o2.id]));
    await system((db) => db.query(`UPDATE shop_payments SET status='failed' WHERE purpose_id=$1`, [o2.id]));
    expect((await getPage(r2.headers.location as string)).body).toContain("payment time ran out");
    expect((await api(u, "GET", `/qr/${qr.id}/tickets/attendees.csv`)).body).toContain("Wanjiru");
  });

  it("stops at the plan's monthly ticket limit", async () => {
    const u = await registerUser();
    const qr = await event(u, { ticketTypes: [{ id: "free01", name: "Free", price: 0, quantity: 500 }] });
    const ok = await buy(qr.shortCode, { q_free01: "1" });
    expect(ok.statusCode).toBe(303);
    await system((db) => db.query(
      `INSERT INTO tickets (org_id, qr_id, order_id, number, type_id, type_name, holder_name, code)
       SELECT t.org_id, t.qr_id, t.order_id, 100 + g, t.type_id, t.type_name, t.holder_name, 'Z' || lpad(g::text, 11, '0') FROM tickets t, generate_series(1, 98) g WHERE t.qr_id=$1`, [qr.id]));
    const last = await buy(qr.shortCode, { q_free01: "1" });
    expect(last.statusCode).toBe(303);
    const over = await buy(qr.shortCode, { q_free01: "1" });
    expect(over.statusCode).toBe(503);
    expect(over.body).toContain("can&#39;t issue more tickets");
    expect(JSON.stringify((await api(u, "GET", "/notifications")).json())).toContain("ticket limit");
  });
});
