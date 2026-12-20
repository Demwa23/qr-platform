import { formatKes, MENU_MAX_QTY, ORDER_PAYMENT_LABELS, ORDER_STATUS_GUEST, type MenuPayload, type OrderLine, type OrderPaymentStatus, type OrderStatus } from "@qr/shared";
import { esc, formGuards } from "./publicKit.js";

/** HTML for the guest side of a menu code: the menu with quantity boxes, and the live order status page. */

export interface MenuFormState {
  values?: { qty?: Record<string, string>; table?: string; name?: string; phone?: string; notes?: string };
  errors?: { table?: string; name?: string; phone?: string };
  alert?: string;
}

function itemRow(it: MenuPayload["sections"][number]["items"][number], ordering: boolean, qty: string | undefined): string {
  const sold = !it.available;
  const control = !ordering ? "" : sold
    ? `<span class="tag">Sold out</span>`
    : `<input class="qty" type="number" inputmode="numeric" min="0" max="${MENU_MAX_QTY}" name="q_${esc(it.id)}" value="${esc(qty ?? "")}" placeholder="0" aria-label="How many ${esc(it.name)}">`;
  return `<div class="item${sold ? " sold" : ""}"><div class="grow"><div class="nm">${esc(it.name)}</div>${it.description ? `<div class="ds">${esc(it.description)}</div>` : ""}</div>
    <div class="pr">${it.price ? formatKes(it.price) : "Free"}</div>${control}</div>`;
}

export function menuBody(code: string, menu: MenuPayload, token: string, opts: { table?: string | null; state?: MenuFormState } = {}): string {
  const st = opts.state ?? {};
  const v = st.values ?? {};
  const e = st.errors ?? {};
  const ordering = menu.ordering !== "off" && menu.acceptingOrders;
  const sections = menu.sections.map((s) => `<h2 class="sec">${esc(s.name)}</h2>${s.items.map((it) => itemRow(it, ordering, v.qty?.[it.id])).join("")}`).join("");
  const head = `<section class="card"><h1>${esc(menu.title)}</h1>${menu.description ? `<p>${esc(menu.description)}</p>` : ""}
    ${menu.ordering !== "off" && !menu.acceptingOrders ? `<div class="alert" role="status">We're not taking orders by QR right now. Please order with a waiter.</div>` : ""}
    ${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}</section>`;
  if (!ordering) return `${head}<section class="card">${sections}${menu.footnote ? `<p class="small">${esc(menu.footnote)}</p>` : ""}</section>`;

  const table = v.table ?? opts.table ?? "";
  const tableField = menu.ordering !== "table" ? "" : menu.tables.length
    ? `<label class="f" for="table">Your table</label><select class="in${e.table ? " bad" : ""}" id="table" name="table" required><option value="">Choose your table…</option>${menu.tables.map((t) => `<option${t.toLowerCase() === table.toLowerCase() ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`
    : `<label class="f" for="table">Table number</label><input class="in${e.table ? " bad" : ""}" id="table" name="table" maxlength="20" required value="${esc(table)}">`;
  const pay = menu.payment;
  const phoneLabel = pay !== "none" ? "M-Pesa phone number" : "Phone number";
  const phoneNeeded = menu.ordering === "pickup" || pay === "required";
  const buttons = pay === "none"
    ? `<button class="btn" type="submit" name="pay" value="0">Send order</button>`
    : pay === "required"
      ? `<button class="btn" type="submit" name="pay" value="1">Order and pay with M-Pesa</button>`
      : `<button class="btn" type="submit" name="pay" value="1">Order and pay with M-Pesa</button><button class="btn sec2" type="submit" name="pay" value="0">Order, pay at the counter</button>`;
  return `${head}
<form method="post" action="/r/${esc(code)}/order" accept-charset="utf-8" novalidate>
  ${formGuards(token)}
  <section class="card">${sections}${menu.footnote ? `<p class="small">${esc(menu.footnote)}</p>` : ""}</section>
  <section class="card">
    <h2>${menu.ordering === "pickup" ? "Your details for pickup" : "Send your order"}</h2>
    ${tableField}${e.table ? `<div class="err" role="alert">${esc(e.table)}</div>` : ""}
    <label class="f" for="name">Your name${menu.ordering === "pickup" ? "" : ` <span class="hint">(optional)</span>`}</label>
    <input class="in${e.name ? " bad" : ""}" id="name" name="name" maxlength="60" autocomplete="name" value="${esc(v.name ?? "")}">${e.name ? `<div class="err" role="alert">${esc(e.name)}</div>` : ""}
    <label class="f" for="phone">${phoneLabel}${phoneNeeded ? "" : ` <span class="hint">(${pay === "optional" ? "needed to pay by M-Pesa" : "optional"})</span>`}</label>
    <input class="in${e.phone ? " bad" : ""}" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0712 345 678" value="${esc(v.phone ?? "")}">${e.phone ? `<div class="err" role="alert">${esc(e.phone)}</div>` : ""}
    <label class="f" for="notes">Notes for the kitchen <span class="hint">(optional)</span></label>
    <textarea class="in" id="notes" name="notes" maxlength="300" placeholder="e.g. no onions, extra spicy">${esc(v.notes ?? "")}</textarea>
    ${buttons}
    <p class="small">Prices are set by the restaurant. You'll see your total and order number on the next screen.</p>
  </section>
</form>`;
}

export interface OrderView {
  number: number; status: OrderStatus; paymentStatus: OrderPaymentStatus; paymentMethod: string | null; items: OrderLine[]; total: number;
  table: string | null; name: string | null; receipt: string | null; createdAt: Date;
}

const STEP: Record<OrderStatus, number> = { new: 1, accepted: 2, preparing: 2, ready: 3, served: 4, cancelled: 0 };

export function orderStatusBody(code: string, menu: MenuPayload, o: OrderView, link: { orderId: string; key: string }, opts: { payToken: string; alert?: string; phone?: string }): { body: string; refresh: number | null } {
  const final = o.status === "served" || o.status === "cancelled";
  const canPay = menu.payment !== "none" && !final && o.total > 0 && (o.paymentStatus === "unpaid" || o.paymentStatus === "failed");
  const paying = o.paymentStatus === "pending";
  const step = STEP[o.status];
  const lines = `<table class="lines">${o.items.map((l) => `<tr><td>${l.qty} × ${esc(l.name)}</td><td>${formatKes(l.price * l.qty)}</td></tr>`).join("")}<tr class="tot"><td>Total</td><td>${formatKes(o.total)}</td></tr></table>`;
  const payPill = o.paymentStatus === "paid" ? `<span class="pill ok">Paid${o.paymentMethod === "cash" ? " (cash)" : ""}</span>` : o.paymentStatus === "failed" ? `<span class="pill bad">${ORDER_PAYMENT_LABELS.failed}</span>` : paying ? `<span class="pill warn">Waiting for M-Pesa PIN</span>` : `<span class="pill">${ORDER_PAYMENT_LABELS.unpaid}</span>`;
  const payForm = canPay ? `<form method="post" action="/r/${esc(code)}/order/${esc(link.orderId)}/pay" accept-charset="utf-8" novalidate>
      ${formGuards(opts.payToken)}<input type="hidden" name="k" value="${esc(link.key)}">
      <label class="f" for="phone">M-Pesa phone number</label><input class="in" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0712 345 678" value="${esc(opts.phone ?? "")}">
      <button class="btn" type="submit">Pay ${formatKes(o.total)} with M-Pesa</button></form>` : "";
  const body = `
<section class="card center">
  <div class="meta">Order</div><div class="num">#${o.number}</div>
  <h1>${esc(ORDER_STATUS_GUEST[o.status])}</h1>
  ${o.status !== "cancelled" ? `<div class="steps" aria-hidden="true">${[1, 2, 3, 4].map((i) => `<span class="${i <= step ? "on" : ""}"></span>`).join("")}</div>` : ""}
  <p class="muted">${[o.table ? `Table ${esc(o.table)}` : "", o.name ? esc(o.name) : ""].filter(Boolean).join(" · ")}</p>
  ${opts.alert ? `<div class="alert" role="alert">${esc(opts.alert)}</div>` : ""}
  ${paying ? `<div class="spin" role="status" aria-label="Waiting for payment"></div><p>Check your phone and enter your M-Pesa PIN to pay <b>${formatKes(o.total)}</b>.</p>` : ""}
</section>
<section class="card"><h2>Your order ${payPill}</h2>${lines}${o.receipt ? `<p class="small">M-Pesa receipt <b>${esc(o.receipt)}</b></p>` : ""}${payForm}
  ${o.status === "ready" ? `<p><b>${menu.ordering === "pickup" ? "Please collect it at the counter." : "It's on its way to your table."}</b></p>` : ""}
  ${o.status === "served" && menu.thankYouMessage ? `<p>${esc(menu.thankYouMessage)}</p>` : ""}
  <a class="btn alt" href="/r/${esc(code)}${o.table ? `?t=${encodeURIComponent(o.table)}` : ""}">Order something else</a>
</section>
<p class="small center">Keep this page open: it updates by itself.</p>`;
  return { body, refresh: final ? null : paying ? 4 : 10 };
}
