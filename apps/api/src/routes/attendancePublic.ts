import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { fmtMinutes, workedMinutes, type AttendancePayload } from "@qr/shared";
import { system } from "../db.js";
import { BIZ_CSS, deviceHash, deviceId, eatTime, ensureFormParser, esc, field, formAlert, formFields, formGuards, loadPublicCode, signForm, verifyForm } from "../services/publicKit.js";
import { clock, dayEvents, kioskValid, linkPhone, readAttendance, staffByDevice } from "../services/attendance.js";
import { message, page, type Look } from "./public.js";

/** A getter: the shared CSS lives in a module that is still loading when this one is first evaluated. */
const css = { get css() { return `${BIZ_CSS}\n.times{list-style:none;padding:0;margin:10px 0 0}.times li{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #eef0f4}.times li:last-child{border-bottom:0}`; } };
const DEVICE = "qra";
const kOf = (v: unknown) => (typeof v === "string" && v.length <= 40 ? v : "");
const dev = (req: FastifyRequest, reply: FastifyReply, code: string) => deviceHash("attendance", deviceId(req, reply, code, DEVICE));

function linkBody(code: string, p: AttendancePayload, k: string, st: { staffNo?: string; alert?: string } = {}) {
  return `<section class="card"><div class="meta">Staff attendance</div><h1>${esc(p.title)}</h1>
  <p>Link this phone to your name once. After that, scan this code to clock in and out.</p>
  ${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}
  <form method="post" action="/r/${esc(code)}/link" accept-charset="utf-8" novalidate>${formGuards(signForm("alink", code))}<input type="hidden" name="k" value="${esc(k)}">
    <label class="f" for="staffNo">Staff number</label><input class="in" id="staffNo" name="staffNo" maxlength="20" autocomplete="off" autocapitalize="characters" value="${esc(st.staffNo ?? "")}">
    <label class="f" for="pin">Your PIN</label><input class="in" id="pin" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off">
    <button class="btn" type="submit">Link this phone</button></form>
  <p class="small">Your manager gives you your staff number and PIN.</p></section>`;
}

function statusBody(code: string, p: AttendancePayload, staff: any, events: any[], k: string, kioskOk: boolean, st: { ok?: string; alert?: string } = {}) {
  const inNow = events.at(-1)?.kind === "in";
  const w = workedMinutes(events, new Date());
  const canClock = !p.requireKiosk || kioskOk;
  return `<section class="card center"><div class="meta">${esc(p.title)}</div><h1>${esc(staff.name)}</h1>
    <p><span class="pill ${inNow ? "ok" : ""}">${inNow ? `Clocked in since ${eatTime(events.at(-1).at)}` : events.length ? "Clocked out" : "Not clocked in today"}</span></p>
    ${st.ok ? `<div class="rcpt" role="status">${esc(st.ok)}</div>` : ""}${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}
    ${!p.acceptingClockIns ? `<p class="muted">Clocking in is paused for this workplace.</p>`
      : canClock ? `<form method="post" action="/r/${esc(code)}/clock" accept-charset="utf-8" novalidate>${formGuards(signForm("aclock", code))}<input type="hidden" name="k" value="${esc(k)}">
        ${p.pinEveryTime ? `<label class="f" for="pin">Your PIN</label><input class="in" id="pin" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off">` : ""}
        <button class="btn" type="submit">${inNow ? "Clock out" : "Clock in"}</button></form>`
      : `<div class="alert" role="alert">Scan the code on the screen at the entrance to clock ${inNow ? "out" : "in"}.</div>`}
    ${events.length ? `<ul class="times">${events.map((e) => `<li><span>${e.kind === "in" ? "In" : "Out"}${e.late ? " (late)" : ""}</span><b>${eatTime(e.at)}</b></li>`).join("")}</ul><p class="small">Today: ${fmtMinutes(w.minutes)}</p>` : ""}
    </section>`;
}

export async function attendancePage(req: FastifyRequest, reply: FastifyReply, code: string, qr: any, look: Look) {
  const p = readAttendance(qr);
  if (!p) return message(reply, 404, "Attendance not available", "This attendance code isn't set up right now.", look);
  const k = kOf((req.query as any)?.k);
  const staff = await staffByDevice(qr.id, dev(req, reply, code));
  if (!staff) return page(reply, 200, p.title, linkBody(code, p, k), look, { form: true, ...css });
  const events = await system((db) => dayEvents(db, staff.id));
  return page(reply, 200, p.title, statusBody(code, p, staff, events, k, kioskValid(qr.id, k)), look, { form: true, ...css });
}

export async function attendancePublicRoutes(app: FastifyInstance) {
  ensureFormParser(app);

  app.post("/r/:code/link", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "attendance", "Attendance code");
    if (!c) return reply;
    const p = readAttendance(c.qr);
    if (!p) return message(reply, 404, "Attendance not available", "This attendance code isn't set up right now.", c.look);
    reply.header("Cache-Control", "no-store");
    const f = formFields(req);
    const k = kOf(field(f, "k", 40));
    const staffNo = field(f, "staffNo", 20).trim();
    const show = (alert: string, status: number) => page(reply, status, p.title, linkBody(c.code, p, k, { staffNo, alert }), c.look, { form: true, ...css });
    if (field(f, "website")) return show("Please try again.", 400);
    const t = verifyForm("alink", c.code, field(f, "t"), { minMs: 500 });
    if (t !== "ok") return show(formAlert(t), 400);
    if (!staffNo) return show("Enter your staff number.", 400);
    const r = await linkPhone(c.qr, staffNo, field(f, "pin", 6), dev(req, reply, c.code), req.ip);
    if (!r.ok) return show(r.message, r.status);
    return reply.redirect(`/r/${c.code}${k ? `?k=${encodeURIComponent(k)}` : ""}`, 303);
  });

  app.post("/r/:code/clock", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "attendance", "Attendance code");
    if (!c) return reply;
    const p = readAttendance(c.qr);
    if (!p) return message(reply, 404, "Attendance not available", "This attendance code isn't set up right now.", c.look);
    reply.header("Cache-Control", "no-store");
    const staff = await staffByDevice(c.qr.id, dev(req, reply, c.code));
    if (!staff) return reply.redirect(`/r/${c.code}`, 303);
    const f = formFields(req);
    const k = kOf(field(f, "k", 40));
    const kioskOk = kioskValid(c.qr.id, k);
    const show = async (st: { ok?: string; alert?: string }, status: number) =>
      page(reply, status, p.title, statusBody(c.code, p, staff, await system((db) => dayEvents(db, staff.id)), k, kioskOk, st), c.look, { form: true, ...css });
    if (field(f, "website")) return show({}, 400);
    const t = verifyForm("aclock", c.code, field(f, "t"), { minMs: 300 });
    if (t !== "ok") return show({ alert: formAlert(t) }, 400);
    if (!p.acceptingClockIns) return show({ alert: "Clocking in is paused for this workplace." }, 409);
    if (p.requireKiosk && !kioskOk) return show({ alert: "This code has expired. Scan the code on the entrance screen again." }, 403);
    const r = await clock(c.qr, p, staff.id, { via: p.requireKiosk ? "kiosk" : "qr", ip: req.ip, pin: p.pinEveryTime ? field(f, "pin", 6) : undefined });
    if (!r.ok) return show({ alert: r.message }, r.status);
    const when = eatTime(r.at);
    const ok = r.repeated ? `Already clocked ${r.kind} at ${when}.` : r.kind === "in" ? `Clocked in at ${when}${r.late ? " (late)" : ""}. Have a good day!` : `Clocked out at ${when}. See you next time!`;
    return show({ ok }, 200);
  });
}
