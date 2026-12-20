import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { estimateWait, queueLabel, QUEUE_STATUS_LABELS, type QueuePayload, type QueueStatus } from "@qr/shared";
import { BIZ_CSS, deviceHash, deviceId, eatTime, ensureFormParser, esc, field, formAlert, formFields, formGuards, loadPublicCode, readDeviceId, signForm, verifyForm } from "../services/publicKit.js";
import { cleanPhone, dayStr, flushSms, guestTicket, guestView, joinQueue, leaveQueue, readQueue, ticketByDevice, today } from "../services/queue.js";
import { smsConfigured } from "../services/sms.js";
import { message, page, type Look } from "./public.js";

const css = {
  get css() { return `${BIZ_CSS}${QCSS}`; },
};
const QCSS = `
.qnum{font-size:3.4rem;font-weight:800;letter-spacing:.02em;color:var(--a);margin:6px 0 2px;font-variant-numeric:tabular-nums}
.qstats{display:flex;gap:10px;margin:14px 0}.qstats div{flex:1;background:#f8fafc;border-radius:12px;padding:10px}.qstats b{display:block;font-size:1.4rem;color:var(--a)}.qstats span{font-size:.8rem;color:#6b7280}
.called{background:#dcfce7;border-radius:14px;padding:14px;margin:12px 0;color:#166534;font-weight:700;font-size:1.15rem}
.serving{list-style:none;padding:0;margin:8px 0 0;display:flex;flex-wrap:wrap;gap:6px;justify-content:center}.serving li{background:#eef2ff;border-radius:99px;padding:4px 12px;font-weight:700;color:var(--c)}
button.link{background:none;border:0;color:#6b7280;text-decoration:underline;margin-top:14px;cursor:pointer;font:inherit}`;
const DEVICE = "qrq";
const dev = (req: FastifyRequest, reply: FastifyReply, code: string) => deviceHash("queue", deviceId(req, reply, code, DEVICE));
const readDev = (req: FastifyRequest) => { const d = readDeviceId(req, DEVICE); return d ? deviceHash("queue", d) : null; };
const tokOf = (v: unknown) => (typeof v === "string" && v.length <= 64 ? v : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unavailable = (reply: FastifyReply, look: Look) => message(reply, 404, "Queue not available", "This queue isn't set up right now.", look);

function joinBody(code: string, p: QueuePayload, st: { name?: string; phone?: string; alert?: string } = {}) {
  const sms = p.smsEnabled && smsConfigured();
  return `<section class="card"><div class="meta">Take a number</div><h1>${esc(p.title)}</h1>
  ${p.description ? `<p>${esc(p.description)}</p>` : ""}
  ${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}
  ${!p.acceptingTickets ? `<p class="muted">This queue isn&#39;t taking new numbers right now. Please ask at the desk.</p>`
    : `<form method="post" action="/r/${esc(code)}/take" accept-charset="utf-8" novalidate>${formGuards(signForm("qjoin", code))}
    ${p.askName ? `<label class="f" for="name">Your name</label><input class="in" id="name" name="name" maxlength="60" autocomplete="given-name" value="${esc(st.name ?? "")}">` : ""}
    ${sms ? `<label class="f" for="phone">Phone number (optional)</label><input class="in" id="phone" name="phone" type="tel" inputmode="tel" maxlength="20" autocomplete="tel" placeholder="07XX XXX XXX" value="${esc(st.phone ?? "")}">
    <p class="small">We&#39;ll text you when it&#39;s nearly your turn, so you can wait anywhere.</p>` : ""}
    <button class="btn" type="submit">Get my number</button></form>`}
  </section>`;
}

async function statusBody(code: string, p: QueuePayload, t: any, token: string) {
  const label = queueLabel(p.prefix, t.number);
  const status = t.status as QueueStatus;
  const active = status === "waiting" || status === "called";
  const v = active ? await guestView(t) : null;
  const wait = v && status === "waiting" ? estimateWait(v.ahead + 1, v.avgGap) : null;
  const old = dayStr(t.day) !== today();
  return `<section class="card center"><div class="meta">${esc(p.title)}</div>
  <div class="small">Your number</div><div class="qnum">${esc(label)}</div>
  ${t.name ? `<p class="muted">${esc(t.name)}</p>` : ""}
  ${status === "called" ? `<div class="called" role="status">It&#39;s your turn! Please go to ${esc(t.counter ?? "the counter")}.</div>`
    : status === "waiting" && !old ? `<div class="qstats"><div><b>${v!.ahead}</b><span>${v!.ahead === 1 ? "person" : "people"} ahead</span></div><div><b>${wait == null ? "–" : `~${wait}`}</b><span>${wait == null ? "minutes (estimating)" : wait === 1 ? "minute" : "minutes"}</span></div></div>
      <p><span class="pill">Waiting since ${eatTime(t.created_at)}</span></p>`
    : `<p><span class="pill ${status === "served" ? "ok" : "warn"}">${old && status === "waiting" ? "Expired" : esc(QUEUE_STATUS_LABELS[status])}</span></p>`}
  ${v && v.serving.length ? `<div class="small">Now serving</div><ul class="serving">${v.serving.map((s: any) => `<li>${esc(queueLabel(p.prefix, s.number))}${s.counter ? ` · ${esc(s.counter)}` : ""}</li>`).join("")}</ul>` : ""}
  ${active && !old ? `<p class="small">This page updates by itself. ${t.phone ? "We&#39;ll also text you." : "Keep it open, or check back."}</p>` : ""}
  ${status === "waiting" && !old ? `<form method="post" action="/r/${esc(code)}/leave-queue" accept-charset="utf-8" novalidate>${formGuards(signForm("qleave", code))}<input type="hidden" name="ticket" value="${esc(t.id)}"><input type="hidden" name="k" value="${esc(token)}"><button class="link" type="submit">Leave the queue</button></form>` : ""}
  ${!active || old ? `<a class="btn" href="/r/${esc(code)}">Take a new number</a>` : ""}
  </section>`;
}

const refreshFor = (t: any) => (t.status === "waiting" || t.status === "called") && dayStr(t.day) === today() ? 15 : undefined;

export async function queuePage(req: FastifyRequest, reply: FastifyReply, code: string, qr: any, look: Look) {
  const p = readQueue(qr);
  if (!p) return unavailable(reply, look);
  const d = readDev(req);
  const t = d ? await ticketByDevice(qr.id, d) : null;
  if (t && (t.status === "waiting" || t.status === "called")) return page(reply, 200, p.title, await statusBody(code, p, t, ""), look, { form: true, refresh: refreshFor(t), ...css });
  return page(reply, 200, p.title, joinBody(code, p), look, { form: true, ...css });
}

export async function queuePublicRoutes(app: FastifyInstance) {
  ensureFormParser(app);

  app.post("/r/:code/take", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "queue", "Queue");
    if (!c) return reply;
    const p = readQueue(c.qr);
    if (!p) return unavailable(reply, c.look);
    reply.header("Cache-Control", "no-store");
    const f = formFields(req);
    const name = field(f, "name", 60).trim();
    const phoneRaw = field(f, "phone", 20).trim();
    const show = (alert: string, status: number) => page(reply, status, p.title, joinBody(c.code, p, { name, phone: phoneRaw, alert }), c.look, { form: true, ...css });
    if (field(f, "website")) return show("Please try again.", 400);
    const v = verifyForm("qjoin", c.code, field(f, "t"), { minMs: 400 });
    if (v !== "ok") return show(formAlert(v), 400);
    if (!p.acceptingTickets) return show("This queue isn't taking new numbers right now.", 409);
    if (p.askName && !name) return show("Enter your name so staff can call you.", 400);
    const sms = p.smsEnabled && smsConfigured();
    const phone = sms && phoneRaw ? cleanPhone(phoneRaw) : null;
    if (sms && phoneRaw && !phone) return show("Enter a Kenyan mobile number like 0712 345 678, or leave it blank.", 400);
    const r = await joinQueue(c.qr, p, { name: p.askName ? name : null, phone, device: dev(req, reply, c.code), ip: req.ip, code: c.code });
    if (!r.ok) return show(r.message, r.status);
    await flushSms(r.sms);
    return reply.redirect(`/r/${c.code}`, 303);
  });

  app.post("/r/:code/leave-queue", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "queue", "Queue");
    if (!c) return reply;
    const p = readQueue(c.qr);
    if (!p) return unavailable(reply, c.look);
    reply.header("Cache-Control", "no-store");
    const f = formFields(req);
    const ticketId = field(f, "ticket", 40);
    const k = tokOf(field(f, "k", 64));
    if (field(f, "website") || verifyForm("qleave", c.code, field(f, "t"), { minMs: 200 }) !== "ok" || !UUID.test(ticketId)) return reply.redirect(`/r/${c.code}`, 303);
    const d = readDev(req);
    const mine = k ? await guestTicket(c.qr.id, ticketId, k) : d ? await ticketByDevice(c.qr.id, d) : null;
    if (mine && mine.id === ticketId) await leaveQueue(c.qr.id, ticketId);
    return reply.redirect(k ? `/r/${c.code}/q/${ticketId}?k=${encodeURIComponent(k)}` : `/r/${c.code}`, 303);
  });

  /** The link in the SMS: follows one ticket from any browser. */
  app.get("/r/:code/q/:ticketId", async (req, reply) => {
    const c = await loadPublicCode(req, reply, "queue", "Queue");
    if (!c) return reply;
    const p = readQueue(c.qr);
    if (!p) return unavailable(reply, c.look);
    const { ticketId } = req.params as { ticketId: string };
    const k = tokOf((req.query as any)?.k);
    const t = UUID.test(ticketId) && k ? await guestTicket(c.qr.id, ticketId, k) : null;
    if (!t) return message(reply, 404, "Ticket not found", "This queue ticket link isn't valid. Scan the queue code to take a number.", c.look);
    return page(reply, 200, p.title, await statusBody(c.code, p, t, k), c.look, { form: true, refresh: refreshFor(t), ...css });
  });
}
