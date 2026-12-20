import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { formatSerial, normalizeMpesaPhone, normalizeSerial, type VerifyPayload } from "@qr/shared";
import { BIZ_CSS, deviceHash, deviceId, ensureFormParser, esc, field, formAlert, formFields, formGuards, loadPublicCode, signForm, verifyForm } from "../services/publicKit.js";
import { addReport, checkSerial, readVerify, type CheckOutcome } from "../services/verify.js";
import { recordScan } from "../services/analytics.js";
import { message, page, scanMeta, type Look } from "./public.js";

/** A getter: the shared CSS lives in a module that is still loading when this one is first evaluated. */
const css = { get css() { return `${BIZ_CSS}
.verdict{border-radius:18px;padding:22px 18px;text-align:center;margin-bottom:14px}.verdict .ic{font-size:3rem;line-height:1}.verdict h1{margin:8px 0 4px;color:inherit}
.verdict.ok{background:#dcfce7;color:#14532d}.verdict.warn{background:#fef3c7;color:#78350f}.verdict.bad{background:#fee2e2;color:#7f1d1d}
.facts{width:100%;border-collapse:collapse;margin-top:8px}.facts td{padding:6px 2px;border-bottom:1px solid #eef0f4}.facts td:first-child{color:#6b7280;width:42%}
.serial{font-family:ui-monospace,Menlo,Consolas,monospace;letter-spacing:1px;font-weight:700}`; } };
const DEVICE = "qrv";

function header(p: VerifyPayload) {
  return `<div class="meta">${esc(p.brand || "Product check")}</div><h2 style="margin:4px 0">${esc(p.title)}</h2>${p.description ? `<p class="muted">${esc(p.description)}</p>` : ""}`;
}

function serialForm(code: string, st: { value?: string; error?: string; alert?: string } = {}) {
  return `<form method="post" action="/r/${esc(code)}/check" accept-charset="utf-8" novalidate>${formGuards(signForm("verify", code))}
    <label class="f" for="serial">Serial number on the label</label><input class="in serial${st.error ? " bad" : ""}" id="serial" name="serial" maxlength="20" autocomplete="off" autocapitalize="characters" placeholder="XXXXX-XXXXX" value="${esc(st.value ?? "")}">
    ${st.error ? `<div class="err" role="alert">${esc(st.error)}</div>` : ""}${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}
    <button class="btn" type="submit">Check product</button></form>`;
}

const fmtDate = (d: unknown) => (d ? new Date(d as string).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" }) : "");

function facts(o: { batch: any; serial: any }) {
  const rows: [string, string][] = [["Serial", `<span class="serial">${esc(formatSerial(o.serial.serial))}</span>`]];
  if (o.batch.lot) rows.push(["Batch / lot", esc(o.batch.lot)]);
  if (o.batch.expires_on) rows.push(["Best before", esc(fmtDate(o.batch.expires_on))]);
  if (o.serial.first_checked_at) rows.push(["First checked", esc(fmtDate(o.serial.first_checked_at))]);
  return `<table class="facts">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</table>`;
}

function reportLink(code: string, p: VerifyPayload, serial: string | null) {
  const bits = [];
  if (p.allowReports) bits.push(`<a class="btn sec2" style="display:block;text-align:center;margin-top:12px;text-decoration:none;padding:13px;border-radius:12px" href="/r/${esc(code)}/report${serial ? `?s=${esc(serial)}` : ""}">Report a suspected fake</a>`);
  if (p.buyUrl) bits.push(`<p class="small center">Buy genuine: <a href="${esc(p.buyUrl)}" rel="noopener nofollow">${esc(p.buyUrl.replace(/^https?:\/\//, "").slice(0, 60))}</a></p>`);
  if (p.supportPhone) bits.push(`<p class="small center">Questions? Call <a href="tel:${esc(p.supportPhone.replace(/[^\d+]/g, ""))}">${esc(p.supportPhone)}</a></p>`);
  return bits.join("");
}

function pinForm(code: string, serial: string, st: { alert?: string } = {}) {
  return `<form method="post" action="/r/${esc(code)}/v/${esc(serial)}" accept-charset="utf-8" novalidate>${formGuards(signForm("vpin", code))}
    <p>Scratch the silver panel on the label and enter the PIN underneath.</p>
    <label class="f" for="pin">PIN</label><input class="in serial" id="pin" name="pin" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="6 digits">
    ${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}
    <button class="btn" type="submit">Confirm it's genuine</button></form>`;
}

/** The verdict page for one serial. */
function resultBody(code: string, p: VerifyPayload, serial: string, o: CheckOutcome) {
  const head = header(p);
  switch (o.result) {
    case "unknown":
      return `<section class="card"><div class="verdict bad"><div class="ic">✖</div><h1>Not recognised</h1><p>We couldn't find serial <span class="serial">${esc(formatSerial(serial))}</span>. Check you typed it correctly. If it is right, this product may not be genuine.</p></div>${head}${serialForm(code, { value: formatSerial(serial) })}${reportLink(code, p, serial)}</section>`;
    case "void":
      return `<section class="card"><div class="verdict bad"><div class="ic">⛔</div><h1>Cancelled code</h1><p>${esc(p.brand || "The maker")} cancelled this serial. Don't use this product and report where you bought it.</p></div>${head}${reportLink(code, p, serial)}</section>`;
    case "needs_pin":
      return `<section class="card">${head}${facts(o)}${pinForm(code, serial)}</section>`;
    case "pin_wrong":
      return `<section class="card">${head}${facts(o)}${o.locked ? `<div class="alert" role="alert">Too many wrong PINs for this label. Try again in an hour, or report it if you think it's fake.</div>${reportLink(code, p, serial)}` : pinForm(code, serial, { alert: "That PIN doesn't match this label. Check the digits and try again." })}</section>`;
    case "genuine": {
      const note = {
        first: "This is the first time this label has been checked.",
        repeat_same_phone: "You checked this label before on this phone.",
        few_phones: `This label has been checked ${o.serial.checks} times.`,
        pin_first: "The PIN is now used. If anyone checks it again on another phone, they will see a warning.",
        pin_same_phone: `You confirmed this PIN on ${fmtDate(o.serial.pin_used_at)} on this phone.`,
      }[o.reason as "first"] ?? "";
      return `<section class="card"><div class="verdict ok"><div class="ic">✔</div><h1>Genuine product</h1><p>${esc(note)}</p></div>${head}${facts(o)}${p.supportPhone || p.buyUrl ? reportLink(code, { ...p, allowReports: false }, serial) : ""}</section>`;
    }
    case "warning": {
      const why = o.reason === "pin_reused"
        ? `This label's PIN was already used on ${fmtDate(o.serial.pin_used_at)} on another phone.`
        : `This label has been checked on ${o.serial.devices} different phones since ${fmtDate(o.serial.first_checked_at)}.`;
      return `<section class="card"><div class="verdict warn"><div class="ic">⚠</div><h1>Be careful</h1><p>${esc(why)} If you've just bought this product new and sealed, the label may have been copied.</p></div>${head}${facts(o)}${reportLink(code, p, serial)}</section>`;
    }
  }
}

function reportBody(code: string, p: VerifyPayload, st: { values?: Record<string, string>; errors?: Record<string, string>; alert?: string }) {
  const v = st.values ?? {};
  const e = st.errors ?? {};
  return `<section class="card">${header(p)}<h1>Report a suspected fake</h1><p class="muted">Your report goes straight to ${esc(p.brand || "the maker")}.</p>
  ${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}
  <form method="post" action="/r/${esc(code)}/report" accept-charset="utf-8" novalidate>${formGuards(signForm("vreport", code))}
    <label class="f" for="serial">Serial on the label <span class="hint">(if any)</span></label><input class="in serial" id="serial" name="serial" maxlength="20" autocomplete="off" value="${esc(v.serial ?? "")}">
    <label class="f" for="place">Where did you buy it?</label><input class="in${e.place ? " bad" : ""}" id="place" name="place" maxlength="150" placeholder="Shop name and town" value="${esc(v.place ?? "")}">
    ${e.place ? `<div class="err" role="alert">${esc(e.place)}</div>` : ""}
    <label class="f" for="comment">What looks wrong? <span class="hint">(optional)</span></label><textarea class="in" id="comment" name="comment" maxlength="1000">${esc(v.comment ?? "")}</textarea>
    <label class="f" for="phone">Your phone <span class="hint">(optional, so they can follow up)</span></label><input class="in${e.phone ? " bad" : ""}" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" value="${esc(v.phone ?? "")}">
    ${e.phone ? `<div class="err" role="alert">${esc(e.phone)}</div>` : ""}
    <button class="btn" type="submit">Send report</button></form></section>`;
}

const dead = (reply: FastifyReply, look: Look) => message(reply, 404, "Product check not available", "This product check isn't set up right now.", look);
const countryOf = (req: FastifyRequest) => scanMeta(req).headerCountry?.slice(0, 2).toUpperCase() ?? null;

export async function verifyPage(_req: FastifyRequest, reply: FastifyReply, code: string, qr: any, look: Look) {
  const p = readVerify(qr);
  if (!p) return dead(reply, look);
  return page(reply, 200, `Check ${p.title}`, `<section class="card">${header(p)}<p>Type the serial printed on the product's label to check it's genuine. Or scan the code on the label itself.</p>${serialForm(code)}${p.allowReports ? `<p class="small center"><a href="/r/${esc(code)}/report">Report a suspected fake</a></p>` : ""}</section>`, look, { form: true, ...css });
}

export async function verifyPublicRoutes(app: FastifyInstance) {
  ensureFormParser(app);

  /** Typed serial → its result page. */
  app.post("/r/:code/check", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "verify", "Product check");
    if (!c) return reply;
    const p = readVerify(c.qr);
    if (!p) return dead(reply, c.look);
    const f = formFields(req);
    const value = field(f, "serial", 20);
    const show = (st: Parameters<typeof serialForm>[1], status: number) => page(reply, status, `Check ${p.title}`, `<section class="card">${header(p)}${serialForm(c.code, st)}</section>`, c.look, { form: true, ...css });
    if (field(f, "website")) return show({ value }, 400);
    const t = verifyForm("verify", c.code, field(f, "t"), { minMs: 300 });
    if (t !== "ok") return show({ value, alert: formAlert(t) }, 400);
    const serial = normalizeSerial(value);
    if (!serial) return show({ value, error: "A serial has 10 letters and numbers, like 7KQ2M-9XD4P." }, 400);
    return reply.redirect(`/r/${c.code}/v/${serial}`, 303);
  });

  /** The link inside each label. */
  app.get("/r/:code/v/:serial", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "verify", "Product check");
    if (!c) return reply;
    const p = readVerify(c.qr);
    if (!p) return dead(reply, c.look);
    recordScan(c.qr, scanMeta(req)).catch((e) => req.log.error({ err: e }, "failed to record scan"));
    reply.header("Cache-Control", "no-store").header("X-Robots-Tag", "noindex");
    const raw = String((req.params as any).serial ?? "");
    const serial = normalizeSerial(raw) ?? raw.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 20);
    const device = deviceHash("verify", deviceId(req, reply, c.code, DEVICE));
    const o = await checkSerial(c.qr, p, serial, { device, ip: req.ip, country: countryOf(req) });
    const status = o.result === "unknown" ? 404 : o.result === "void" ? 410 : 200;
    return page(reply, status, p.title, resultBody(c.code, p, serial, o), c.look, { form: true, ...css });
  });

  /** Scratch-off PIN for labels that have one. */
  app.post("/r/:code/v/:serial", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "verify", "Product check");
    if (!c) return reply;
    const p = readVerify(c.qr);
    if (!p) return dead(reply, c.look);
    const serial = normalizeSerial(String((req.params as any).serial ?? ""));
    if (!serial) return reply.redirect(`/r/${c.code}`, 303);
    reply.header("Cache-Control", "no-store");
    const f = formFields(req);
    const device = deviceHash("verify", deviceId(req, reply, c.code, DEVICE));
    const t = field(f, "website") ? "invalid" : verifyForm("vpin", c.code, field(f, "t"), { minMs: 300 });
    if (t !== "ok") {
      const o = await checkSerial(c.qr, p, serial, { device, ip: req.ip, country: countryOf(req) });
      const body = o.result === "needs_pin" ? `<section class="card">${header(p)}${pinForm(c.code, serial, { alert: formAlert(t) })}</section>` : resultBody(c.code, p, serial, o);
      return page(reply, 400, p.title, body, c.look, { form: true, ...css });
    }
    const o = await checkSerial(c.qr, p, serial, { device, ip: req.ip, country: countryOf(req), pin: field(f, "pin", 8) });
    const status = o.result === "pin_wrong" ? (o.locked ? 429 : 403) : o.result === "unknown" ? 404 : 200;
    return page(reply, status, p.title, resultBody(c.code, p, serial, o), c.look, { form: true, ...css });
  });

  app.get("/r/:code/report", async (req, reply) => {
    const c = await loadPublicCode(req, reply, "verify", "Product check");
    if (!c) return reply;
    const p = readVerify(c.qr);
    if (!p || !p.allowReports) return dead(reply, c.look);
    const s = normalizeSerial(String((req.query as any)?.s ?? ""));
    return page(reply, 200, "Report a fake", reportBody(c.code, p, { values: { serial: s ? formatSerial(s) : "" } }), c.look, { form: true, ...css });
  });

  app.post("/r/:code/report", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "verify", "Product check");
    if (!c) return reply;
    const p = readVerify(c.qr);
    if (!p || !p.allowReports) return dead(reply, c.look);
    const f = formFields(req);
    const values = { serial: field(f, "serial", 20).trim(), place: field(f, "place", 150).trim(), comment: field(f, "comment", 1000).trim(), phone: field(f, "phone", 20).trim() };
    const show = (st: Parameters<typeof reportBody>[2], status: number) => page(reply, status, "Report a fake", reportBody(c.code, p, st), c.look, { form: true, ...css });
    if (field(f, "website")) return show({ values }, 400);
    const t = verifyForm("vreport", c.code, field(f, "t"));
    if (t !== "ok") return show({ values, alert: formAlert(t) }, 400);
    const errors: Record<string, string> = {};
    if (!values.place) errors.place = "Tell us where you bought it";
    const phone = values.phone ? normalizeMpesaPhone(values.phone) : null;
    if (values.phone && !phone) errors.phone = "Enter a Kenyan mobile number, e.g. 0712 345 678";
    if (Object.keys(errors).length) return show({ values, errors }, 400);
    const r = await addReport(c.qr, { serial: normalizeSerial(values.serial) ?? (values.serial || null), place: values.place, phone, comment: values.comment, ip: req.ip });
    if (r === "too_many") return show({ values, alert: "You've sent several reports today. Thank you, we have them." }, 429);
    return page(reply, 200, "Thank you", `<section class="card center"><div class="verdict ok"><div class="ic">✔</div><h1>Report sent</h1><p>Thank you. ${esc(p.brand || "The maker")} will look into it.</p></div>${p.supportPhone ? `<p class="small">You can also call <a href="tel:${esc(p.supportPhone.replace(/[^\d+]/g, ""))}">${esc(p.supportPhone)}</a>.</p>` : ""}</section>`, c.look, css);
  });
}
