import crypto from "node:crypto";
import {
  attendancePayload, workedMinutes,
  type AttendanceEvent, type AttendancePayload, type AttendanceStaff, type AttendanceStaffInput, type AttendanceToday, type ClockKind, type TimesheetRow,
} from "@qr/shared";
import { many, one, system, type Db } from "../db.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { DUMMY_HASH, hashPassword, verifyPassword } from "../security.js";
import { config } from "../config.js";
import { allPages, toCsv } from "./csv.js";
import { assertCount } from "./toolkit.js";
import { eatDayStart, ipHash } from "./publicKit.js";
import { shortUrl } from "./qr.js";

export function readAttendance(qr: { payload: unknown }): AttendancePayload | null {
  const r = attendancePayload.safeParse(qr.payload);
  return r.success ? r.data : null;
}

const EAT = 3 * 3600_000;
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
/** YYYY-MM-DD of an instant in East Africa Time. */
export const eatDate = (d: Date | string) => new Date(new Date(d).getTime() + EAT).toISOString().slice(0, 10);
/** The instant a given EAT date starts. */
const eatDateStart = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - EAT);

function isLate(p: AttendancePayload, at: Date): boolean {
  const local = new Date(at.getTime() + EAT);
  const mins = local.getUTCHours() * 60 + local.getUTCMinutes();
  const [h, m] = p.workdayStart.split(":").map(Number);
  return mins > h! * 60 + m! + p.graceMinutes;
}

function mapStaff(r: any): AttendanceStaff {
  return { id: r.id, name: r.name, staffNo: r.staff_no, phone: r.phone, role: r.role, active: r.active, phoneLinked: !!r.device_hash, createdAt: iso(r.created_at)! };
}

const WEAK = (pin: string) => /^(\d)\1+$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin);
function newPin(): string {
  for (;;) { const p = String(crypto.randomInt(0, 10_000)).padStart(4, "0"); if (!WEAK(p)) return p; }
}

export async function listStaff(db: Db, qrId: string): Promise<AttendanceStaff[]> {
  return (await many(db, `SELECT * FROM attendance_staff WHERE qr_id=$1 ORDER BY active DESC, name`, [qrId])).map(mapStaff);
}

/** Add a person; returns their PIN once (it's stored hashed). */
export async function createStaff(db: Db, qr: any, input: AttendanceStaffInput & { phone: string; role: string }): Promise<{ staff: AttendanceStaff; pin: string }> {
  const used = (await one(db, `SELECT count(*)::int AS n FROM attendance_staff WHERE org_id=$1 AND active`, [qr.org_id]))!.n;
  await assertCount(db, qr.org_id, "attendanceStaff", used, 1, "Staff on attendance");
  const pin = input.pin ?? newPin();
  if (WEAK(pin)) throw badRequest("Choose a PIN that is harder to guess than repeated or consecutive digits");
  const dupe = await one(db, `SELECT 1 FROM attendance_staff WHERE qr_id=$1 AND lower(staff_no)=lower($2)`, [qr.id, input.staffNo]);
  if (dupe) throw conflict(`Staff number ${input.staffNo} is already used here`);
  const r = (await one(db, `INSERT INTO attendance_staff (org_id, qr_id, name, staff_no, phone, role, pin_hash) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [qr.org_id, qr.id, input.name, input.staffNo.toUpperCase(), input.phone || null, input.role || null, await hashPassword(pin)]))!;
  return { staff: mapStaff(r), pin };
}

export async function updateStaff(db: Db, qr: any, staffId: string, b: { name?: string; staffNo?: string; phone?: string; role?: string; active?: boolean; newPin?: boolean; unlinkPhone?: boolean }): Promise<{ staff: AttendanceStaff; pin?: string }> {
  const cur = await one(db, `SELECT * FROM attendance_staff WHERE id=$1 AND qr_id=$2`, [staffId, qr.id]);
  if (!cur) throw notFound("Staff member");
  if (b.active === true && !cur.active) {
    const used = (await one(db, `SELECT count(*)::int AS n FROM attendance_staff WHERE org_id=$1 AND active`, [qr.org_id]))!.n;
    await assertCount(db, qr.org_id, "attendanceStaff", used, 1, "Staff on attendance");
  }
  if (b.staffNo && b.staffNo.toUpperCase() !== cur.staff_no) {
    const dupe = await one(db, `SELECT 1 FROM attendance_staff WHERE qr_id=$1 AND lower(staff_no)=lower($2) AND id<>$3`, [qr.id, b.staffNo, staffId]);
    if (dupe) throw conflict(`Staff number ${b.staffNo} is already used here`);
  }
  const pin = b.newPin ? newPin() : undefined;
  const r = (await one(db,
    `UPDATE attendance_staff SET name=coalesce($3,name), staff_no=coalesce($4,staff_no), phone=CASE WHEN $5::text IS NULL THEN phone ELSE nullif($5,'') END,
       role=CASE WHEN $6::text IS NULL THEN role ELSE nullif($6,'') END, active=coalesce($7,active), pin_hash=coalesce($8,pin_hash),
       device_hash=CASE WHEN $9 OR $7 = false THEN NULL ELSE device_hash END
     WHERE id=$1 AND qr_id=$2 RETURNING *`,
    [staffId, qr.id, b.name ?? null, b.staffNo?.toUpperCase() ?? null, b.phone ?? null, b.role ?? null, b.active ?? null, pin ? await hashPassword(pin) : null, !!b.unlinkPhone]))!;
  return { staff: mapStaff(r), pin };
}

// ------------------------------------------------------------------ kiosk

const KIOSK_WINDOW = 30_000;
const kioskKey = () => crypto.createHmac("sha256", config.JWT_SECRET).update("attendance-kiosk-v1").digest();
const kioskSig = (qrId: string, w: number) => crypto.createHmac("sha256", kioskKey()).update(`${qrId}|${w}`).digest("base64url").slice(0, 16);

/** The rotating link shown on the entrance screen (changes every 30 seconds). */
export function kioskLink(qr: { id: string; short_code: string }, now = Date.now()) {
  const w = Math.floor(now / KIOSK_WINDOW);
  return { url: `${shortUrl(qr.short_code)}?k=${w}.${kioskSig(qr.id, w)}`, refreshSeconds: Math.ceil(((w + 1) * KIOSK_WINDOW - now) / 1000) };
}

/** A kiosk token is good for about 2 minutes: long enough to scan and tap, too short to share a photo. */
export function kioskValid(qrId: string, token: string | undefined, now = Date.now()): boolean {
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{16})$/.exec(token ?? "");
  if (!m) return false;
  const w = Number(m[1]);
  const cur = Math.floor(now / KIOSK_WINDOW);
  if (w > cur || cur - w > 3) return false;
  const want = Buffer.from(kioskSig(qrId, w));
  const got = Buffer.from(m[2]!);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// ------------------------------------------------------------------ staff phone

export async function staffByDevice(qrId: string, device: string) {
  return system((db) => one(db, `SELECT * FROM attendance_staff WHERE qr_id=$1 AND device_hash=$2 AND active`, [qrId, device]));
}

export const STAFF_PIN_FAILS = 5;
async function pinOk(db: Db, staff: any, pin: string, ip: string): Promise<"ok" | "wrong" | "locked"> {
  const fails = (await one(db, `SELECT count(*)::int AS n FROM attendance_events WHERE staff_id=$1 AND kind='pin_fail' AND created_at > now() - interval '15 minutes'`, [staff.id]))!.n;
  if (fails >= STAFF_PIN_FAILS) return "locked";
  if (/^\d{4,6}$/.test(pin) && (await verifyPassword(pin, staff.pin_hash))) return "ok";
  await db.query(`INSERT INTO attendance_events (org_id, qr_id, staff_id, kind, via, ip_hash) VALUES ($1,$2,$3,'pin_fail','qr',$4)`, [staff.org_id, staff.qr_id, staff.id, ipHash("attendance", ip)]);
  return fails + 1 >= STAFF_PIN_FAILS ? "locked" : "wrong";
}
export const pinProblem = (r: "wrong" | "locked") => (r === "locked" ? "Too many wrong PINs. Try again in 15 minutes or ask your manager." : "Staff number or PIN isn't right.");

/** Link this phone to a staff member (staff number + PIN). A person already linked to another phone needs a manager reset. */
export async function linkPhone(qr: any, staffNo: string, pin: string, device: string, ip: string): Promise<{ ok: true; staff: any } | { ok: false; status: number; message: string }> {
  return system(async (db) => {
    const s = await one(db, `SELECT * FROM attendance_staff WHERE qr_id=$1 AND lower(staff_no)=lower($2) AND active FOR UPDATE`, [qr.id, staffNo]);
    if (!s) {
      // Same answer as a wrong PIN, so staff numbers can't be discovered.
      await verifyPassword(pin || "0000", DUMMY_HASH).catch(() => false);
      return { ok: false, status: 403, message: pinProblem("wrong") };
    }
    const r = await pinOk(db, s, pin, ip);
    if (r !== "ok") return { ok: false, status: r === "locked" ? 429 : 403, message: pinProblem(r) };
    if (s.device_hash && s.device_hash !== device) return { ok: false, status: 409, message: "Your account is already linked to another phone. Ask your manager to reset it, then link this phone." };
    await db.query(`UPDATE attendance_staff SET device_hash=NULL WHERE qr_id=$1 AND device_hash=$2 AND id<>$3`, [qr.id, device, s.id]);
    const staff = await one(db, `UPDATE attendance_staff SET device_hash=$2 WHERE id=$1 RETURNING *`, [s.id, device]);
    return { ok: true, staff };
  });
}

export async function dayEvents(db: Db, staffId: string, now = new Date()) {
  return many(db, `SELECT * FROM attendance_events WHERE staff_id=$1 AND kind IN ('in','out') AND at >= $2 ORDER BY at`, [staffId, eatDayStart(now)]);
}

export type ClockOutcome = { ok: true; kind: ClockKind; at: Date; late: boolean; repeated: boolean; events: any[] } | { ok: false; status: number; message: string };

/** Clock in (or out, if already in). A second tap within a minute is treated as the same tap. */
export async function clock(qr: any, p: AttendancePayload, staffId: string, o: { via: "qr" | "kiosk"; ip: string; pin?: string }): Promise<ClockOutcome> {
  return system(async (db) => {
    const s = await one(db, `SELECT * FROM attendance_staff WHERE id=$1 AND qr_id=$2 AND active FOR UPDATE`, [staffId, qr.id]);
    if (!s) return { ok: false, status: 404, message: "You're no longer on this workplace's staff list." };
    if (o.pin !== undefined) {
      const r = await pinOk(db, s, o.pin, o.ip);
      if (r !== "ok") return { ok: false, status: r === "locked" ? 429 : 403, message: r === "locked" ? pinProblem(r) : "That PIN isn't right." };
    }
    const events = await dayEvents(db, s.id);
    const last = events.at(-1);
    if (last && Date.now() - new Date(last.at).getTime() < 60_000) return { ok: true, kind: last.kind, at: new Date(last.at), late: last.late, repeated: true, events };
    const kind: ClockKind = last?.kind === "in" ? "out" : "in";
    const at = new Date();
    const late = kind === "in" && !events.some((e) => e.kind === "in") && isLate(p, at);
    await db.query(`INSERT INTO attendance_events (org_id, qr_id, staff_id, kind, at, via, late, ip_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [qr.org_id, qr.id, s.id, kind, at, o.via, late, ipHash("attendance", o.ip)]);
    return { ok: true, kind, at, late, repeated: false, events: [...events, { kind, at, late }] };
  });
}

// ------------------------------------------------------------------ manager views

export async function attendanceToday(db: Db, qr: any): Promise<AttendanceToday> {
  const start = eatDayStart();
  const staff = await many(db, `SELECT * FROM attendance_staff WHERE qr_id=$1 AND active ORDER BY name`, [qr.id]);
  const ev = await many(db, `SELECT * FROM attendance_events WHERE qr_id=$1 AND kind IN ('in','out') AND at >= $2 ORDER BY at`, [qr.id, start]);
  const now = new Date();
  const rows = staff.map((s) => {
    const mine = ev.filter((e) => e.staff_id === s.id);
    const ins = mine.filter((e) => e.kind === "in");
    const outs = mine.filter((e) => e.kind === "out");
    const w = workedMinutes(mine, now);
    return {
      id: s.id, name: s.name, staffNo: s.staff_no,
      status: (mine.length === 0 ? "absent" : mine.at(-1)!.kind === "in" ? "in" : "out") as "in" | "out" | "absent",
      firstIn: iso(ins[0]?.at), lastOut: iso(outs.at(-1)?.at), late: !!ins[0]?.late, minutes: w.minutes,
    };
  });
  return { date: eatDate(now), staff: rows, present: rows.filter((r) => r.status !== "absent").length, late: rows.filter((r) => r.late).length, absent: rows.filter((r) => r.status === "absent").length };
}

export async function timesheet(db: Db, qrId: string, from: string, to: string, staffId?: string): Promise<TimesheetRow[]> {
  if (to < from) throw badRequest("The end date is before the start date");
  if ((Date.parse(to) - Date.parse(from)) / 86400_000 > 92) throw badRequest("Choose at most 3 months at a time");
  const vals: unknown[] = [qrId, eatDateStart(from), new Date(eatDateStart(to).getTime() + 86400_000)];
  if (staffId) vals.push(staffId);
  const ev = await many(db,
    `SELECT e.*, s.name, s.staff_no FROM attendance_events e JOIN attendance_staff s ON s.id=e.staff_id
      WHERE e.qr_id=$1 AND e.kind IN ('in','out') AND e.at >= $2 AND e.at < $3${staffId ? " AND e.staff_id=$4" : ""} ORDER BY s.name, e.at`, vals);
  const groups = new Map<string, any[]>();
  for (const e of ev) {
    const k = `${e.staff_id}|${eatDate(e.at)}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(e);
  }
  const today = eatDate(new Date());
  const out: TimesheetRow[] = [];
  for (const [k, list] of groups) {
    const [sid, date] = k.split("|") as [string, string];
    const ins = list.filter((e) => e.kind === "in");
    const outs = list.filter((e) => e.kind === "out");
    const w = workedMinutes(list, date === today ? new Date() : undefined);
    out.push({ staffId: sid, name: list[0].name, staffNo: list[0].staff_no, date, firstIn: iso(ins[0]?.at), lastOut: iso(outs.at(-1)?.at), minutes: w.minutes, late: !!ins[0]?.late, missingOut: w.open && date !== today });
  }
  return out.sort((a, b) => (a.date === b.date ? a.name.localeCompare(b.name) : b.date.localeCompare(a.date)));
}

const hhmmEat = (d: string | null) => (d ? new Date(new Date(d).getTime() + EAT).toISOString().slice(11, 16) : "");
export async function timesheetCsv(db: Db, qrId: string, from: string, to: string) {
  const rows = await timesheet(db, qrId, from, to);
  return toCsv(["Date", "Staff no", "Name", "First in (EAT)", "Last out (EAT)", "Hours", "Late", "Missing clock-out"],
    rows.map((r) => [r.date, r.staffNo, r.name, hhmmEat(r.firstIn), hhmmEat(r.lastOut), (r.minutes / 60).toFixed(2), r.late ? "yes" : "no", r.missingOut ? "yes" : "no"]));
}

export async function listEvents(db: Db, qrId: string, q: { staffId?: string; from?: string; to?: string; page?: number; pageSize?: number }) {
  const where = ["e.qr_id=$1", "e.kind IN ('in','out')"];
  const vals: unknown[] = [qrId];
  if (q.staffId) { vals.push(q.staffId); where.push(`e.staff_id=$${vals.length}`); }
  if (q.from) { vals.push(eatDateStart(q.from)); where.push(`e.at >= $${vals.length}`); }
  if (q.to) { vals.push(new Date(eatDateStart(q.to).getTime() + 86400_000)); where.push(`e.at < $${vals.length}`); }
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM attendance_events e WHERE ${where.join(" AND ")}`, vals))!.n;
  const rows = await many(db,
    `SELECT e.*, s.name AS staff_name, u.name AS by_name FROM attendance_events e JOIN attendance_staff s ON s.id=e.staff_id LEFT JOIN users u ON u.id=e.by_user_id
      WHERE ${where.join(" AND ")} ORDER BY e.at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  const items: AttendanceEvent[] = rows.map((r) => ({ id: r.id, staffId: r.staff_id, staffName: r.staff_name, kind: r.kind, at: iso(r.at)!, via: r.via, late: r.late, note: r.note, byName: r.by_name }));
  return { items, total, page, pageSize };
}

/** A manager's correction (forgotten clock-out, phone left at home). Always carries a note and the manager's name. */
export async function addManualEvent(db: Db, qr: any, b: { staffId: string; kind: ClockKind; at: string; note: string }, userId: string) {
  const s = await one(db, `SELECT id FROM attendance_staff WHERE id=$1 AND qr_id=$2`, [b.staffId, qr.id]);
  if (!s) throw notFound("Staff member");
  const at = new Date(b.at);
  if (Number.isNaN(at.getTime())) throw badRequest("Enter a valid time");
  if (at.getTime() > Date.now() + 5 * 60_000) throw badRequest("The time can't be in the future");
  const p = readAttendance(qr);
  let late = false;
  if (b.kind === "in" && p) {
    const earlier = await one(db, `SELECT 1 FROM attendance_events WHERE staff_id=$1 AND kind='in' AND at >= $2 AND at < $3`, [b.staffId, eatDayStart(at), at]);
    late = !earlier && isLate(p, at);
  }
  const r = (await one(db, `INSERT INTO attendance_events (org_id, qr_id, staff_id, kind, at, via, late, note, by_user_id) VALUES ($1,$2,$3,$4,$5,'manager',$6,$7,$8) RETURNING id`,
    [qr.org_id, qr.id, b.staffId, b.kind, at, late, b.note, userId]))!;
  return r.id as string;
}

export async function allEventsCsv(db: Db, qrId: string, from: string, to: string) {
  const all = await allPages((page) => listEvents(db, qrId, { from, to, page, pageSize: 200 }));
  return toCsv(["Time", "Name", "Clock", "How", "Late", "Note", "Recorded by"], all.map((e) => [e.at, e.staffName, e.kind, e.via, e.late ? "yes" : "no", e.note, e.byName]));
}
