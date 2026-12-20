import { describe, it, expect } from "vitest";
import { api, registerUser, type TestUser } from "./helpers.js";
import { system } from "../src/db.js";
import { signForm } from "../src/services/publicKit.js";
import { cookiesOf, getPage, postForm } from "./daraja-stub.js";

const P = { title: "Maize seed H614", brand: "Shamba Bora", warnAfterDevices: 2, supportPhone: "0700 111 222" };

async function product(u: TestUser, extra: object = {}) {
  const r = await api(u, "POST", "/qr", { name: "Seed check", type: "verify", kind: "dynamic", payload: { ...P, ...extra } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
}
const tok = (code: string, p: string) => signForm(p, code, Date.now() - 5000);
async function serialsOf(u: TestUser, qrId: string, batchId: string, pins = false) {
  const r = await api(u, "GET", `/qr/${qrId}/verify/batches/${batchId}/serials.csv${pins ? "?pins=1" : ""}`);
  expect(r.statusCode, r.body).toBe(200);
  return r.body.trim().split("\n").slice(1).map((l) => l.replace(/\r$/, "").split(","));
}
/** A phone: keeps its device cookie between visits. */
function phone() {
  let cookie = "";
  return {
    async get(url: string) { const r = await getPage(url, { cookie }); cookie = cookiesOf(r) || cookie; return r; },
    async post(url: string, f: Record<string, string>) { const r = await postForm(url, f, { cookie }); cookie = cookiesOf(r) || cookie; return r; },
  };
}

describe("anti-counterfeit verification", () => {
  it("creates label batches; first checks are genuine, many phones warn, unknown and cancelled serials fail", async () => {
    const u = await registerUser();
    const qr = await product(u);
    const b = await api(u, "POST", `/qr/${qr.id}/verify/batches`, { label: "Season A", quantity: 5, lot: "LOT-77", expiresOn: "2027-06-30" });
    expect(b.statusCode, b.body).toBe(201);
    const batch = b.json();
    expect(batch).toMatchObject({ quantity: 5, withPin: false, lot: "LOT-77", expiresOn: "2027-06-30" });
    const rows = await serialsOf(u, qr.id, batch.id);
    expect(rows).toHaveLength(5);
    expect(rows[0]![0]).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(rows[0]![1]).toContain(`/${qr.shortCode}/v/`);
    const serial = rows[0]![0]!.replace("-", "");
    const url = `/r/${qr.shortCode}/v/${serial}`;

    const a = phone();
    const first = await a.get(url);
    expect(first.statusCode).toBe(200);
    expect(first.body).toContain("Genuine product");
    expect(first.body).toContain("first time this label has been checked");
    expect(first.body).toContain("LOT-77");
    expect((await a.get(url)).body).toContain("You checked this label before on this phone");
    expect((await phone().get(url)).body).toContain("Genuine product"); // 2nd phone: still within warnAfterDevices
    const third = await phone().get(url);
    expect(third.body).toContain("Be careful");
    expect(third.body).toContain("3 different phones");

    // Typed serial with lower case, spaces and a letter O for zero.
    const typed = rows[1]![0]!.toLowerCase().replace(/0/g, "o").replace("-", " ");
    const t = await postForm(`/r/${qr.shortCode}/check`, { t: tok(qr.shortCode, "verify"), serial: typed });
    expect(t.statusCode, t.body).toBe(303);
    expect(t.headers.location).toBe(`/r/${qr.shortCode}/v/${rows[1]![0]!.replace("-", "")}`);
    const bad = await postForm(`/r/${qr.shortCode}/check`, { t: tok(qr.shortCode, "verify"), serial: "123" });
    expect(bad.statusCode).toBe(400);

    const unknown = await phone().get(`/r/${qr.shortCode}/v/ZZZZZZZZZZ`);
    expect(unknown.statusCode).toBe(404);
    expect(unknown.body).toContain("Not recognised");
    expect(unknown.body).toContain("Report a suspected fake");

    // Cancel one serial, then the whole batch.
    expect((await api(u, "PATCH", `/qr/${qr.id}/verify/serials/${rows[2]![0]}`, { voided: true })).json().serial.voided).toBe(true);
    expect((await phone().get(`/r/${qr.shortCode}/v/${rows[2]![0]!.replace("-", "")}`)).statusCode).toBe(410);
    expect((await api(u, "PATCH", `/qr/${qr.id}/verify/batches/${batch.id}`, { voided: true })).json().voided).toBe(true);
    expect((await phone().get(`/r/${qr.shortCode}/v/${rows[3]![0]!.replace("-", "")}`)).body).toContain("Cancelled code");
    await api(u, "PATCH", `/qr/${qr.id}/verify/batches/${batch.id}`, { voided: false });

    const d = (await api(u, "GET", `/qr/${qr.id}/verify/serials/${serial}`)).json();
    expect(d.serial).toMatchObject({ checks: 4, devices: 3 });
    expect(d.checks.map((c: any) => c.result)).toEqual(["warning", "genuine", "genuine", "genuine"]);
    const sum = (await api(u, "GET", `/qr/${qr.id}/verify/summary`)).json();
    expect(sum).toMatchObject({ serials: 5, batches: 1, checked: 1, genuine30d: 3, unknown30d: 1, serialsLimit: 100 });
    expect(sum.flagged30d).toBe(3); // 1 warning + 2 cancelled
    const flagged = (await api(u, "GET", `/qr/${qr.id}/verify/checks?result=flagged`)).json();
    expect(flagged.total).toBe(4);
    const notes = (await api(u, "GET", "/notifications")).json();
    expect(JSON.stringify(notes)).toContain("Possible copied label");

    // Plan limit: Free allows 100 labels in total.
    const over = await api(u, "POST", `/qr/${qr.id}/verify/batches`, { label: "Big", quantity: 96 });
    expect(over.statusCode).toBe(402);
    expect((await api(u, "GET", `/qr/${qr.id}/verify/checks.csv`)).statusCode).toBe(402);

    const pdf = await api(u, "GET", `/qr/${qr.id}/verify/batches/${batch.id}/labels.pdf`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["content-type"]).toContain("application/pdf");
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe("%PDF");

    // Another workspace can't see the batches.
    const other = await registerUser();
    expect((await api(other, "GET", `/qr/${qr.id}/verify/batches`)).statusCode).toBe(404);
  });

  it("scratch PINs: one phone claims the PIN, a second phone with the same PIN is warned; wrong PINs lock", async () => {
    const u = await registerUser({ plan: "starter" });
    const qr = await product(u);
    const batch = (await api(u, "POST", `/qr/${qr.id}/verify/batches`, { label: "Pinned", quantity: 3, withPin: true })).json();
    const noPins = await serialsOf(u, qr.id, batch.id);
    expect(noPins[0]).toHaveLength(4); // serial, link, lot, expires: no PIN column
    const rows = await serialsOf(u, qr.id, batch.id, true);
    const [serialF, , pin] = rows[0]!;
    expect(pin).toMatch(/^\d{6}$/);
    const serial = serialF!.replace("-", "");
    const url = `/r/${qr.shortCode}/v/${serial}`;
    const raw = await system((db) => db.query(`SELECT pin_enc FROM verify_serials WHERE serial=$1`, [serial]));
    expect(raw.rows[0].pin_enc).not.toContain(pin);

    const a = phone();
    const ask = await a.get(url);
    expect(ask.body).toContain("Scratch the silver panel");
    expect(ask.body).not.toContain("Genuine product");
    const wrong = await a.post(url, { t: tok(qr.shortCode, "vpin"), pin: pin === "000000" ? "111111" : "000000" });
    expect(wrong.statusCode).toBe(403);
    const ok = await a.post(url, { t: tok(qr.shortCode, "vpin"), pin: pin! });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain("Genuine product");
    expect(ok.body).toContain("The PIN is now used");
    expect((await a.post(url, { t: tok(qr.shortCode, "vpin"), pin: pin! })).body).toContain("on this phone");
    const b = phone();
    await b.get(url);
    const copy = await b.post(url, { t: tok(qr.shortCode, "vpin"), pin: pin! });
    expect(copy.body).toContain("Be careful");
    expect(copy.body).toContain("PIN was already used");

    // Lockout after 5 wrong PINs in an hour on another serial.
    const url2 = `/r/${qr.shortCode}/v/${rows[1]![0]!.replace("-", "")}`;
    const c = phone();
    let last: any;
    for (let i = 0; i < 6; i++) last = await c.post(url2, { t: tok(qr.shortCode, "vpin"), pin: "99999" + i });
    expect(last.statusCode).toBe(429);
    expect(last.body).toContain("Too many wrong PINs");
    const right = await c.post(url2, { t: tok(qr.shortCode, "vpin"), pin: rows[1]![2]! });
    expect(right.statusCode).toBe(429);

    // Labels with PINs are for owners/admins only; the audit log records the export.
    const audit = await system((db) => db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action='verify.pins_exported' AND target_id=$1`, [batch.id]));
    expect(audit.rows[0].n).toBe(1);
    const pdf = await api(u, "GET", `/qr/${qr.id}/verify/batches/${batch.id}/labels.pdf?pins=1`);
    expect(pdf.statusCode).toBe(200);
    expect((await api(u, "GET", `/qr/${qr.id}/verify/checks.csv`)).statusCode).toBe(200);
  });

  it("buyers report suspected fakes; owners are alerted and track them", async () => {
    const u = await registerUser();
    const qr = await product(u);
    const form = await getPage(`/r/${qr.shortCode}/report?s=7kq2m9xd4p`);
    expect(form.body).toContain("7KQ2M-9XD4P");
    const missing = await postForm(`/r/${qr.shortCode}/report`, { t: tok(qr.shortCode, "vreport"), serial: "", place: "" });
    expect(missing.statusCode).toBe(400);
    expect(missing.body).toContain("Tell us where you bought it");
    const sent = await postForm(`/r/${qr.shortCode}/report`, { t: tok(qr.shortCode, "vreport"), serial: "7KQ2M-9XD4P", place: "Agrovet, Eldoret", comment: "Packet stitching looks different", phone: "0712345678" });
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.body).toContain("Report sent");
    const list = (await api(u, "GET", `/qr/${qr.id}/verify/reports`)).json();
    expect(list.items[0]).toMatchObject({ serial: "7KQ2M9XD4P", place: "Agrovet, Eldoret", phone: "254712345678", status: "new" });
    expect((await api(u, "PATCH", `/qr/${qr.id}/verify/reports/${list.items[0].id}`, { status: "investigating" })).json().status).toBe("investigating");
    expect(JSON.stringify((await api(u, "GET", "/notifications")).json())).toContain("Counterfeit report");
    expect((await getPage(`/r/${qr.shortCode}`)).body).toContain("Type the serial printed");

    await api(u, "PATCH", `/qr/${qr.id}`, { payload: { ...P, allowReports: false } });
    expect((await getPage(`/r/${qr.shortCode}/report`)).statusCode).toBe(404);
  });
});
