import { menuItemCount, menuPayload, normalizeMpesaPhone, ORDER_NEXT, type MenuOrder, type MenuOrderSummary, type MenuPayload, type OrderLine, type OrderStatus } from "@qr/shared";
import { many, one, system, type Db } from "../db.js";
import { badRequest, conflict, notFound, planLimit } from "../errors.js";
import { randomToken, sha256 } from "../security.js";
import { getOrgPlan, unlimited } from "./plans.js";
import { notify, once } from "./notifications.js";
import { eatDayStart, ipHash } from "./publicKit.js";

/** Menu limits for a workspace's plan, and the payment account must be the workspace's own. */
export async function assertMenuFitsPlan(db: Db, orgId: string, payload: any): Promise<void> {
  const { plan } = await getOrgPlan(db, orgId);
  const max = plan.limits.menuItems;
  const n = menuItemCount(payload);
  if (!unlimited(max) && n > max)
    throw planLimit(`Your ${plan.name} plan allows ${max} dishes per menu. Remove ${n - max} or upgrade for more.`, { feature: "menuItems", planId: plan.id });
  if (payload?.payment && payload.payment !== "none" && payload.ordering !== "off") {
    const a = await one(db, `SELECT id FROM payment_accounts WHERE id=$1 AND org_id=$2`, [payload.accountId, orgId]);
    if (!a) throw badRequest("Choose one of your M-Pesa accounts (Payments → M-Pesa accounts) for order payments");
  }
}

export function readMenu(qr: { payload: unknown }): MenuPayload | null {
  const r = menuPayload.safeParse(qr.payload);
  return r.success ? r.data : null;
}

export async function getTypedQr(db: Db, orgId: string, id: string, type: string, label: string) {
  const r = await one(db, `SELECT * FROM qr_codes WHERE id=$1 AND org_id=$2`, [id, orgId]);
  if (!r) throw notFound("QR code");
  if (r.type !== type) throw badRequest(`This QR code is not ${label}`);
  return r;
}

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

export function mapOrder(r: any): MenuOrder {
  return {
    id: r.id, qrId: r.qr_id, number: r.number, tableLabel: r.table_label, customerName: r.customer_name, phone: r.phone, notes: r.notes,
    items: r.items ?? [], total: r.total, status: r.status, paymentStatus: r.payment_status, paymentMethod: r.payment_method ?? null,
    receipt: r.receipt ?? null, createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
  };
}

const ORDER_SELECT = `SELECT o.*, p.receipt FROM menu_orders o LEFT JOIN shop_payments p ON p.id = o.payment_id`;

export async function listOrders(db: Db, qrId: string, q: { status?: string; open?: boolean; from?: string; to?: string; page?: number; pageSize?: number }) {
  const where = ["o.qr_id=$1"];
  const vals: unknown[] = [qrId];
  const add = (sql: string, v: unknown) => { vals.push(v); where.push(sql.replace("?", `$${vals.length}`)); };
  if (q.open) where.push(`o.status NOT IN ('served','cancelled')`);
  if (q.status) add("o.status=?", q.status);
  if (q.from) add("o.created_at >= ?::timestamptz", q.from);
  if (q.to) add("o.created_at < ?::timestamptz", q.to);
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM menu_orders o WHERE ${where.join(" AND ")}`, vals))!.n;
  const rows = await many(db, `${ORDER_SELECT} WHERE ${where.join(" AND ")} ORDER BY o.created_at ${q.open ? "ASC" : "DESC"} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  return { items: rows.map(mapOrder), total, page, pageSize };
}

export async function orderSummary(db: Db, qr: any): Promise<MenuOrderSummary> {
  const start = eatDayStart();
  const r = (await one(db,
    `SELECT count(*) FILTER (WHERE created_at >= $2 AND status <> 'cancelled')::int AS orders,
            coalesce(sum(total) FILTER (WHERE created_at >= $2 AND status <> 'cancelled'),0)::int AS revenue,
            coalesce(sum(total) FILTER (WHERE created_at >= $2 AND payment_status='paid'),0)::int AS paid,
            count(*) FILTER (WHERE status NOT IN ('served','cancelled'))::int AS open,
            count(*) FILTER (WHERE status='new')::int AS s_new, count(*) FILTER (WHERE status='accepted')::int AS s_accepted,
            count(*) FILTER (WHERE status='preparing')::int AS s_preparing, count(*) FILTER (WHERE status='ready')::int AS s_ready,
            count(*) FILTER (WHERE status='served' AND created_at >= $2)::int AS s_served, count(*) FILTER (WHERE status='cancelled' AND created_at >= $2)::int AS s_cancelled
     FROM menu_orders WHERE qr_id=$1`, [qr.id, start]))!;
  const { plan } = await getOrgPlan(db, qr.org_id);
  const month = (await one(db, `SELECT count(*)::int AS n FROM menu_orders WHERE org_id=$1 AND created_at >= date_trunc('month', now())`, [qr.org_id]))!.n;
  return {
    today: { orders: r.orders, revenue: r.revenue, paid: r.paid, open: r.open },
    byStatus: { new: r.s_new, accepted: r.s_accepted, preparing: r.s_preparing, ready: r.s_ready, served: r.s_served, cancelled: r.s_cancelled },
    ordersThisMonth: month, ordersLimit: plan.limits.menuOrdersPerMonth,
  };
}

/** Kitchen moves an order along (new → preparing → ready → served), or records a cash payment. */
export async function updateOrder(db: Db, qrId: string, orderId: string, b: { status?: OrderStatus; paidCash?: boolean }): Promise<MenuOrder> {
  const cur = await one(db, `SELECT * FROM menu_orders WHERE id=$1 AND qr_id=$2 FOR UPDATE`, [orderId, qrId]);
  if (!cur) throw notFound("Order");
  if (b.status && b.status !== cur.status) {
    if (!ORDER_NEXT[cur.status as OrderStatus].includes(b.status)) throw conflict(`An order that is ${cur.status} can't be marked ${b.status}`);
    await db.query(`UPDATE menu_orders SET status=$2 WHERE id=$1`, [orderId, b.status]);
  }
  if (b.paidCash) {
    if (cur.payment_status === "paid") throw conflict("This order is already paid");
    await db.query(`UPDATE menu_orders SET payment_status='paid', payment_method='cash' WHERE id=$1`, [orderId]);
  }
  return mapOrder(await one(db, `${ORDER_SELECT} WHERE o.id=$1`, [orderId]));
}

export async function ordersCsv(db: Db, qrId: string, q: { from?: string; to?: string }): Promise<string> {
  const { items } = await listOrders(db, qrId, { ...q, pageSize: 200, page: 1 });
  const all = [...items];
  for (let page = 2; all.length < 50_000; page++) {
    const more = await listOrders(db, qrId, { ...q, pageSize: 200, page });
    if (!more.items.length) break;
    all.push(...more.items);
  }
  const cell = (v: unknown) => { const t = String(v ?? ""); return /^[=+\-@\t\r]/.test(t) ? `'${t}` : /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const head = ["Date", "Order", "Table", "Customer", "Phone", "Items", "Total (KSh)", "Status", "Payment", "Method", "M-Pesa receipt", "Notes"];
  const rows = all.map((o) => [o.createdAt, o.number, o.tableLabel, o.customerName, o.phone, o.items.map((l) => `${l.qty} x ${l.name}`).join("; "), o.total, o.status, o.paymentStatus, o.paymentMethod, o.receipt, o.notes]);
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

// ---------------- guests ----------------

export type PlaceOutcome = { ok: true; orderId: string; viewToken: string; number: number } | { ok: false; status: number; title: string; message: string };

/** Store a guest's order. Prices were computed from the menu on the server; quotas and flood limits are enforced here. */
export async function placeOrder(qr: any, menu: MenuPayload, o: { lines: OrderLine[]; total: number; table: string | null; name: string | null; phone: string | null; notes: string | null }, ip: string): Promise<PlaceOutcome> {
  const ipH = ipHash("order", ip);
  const viewToken = randomToken(24);
  return system(async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`menu|${qr.id}`]);
    const recent = await one(db, `SELECT count(*)::int AS n FROM menu_orders WHERE ip_hash=$1 AND created_at > now() - interval '10 minutes'`, [ipH]);
    if (recent!.n >= 12) return { ok: false as const, status: 429, title: "Too many orders", message: "Please wait a few minutes, or ask a waiter to help." };
    const { plan } = await getOrgPlan(db, qr.org_id);
    const max = plan.limits.menuOrdersPerMonth;
    if (!unlimited(max)) {
      const used = (await one(db, `SELECT count(*)::int AS n FROM menu_orders WHERE org_id=$1 AND created_at >= date_trunc('month', now())`, [qr.org_id]))!.n;
      if (used >= max) {
        await once(db, qr.org_id, `menu-quota-${new Date().toISOString().slice(0, 7)}`, () =>
          notify(db, qr.org_id, { roles: ["owner", "admin"] }, {
            type: "menu.quota_reached", email: true, link: "/billing", title: "Your menus reached this month's order limit",
            body: `"${qr.name}" turned a guest's order away because your ${plan.name} plan allows ${max} menu orders a month. Upgrade to keep taking orders.`,
          }));
        return { ok: false as const, status: 503, title: "Ordering is paused", message: "This restaurant can't take more orders by QR this month. Please order with a waiter." };
      }
    }
    const n = (await one(db, `SELECT coalesce(max(number),0)+1 AS n FROM menu_orders WHERE qr_id=$1 AND created_at >= $2`, [qr.id, eatDayStart()]))!.n;
    const r = await one(db,
      `INSERT INTO menu_orders (org_id, qr_id, number, table_label, customer_name, phone, notes, items, total, view_token_hash, ip_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [qr.org_id, qr.id, n, o.table, o.name, o.phone ? normalizeMpesaPhone(o.phone) ?? o.phone : null, o.notes, JSON.stringify(o.lines), o.total, sha256(viewToken), ipH]);
    return { ok: true as const, orderId: r!.id, viewToken, number: n };
  });
}

export async function orderForGuest(orderId: string, qrId: string) {
  return system((db) => one(db, `${ORDER_SELECT} WHERE o.id=$1 AND o.qr_id=$2`, [orderId, qrId]));
}

export async function linkOrderPayment(orderId: string, paymentId: string): Promise<void> {
  await system((db) => db.query(`UPDATE menu_orders SET payment_id=$2, payment_status='pending' WHERE id=$1 AND payment_status <> 'paid'`, [orderId, paymentId]));
}

/** Payment settled (inside its transaction): mark the order paid, or let the guest try again. */
export async function onOrderPayment(db: Db, p: { id: string; purpose_id: string; status: string }): Promise<void> {
  const next = p.status === "succeeded" ? "paid" : p.status === "pending" ? "pending" : "failed";
  if (next === "paid") await db.query(`UPDATE menu_orders SET payment_status='paid', payment_method='mpesa', payment_id=$2 WHERE id=$1`, [p.purpose_id, p.id]);
  // A failed attempt only counts if it is still the order's latest one (and the order wasn't paid meanwhile).
  else await db.query(`UPDATE menu_orders SET payment_status=$3 WHERE id=$1 AND payment_id=$2 AND payment_status <> 'paid'`, [p.purpose_id, p.id, next]);
}
