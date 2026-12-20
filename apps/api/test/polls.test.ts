import { describe, it, expect } from "vitest";
import { api, getApp, registerUser, type TestUser } from "./helpers.js";
import { system, one, tx } from "../src/db.js";
import { deviceHash, ipHash, signFormToken } from "../src/services/polls.js";

const QUESTIONS = [
  { id: "q1choice", kind: "single", label: "Which day suits you?", options: ["Monday", "Wednesday", "Friday"], required: true },
  { id: "q2multi", kind: "multiple", label: "Which topics?", options: ["Budget", "Hiring", "Roadmap"], required: false },
  { id: "q3rate", kind: "rating", label: "Rate this meeting", ratingMax: 5, required: true },
  { id: "q4text", kind: "text", label: "Anything else?", required: false },
];

async function createPoll(u: TestUser, extra: Record<string, unknown> = {}, questions: unknown[] = QUESTIONS) {
  const r = await api(u, "POST", "/qr", { name: "Team meeting", type: "poll", kind: "dynamic", payload: { title: "Monday sync", description: "Quick feedback", questions, ...extra } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
}

const cookieFrom = (res: { headers: Record<string, any> }) => {
  const sc = res.headers["set-cookie"];
  const line = (Array.isArray(sc) ? sc : [sc]).find((c: string) => c?.startsWith("qrp="));
  return line ? line.split(";")[0].slice(4) : null;
};

/** Submit like a phone browser: urlencoded form, device cookie, a form token issued a few seconds ago. */
async function submit(code: string, fields: [string, string][], opts: { device?: string; ip?: string; token?: string; ageMs?: number } = {}) {
  const app = await getApp();
  const device = opts.device ?? `dev${Math.random().toString(36).slice(2)}aaaaaaaaaaaa`.slice(0, 24);
  const token = opts.token ?? signFormToken(code, device, Date.now() - (opts.ageMs ?? 5000));
  const body = new URLSearchParams([["t", token], ...fields]).toString();
  return app.inject({
    method: "POST", url: `/r/${code}/respond`, payload: body, remoteAddress: opts.ip ?? "203.0.113.10",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: `qrp=${device}` },
  });
}

const GOOD: [string, string][] = [["q_q1choice", "Wednesday"], ["q_q2multi", "Budget"], ["q_q2multi", "Roadmap"], ["q_q3rate", "4"], ["q_q4text", "More coffee please"]];

describe("poll / feedback codes", () => {
  it("validates the question builder and enforces the plan's question limit", async () => {
    const u = await registerUser();
    const bad = await api(u, "POST", "/qr", { name: "x", type: "poll", kind: "dynamic", payload: { title: "T", questions: [{ id: "abcd1234", kind: "single", label: "Pick", options: ["Only one"] }] } });
    expect(bad.statusCode).toBe(400);
    const dupOpt = await api(u, "POST", "/qr", { name: "x", type: "poll", kind: "dynamic", payload: { title: "T", questions: [{ id: "abcd1234", kind: "single", label: "Pick", options: ["A", "a"] }] } });
    expect(dupOpt.statusCode).toBe(400);
    const stat = await api(u, "POST", "/qr", { name: "x", type: "poll", kind: "static", payload: { title: "T", questions: QUESTIONS } });
    expect(stat.statusCode).toBe(400);
    const six = Array.from({ length: 6 }, (_, i) => ({ id: `qqq${i}xxxx`, kind: "text", label: `Q${i}` }));
    const over = await api(u, "POST", "/qr", { name: "x", type: "poll", kind: "dynamic", payload: { title: "T", questions: six } });
    expect(over.statusCode).toBe(402);
    expect(over.json().message).toMatch(/5 questions per poll/);
    const qr = await createPoll(u);
    expect(qr.payload.questions).toHaveLength(4);
    expect(qr.payload.acceptingResponses).toBe(true);
    expect(qr.payload.oneResponsePerDevice).toBe(true);
    // Free plan cannot change other dynamic destinations, but can edit its poll questions.
    const edit = await api(u, "PATCH", `/qr/${qr.id}`, { payload: { ...qr.payload, title: "Monday sync (edited)" } });
    expect(edit.statusCode, edit.body).toBe(200);
    expect(edit.json().payload.title).toBe("Monday sync (edited)");
    const tooMany = await api(u, "PATCH", `/qr/${qr.id}`, { payload: { ...qr.payload, questions: six } });
    expect(tooMany.statusCode).toBe(402);
    const org = (await api(u, "GET", "/org")).json();
    expect(org.plan.limits).toMatchObject({ pollQuestions: 5, pollResponsesPerMonth: 100, pollExport: false });
  });

  it("serves an answer page with no sign-in, records one response per device and tallies live results", async () => {
    const u = await registerUser();
    const qr = await createPoll(u);
    const app = await getApp();
    const pageRes = await app.inject({ method: "GET", url: `/r/${qr.shortCode}` });
    expect(pageRes.statusCode).toBe(200);
    expect(pageRes.body).toContain("Which day suits you?");
    expect(pageRes.body).toContain(`action="/r/${qr.shortCode}/respond"`);
    expect(pageRes.headers["content-security-policy"]).toContain("form-action 'self'");
    const device = cookieFrom(pageRes);
    expect(device).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    const token = pageRes.body.match(/name="t" value="([^"]+)"/)![1];

    // A real participant needs a moment to answer; an instant submit is bounced back with answers kept.
    const fast = await submit(qr.shortCode, GOOD, { device: device!, token });
    expect(fast.statusCode).toBe(400);
    expect(fast.body).toContain("That was quick");
    expect(fast.body).toContain('value="Wednesday" checked');
    await new Promise((r) => setTimeout(r, 1600));
    const ok = await submit(qr.shortCode, GOOD, { device: device!, token });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.body).toContain("Thank you!");

    const again = await submit(qr.shortCode, GOOD, { device: device! });
    expect(again.statusCode).toBe(409);
    expect(again.body).toContain("already answered");
    const reopen = await app.inject({ method: "GET", url: `/r/${qr.shortCode}`, headers: { cookie: `qrp=${device}` } });
    expect(reopen.body).toContain("already answered");
    expect(reopen.body).not.toContain("<form");

    expect((await submit(qr.shortCode, [["q_q1choice", "Monday"], ["q_q3rate", "2"]])).statusCode).toBe(200);
    const res = (await api(u, "GET", `/qr/${qr.id}/poll/results`)).json();
    expect(res.total).toBe(2);
    const [choice, multi, rate, text] = res.questions;
    expect(choice.options).toEqual([{ label: "Monday", count: 1 }, { label: "Wednesday", count: 1 }, { label: "Friday", count: 0 }]);
    expect(multi.answered).toBe(1);
    expect(multi.options.map((o: any) => o.count)).toEqual([1, 0, 1]);
    expect(rate.average).toBe(3);
    expect(rate.options.map((o: any) => o.count)).toEqual([0, 1, 0, 1, 0]);
    expect(text.texts.map((t: any) => t.text)).toEqual(["More coffee please"]);
    expect(res.lastResponseAt).toBeTruthy();
    // Opening the page counts as a scan; submitting doesn't.
    await new Promise((r) => setTimeout(r, 80));
    expect((await api(u, "GET", `/qr/${qr.id}`)).json().scanCount).toBe(2);
  });

  it("rejects bad answers, forged tokens and bots without storing anything", async () => {
    const u = await registerUser();
    const qr = await createPoll(u);
    const missing = await submit(qr.shortCode, [["q_q4text", "only text"]]);
    expect(missing.statusCode).toBe(400);
    expect(missing.body).toContain("This question needs an answer");
    expect(missing.body).toContain("only text"); // what they typed is kept
    expect((await submit(qr.shortCode, [["q_q1choice", "Sunday"], ["q_q3rate", "3"]])).body).toContain("Choose one of the options");
    expect((await submit(qr.shortCode, [["q_q1choice", "Monday"], ["q_q3rate", "9"]])).body).toContain("Pick a number from 1 to 5");
    expect((await submit(qr.shortCode, GOOD, { token: "123.abc.def" })).statusCode).toBe(400);
    const otherCode = signFormToken("ZZZZZZZ", "dev-aaaaaaaaaaaaaaaa", Date.now() - 5000);
    expect((await submit(qr.shortCode, GOOD, { token: otherCode })).body).toContain("expired");
    const stale = await submit(qr.shortCode, GOOD, { ageMs: 13 * 3600_000 });
    expect(stale.statusCode).toBe(400);
    const bot = await submit(qr.shortCode, [...GOOD, ["website", "http://spam.example"]]);
    expect(bot.statusCode).toBe(200);
    expect((await api(u, "GET", `/qr/${qr.id}/poll/results`)).json().total).toBe(0);
    const nf = await (await getApp()).inject({ method: "POST", url: `/r/NOPE123/respond`, payload: "t=x", headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(nf.statusCode).toBe(404);
  });

  it("closing the poll stops answers; shared devices and participant results can be switched on", async () => {
    const u = await registerUser();
    const qr = await createPoll(u, { oneResponsePerDevice: false, showResultsToParticipants: true, thankYouMessage: "Asante!" });
    const dev = "shared-tablet-0000000001";
    expect((await submit(qr.shortCode, GOOD, { device: dev })).statusCode).toBe(200);
    const second = await submit(qr.shortCode, [["q_q1choice", "Friday"], ["q_q3rate", "5"], ["q_q4text", "SECRET-TEXT"]], { device: dev });
    expect(second.statusCode).toBe(200);
    expect(second.body).toContain("Asante!");
    expect(second.body).toContain("Results so far");
    expect(second.body).toContain("2 responses");
    expect(second.body).not.toContain("SECRET-TEXT"); // text answers stay private to the host
    expect((await api(u, "GET", `/qr/${qr.id}/poll/results`)).json().total).toBe(2);

    const closed = await api(u, "PATCH", `/qr/${qr.id}`, { payload: { ...qr.payload, acceptingResponses: false } });
    expect(closed.statusCode).toBe(200);
    const page = await (await getApp()).inject({ method: "GET", url: `/r/${qr.shortCode}` });
    expect(page.body).toContain("This poll is closed");
    expect(page.body).not.toContain("<form");
    expect((await submit(qr.shortCode, GOOD)).body).toContain("This poll is closed");
    expect((await api(u, "GET", `/qr/${qr.id}/poll/results`)).json().total).toBe(2);

    await api(u, "PATCH", `/qr/${qr.id}`, { status: "paused" });
    expect((await submit(qr.shortCode, GOOD)).statusCode).toBe(410);
  });

  it("enforces the monthly response quota (notifying owners once) and a per-network flood cap", async () => {
    const u = await registerUser();
    const qr = await createPoll(u);
    await system((db) => db.query(
      `INSERT INTO poll_responses (org_id, qr_id, answers, device_hash, ip_hash) SELECT $1, $2, '{"q1choice":"Monday","q3rate":3}', 'seed' || g, 'seed' FROM generate_series(1, 100) g`,
      [u.orgId, qr.id]));
    const r = await submit(qr.shortCode, GOOD);
    expect(r.statusCode).toBe(503);
    expect(r.body).toContain("response limit");
    await submit(qr.shortCode, GOOD);
    const n = await system((db) => one(db, `SELECT count(*)::int AS n FROM notifications WHERE org_id=$1 AND type='poll.quota_reached'`, [u.orgId]));
    expect(n.n).toBe(1);
    expect((await api(u, "GET", "/org")).json().usage.pollResponsesThisMonth).toBe(100);

    const big = await registerUser({ plan: "enterprise" });
    const p2 = await createPoll(big);
    const ip = "198.51.100.77";
    await system((db) => db.query(
      `INSERT INTO poll_responses (org_id, qr_id, answers, device_hash, ip_hash) SELECT $1, $2, '{}', 'flood' || g, $3 FROM generate_series(1, 150) g`,
      [big.orgId, p2.id, ipHash(p2.id, ip)]));
    expect((await submit(p2.shortCode, GOOD, { ip })).statusCode).toBe(429);
    expect((await submit(p2.shortCode, GOOD, { ip: "198.51.100.78" })).statusCode).toBe(200);
  });

  it("exports responses as CSV on paid plans and clears them for the next meeting", async () => {
    const free = await registerUser();
    const fq = await createPoll(free);
    expect((await api(free, "GET", `/qr/${fq.id}/poll/responses.csv`)).statusCode).toBe(402);

    const u = await registerUser({ plan: "starter" });
    const qr = await createPoll(u);
    await submit(qr.shortCode, GOOD);
    await submit(qr.shortCode, [["q_q1choice", "Friday"], ["q_q3rate", "1"], ["q_q4text", "=HYPERLINK(\"http://evil\")"]]);
    const csv = await api(u, "GET", `/qr/${qr.id}/poll/responses.csv`);
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["content-disposition"]).toContain("Team-meeting-responses.csv");
    const lines = csv.body.replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines[0]).toBe("Submitted at (UTC),Which day suits you?,Which topics?,Rate this meeting,Anything else?");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("Wednesday,Budget; Roadmap,4,More coffee please");
    expect(lines[2]).toContain(`"'=HYPERLINK(""http://evil"")"`);

    const other = await registerUser();
    expect((await api(other, "GET", `/qr/${qr.id}/poll/results`)).statusCode).toBe(404);
    expect((await api(other, "DELETE", `/qr/${qr.id}/poll/responses`)).statusCode).toBe(404);
    const notPoll = (await api(u, "POST", "/qr", { name: "t", type: "text", kind: "static", payload: { text: "hi" } })).json();
    expect((await api(u, "GET", `/qr/${notPoll.id}/poll/results`)).statusCode).toBe(400);

    const del = await api(u, "DELETE", `/qr/${qr.id}/poll/responses`);
    expect(del.json()).toEqual({ ok: true, deleted: 2 });
    expect((await api(u, "GET", `/qr/${qr.id}/poll/results`)).json().total).toBe(0);
    const log = await system((db) => one(db, `SELECT meta FROM audit_logs WHERE org_id=$1 AND action='poll.responses_cleared'`, [u.orgId]));
    expect(log.meta.count).toBe(2);
  });

  it("row-level security isolates responses by organization and by branch scope", async () => {
    const a = await registerUser({ plan: "enterprise" });
    const b = await registerUser();
    const qa = await createPoll(a);
    const qb = await createPoll(b);
    await submit(qa.shortCode, GOOD);
    await submit(qb.shortCode, GOOD);
    const seen = await tx({ orgId: a.orgId, userId: a.id }, async (db) => (await db.query(`SELECT qr_id FROM poll_responses`)).rows);
    expect(seen.map((r) => r.qr_id)).toEqual([qa.id]);
    await expect(tx({ orgId: a.orgId, userId: a.id }, (db) => db.query(`INSERT INTO poll_responses (org_id, qr_id, answers, device_hash, ip_hash) VALUES ($1,$2,'{}','x','y')`, [b.orgId, qb.id]))).rejects.toThrow();

    // A branch manager only sees responses to their branch's codes.
    const branch = (await api(a, "POST", "/branches", { name: "Westlands" })).json();
    const qBranch = (await api(a, "POST", "/qr", { name: "Branch poll", type: "poll", kind: "dynamic", branchId: branch.id, payload: { title: "B", questions: QUESTIONS } })).json();
    await submit(qBranch.shortCode, GOOD);
    const scoped = await tx({ orgId: a.orgId, userId: a.id, scopeBranches: [branch.id], scopeClients: null }, async (db) => (await db.query(`SELECT qr_id FROM poll_responses`)).rows);
    expect(scoped.map((r) => r.qr_id)).toEqual([qBranch.id]);
    expect(deviceHash(qa.id, "x")).not.toBe(deviceHash(qb.id, "x"));
  });
});
