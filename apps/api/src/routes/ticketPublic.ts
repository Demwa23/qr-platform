import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { DEFAULT_STYLE, formatKes, normalizeMpesaPhone, priceTickets, renderQrSvg, TICKET_CODE_RE, ticketRef, type TicketPayload } from "@qr/shared";
import { parse } from "../lib/validate.js";
import { system } from "../db.js";
import { BIZ_CSS, ensureFormParser, esc, field, formAlert, formFields, formGuards, loadPublicCode, signForm, tokenMatches, verifyForm } from "../services/publicKit.js";
import { checkIn, guestOrder, holdForPayment, linkTicketPayment, placeTicketOrder, publicTicket, readTickets, taken, ticketUrl } from "../services/tickets.js";
import { loadPayAccount, refreshShopPayment, startStkPush } from "../services/shopPayments.js";
import { checkStaffPin, pinMessage } from "../services/staffPin.js";
import { message, page, type Look } from "./public.js";

/** A getter: the shared CSS lives in a module that is still loading when this one is first evaluated. */
const css = { get css() { return `${BIZ_CSS}\n.tk{display:flex;justify-content:space-between;gap:8px;align-items:center}.ev{color:#4b5563;margin:2px 0}.ok2{color:#166534;font-weight:700}.bad2{color:#991b1b;font-weight:700}`; } };

/** Event times are entered as local (EAT) times without an offset. */
export const eventDate = (v: string) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : v.length === 16 ? `${v}:00+03:00` : `${v}+03:00`);
export function fmtEventTime(p: TicketPayload) {
  const opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Nairobi" };
  const s = eventDate(p.startsAt);
  let out = s.toLocaleString("en-KE", opts);
  if (p.endsAt) out += ` – ${eventDate(p.endsAt).toLocaleString("en-KE", eventDate(p.endsAt).toDateString() === s.toDateString() ? { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Nairobi" } : opts)}`;
  return out;
}
const eventOver = (p: TicketPayload) => eventDate(p.endsAt || p.startsAt).getTime() + (p.endsAt ? 0 : 12 * 3600_000) < Date.now();

const qrImg = (url: string, label: string) => {
  const { svg } = renderQrSvg(url, DEFAULT_STYLE, { size: 300 });
  return `<img class="qrimg" alt="${esc(label)}" src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}">`;
};

function head(p: TicketPayload) {
  return `<div class="meta">Tickets</div><h1>${esc(p.title)}</h1><p class="ev">📅 ${esc(fmtEventTime(p))}</p>${p.venue ? `<p class="ev">📍 ${esc(p.venue)}</p>` : ""}`;
}

type FormState = { values?: Record<string, string>; qty?: Record<string, string>; errors?: Record<string, string>; alert?: string };

function buyBody(code: string, p: TicketPayload, left: Map<string, number>, st: FormState = {}) {
  const v = st.values ?? {};
  const e = st.errors ?? {};
  const closed = !p.acceptingOrders || eventOver(p);
  const rows = p.ticketTypes.map((t) => {
    const l = Math.max(0, left.get(t.id) ?? t.quantity);
    const off = !t.onSale || l === 0 || closed;
    const max = Math.min(t.maxPerOrder, l);
    return `<div class="item${off ? " sold" : ""}"><div class="grow"><div class="nm">${esc(t.name)}</div>${t.description ? `<div class="ds">${esc(t.description)}</div>` : ""}
      <div class="ds">${!t.onSale ? "Not on sale" : l === 0 ? "Sold out" : l <= 20 ? `${l} left` : ""}</div></div>
      <div class="pr">${t.price ? formatKes(t.price) : "Free"}</div>
      ${off ? "" : `<select class="qty" name="q_${esc(t.id)}" aria-label="${esc(t.name)} tickets">${Array.from({ length: max + 1 }, (_, i) => `<option${String(i) === (st.qty?.[t.id] ?? "0") ? " selected" : ""}>${i}</option>`).join("")}</select>`}</div>`;
  }).join("");
  return `<section class="card">${head(p)}${p.description ? `<p style="white-space:pre-line">${esc(p.description)}</p>` : ""}</section>
  <section class="card">${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}
  ${closed ? `<p class="muted">${eventOver(p) ? "This event has ended." : "Ticket sales are closed."}</p>${rows}` : `
  <form method="post" action="/r/${esc(code)}/tickets" accept-charset="utf-8" novalidate>${formGuards(signForm("tickets", code))}
    ${rows}
    <label class="f" for="name">Your name</label><input class="in${e.name ? " bad" : ""}" id="name" name="name" maxlength="80" autocomplete="name" value="${esc(v.name ?? "")}">
    ${e.name ? `<div class="err" role="alert">${esc(e.name)}</div>` : ""}
    <label class="f" for="phone">M-Pesa / phone number</label><input class="in${e.phone ? " bad" : ""}" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0712 345 678" value="${esc(v.phone ?? "")}">
    ${e.phone ? `<div class="err" role="alert">${esc(e.phone)}</div>` : ""}
    ${p.askEmail ? `<label class="f" for="email">Email <span class="hint">(optional)</span></label><input class="in${e.email ? " bad" : ""}" id="email" name="email" type="email" autocomplete="email" maxlength="200" value="${esc(v.email ?? "")}">${e.email ? `<div class="err" role="alert">${esc(e.email)}</div>` : ""}` : ""}
    <p class="hint">Paid tickets: we send an M-Pesa prompt to this number. Keep the next page open; your tickets appear there.</p>
    <button class="btn" type="submit">Get tickets</button></form>`}
  ${p.terms ? `<p class="small">${esc(p.terms)}</p>` : ""}</section>`;
}

async function seatsLeft(qr: any, p: TicketPayload) {
  const used = await system((db) => taken(db, qr.id));
  return new Map(p.ticketTypes.map((t) => [t.id, t.quantity - (used.get(t.id) ?? 0)]));
}

export async function ticketPage(_req: FastifyRequest, reply: FastifyReply, code: string, qr: any, look: Look) {
  const p = readTickets(qr);
  if (!p) return message(reply, 404, "Event not available", "This event can't be shown right now.", look);
  return page(reply, 200, p.title, buyBody(code, p, await seatsLeft(qr, p)), look, { form: true, ...css });
}

const orderUrl = (code: string, id: string, key: string, extra = "") => `/r/${code}/t/${id}?k=${encodeURIComponent(key)}${extra}`;

async function paymentReady(qr: any, p: TicketPayload) {
  if (!p.accountId) return false;
  const acct = await loadPayAccount(qr.org_id, p.accountId);
  return !!acct?.is_active;
}

function orderBody(code: string, p: TicketPayload, shortCode: string, o: any, tickets: any[], key: string, st: { alert?: string; phone?: string } = {}) {
  const lines = (o.lines as any[]).map((l) => `<tr><td>${l.qty} × ${esc(l.name)}</td><td>${l.price ? formatKes(l.price * l.qty) : "Free"}</td></tr>`).join("");
  const summary = `<table class="lines">${lines}<tr class="tot"><td>Total</td><td>${o.total ? formatKes(o.total) : "Free"}</td></tr></table>`;
  if (o.status === "paid" || o.status === "free") {
    return `<section class="card center">${head(p)}<p class="ok2">✔ ${o.status === "paid" ? `Paid${o.receipt ? ` · M-Pesa ${esc(o.receipt)}` : ""}` : "Confirmed"}</p><p class="small">Order #${o.number} · ${esc(o.name)}. Screenshot or bookmark this page: each ticket's code gets one person in.</p></section>
    ${tickets.map((t) => `<section class="card ticket"><div class="tt">${esc(t.type_name)} · ${ticketRef(t.number)}</div>${qrImg(ticketUrl(shortCode, t.code), `Ticket ${ticketRef(t.number)}`)}
      <div class="small">${esc(t.holder_name)} · <span style="font-family:monospace">${esc(t.code)}</span>${t.status === "void" ? ` · <span class="bad2">Cancelled</span>` : t.checked_in_at ? " · Checked in" : ""}</div>
      <p class="small"><a href="/r/${esc(code)}/k/${esc(t.code)}">Open this ticket on its own</a></p></section>`).join("")}`;
  }
  if (o.status === "pending") {
    return `<section class="card center">${head(p)}<div class="spin" role="status" aria-label="Waiting for payment"></div><p>Check your phone and enter your M-Pesa PIN to pay <b>${formatKes(o.total)}</b>.</p><p class="small">Your tickets will appear here. This page updates by itself.</p>${summary}</section>`;
  }
  const retry = o.status === "failed" || o.status === "expired";
  return `<section class="card">${head(p)}<p class="bad2">${o.status === "cancelled" ? "This order was cancelled." : o.status === "expired" ? "The payment time ran out." : "The payment didn't go through."}</p>${summary}
    ${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}
    ${retry && p.acceptingOrders && !eventOver(p) ? `<form method="post" action="/r/${esc(code)}/t/${esc(o.id)}/pay" accept-charset="utf-8" novalidate>${formGuards(signForm("ticketpay", code))}<input type="hidden" name="k" value="${esc(key)}">
      <label class="f" for="phone">M-Pesa number</label><input class="in" id="phone" name="phone" type="tel" inputmode="tel" value="${esc(st.phone ?? `0${String(o.phone).slice(3)}`)}">
      <button class="btn" type="submit">Try paying again</button></form>` : ""}</section>`;
}

function ticketBody(code: string, p: TicketPayload, shortCode: string, t: any, st: { ok?: string; alert?: string } = {}) {
  const state = t.status === "void" ? `<p class="bad2">Cancelled ticket</p>` : t.checked_in_at ? `<p class="pill warn">Checked in ${new Date(t.checked_in_at).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Nairobi" })}</p>` : `<p class="pill ok">Valid</p>`;
  return `<section class="card center">${head(p)}<div class="ticket"><div class="tt">${esc(t.type_name)} · ${ticketRef(t.number)}</div>${qrImg(ticketUrl(shortCode, t.code), `Ticket ${ticketRef(t.number)}`)}<div>${esc(t.holder_name)}</div><div class="small" style="font-family:monospace">${esc(t.code)}</div>${state}</div>
    ${st.ok ? `<div class="rcpt" role="status">${esc(st.ok)}</div>` : ""}${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}</section>
    ${t.status === "valid" && !t.checked_in_at ? `<section class="card"><h2>For gate staff</h2>
    <form method="post" action="/r/${esc(code)}/k/${esc(t.code)}/checkin" accept-charset="utf-8" novalidate>${formGuards(signForm("checkin", code))}
      <label class="f" for="pin">Gate PIN</label><input class="in" id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8">
      <button class="btn" type="submit">Admit</button></form></section>` : ""}`;
}

export async function ticketPublicRoutes(app: FastifyInstance) {
  ensureFormParser(app);

  app.post("/r/:code/tickets", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "ticket", "Event");
    if (!c) return reply;
    const p = readTickets(c.qr);
    if (!p) return message(reply, 404, "Event not available", "This event can't be shown right now.", c.look);
    const f = formFields(req);
    const qty: Record<string, string> = {};
    for (const k of Object.keys(f)) if (k.startsWith("q_") && k.length < 24) qty[k.slice(2)] = field(f, k, 3);
    const values = { name: field(f, "name", 80).trim(), phone: field(f, "phone", 20).trim(), email: field(f, "email", 200).trim() };
    const show = async (st: FormState, status: number) => page(reply, status, p.title, buyBody(c.code, p, await seatsLeft(c.qr, p), { qty, values, ...st }), c.look, { form: true, ...css });
    if (field(f, "website")) return show({}, 400);
    const t = verifyForm("tickets", c.code, field(f, "t"));
    if (t !== "ok") return show({ alert: formAlert(t) }, 400);
    if (!p.acceptingOrders || eventOver(p)) return show({ alert: "Ticket sales are closed." }, 409);
    const priced = priceTickets(p, Object.fromEntries(Object.entries(qty).map(([k, v]) => [k, Number(v || 0)])));
    const errors: Record<string, string> = {};
    if (!values.name) errors.name = "Enter the name for the tickets";
    const phone = normalizeMpesaPhone(values.phone);
    if (!phone) errors.phone = priced.total > 0 ? "Enter your M-Pesa number, e.g. 0712 345 678" : "Enter your phone number, e.g. 0712 345 678";
    if (values.email && !z.email().safeParse(values.email).success) errors.email = "Enter a valid email or leave it empty";
    if (priced.errors.length || Object.keys(errors).length) return show({ errors, alert: priced.errors[0] ?? "Some details need attention." }, 400);
    if (priced.total > 0 && !(await paymentReady(c.qr, p))) return show({ alert: "Ticket payments are paused right now. Please try again later or contact the organiser." }, 503);
    const placed = await placeTicketOrder(c.qr, p, { lines: priced.lines, total: priced.total, count: priced.count, name: values.name, phone: phone!, email: values.email || null }, req.ip);
    if (!placed.ok) return show({ alert: placed.message }, placed.status);
    let extra = "";
    if (!placed.free) {
      const r = await startStkPush(c.qr, { accountId: p.accountId!, title: p.title, amount: priced.total, phone: phone!, reference: `Tickets ${placed.number}`, purpose: "tickets", purposeId: placed.orderId }, req.ip);
      if (r.ok) await linkTicketPayment(placed.orderId, r.paymentId);
      else { await system((db) => db.query(`UPDATE ticket_orders SET status='failed', hold_until=NULL WHERE id=$1 AND status='pending'`, [placed.orderId])); extra = "&e=pay"; }
    }
    return reply.header("Cache-Control", "no-store").redirect(orderUrl(c.code, placed.orderId, placed.viewToken, extra), 303);
  });

  async function loadOrder(req: FastifyRequest, reply: FastifyReply, key: string) {
    const { orderId } = parse(z.object({ code: z.string(), orderId: z.uuid() }), req.params);
    const c = await loadPublicCode(req, reply, "ticket", "Event");
    if (!c) return null;
    const p = readTickets(c.qr);
    const g = p ? await guestOrder(orderId, c.qr.id) : null;
    if (!p || !g || !tokenMatches(key, g.o.view_token_hash)) { message(reply, 404, "Order not found", "This ticket link isn't valid. Contact the organiser if you paid.", c.look); return null; }
    return { ...c, p, ...g };
  }

  app.get("/r/:code/t/:orderId", { config: { rateLimit: { max: 90, timeWindow: "1 minute" } } }, async (req, reply) => {
    const key = String((req.query as any)?.k ?? "");
    let g = await loadOrder(req, reply, key);
    if (!g) return reply;
    if (g.o.status === "pending" && g.o.payment_id) {
      await refreshShopPayment(g.o.payment_id);
      g = (await loadOrder(req, reply, key))!;
    }
    reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
    const alert = (req.query as any)?.e === "pay" && g.o.status !== "paid" ? "M-Pesa couldn't send the payment prompt. Check the number and try again." : undefined;
    const pending = g.o.status === "pending";
    if (pending) reply.header("Refresh", "4");
    return page(reply, 200, g.p.title, (pending ? `<meta http-equiv="refresh" content="4">` : "") + orderBody(g.code, g.p, g.qr.short_code, g.o, g.tickets, key, { alert }), g.look, { form: true, ...css });
  });

  app.post("/r/:code/t/:orderId/pay", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const f = formFields(req);
    const key = field(f, "k", 80);
    const g = await loadOrder(req, reply, key);
    if (!g) return reply;
    const phone = field(f, "phone", 20);
    const show = (alert: string, status: number) => page(reply, status, g.p.title, orderBody(g.code, g.p, g.qr.short_code, g.o, g.tickets, key, { alert, phone }), g.look, { form: true, ...css });
    if (field(f, "website")) return show("Please try again.", 400);
    const t = verifyForm("ticketpay", g.code, field(f, "t"), { minMs: 800 });
    if (t !== "ok") return show(formAlert(t), 400);
    if (!["failed", "expired"].includes(g.o.status)) return reply.redirect(orderUrl(g.code, g.o.id, key), 303);
    const ph = normalizeMpesaPhone(phone);
    if (!ph) return show("Enter your M-Pesa number, e.g. 0712 345 678", 400);
    if (!g.p.acceptingOrders || eventOver(g.p) || !(await paymentReady(g.qr, g.p))) return show("Ticket payments are paused right now.", 503);
    const held = await holdForPayment(g.qr, g.p, g.o.id);
    if (held) return show(held, 409);
    const r = await startStkPush(g.qr, { accountId: g.p.accountId!, title: g.p.title, amount: g.o.total, phone: ph, reference: `Tickets ${g.o.number}`, purpose: "tickets", purposeId: g.o.id }, req.ip);
    if (!r.ok) {
      await system((db) => db.query(`UPDATE ticket_orders SET status='failed', hold_until=NULL WHERE id=$1 AND status='pending'`, [g.o.id]));
      g.o.status = "failed";
      return show(r.message, r.status);
    }
    await linkTicketPayment(g.o.id, r.paymentId);
    return reply.header("Cache-Control", "no-store").redirect(orderUrl(g.code, g.o.id, key), 303);
  });

  async function loadTicket(req: FastifyRequest, reply: FastifyReply) {
    const c = await loadPublicCode(req, reply, "ticket", "Event");
    if (!c) return null;
    const p = readTickets(c.qr);
    const code = String((req.params as any).ticket ?? "").toUpperCase();
    const t = p && TICKET_CODE_RE.test(code) ? await publicTicket(c.qr.id, code) : null;
    if (!p || !t) { message(reply, 404, "Ticket not found", "This isn't a valid ticket for this event.", c.look); return null; }
    return { ...c, p, t };
  }

  /** A single ticket (what the gate scans). Staff without the app admit it here with the gate PIN. */
  app.get("/r/:code/k/:ticket", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const g = await loadTicket(req, reply);
    if (!g) return reply;
    reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer").header("X-Robots-Tag", "noindex");
    return page(reply, 200, g.p.title, ticketBody(g.code, g.p, g.qr.short_code, g.t), g.look, { form: true, ...css });
  });

  app.post("/r/:code/k/:ticket/checkin", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const g = await loadTicket(req, reply);
    if (!g) return reply;
    reply.header("Cache-Control", "no-store");
    const f = formFields(req);
    const show = (st: { ok?: string; alert?: string }, status: number, t = g.t) => page(reply, status, g.p.title, ticketBody(g.code, g.p, g.qr.short_code, t, st), g.look, { form: true, ...css });
    if (field(f, "website")) return show({}, 400);
    const tk = verifyForm("checkin", g.code, field(f, "t"), { minMs: 300 });
    if (tk !== "ok") return show({ alert: formAlert(tk) }, 400);
    const pin = await checkStaffPin(g.qr.id, field(f, "pin", 8), req.ip);
    if (pin !== "ok") return show({ alert: pinMessage(pin) }, pin === "locked" ? 429 : 403);
    const r = await system((db) => checkIn(db, g.qr.id, g.t.code, { via: "pin" }));
    const fresh = (await publicTicket(g.qr.id, g.t.code)) ?? g.t;
    return r.ok ? show({ ok: `✔ ${r.message}` }, 200, fresh) : show({ alert: r.message }, 409, fresh);
  });
}
