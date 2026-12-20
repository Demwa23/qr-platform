import { describe, it, expect } from "vitest";
import { api, registerUser, type TestUser } from "./helpers.js";
import { system } from "../src/db.js";
import { signForm } from "../src/services/publicKit.js";
import { cookiesOf, freshIp, getPage, postForm } from "./daraja-stub.js";

const P = { title: "Kahawa Corner", reward: "a free cappuccino", stampsRequired: 3 };

async function program(u: TestUser, extra: object = {}) {
  const r = await api(u, "POST", "/qr", { name: "Coffee card", type: "loyalty", kind: "dynamic", payload: { ...P, ...extra } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
}
const tok = (code: string, p: string) => signForm(p, code, Date.now() - 5000);
async function join(code: string, phone: string, name = "", extra: Record<string, string> = {}) {
  return postForm(`/r/${code}/join`, { t: tok(code, "loyalty"), name, phone, ...extra });
}
const stamp = (code: string, cookie: string, pin: string, extra: Record<string, string> = {}) =>
  postForm(`/r/${code}/stamp`, { t: tok(code, "stamp"), pin, action: "stamp", ...extra }, { cookie });

describe("loyalty stamp cards", () => {
  it("issues a card to a phone, stamps it with the staff PIN once a day and redeems a full card", async () => {
    const u = await registerUser();
    const qr = await program(u);
    expect((await api(u, "PUT", `/qr/${qr.id}/staff-pin`, { pin: "1234" })).statusCode).toBe(400);
    expect((await api(u, "PUT", `/qr/${qr.id}/staff-pin`, { pin: "4071" })).json()).toMatchObject({ set: true });
    expect(JSON.stringify((await api(u, "GET", `/qr/${qr.id}/staff-pin`)).json())).not.toContain("4071");

    const pg = await getPage(`/r/${qr.shortCode}`);
    expect(pg.body).toContain("Collect 3 stamps, get a free cappuccino");
    expect((await join(qr.shortCode, "12345")).statusCode).toBe(400);
    const j = await join(qr.shortCode, "0712 345 678", "Amina");
    expect(j.statusCode).toBe(303);
    const cookie = cookiesOf(j);
    const card = await getPage(`/r/${qr.shortCode}`, { cookie });
    expect(card.body).toContain("0 of 3 stamps");
    expect(card.body).toContain("Card 00001");

    const wrong = await stamp(qr.shortCode, cookie, "9999");
    expect(wrong.statusCode).toBe(403);
    const ok = await stamp(qr.shortCode, cookie, "4071");
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain("Stamp added");
    expect(ok.body).toContain("1 of 3 stamps");
    const twice = await stamp(qr.shortCode, cookie, "4071");
    expect(twice.statusCode).toBe(409);
    expect(twice.body).toContain("already got its stamp today");

    // Two more visits (backdate the earlier stamps), then the reward.
    await system((db) => db.query(`UPDATE loyalty_events SET created_at = now() - interval '2 days'`));
    await stamp(qr.shortCode, cookie, "4071");
    await system((db) => db.query(`UPDATE loyalty_events SET created_at = now() - interval '2 days'`));
    const full = await stamp(qr.shortCode, cookie, "4071");
    expect(full.body).toContain("Reward ready");
    expect(full.body).toContain('value="redeem"');
    const redeem = await stamp(qr.shortCode, cookie, "4071", { action: "redeem" });
    expect(redeem.body).toContain("Reward given");
    expect(redeem.body).toContain("0 of 3 stamps");

    const m = (await api(u, "GET", `/qr/${qr.id}/loyalty/members`)).json().items[0];
    expect(m).toMatchObject({ number: 1, name: "Amina", phone: "254712345678", stamps: 0, lifetimeStamps: 3, rewardsRedeemed: 1, rewardReady: false });
    const sum = (await api(u, "GET", `/qr/${qr.id}/loyalty/summary`)).json();
    expect(sum).toMatchObject({ members: 1, rewardsRedeemedThisMonth: 1, stampsThisMonth: 3, membersLimit: 50 });
    const ev = (await api(u, "GET", `/qr/${qr.id}/loyalty/members/${m.id}/events`)).json().items;
    expect(ev.map((e: any) => e.kind)).toEqual(["redeem", "stamp", "stamp", "stamp"]);
  });

  it("stops PIN guessing, protects existing numbers and lets staff restore a card on a new phone", async () => {
    const u = await registerUser();
    const qr = await program(u);
    await api(u, "PUT", `/qr/${qr.id}/staff-pin`, { pin: "5820" });
    const j = await join(qr.shortCode, "0700111222");
    const cookie = cookiesOf(j);
    // A stranger can't take over a number that already has a card.
    const steal = await join(qr.shortCode, "0700 111 222");
    expect(steal.statusCode).toBe(409);
    expect(steal.body).toContain("already has a card");
    expect(steal.body).toContain('name="pin"');
    const restored = await join(qr.shortCode, "0700111222", "", { pin: "5820" });
    expect(restored.statusCode).toBe(303);
    const newCookie = cookiesOf(restored);
    expect((await getPage(`/r/${qr.shortCode}`, { cookie: newCookie })).body).toContain("0 of 3 stamps");
    // The old phone's card link no longer works after a restore.
    expect((await getPage(`/r/${qr.shortCode}`, { cookie })).body).toContain("Get my card");

    for (let i = 0; i < 7; i++) expect((await stamp(qr.shortCode, newCookie, String(1000 + i), {})).statusCode).toBe(403);
    const locked = await stamp(qr.shortCode, newCookie, "1111");
    expect(locked.statusCode).toBe(429);
    expect(locked.body).toContain("locked for 15 minutes");
    expect((await stamp(qr.shortCode, newCookie, "5820")).statusCode).toBe(429);
    // The dashboard still works while the PIN is locked.
    const m = (await api(u, "GET", `/qr/${qr.id}/loyalty/members?search=0700111222`)).json().items[0];
    const s1 = await api(u, "POST", `/qr/${qr.id}/loyalty/members/${m.id}/stamp`, { count: 1 });
    expect(s1.json().stamps).toBe(1);
    expect((await api(u, "POST", `/qr/${qr.id}/loyalty/members/${m.id}/redeem`, {})).statusCode).toBe(409);
  });

  it("enforces the member limit, exports on paid plans and isolates workspaces", async () => {
    const u = await registerUser();
    const qr = await program(u);
    await system((db) => db.query(`INSERT INTO loyalty_cards (org_id, qr_id, number, phone, card_token_hash) SELECT $1,$2,g+100,'2547'||lpad(g::text,8,'0'),'x'||g FROM generate_series(1,50) g`, [u.orgId, qr.id]));
    const full = await join(qr.shortCode, "0799000111");
    expect(full.statusCode).toBe(503);
    expect((await api(u, "GET", "/org")).json().usage.loyaltyMembers).toBe(50);
    expect((await api(u, "GET", `/qr/${qr.id}/loyalty/members.csv`)).statusCode).toBe(402);
    const paid = await registerUser({ plan: "starter" });
    const pq = await program(paid);
    await join(pq.shortCode, "0711000222", "Brian", {});
    const csv = await api(paid, "GET", `/qr/${pq.id}/loyalty/members.csv`);
    expect(csv.body).toContain("Brian,254711000222");
    const other = await registerUser();
    expect((await api(other, "GET", `/qr/${pq.id}/loyalty/members`)).statusCode).toBe(404);
    expect((await api(other, "PUT", `/qr/${pq.id}/staff-pin`, { pin: "8642" })).statusCode).toBe(404);
    // Closed programmes still show existing cards but take no new members.
    await api(paid, "PATCH", `/qr/${pq.id}`, { payload: { ...P, acceptingMembers: false } });
    expect((await getPage(`/r/${pq.shortCode}`, { ip: freshIp() })).body).toContain("isn&#39;t taking new members");
  });
});
