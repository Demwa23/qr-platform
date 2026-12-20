import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api, registerUser, type TestUser } from "./helpers.js";
import { config } from "../src/config.js";
import { signForm } from "../src/services/publicKit.js";
import { cookiesOf, daraja, getPage, installDaraja, postForm, uninstallDaraja } from "./daraja-stub.js";

const tok = (code: string, p: string) => signForm(p, code, Date.now() - 5000);
function phone() {
  let cookie = "";
  const keep = (r: any) => { const c = cookiesOf(r); if (c) cookie = c; return r; };
  return {
    get: async (url: string) => keep(await getPage(url, { cookie })),
    post: async (url: string, f: Record<string, string>) => keep(await postForm(url, f, { cookie })),
  };
}
async function queue(u: TestUser, payload: object) {
  const r = await api(u, "POST", "/qr", { name: "Queue", type: "queue", kind: "dynamic", payload: { title: "Huduma desk", ...payload } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
}

/** Africa's Talking stand-in: records every SMS and answers like the live API. */
const sent: { to: string; message: string; apiKey: string; from: string | null; url: string }[] = [];
const saved = { p: config.SMS_PROVIDER, u: config.AT_USERNAME, k: config.AT_API_KEY, s: config.AT_SENDER_ID };
beforeEach(() => {
  installDaraja();
  sent.length = 0;
  Object.assign(config, { SMS_PROVIDER: "africastalking", AT_USERNAME: "qrnexus", AT_API_KEY: "atsk_test", AT_SENDER_ID: "QRNEXUS" });
  daraja.other = (url, init) => {
    if (!url.includes("africastalking.com")) return new Response("{}", { status: 404 });
    const b = new URLSearchParams(init.body);
    sent.push({ url, to: b.get("to")!, message: b.get("message")!, apiKey: init.headers.apiKey, from: b.get("from") });
    return new Response(JSON.stringify({ SMSMessageData: { Message: "Sent to 1/1 Total Cost: KES 0.8000", Recipients: [{ statusCode: 101, number: b.get("to"), status: "Success", cost: "KES 0.8000", messageId: `ATXid_${sent.length}` }] } }), { status: 201, headers: { "content-type": "application/json" } });
  };
});
afterEach(() => {
  uninstallDaraja();
  Object.assign(config, { SMS_PROVIDER: saved.p, AT_USERNAME: saved.u, AT_API_KEY: saved.k, AT_SENDER_ID: saved.s });
});

describe("queue tickets", () => {
  it("gives out numbers, calls them to counters, texts people and tracks the day", async () => {
    const u = await registerUser({ plan: "business" });
    const qr = await queue(u, { prefix: "B", counters: ["Counter 1", "Counter 2"], smsEnabled: true, notifyAhead: 1 });
    const url = `/r/${qr.shortCode}`;

    const a = phone();
    const home = await a.get(url);
    expect(home.body).toContain("Get my number");
    expect(home.body).toContain(".pill{"); // shared page CSS is present (it once rendered as "undefined")
    expect(home.body).toContain('name="phone"');
    expect((await a.post(`${url}/take`, { t: tok(qr.shortCode, "qjoin"), name: "", phone: "" })).body).toContain("Enter your name");
    expect((await a.post(`${url}/take`, { t: tok(qr.shortCode, "qjoin"), name: "Amina", phone: "12345" })).body).toContain("Kenyan mobile number");
    const j = await a.post(`${url}/take`, { t: tok(qr.shortCode, "qjoin"), name: "Amina", phone: "0712 345 678" });
    expect(j.statusCode, j.body).toBe(303);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "+254712345678", apiKey: "atsk_test", from: "QRNEXUS", url: "https://api.africastalking.com/version1/messaging" });
    expect(sent[0]!.message).toContain("your number is B-001. You're next.");
    const track = sent[0]!.message.match(/Track: \S+(\/r\/\S+)$/)![1]!;
    const mine = await a.get(url);
    expect(mine.body).toContain("B-001");
    expect(mine.body).toContain('http-equiv="refresh"');
    // Scanning again keeps the same number.
    expect((await a.post(`${url}/take`, { t: tok(qr.shortCode, "qjoin"), name: "Amina", phone: "0712345678" })).statusCode).toBe(303);
    expect(sent).toHaveLength(1);

    const b = phone();
    await b.get(url);
    await b.post(`${url}/take`, { t: tok(qr.shortCode, "qjoin"), name: "Brian", phone: "0722000111" });
    expect(sent.at(-1)!.message).toContain("B-002. 1 ahead of you.");
    const c = phone();
    await c.get(url);
    await c.post(`${url}/take`, { t: tok(qr.shortCode, "qjoin"), name: "Chebet", phone: "" });
    const cPage = (await c.get(url)).body;
    expect(cPage).toContain("B-003");
    expect(cPage).toMatch(/<b>2<\/b><span>people ahead/);
    expect(sent).toHaveLength(2);

    // The SMS link shows the ticket in any browser, only with its token.
    expect((await getPage(track)).body).toContain("B-001");
    expect((await getPage(track.replace(/k=[^&]+/, "k=wrong"))).statusCode).toBe(404);

    expect((await api(u, "POST", `/qr/${qr.id}/queue/next`, { counter: "Desk 9" })).statusCode).toBe(400);
    const n1 = await api(u, "POST", `/qr/${qr.id}/queue/next`, { counter: "Counter 1" });
    expect(n1.json().ticket).toMatchObject({ label: "B-001", status: "called", counter: "Counter 1", name: "Amina" });
    expect(sent.slice(2).map((s) => [s.to, s.message])).toEqual([
      ["+254712345678", "Huduma desk: it's your turn! Number B-001, please go to Counter 1."],
      ["+254722000111", "Huduma desk: B-002, it's almost your turn. Please come back now."],
    ]);
    expect((await a.get(url)).body).toContain("It&#39;s your turn! Please go to Counter 1.");
    expect((await c.get(url)).body).toContain("Now serving");

    const n2 = await api(u, "POST", `/qr/${qr.id}/queue/next`, { counter: "Counter 1" });
    expect(n2.json().ticket).toMatchObject({ label: "B-002", counter: "Counter 1" });
    expect(sent).toHaveLength(5); // Brian's "your turn" only; his "almost" text isn't repeated and Chebet left no phone.
    expect((await a.get(url)).body).toContain("Get my number"); // Amina was served, so her phone can take a new number.
    expect((await getPage(track)).body).toContain("Served");

    const recall = await api(u, "PATCH", `/qr/${qr.id}/queue/tickets/${n2.json().ticket.id}`, { action: "recall" });
    expect(recall.json().ticket.recalls).toBe(1);
    expect(sent).toHaveLength(6);
    expect((await api(u, "PATCH", `/qr/${qr.id}/queue/tickets/${n2.json().ticket.id}`, { action: "requeue" })).statusCode).toBe(409);

    // Chebet leaves from her phone; a manager can put her back.
    const cId = cPage.match(/name="ticket" value="([^"]+)"/)![1]!;
    expect((await c.post(`${url}/leave-queue`, { t: tok(qr.shortCode, "qleave"), ticket: cId, k: "" })).statusCode).toBe(303);
    expect((await c.get(url)).body).toContain("Get my number");
    expect((await api(u, "PATCH", `/qr/${qr.id}/queue/tickets/${cId}`, { action: "requeue" })).json().ticket.status).toBe("waiting");

    const walk = await api(u, "POST", `/qr/${qr.id}/queue/tickets`, { name: "Walk-in" });
    expect(walk.statusCode, walk.body).toBe(201);
    expect(walk.json().ticket.label).toBe("B-004");

    const today = (await api(u, "GET", `/qr/${qr.id}/queue/today`)).json();
    expect(today).toMatchObject({ issued: 4, served: 1, cancelled: 0, sms: { enabled: true, configured: true, sentThisMonth: 6, limit: 5000 } });
    expect(today.waiting.map((t: any) => t.label)).toEqual(["B-003", "B-004"]);
    expect(today.called.map((t: any) => t.label)).toEqual(["B-002"]);

    const hist = (await api(u, "GET", `/qr/${qr.id}/queue/history`)).json();
    expect(hist.total).toBe(4);
    const csv = await api(u, "GET", `/qr/${qr.id}/queue/history.csv`);
    expect(csv.statusCode).toBe(200);
    expect(csv.body).toContain("B-001,Amina,254712345678,served,Counter 1");
    const log = (await api(u, "GET", `/qr/${qr.id}/queue/sms`)).json();
    expect(log.items).toHaveLength(6);
    expect(log.items.every((s: any) => s.status === "sent")).toBe(true);
    const usage = (await api(u, "GET", "/billing/subscription")).json();
    expect(JSON.stringify(usage)).toContain('"smsThisMonth":6');
  });

  it("skips SMS the plan doesn't include, hides the phone box when SMS is off, and respects caps", async () => {
    const u = await registerUser();
    const qr = await queue(u, { smsEnabled: true, maxWaiting: 1, askName: false });
    const url = `/r/${qr.shortCode}`;
    const a = phone();
    await a.get(url);
    expect((await a.post(`${url}/take`, { t: tok(qr.shortCode, "qjoin"), phone: "0712345678" })).statusCode).toBe(303);
    expect(sent).toHaveLength(0);
    const log = (await api(u, "GET", `/qr/${qr.id}/queue/sms`)).json();
    expect(log.items[0]).toMatchObject({ status: "skipped", error: "SMS isn't included in the Free plan" });
    const b = phone();
    await b.get(url);
    const full = await b.post(`${url}/take`, { t: tok(qr.shortCode, "qjoin") });
    expect(full.statusCode).toBe(409);
    expect(full.body).toContain("The queue is full");

    config.SMS_PROVIDER = "none";
    expect((await getPage(url)).body).not.toContain('name="phone"');
    const today = (await api(u, "GET", `/qr/${qr.id}/queue/today`)).json();
    expect(today.sms).toMatchObject({ configured: false, limit: 0 });

    const paused = await api(u, "PATCH", `/qr/${qr.id}`, { payload: { title: "Huduma desk", acceptingTickets: false } });
    expect(paused.statusCode, paused.body).toBe(200);
    expect((await getPage(url)).body).toContain("isn&#39;t taking new numbers");
    // Another workspace can't see or call this queue.
    const other = await registerUser();
    expect((await api(other, "POST", `/qr/${qr.id}/queue/next`, {})).statusCode).toBe(404);
  });
});
