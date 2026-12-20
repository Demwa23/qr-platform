import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ASSET_STATUS_LABELS, ASSET_STATUSES, ITEM_TAG_RE, MOVEMENT_LABELS, movementInput, type InventoryPayload } from "@qr/shared";
import { many, system } from "../db.js";
import { AppError } from "../errors.js";
import { config } from "../config.js";
import { BIZ_CSS, eat, ensureFormParser, esc, field, formAlert, formFields, formGuards, loadPublicCode, signForm, verifyForm } from "../services/publicKit.js";
import { applyMovement, itemByTag, readInventory } from "../services/inventory.js";
import { checkStaffPin, pinMessage, STAFF_SESSION_HOURS, staffSessionToken, staffSessionValid } from "../services/staffPin.js";
import { message, page, type Look } from "./public.js";

/** A getter: the shared CSS lives in a module that is still loading when this one is first evaluated. */
const css = { get css() { return `${BIZ_CSS}\n.acts form{border-top:1px solid #eef0f4;padding-top:12px;margin-top:12px}.acts .row2 .btn{margin-top:0}.log{list-style:none;padding:0;margin:0}.log li{padding:6px 0;border-bottom:1px solid #eef0f4;font-size:.85rem}.log li:last-child{border:0}`; } };
const SESSION = "qrst";
const sessionOpts = (code: string) => ({ path: `/r/${code}`, httpOnly: true, sameSite: "lax" as const, secure: config.SHORT_URL_BASE.startsWith("https:"), maxAge: STAFF_SESSION_HOURS * 3600 });

function tagForm(code: string, st: { value?: string; alert?: string } = {}) {
  return `<form method="post" action="/r/${esc(code)}/find" accept-charset="utf-8" novalidate>${formGuards(signForm("invfind", code))}
    <label class="f" for="tag">Label code</label><input class="in" id="tag" name="tag" maxlength="12" autocomplete="off" autocapitalize="characters" placeholder="8 letters and numbers" value="${esc(st.value ?? "")}">
    ${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}<button class="btn" type="submit">Open item</button></form>`;
}

export async function inventoryPage(_req: FastifyRequest, reply: FastifyReply, code: string, qr: any, look: Look) {
  const p = readInventory(qr);
  if (!p) return message(reply, 404, "Not available", "This register isn't set up right now.", look);
  return page(reply, 200, p.title, `<section class="card"><div class="meta">Stock and assets</div><h1>${esc(p.title)}</h1>${p.description ? `<p>${esc(p.description)}</p>` : ""}
    <p>Scan the QR label on an item, or type the code printed under it.</p>${tagForm(code)}${p.contactLine ? `<p class="small">${esc(p.contactLine)}</p>` : ""}</section>`, look, { form: true, ...css });
}

const detailRows = (it: any) => {
  const rows: [string, string][] = [];
  if (it.kind === "stock") rows.push(["In stock", `<b>${it.quantity.toLocaleString("en-KE")} ${esc(it.unit)}</b>${it.reorder_level > 0 && it.quantity <= it.reorder_level ? ` <span class="pill warn">Low</span>` : ""}`]);
  else rows.push(["Status", esc(ASSET_STATUS_LABELS[it.status as keyof typeof ASSET_STATUS_LABELS] ?? "")]);
  if (it.location) rows.push(["Location", esc(it.location)]);
  if (it.assigned_to) rows.push(["Assigned to", esc(it.assigned_to)]);
  if (it.sku) rows.push(["SKU", esc(it.sku)]);
  if (it.serial_no) rows.push(["Serial no.", esc(it.serial_no)]);
  return `<table>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</table>`;
};

function publicBody(code: string, p: InventoryPayload, it: any, st: { alert?: string } = {}) {
  return `<section class="card"><div class="meta">Property of ${esc(p.title)}</div><h1>${esc(it.name)}</h1>
    ${p.publicDetails ? detailRows(it) : ""}${p.contactLine ? `<p>${esc(p.contactLine)}</p>` : ""}</section>
    <section class="card"><h2>Staff</h2>${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}
    <form method="post" action="/r/${esc(code)}/i/${esc(it.tag)}/unlock" accept-charset="utf-8" novalidate>${formGuards(signForm("invpin", code))}
      <label class="f" for="pin">Staff PIN</label><input class="in" id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8">
      <button class="btn" type="submit">Update this item</button></form><p class="small">You stay signed in on this phone for ${STAFF_SESSION_HOURS} hours.</p></section>`;
}

function staffBody(code: string, p: InventoryPayload, it: any, log: any[], st: { ok?: string; alert?: string } = {}) {
  const tok = signForm("invact", code);
  const form = (kind: string, inner: string, label: string) =>
    `<form method="post" action="/r/${esc(code)}/i/${esc(it.tag)}/act" accept-charset="utf-8" novalidate>${formGuards(tok)}<input type="hidden" name="kind" value="${kind}">${inner}<button class="btn${kind === "note" ? " sec2" : ""}" type="submit">${label}</button></form>`;
  const qty = (id: string, label: string) => `<label class="f" for="${id}">${label}</label><input class="in" id="${id}" name="qty" type="number" inputmode="numeric" min="0" step="1">`;
  const note = (id: string) => `<label class="f" for="${id}">Note <span class="hint">(optional)</span></label><input class="in" id="${id}" name="note" maxlength="300">`;
  const loc = p.locations.length
    ? `<select class="in" id="location" name="location">${p.locations.map((l) => `<option${l === it.location ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`
    : `<input class="in" id="location" name="location" maxlength="60" value="${esc(it.location ?? "")}">`;
  const actions = it.kind === "stock"
    ? form("in", qty("qin", `Received (${esc(it.unit)})`) + note("nin"), "Add to stock")
      + form("out", qty("qout", `Issued / used (${esc(it.unit)})`) + note("nout"), "Take from stock")
      + form("count", qty("qcount", `Counted on the shelf (${esc(it.unit)})`), "Save count")
    : form("status", `<label class="f" for="status">Status</label><select class="in" id="status" name="status">${ASSET_STATUSES.map((s) => `<option value="${s}"${s === it.status ? " selected" : ""}>${ASSET_STATUS_LABELS[s]}</option>`).join("")}</select>${note("nst")}`, "Save status")
      + form("assign", `<label class="f" for="assignedTo">Assigned to <span class="hint">(empty = nobody)</span></label><input class="in" id="assignedTo" name="assignedTo" maxlength="80" value="${esc(it.assigned_to ?? "")}">`, "Save assignment");
  return `<section class="card"><div class="meta">${esc(p.title)} · ${it.kind === "stock" ? "Stock item" : "Asset"}</div><h1>${esc(it.name)}</h1>${detailRows(it)}
    ${st.ok ? `<div class="rcpt" role="status">${esc(st.ok)}</div>` : ""}${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}</section>
    <section class="card acts"><h2>Update</h2>${actions}${form("move", `<label class="f" for="location">Location</label>${loc}`, "Save location")}${form("note", `<label class="f" for="nnote">Note</label><input class="in" id="nnote" name="note" maxlength="300">`, "Add note")}</section>
    <section class="card"><h2>Recent</h2><ul class="log">${log.map((m) => `<li><b>${MOVEMENT_LABELS[m.kind as keyof typeof MOVEMENT_LABELS] ?? "Created"}</b>${m.change ? ` ${m.change > 0 ? "+" : ""}${m.change}` : ""}${m.location ? ` → ${esc(m.location)}` : ""}${m.status ? ` → ${esc(ASSET_STATUS_LABELS[m.status as keyof typeof ASSET_STATUS_LABELS] ?? m.status)}` : ""}${m.kind === "assign" ? ` → ${esc(m.assigned_to ?? "nobody")}` : ""}${m.note ? ` · ${esc(m.note)}` : ""}<br><span class="muted">${eat(m.created_at)}${m.by_name ? ` · ${esc(m.by_name)}` : m.via === "pin" ? " · staff PIN" : ""}</span></li>`).join("") || "<li>Nothing yet.</li>"}</ul>
    <form method="post" action="/r/${esc(code)}/lock" accept-charset="utf-8"><button class="btn sec2" type="submit">Sign out on this phone</button></form></section>`;
}

const recent = (itemId: string) => system((db) => many(db, `SELECT m.*, u.name AS by_name FROM inventory_movements m LEFT JOIN users u ON u.id=m.by_user_id WHERE m.item_id=$1 ORDER BY m.created_at DESC LIMIT 8`, [itemId]));

export async function inventoryPublicRoutes(app: FastifyInstance) {
  ensureFormParser(app);

  async function load(req: FastifyRequest, reply: FastifyReply) {
    const c = await loadPublicCode(req, reply, "inventory", "Register");
    if (!c) return null;
    const p = readInventory(c.qr);
    const tag = String((req.params as any).tag ?? "").toUpperCase();
    const it = p && ITEM_TAG_RE.test(tag) ? await system((db) => itemByTag(db, c.qr.id, tag)) : null;
    if (!p || !it) { message(reply, 404, "Item not found", "This label isn't registered, or the item was removed.", c.look); return null; }
    reply.header("Cache-Control", "no-store").header("X-Robots-Tag", "noindex");
    return { ...c, p, it, staff: await staffSessionValid(c.qr.id, c.code, req.cookies?.[SESSION]) };
  }

  app.post("/r/:code/find", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "inventory", "Register");
    if (!c) return reply;
    const p = readInventory(c.qr);
    if (!p) return message(reply, 404, "Not available", "This register isn't set up right now.", c.look);
    const f = formFields(req);
    const value = field(f, "tag", 12);
    const tag = value.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
    const show = (alert: string, status: number) => page(reply, status, p.title, `<section class="card"><h1>${esc(p.title)}</h1>${tagForm(c.code, { value, alert })}</section>`, c.look, { form: true, ...css });
    const t = field(f, "website") ? "invalid" : verifyForm("invfind", c.code, field(f, "t"), { minMs: 300 });
    if (t !== "ok") return show(formAlert(t), 400);
    if (!ITEM_TAG_RE.test(tag)) return show("A label code has 8 letters and numbers.", 400);
    return reply.redirect(`/r/${c.code}/i/${tag}`, 303);
  });

  app.get("/r/:code/i/:tag", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const g = await load(req, reply);
    if (!g) return reply;
    if (!g.staff) return page(reply, 200, g.it.name, publicBody(g.code, g.p, g.it), g.look, { form: true, ...css });
    return page(reply, 200, g.it.name, staffBody(g.code, g.p, g.it, await recent(g.it.id)), g.look, { form: true, ...css });
  });

  app.post("/r/:code/i/:tag/unlock", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const g = await load(req, reply);
    if (!g) return reply;
    const f = formFields(req);
    const show = (alert: string, status: number) => page(reply, status, g.it.name, publicBody(g.code, g.p, g.it, { alert }), g.look, { form: true, ...css });
    const t = field(f, "website") ? "invalid" : verifyForm("invpin", g.code, field(f, "t"), { minMs: 300 });
    if (t !== "ok") return show(formAlert(t), 400);
    const pin = await checkStaffPin(g.qr.id, field(f, "pin", 8), req.ip);
    if (pin !== "ok") return show(pinMessage(pin), pin === "locked" ? 429 : 403);
    reply.setCookie(SESSION, (await staffSessionToken(g.qr.id, g.code))!, sessionOpts(g.code));
    return reply.redirect(`/r/${g.code}/i/${g.it.tag}`, 303);
  });

  app.post("/r/:code/i/:tag/act", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const g = await load(req, reply);
    if (!g) return reply;
    if (!g.staff) return page(reply, 401, g.it.name, publicBody(g.code, g.p, g.it, { alert: "Your staff sign-in ended. Enter the PIN again." }), g.look, { form: true, ...css });
    const f = formFields(req);
    const show = async (st: { ok?: string; alert?: string }, status: number, it = g.it) => page(reply, status, it.name, staffBody(g.code, g.p, it, await recent(it.id), st), g.look, { form: true, ...css });
    const t = field(f, "website") ? "invalid" : verifyForm("invact", g.code, field(f, "t"), { minMs: 300 });
    if (t !== "ok") return show({ alert: formAlert(t) }, 400);
    const kind = field(f, "kind", 10);
    const qtyRaw = field(f, "qty", 12);
    const m = movementInput.safeParse({
      kind, note: field(f, "note", 300), location: field(f, "location", 60), status: field(f, "status", 12), assignedTo: field(f, "assignedTo", 80),
      qty: qtyRaw === "" ? undefined : Number(qtyRaw),
    });
    if (!m.success) return show({ alert: kind === "in" || kind === "out" ? "Enter a quantity of 1 or more." : kind === "count" ? "Enter the counted quantity." : m.error.issues[0]?.message ?? "Check the details." }, 400);
    try {
      const r = await system((db) => applyMovement(db, g.qr, g.it.id, m.data, { via: "pin", ip: req.ip }));
      const fresh = await system((db) => itemByTag(db, g.qr.id, g.it.tag));
      return show({ ok: r.message }, 200, fresh);
    } catch (e) {
      if (e instanceof AppError) return show({ alert: e.message }, e.statusCode);
      throw e;
    }
  });

  app.post("/r/:code/lock", async (req, reply) => {
    const c = await loadPublicCode(req, reply, "inventory", "Register");
    if (!c) return reply;
    reply.clearCookie(SESSION, { path: `/r/${c.code}` });
    return reply.redirect(`/r/${c.code}`, 303);
  });
}
