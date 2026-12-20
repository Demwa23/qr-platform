import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { cardNumber, normalizeMpesaPhone, type LoyaltyPayload } from "@qr/shared";
import { system } from "../db.js";
import { BIZ_CSS, ensureFormParser, esc, field, formAlert, formFields, formGuards, loadPublicCode, signForm, verifyForm } from "../services/publicKit.js";
import { applyLoyalty, cardByToken, joinLoyalty, readLoyalty } from "../services/loyalty.js";
import { checkStaffPin, pinMessage } from "../services/staffPin.js";
import { config } from "../config.js";
import { message, page, type Look } from "./public.js";

/** A getter: the shared CSS lives in a module that is still loading when this one is first evaluated. */
const css = { get css() { return BIZ_CSS; } };
const COOKIE = "qrl";
const cookieOpts = (code: string) => ({ path: `/r/${code}`, httpOnly: true, sameSite: "lax" as const, secure: config.SHORT_URL_BASE.startsWith("https:"), maxAge: 3 * 365 * 86400 });

function joinBody(code: string, p: LoyaltyPayload, st: { values?: Record<string, string>; errors?: Record<string, string>; alert?: string; exists?: boolean }) {
  const v = st.values ?? {};
  const e = st.errors ?? {};
  return `<section class="card"><h1>${esc(p.title)}</h1><p><b>Collect ${p.stampsRequired} stamps, get ${esc(p.reward)}.</b></p>${p.description ? `<p>${esc(p.description)}</p>` : ""}
  ${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}
  <form method="post" action="/r/${esc(code)}/join" accept-charset="utf-8" novalidate>${formGuards(signForm("loyalty", code))}
    <label class="f" for="name">Your name <span class="hint">(optional)</span></label><input class="in" id="name" name="name" maxlength="60" autocomplete="name" value="${esc(v.name ?? "")}">
    <label class="f" for="phone">Phone number</label><input class="in${e.phone ? " bad" : ""}" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0712 345 678" value="${esc(v.phone ?? "")}">
    ${e.phone ? `<div class="err" role="alert">${esc(e.phone)}</div>` : ""}<p class="hint">Your number identifies your card. We don't send messages.</p>
    ${st.exists ? `<label class="f" for="pin">Staff PIN (staff only)</label><input class="in" id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8">` : ""}
    <button class="btn" type="submit">${st.exists ? "Restore my card" : "Get my card"}</button></form>
  ${p.terms ? `<p class="small">${esc(p.terms)}</p>` : ""}</section>`;
}

function cardBody(code: string, p: LoyaltyPayload, c: any, st: { alert?: string; ok?: string } = {}) {
  const ready = c.stamps >= p.stampsRequired;
  const shown = Math.min(c.stamps, p.stampsRequired);
  return `<section class="card center"><div class="meta">${esc(p.title)} · Card ${cardNumber(c.number)}</div>
    <h1>${ready ? "🎉 Reward ready!" : `${shown} of ${p.stampsRequired} stamps`}</h1>
    <div class="stamps" aria-label="${shown} of ${p.stampsRequired} stamps">${Array.from({ length: p.stampsRequired }, (_, i) => `<span class="stamp${i < shown ? " on" : ""}">${i < shown ? "★" : i + 1}</span>`).join("")}</div>
    <p>${ready ? `Show this screen at the counter to get <b>${esc(p.reward)}</b>.` : `${p.stampsRequired - c.stamps} more for <b>${esc(p.reward)}</b>.`}</p>
    ${c.name ? `<p class="muted">${esc(c.name)}</p>` : ""}${c.rewards_redeemed ? `<p class="small">Rewards collected: ${c.rewards_redeemed}</p>` : ""}
    ${st.ok ? `<div class="rcpt" role="status">${esc(st.ok)}</div>` : ""}${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}</section>
  <section class="card"><h2>For staff</h2>
    <form method="post" action="/r/${esc(code)}/stamp" accept-charset="utf-8" novalidate>${formGuards(signForm("stamp", code))}
      <label class="f" for="pin">Staff PIN</label><input class="in" id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8">
      ${p.maxStampsPerDay > 1 ? `<label class="f" for="count">Stamps</label><select class="in" id="count" name="count">${Array.from({ length: p.maxStampsPerDay }, (_, i) => `<option>${i + 1}</option>`).join("")}</select>` : ""}
      <button class="btn" type="submit" name="action" value="stamp">Add stamp</button>
      ${ready ? `<button class="btn sec2" type="submit" name="action" value="redeem">Give reward and start again</button>` : ""}
    </form></section>`;
}

async function cardFor(req: FastifyRequest, qrId: string) {
  return cardByToken(qrId, req.cookies?.[COOKIE] ?? null);
}

export async function loyaltyPage(req: FastifyRequest, reply: FastifyReply, code: string, qr: any, look: Look) {
  const p = readLoyalty(qr);
  if (!p) return message(reply, 404, "Card not available", "This loyalty card can't be shown right now.", look);
  const card = await cardFor(req, qr.id);
  if (card) return page(reply, 200, p.title, cardBody(code, p, card), look, { form: true, ...css });
  if (!p.acceptingMembers) return message(reply, 200, p.title, "This loyalty programme isn't taking new members right now.", look);
  return page(reply, 200, p.title, joinBody(code, p, {}), look, { form: true, ...css });
}

export async function loyaltyPublicRoutes(app: FastifyInstance) {
  ensureFormParser(app);

  app.post("/r/:code/join", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "loyalty", "Loyalty card");
    if (!c) return reply;
    const p = readLoyalty(c.qr);
    if (!p) return message(reply, 404, "Card not available", "This loyalty card can't be shown right now.", c.look);
    const f = formFields(req);
    const values = { name: field(f, "name", 60).trim(), phone: field(f, "phone", 20).trim() };
    const show = (st: Parameters<typeof joinBody>[2], status: number) => page(reply, status, p.title, joinBody(c.code, p, st), c.look, { form: true, ...css });
    if (field(f, "website")) return show({ values }, 400);
    const t = verifyForm("loyalty", c.code, field(f, "t"));
    if (t !== "ok") return show({ values, alert: formAlert(t) }, 400);
    const phone = normalizeMpesaPhone(values.phone);
    if (!phone) return show({ values, errors: { phone: "Enter a Kenyan mobile number, e.g. 0712 345 678" } }, 400);
    const pin = field(f, "pin", 8);
    let restore = false;
    if (pin) {
      const ok = await checkStaffPin(c.qr.id, pin, req.ip);
      if (ok !== "ok") return show({ values, exists: true, alert: pinMessage(ok) }, 403);
      restore = true;
    } else if (!p.acceptingMembers) return message(reply, 409, p.title, "This loyalty programme isn't taking new members right now.", c.look);
    const r = await joinLoyalty(c.qr, values.name, phone, restore);
    if (!r.ok) return show({ values, exists: r.exists, alert: r.message }, r.status);
    reply.setCookie(COOKIE, r.token, cookieOpts(c.code));
    return reply.header("Cache-Control", "no-store").redirect(`/r/${c.code}`, 303);
  });

  /** Staff add a stamp or give the reward on the customer's phone, with the staff PIN. */
  app.post("/r/:code/stamp", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "loyalty", "Loyalty card");
    if (!c) return reply;
    const p = readLoyalty(c.qr);
    const card = await cardFor(req, c.qr.id);
    if (!p || !card) return reply.redirect(`/r/${c.code}`, 303);
    const f = formFields(req);
    const show = (st: { alert?: string; ok?: string }, status: number, cd = card) => page(reply, status, p.title, cardBody(c.code, p, cd, st), c.look, { form: true, ...css });
    if (field(f, "website")) return show({}, 400);
    const t = verifyForm("stamp", c.code, field(f, "t"), { minMs: 500 });
    if (t !== "ok") return show({ alert: formAlert(t) }, 400);
    const pin = await checkStaffPin(c.qr.id, field(f, "pin", 8), req.ip);
    if (pin !== "ok") return show({ alert: pinMessage(pin) }, pin === "locked" ? 429 : 403);
    const redeem = field(f, "action") === "redeem";
    const count = Math.max(1, Math.min(10, Number(field(f, "count", 2)) || 1));
    const r = await system((db) => applyLoyalty(db, c.qr, card.id, redeem ? { kind: "redeem" } : { kind: "stamp", count }, { via: "pin", ip: req.ip }));
    if (!r.ok) return show({ alert: r.message }, r.status);
    return show({ ok: redeem ? `Reward given: ${p.reward}. The card starts again.` : "Stamp added. Thank you!" }, 200, r.card);
  });
}
