import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { normalizeMpesaPhone, priceOrder, type MenuPayload } from "@qr/shared";
import { parse } from "../lib/validate.js";
import { BIZ_CSS, ensureFormParser, field, formAlert, formFields, loadPublicCode, signForm, tokenMatches, verifyForm } from "../services/publicKit.js";
import { linkOrderPayment, orderForGuest, placeOrder, readMenu } from "../services/menu.js";
import { menuBody, orderStatusBody, type MenuFormState } from "../services/menuPage.js";
import { loadPayAccount, refreshShopPayment, startStkPush } from "../services/shopPayments.js";
import { message, page, type Look } from "./public.js";

/** Guest side of menu codes: the menu, placing an order, paying for it and the live order status page. */

/** A getter: the shared CSS lives in a module that is still loading when this one is first evaluated. */
const css = { get css() { return BIZ_CSS; } };

function menuForm(reply: FastifyReply, code: string, menu: MenuPayload, look: Look, opts: { table?: string | null; state?: MenuFormState } = {}, status = 200) {
  return page(reply, status, menu.title, menuBody(code, menu, signForm("order", code), opts), look, { form: true, wide: true, ...css });
}

/** GET /r/:code for a menu code (called from the main redirect route after the scan is recorded). */
export async function menuPage(req: FastifyRequest, reply: FastifyReply, code: string, qr: any, look: Look) {
  const menu = readMenu(qr);
  if (!menu) return message(reply, 404, "Menu not available", "This menu can't be shown right now.", look);
  const t = (req.query as any)?.t;
  return menuForm(reply, code, menu, look, { table: typeof t === "string" ? t.slice(0, 20) : null });
}

/** Is the restaurant's M-Pesa account ready to take a payment right now? */
async function paymentReady(qr: any, menu: MenuPayload) {
  if (menu.payment === "none" || !menu.accountId) return false;
  const acct = await loadPayAccount(qr.org_id, menu.accountId);
  return !!acct?.is_active;
}

async function startOrderPayment(qr: any, menu: MenuPayload, order: { id: string; number: number; total: number }, phone: string, ip: string) {
  const r = await startStkPush(qr, { accountId: menu.accountId!, title: menu.title, amount: order.total, phone, reference: `Order ${order.number}`, purpose: "order", purposeId: order.id }, ip);
  if (r.ok) await linkOrderPayment(order.id, r.paymentId);
  return r;
}

const statusUrl = (code: string, id: string, key: string, extra = "") => `/r/${code}/order/${id}?k=${encodeURIComponent(key)}${extra}`;

export async function menuPublicRoutes(app: FastifyInstance) {
  ensureFormParser(app);
  /** A guest sends an order. Prices come from the menu on the server, never from the form. */
  app.post("/r/:code/order", { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "menu", "Menu");
    if (!c) return reply;
    const menu = readMenu(c.qr);
    if (!menu) return message(reply, 404, "Menu not available", "This menu can't be shown right now.", c.look);
    if (menu.ordering === "off" || !menu.acceptingOrders) return menuForm(reply, c.code, menu, c.look, { state: { alert: "We're not taking orders by QR right now. Please order with a waiter." } }, 409);

    const f = formFields(req);
    const qty: Record<string, string> = {};
    for (const k of Object.keys(f)) if (k.startsWith("q_") && k.length < 24) qty[k.slice(2)] = field(f, k, 4);
    const values = { qty, table: field(f, "table", 20).trim(), name: field(f, "name", 60).trim(), phone: field(f, "phone", 20).trim(), notes: field(f, "notes", 300).trim() };
    if (field(f, "website")) return menuForm(reply, c.code, menu, c.look, { state: { values } }, 400);
    const t = verifyForm("order", c.code, field(f, "t"));
    if (t !== "ok") return menuForm(reply, c.code, menu, c.look, { state: { values, alert: formAlert(t) } }, 400);

    const priced = priceOrder(menu, Object.fromEntries(Object.entries(qty).map(([k, v]) => [k, Number(v || 0)])));
    const wantsPay = priced.total > 0 && (menu.payment === "required" || (menu.payment === "optional" && field(f, "pay") === "1"));
    const errors: MenuFormState["errors"] = {};
    if (menu.ordering === "table") {
      if (!values.table) errors.table = menu.tables.length ? "Choose your table" : "Enter your table number";
      else if (menu.tables.length) {
        const match = menu.tables.find((x) => x.toLowerCase() === values.table.toLowerCase());
        if (!match) errors.table = "Choose your table from the list";
        else values.table = match;
      }
    }
    if (menu.ordering === "pickup" && !values.name) errors.name = "Enter your name so we can call you";
    if (wantsPay && !normalizeMpesaPhone(values.phone)) errors.phone = "Enter your M-Pesa number, e.g. 0712 345 678";
    else if (menu.ordering === "pickup" && !values.phone) errors.phone = "Enter your phone number";
    else if (values.phone && !/^[+0-9 ()-]{7,20}$/.test(values.phone)) errors.phone = "Enter a valid phone number";
    if (priced.errors.length || Object.keys(errors).length)
      return menuForm(reply, c.code, menu, c.look, { state: { values, errors, alert: priced.errors[0] ?? "Some details need attention." } }, 400);
    if (wantsPay && !(await paymentReady(c.qr, menu)))
      return menuForm(reply, c.code, menu, c.look, { state: { values, alert: "M-Pesa payments are paused here right now. Choose to pay at the counter, or ask a waiter." } }, 503);

    const placed = await placeOrder(c.qr, menu, { lines: priced.lines, total: priced.total, table: menu.ordering === "table" ? values.table : null, name: values.name || null, phone: values.phone || null, notes: values.notes || null }, req.ip);
    if (!placed.ok) return message(reply, placed.status, placed.title, placed.message, c.look);
    let extra = "";
    if (wantsPay) {
      const r = await startOrderPayment(c.qr, menu, { id: placed.orderId, number: placed.number, total: priced.total }, values.phone, req.ip);
      if (!r.ok) extra = "&e=pay";
    }
    return reply.header("Cache-Control", "no-store").redirect(statusUrl(c.code, placed.orderId, placed.viewToken, extra), 303);
  });

  async function guestOrder(req: FastifyRequest, reply: FastifyReply, key: string) {
    const { orderId } = parse(z.object({ code: z.string(), orderId: z.uuid() }), req.params);
    const c = await loadPublicCode(req, reply, "menu", "Menu");
    if (!c) return null;
    const menu = readMenu(c.qr);
    const o = await orderForGuest(orderId, c.qr.id);
    if (!menu || !o || !tokenMatches(key, o.view_token_hash)) { message(reply, 404, "Order not found", "This order link isn't valid. Ask a waiter about your order.", c.look); return null; }
    return { ...c, menu, o };
  }

  function renderOrder(reply: FastifyReply, g: { code: string; look: Look; menu: MenuPayload; o: any }, key: string, opts: { alert?: string; phone?: string } = {}, status = 200) {
    const o = g.o;
    const view = orderStatusBody(g.code, g.menu, {
      number: o.number, status: o.status, paymentStatus: o.payment_status, paymentMethod: o.payment_method, items: o.items, total: o.total,
      table: o.table_label, name: o.customer_name, receipt: o.receipt, createdAt: new Date(o.created_at),
    }, { orderId: o.id, key }, { payToken: signForm("orderpay", g.code), alert: opts.alert, phone: opts.phone ?? (o.phone ? `0${String(o.phone).slice(3)}` : "") });
    if (view.refresh) reply.header("Refresh", String(view.refresh));
    const meta = view.refresh ? `<meta http-equiv="refresh" content="${view.refresh}">` : "";
    return page(reply, status, `Order #${o.number}`, meta + view.body, g.look, { form: true, ...css });
  }

  /** The guest's live order page: follows the kitchen and the M-Pesa payment. Only the browser that ordered has the key. */
  app.get("/r/:code/order/:orderId", { config: { rateLimit: { max: 90, timeWindow: "1 minute" } } }, async (req, reply) => {
    const key = String((req.query as any)?.k ?? "");
    const g = await guestOrder(req, reply, key);
    if (!g) return reply;
    if (g.o.payment_status === "pending" && g.o.payment_id) {
      await refreshShopPayment(g.o.payment_id);
      g.o = (await orderForGuest(g.o.id, g.qr.id)) ?? g.o;
    }
    const alert = (req.query as any)?.e === "pay" && g.o.payment_status !== "paid" && g.o.payment_status !== "pending"
      ? "M-Pesa couldn't send the payment prompt. Your order was still sent. Try paying again below, or pay at the counter." : undefined;
    return renderOrder(reply, g, key, { alert });
  });

  /** Pay (or retry paying) for an order from its status page. */
  app.post("/r/:code/order/:orderId/pay", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const f = formFields(req);
    const key = field(f, "k", 80);
    const g = await guestOrder(req, reply, key);
    if (!g) return reply;
    const phone = field(f, "phone", 20);
    if (field(f, "website")) return renderOrder(reply, g, key, {}, 400);
    const t = verifyForm("orderpay", g.code, field(f, "t"), { minMs: 800 });
    if (t !== "ok") return renderOrder(reply, g, key, { alert: formAlert(t), phone }, 400);
    const o = g.o;
    if (o.status === "served" || o.status === "cancelled" || o.payment_status === "paid" || o.payment_status === "pending" || g.menu.payment === "none")
      return reply.redirect(statusUrl(g.code, o.id, key), 303);
    if (!normalizeMpesaPhone(phone)) return renderOrder(reply, g, key, { alert: "Enter your M-Pesa number, e.g. 0712 345 678", phone }, 400);
    if (!(await paymentReady(g.qr, g.menu))) return renderOrder(reply, g, key, { alert: "M-Pesa payments are paused here right now. Please pay at the counter.", phone }, 503);
    const r = await startOrderPayment(g.qr, g.menu, { id: o.id, number: o.number, total: o.total }, phone, req.ip);
    if (!r.ok) return renderOrder(reply, g, key, { alert: r.message, phone }, r.status);
    return reply.header("Cache-Control", "no-store").redirect(statusUrl(g.code, o.id, key), 303);
  });
}
