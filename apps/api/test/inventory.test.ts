import { describe, it, expect } from "vitest";
import { api, registerUser, type TestUser } from "./helpers.js";
import { system } from "../src/db.js";
import { signForm } from "../src/services/publicKit.js";
import { cookiesOf, getPage, postForm } from "./daraja-stub.js";

const P = { title: "Duka Kuu store", locations: ["Back store", "Shop floor"], contactLine: "If found, call 0700 123 456" };
async function register(u: TestUser, extra: object = {}) {
  const r = await api(u, "POST", "/qr", { name: "Stock", type: "inventory", kind: "dynamic", payload: { ...P, ...extra } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
}
const tok = (code: string, p: string) => signForm(p, code, Date.now() - 5000);

describe("asset and stock tracking", () => {
  it("staff update items from the label with the PIN; low stock alerts; history and labels", async () => {
    const u = await registerUser();
    const qr = await register(u);
    const sugar = await api(u, "POST", `/qr/${qr.id}/inventory/items`, { name: "Sugar 2kg", kind: "stock", sku: "SUG-2", unit: "bags", quantity: 20, reorderLevel: 5, location: "Back store" });
    expect(sugar.statusCode, sugar.body).toBe(201);
    const item = sugar.json();
    expect(item).toMatchObject({ quantity: 20, low: false, tag: expect.stringMatching(/^[0-9A-Z]{8}$/) });
    expect((await api(u, "POST", `/qr/${qr.id}/inventory/items`, { name: "X", location: "Roof" })).statusCode).toBe(400);
    expect((await api(u, "POST", `/qr/${qr.id}/inventory/items`, { name: "Dup", sku: "sug-2" })).statusCode).toBe(409);
    const laptop = (await api(u, "POST", `/qr/${qr.id}/inventory/items`, { name: "HP laptop", kind: "asset", serialNo: "5CD1234", status: "in_use", assignedTo: "Mary" })).json();
    expect(laptop).toMatchObject({ kind: "asset", status: "in_use", assignedTo: "Mary", quantity: 1 });

    const url = `/r/${qr.shortCode}/i/${item.tag}`;
    const pub = await getPage(url);
    expect(pub.statusCode).toBe(200);
    expect(pub.body).toContain("Property of Duka Kuu store");
    expect(pub.body).toContain("If found, call");
    expect(pub.body).not.toContain("In stock");
    expect((await getPage(`/r/${qr.shortCode}/i/ZZZZZZZZ`)).statusCode).toBe(404);
    const find = await postForm(`/r/${qr.shortCode}/find`, { t: tok(qr.shortCode, "invfind"), tag: item.tag.toLowerCase() });
    expect(find.headers.location).toBe(url);

    const noPin = await postForm(`${url}/unlock`, { t: tok(qr.shortCode, "invpin"), pin: "2468" });
    expect(noPin.statusCode).toBe(403);
    expect(noPin.body).toContain("No staff PIN is set");
    await api(u, "PUT", `/qr/${qr.id}/staff-pin`, { pin: "2468" });
    const un = await postForm(`${url}/unlock`, { t: tok(qr.shortCode, "invpin"), pin: "2468" });
    expect(un.statusCode).toBe(303);
    const cookie = cookiesOf(un);
    const staff = await getPage(url, { cookie });
    expect(staff.body).toContain("In stock");
    expect(staff.body).toContain("20 bags");
    expect(staff.body).toContain("Take from stock");

    const act = (f: Record<string, string>, c = cookie) => postForm(`${url}/act`, { t: tok(qr.shortCode, "invact"), ...f }, { cookie: c });
    const out = await act({ kind: "out", qty: "16", note: "Sold to Mama Njeri" });
    expect(out.statusCode, out.body).toBe(200);
    expect(out.body).toContain("Issued 16 bags. 4 left.");
    expect(out.body).toContain("Low");
    expect((await act({ kind: "out", qty: "10" })).body).toContain("Only 4 bags in stock");
    expect((await act({ kind: "out", qty: "" })).statusCode).toBe(400);
    expect((await act({ kind: "count", qty: "6" })).body).toContain("Count saved: 6 bags (+2)");
    expect((await act({ kind: "in", qty: "30" })).body).toContain("Received 30 bags. Now 36.");
    expect((await act({ kind: "move", location: "Shop floor" })).body).toContain("Moved to Shop floor");
    expect((await act({ kind: "status", status: "repair" })).body).toContain("only for assets");
    expect(JSON.stringify((await api(u, "GET", "/notifications")).json())).toContain("Low stock: Sugar 2kg");

    // Asset label: status, assignment, location.
    const lurl = `/r/${qr.shortCode}/i/${laptop.tag}`;
    const st = await postForm(`${lurl}/act`, { t: tok(qr.shortCode, "invact"), kind: "status", status: "repair", note: "Screen cracked" }, { cookie });
    expect(st.body).toContain("Marked being repaired");
    expect((await postForm(`${lurl}/act`, { t: tok(qr.shortCode, "invact"), kind: "assign", assignedTo: "" }, { cookie })).body).toContain("Unassigned");

    const mv = (await api(u, "GET", `/qr/${qr.id}/inventory/movements?itemId=${item.id}`)).json();
    expect(mv.items.map((m: any) => m.kind)).toEqual(["move", "in", "count", "out", "create"]);
    expect(mv.items[3]).toMatchObject({ change: -16, quantityAfter: 4, note: "Sold to Mama Njeri", via: "pin", byName: "Staff PIN" });
    const dash = await api(u, "POST", `/qr/${qr.id}/inventory/items/${item.id}/movements`, { kind: "out", qty: 1 });
    expect(dash.json().item.quantity).toBe(35);
    const sum = (await api(u, "GET", `/qr/${qr.id}/inventory/summary`)).json();
    expect(sum).toMatchObject({ items: 2, stockItems: 1, assets: 1, lowStock: 0, unitsInStock: 35, byStatus: { repair: 1 }, limit: 50 });
    expect((await api(u, "GET", `/qr/${qr.id}/inventory/items?search=5CD`)).json().items[0].name).toBe("HP laptop");

    // Changing the PIN ends staff sessions on phones.
    await api(u, "PUT", `/qr/${qr.id}/staff-pin`, { pin: "8642" });
    expect((await act({ kind: "in", qty: "1" })).statusCode).toBe(401);
    expect((await getPage(url, { cookie })).body).not.toContain("Take from stock");

    const pdf = await api(u, "GET", `/qr/${qr.id}/inventory/labels.pdf`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe("%PDF");
    expect((await api(u, "GET", `/qr/${qr.id}/inventory/labels.pdf?ids=${laptop.id}`)).statusCode).toBe(200);
    expect((await api(u, "GET", `/qr/${qr.id}/inventory/items.csv`)).statusCode).toBe(402);

    // Free plan: 50 active items.
    await system((db) => db.query(`INSERT INTO inventory_items (org_id, qr_id, tag, name, kind) SELECT org_id, id, 'Q' || lpad(g::text, 7, '0'), 'Filler ' || g, 'stock' FROM qr_codes, generate_series(1, 48) g WHERE id=$1`, [qr.id]));
    expect((await api(u, "POST", `/qr/${qr.id}/inventory/items`, { name: "One too many" })).statusCode).toBe(402);

    const other = await registerUser();
    expect((await api(other, "GET", `/qr/${qr.id}/inventory/items`)).statusCode).toBe(404);
  });

  it("can show item details publicly when the owner chooses", async () => {
    const u = await registerUser({ plan: "starter" });
    const qr = await register(u, { publicDetails: true });
    const it = (await api(u, "POST", `/qr/${qr.id}/inventory/items`, { name: "Projector", kind: "asset", status: "in_store", location: "Back store" })).json();
    const pub = await getPage(`/r/${qr.shortCode}/i/${it.tag}`);
    expect(pub.body).toContain("In store");
    expect(pub.body).toContain("Back store");
    expect((await api(u, "GET", `/qr/${qr.id}/inventory/items.csv`)).body).toContain("Projector");
  });
});
