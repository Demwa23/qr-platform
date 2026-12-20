import { describe, it, expect } from "vitest";
import { api, registerUser, type TestUser } from "./helpers.js";
import { system } from "../src/db.js";
import { signForm } from "../src/services/publicKit.js";
import { kioskLink, kioskValid } from "../src/services/attendance.js";
import { cookiesOf, getPage, postForm } from "./daraja-stub.js";

const P = { title: "Westlands branch", workdayStart: "00:00", graceMinutes: 0 };

async function workplace(u: TestUser, extra: object = {}) {
  const r = await api(u, "POST", "/qr", { name: "Attendance", type: "attendance", kind: "dynamic", payload: { ...P, ...extra } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
}
const tok = (code: string, p: string) => signForm(p, code, Date.now() - 5000);
function phone() {
  let cookie = "";
  const keep = (r: any) => { const c = cookiesOf(r); if (c) cookie = c; return r; };
  return {
    get: async (url: string) => keep(await getPage(url, { cookie })),
    post: async (url: string, f: Record<string, string>) => keep(await postForm(url, f, { cookie })),
  };
}
const backdate = (mins: number) => system((db) => db.query(`UPDATE attendance_events SET at = at - ($1 || ' minutes')::interval, created_at = created_at - ($1 || ' minutes')::interval`, [String(mins)]));

describe("staff attendance", () => {
  it("links a phone with staff number + PIN, clocks in (late) and out, and builds the timesheet", async () => {
    const u = await registerUser();
    const qr = await workplace(u);
    const add = await api(u, "POST", `/qr/${qr.id}/attendance/staff`, { name: "Amina Njeri", staffNo: "w-001", pin: "4826" });
    expect(add.statusCode, add.body).toBe(201);
    expect(add.json()).toMatchObject({ pin: "4826", staff: { staffNo: "W-001", phoneLinked: false } });
    const gen = (await api(u, "POST", `/qr/${qr.id}/attendance/staff`, { name: "Brian Otieno", staffNo: "W-002" })).json();
    expect(gen.pin).toMatch(/^\d{4}$/);
    expect((await api(u, "POST", `/qr/${qr.id}/attendance/staff`, { name: "Dup", staffNo: "w-002" })).statusCode).toBe(409);
    expect((await api(u, "POST", `/qr/${qr.id}/attendance/staff`, { name: "Weak", staffNo: "W-009", pin: "1111" })).statusCode).toBe(400);
    const staffId = add.json().staff.id;

    const a = phone();
    const url = `/r/${qr.shortCode}`;
    const first = (await a.get(url)).body;
    expect(first).toContain("Link this phone");
    expect(first).toContain(".pill{");
    expect(first).not.toContain("}undefined");
    const wrong = await a.post(`${url}/link`, { t: tok(qr.shortCode, "alink"), staffNo: "W-001", pin: "0000" });
    expect(wrong.statusCode).toBe(403);
    const nobody = await a.post(`${url}/link`, { t: tok(qr.shortCode, "alink"), staffNo: "NOPE", pin: "4826" });
    expect(nobody.statusCode).toBe(403);
    expect(nobody.body).toContain("Staff number or PIN isn&#39;t right");
    const linked = await a.post(`${url}/link`, { t: tok(qr.shortCode, "alink"), staffNo: "w-001", pin: "4826" });
    expect(linked.statusCode, linked.body).toBe(303);
    const home = await a.get(url);
    expect(home.body).toContain("Amina Njeri");
    expect(home.body).toContain("Not clocked in today");

    const cin = await a.post(`${url}/clock`, { t: tok(qr.shortCode, "aclock") });
    expect(cin.statusCode, cin.body).toBe(200);
    expect(cin.body).toMatch(/Clocked in at \d\d:\d\d \(late\)/);
    expect((await a.post(`${url}/clock`, { t: tok(qr.shortCode, "aclock") })).body).toContain("Already clocked in");
    await backdate(90);
    const cout = await a.post(`${url}/clock`, { t: tok(qr.shortCode, "aclock") });
    expect(cout.body).toContain("Clocked out at");
    expect(cout.body).toMatch(/Today: 1h 30m/);

    // Another phone can't take over Amina's account until a manager resets it.
    const b = phone();
    await b.get(url);
    expect((await b.post(`${url}/link`, { t: tok(qr.shortCode, "alink"), staffNo: "W-001", pin: "4826" })).statusCode).toBe(409);
    const reset = await api(u, "PATCH", `/qr/${qr.id}/attendance/staff/${staffId}`, { unlinkPhone: true });
    expect(reset.json().staff.phoneLinked).toBe(false);
    expect((await b.post(`${url}/link`, { t: tok(qr.shortCode, "alink"), staffNo: "W-001", pin: "4826" })).statusCode).toBe(303);
    expect((await a.get(url)).body).toContain("Link this phone");

    const today = (await api(u, "GET", `/qr/${qr.id}/attendance/today`)).json();
    expect(today).toMatchObject({ present: 1, late: 1, absent: 1 });
    expect(today.staff.find((s: any) => s.id === staffId)).toMatchObject({ status: "out", late: true, minutes: 90 });
    const ts = (await api(u, "GET", `/qr/${qr.id}/attendance/timesheet`)).json();
    expect(ts.items).toHaveLength(1);
    expect(ts.items[0]).toMatchObject({ name: "Amina Njeri", minutes: 90, late: true, missingOut: false });

    // Manager correction needs a note and is shown with the manager's name.
    expect((await api(u, "POST", `/qr/${qr.id}/attendance/events`, { staffId, kind: "in", at: new Date().toISOString(), note: "" })).statusCode).toBe(400);
    const man = await api(u, "POST", `/qr/${qr.id}/attendance/events`, { staffId, kind: "in", at: new Date(Date.now() - 60_000).toISOString(), note: "Phone was off" });
    expect(man.statusCode, man.body).toBe(201);
    const ev = (await api(u, "GET", `/qr/${qr.id}/attendance/events`)).json();
    const m = ev.items.find((e: any) => e.via === "manager");
    expect(m).toMatchObject({ kind: "in", note: "Phone was off" });
    expect(m.byName).toBeTruthy();
    expect((await api(u, "GET", `/qr/${qr.id}/attendance/timesheet.csv`)).statusCode).toBe(402);

    // Free plan: 5 active staff.
    for (let i = 3; i <= 5; i++) expect((await api(u, "POST", `/qr/${qr.id}/attendance/staff`, { name: `S${i}`, staffNo: `W-00${i}` })).statusCode).toBe(201);
    expect((await api(u, "POST", `/qr/${qr.id}/attendance/staff`, { name: "S6", staffNo: "W-006" })).statusCode).toBe(402);

    const other = await registerUser();
    expect((await api(other, "GET", `/qr/${qr.id}/attendance/staff`)).statusCode).toBe(404);
  });

  it("entrance-screen mode only accepts the rotating code; PIN every time is enforced", async () => {
    const u = await registerUser({ plan: "starter" });
    const qr = await workplace(u, { requireKiosk: true, pinEveryTime: true, workdayStart: "23:59", graceMinutes: 240 });
    await api(u, "POST", `/qr/${qr.id}/attendance/staff`, { name: "Carol", staffNo: "C1", pin: "5309" });
    const a = phone();
    const url = `/r/${qr.shortCode}`;
    await a.get(url);
    expect((await a.post(`${url}/link`, { t: tok(qr.shortCode, "alink"), staffNo: "C1", pin: "5309" })).statusCode).toBe(303);
    expect((await a.get(url)).body).toContain("Scan the code on the screen at the entrance");
    expect((await a.post(`${url}/clock`, { t: tok(qr.shortCode, "aclock"), pin: "5309" })).statusCode).toBe(403);

    const kiosk = (await api(u, "GET", `/qr/${qr.id}/attendance/kiosk`)).json();
    expect(kiosk.refreshSeconds).toBeGreaterThan(0);
    const k = new URL(kiosk.url).searchParams.get("k")!;
    const page = await a.get(`${url}?k=${encodeURIComponent(k)}`);
    expect(page.body).toContain("Clock in");
    expect(page.body).toContain('name="pin"');
    expect((await a.post(`${url}/clock`, { t: tok(qr.shortCode, "aclock"), k, pin: "9999" })).statusCode).toBe(403);
    const ok = await a.post(`${url}/clock`, { t: tok(qr.shortCode, "aclock"), k, pin: "5309" });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.body).toContain("Clocked in at");
    expect(ok.body).not.toContain("(late)");
    expect((await api(u, "GET", `/qr/${qr.id}/attendance/timesheet.csv`)).body).toContain("Carol");

    // Tokens: current and recent windows pass; older, future or forged ones fail.
    const now = Date.now();
    const t0 = new URL(kioskLink({ id: qr.id, short_code: qr.shortCode }, now).url).searchParams.get("k")!;
    expect(kioskValid(qr.id, t0, now)).toBe(true);
    expect(kioskValid(qr.id, t0, now + 90_000)).toBe(true);
    expect(kioskValid(qr.id, t0, now + 150_000)).toBe(false);
    expect(kioskValid(qr.id, t0, now - 60_000)).toBe(false);
    expect(kioskValid("00000000-0000-0000-0000-000000000000", t0, now)).toBe(false);
  });
});
