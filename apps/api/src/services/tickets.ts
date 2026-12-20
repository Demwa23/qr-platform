import crypto from "node:crypto";
import {
  normalizeMpesaPhone, SERIAL_ALPHABET, TICKET_HOLD_MINUTES, ticketPayload, ticketRef,
  type CheckInResult, type Ticket, type TicketLine, type TicketOrder, type TicketPayload, type TicketSummary,
} from "@qr/shared";
import { many, one, system, type Db } from "../db.js";
import { badRequest, notFound, planLimit } from "../errors.js";
import { randomToken, sha256 } from "../security.js";
import { getOrgPlan, unlimited } from "./plans.js";
import { notify, once } from "./notifications.js";
import { allPages, toCsv } from "./csv.js";
import { ipHash } from "./publicKit.js";
import { shortUrl } from "./qr.js";

export function readTickets(qr: { payload: unknown }): TicketPayload | null {
  const r = ticketPayload.safeParse(qr.payload);
  return r.success ? r.data : null;
}

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

export function newTicketCode(): string {
  const b = crypto.randomBytes(12);
  let s = "";
  for (let i = 0; i < 12; i++) s += SERIAL_ALPHABET[b[i]! & 31];
  return s;
}
export const ticketUrl = (shortCode: string, code: string) => `${shortUrl(shortCode)}/k/${code}`;

function mapOrder(r: any): TicketOrder {
  return { id: r.id, number: r.number, name: r.name, phone: r.phone, email: r.email, lines: r.lines, total: r.total, status: r.status, receipt: r.receipt, comp: r.comp, tickets: r.ticket_count ?? 0, createdAt: iso(r.created_at)! };
}
function mapTicket(r: any): Ticket {
  return { id: r.id, number: r.number, orderNumber: r.order_number, typeId: r.type_id, typeName: r.type_name, holderName: r.holder_name, phone: r.phone, status: r.status, checkedInAt: iso(r.checked_in_at), checkedInBy: r.checked_in_by_name ?? (r.checked_in_via === "pin" ? "Gate PIN" : null), createdAt: iso(r.created_at)! };
}
const TICKET_SELECT = `SELECT t.*, o.number AS order_number, o.phone, u.name AS checked_in_by_name FROM tickets t JOIN ticket_orders o ON o.id=t.order_id LEFT JOIN users u ON u.id=t.checked_in_by`;

/** Seats taken per ticket type: issued orders plus pending orders still inside their hold. */
export async function taken(db: Db, qrId: string): Promise<Map<string, number>> {
  const rows = await many(db,
    `SELECT l->>'typeId' AS tid, sum((l->>'qty')::int)::int AS n FROM ticket_orders o, jsonb_array_elements(o.lines) l
      WHERE o.qr_id=$1 AND (o.status IN ('paid','free') OR (o.status='pending' AND o.hold_until > now())) GROUP BY 1`, [qrId]);
  return new Map(rows.map((r) => [r.tid, r.n]));
}

export function soldOutMessage(p: TicketPayload, used: Map<string, number>, lines: TicketLine[], ignoreOrderLines: TicketLine[] = []): string | null {
  for (const l of lines) {
    const t = p.ticketTypes.find((x) => x.id === l.typeId)!;
    const mine = ignoreOrderLines.find((x) => x.typeId === l.typeId)?.qty ?? 0;
    const left = t.quantity - ((used.get(l.typeId) ?? 0) - mine);
    if (left <= 0) return `${t.name} tickets are sold out.`;
    if (l.qty > left) return `Only ${left} ${t.name} ticket${left === 1 ? "" : "s"} left.`;
  }
  return null;
}

async function quotaLeft(db: Db, orgId: string): Promise<{ left: number; plan: any }> {
  const { plan } = await getOrgPlan(db, orgId);
  const max = plan.limits.ticketsPerMonth;
  if (unlimited(max)) return { left: Infinity, plan };
  const used = (await one(db, `SELECT count(*)::int AS n FROM tickets WHERE org_id=$1 AND created_at >= date_trunc('month', now())`, [orgId]))!.n;
  return { left: max - used, plan };
}

export type PlaceTicketOutcome = { ok: true; orderId: string; number: number; viewToken: string; free: boolean } | { ok: false; status: number; title: string; message: string };

/** A guest's order. Free orders get their tickets at once; paid ones hold the seats while M-Pesa runs. */
export async function placeTicketOrder(qr: any, p: TicketPayload, o: { lines: TicketLine[]; total: number; count: number; name: string; phone: string; email: string | null }, ip: string): Promise<PlaceTicketOutcome> {
  const ipH = ipHash("tickets", ip);
  const viewToken = randomToken(24);
  return system(async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`tickets|${qr.id}`]);
    const recent = (await one(db, `SELECT count(*)::int AS n FROM ticket_orders WHERE ip_hash=$1 AND created_at > now() - interval '10 minutes'`, [ipH]))!.n;
    if (recent >= 10) return { ok: false as const, status: 429, title: "Too many orders", message: "Please wait a few minutes before ordering again." };
    const q = await quotaLeft(db, qr.org_id);
    if (q.left < o.count) {
      await once(db, qr.org_id, `tickets-quota-${new Date().toISOString().slice(0, 7)}`, () =>
        notify(db, qr.org_id, { roles: ["owner", "admin"] }, {
          type: "tickets.quota_reached", email: true, link: "/billing", title: "Your events reached this month's ticket limit",
          body: `"${qr.name}" turned a buyer away because your ${q.plan.name} plan allows ${q.plan.limits.ticketsPerMonth.toLocaleString("en-KE")} tickets a month. Upgrade to keep selling.`,
        }));
      return { ok: false as const, status: 503, title: "Ticket sales are paused", message: "This event can't issue more tickets right now. Please contact the organiser." };
    }
    const sold = soldOutMessage(p, await taken(db, qr.id), o.lines);
    if (sold) return { ok: false as const, status: 409, title: "Not enough tickets", message: sold };
    const free = o.total === 0;
    const n = (await one(db, `SELECT coalesce(max(number),0)+1 AS n FROM ticket_orders WHERE qr_id=$1`, [qr.id]))!.n;
    const r = (await one(db,
      `INSERT INTO ticket_orders (org_id, qr_id, number, name, phone, email, lines, total, status, hold_until, view_token_hash, ip_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [qr.org_id, qr.id, n, o.name, o.phone, o.email, JSON.stringify(o.lines), o.total, free ? "free" : "pending", free ? null : new Date(Date.now() + TICKET_HOLD_MINUTES * 60_000), sha256(viewToken), ipH]))!;
    if (free) await issueTickets(db, qr, r);
    return { ok: true as const, orderId: r.id, number: n, viewToken, free };
  });
}

/** Create the order's tickets (once). Runs inside the caller's transaction. */
async function issueTickets(db: Db, qr: { id: string; org_id: string }, order: any): Promise<void> {
  const have = (await one(db, `SELECT count(*)::int AS n FROM tickets WHERE order_id=$1`, [order.id]))!.n;
  if (have) return;
  await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`ticketno|${qr.id}`]);
  let n = (await one(db, `SELECT coalesce(max(number),0) AS n FROM tickets WHERE qr_id=$1`, [qr.id]))!.n;
  for (const l of order.lines as TicketLine[]) {
    for (let i = 0; i < l.qty; i++) {
      n += 1;
      await db.query(`INSERT INTO tickets (org_id, qr_id, order_id, number, type_id, type_name, holder_name, code) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [qr.org_id, qr.id, order.id, n, l.typeId, l.name, order.name, newTicketCode()]);
    }
  }
}

/** M-Pesa settled (inside the payment's transaction). A late success still gets its tickets: the buyer paid. */
export async function onTicketPayment(db: Db, p: { id: string; purpose_id: string; status: string; receipt: string | null }): Promise<void> {
  const o = await one(db, `SELECT * FROM ticket_orders WHERE id=$1 FOR UPDATE`, [p.purpose_id]);
  if (!o || o.status === "paid") return;
  if (p.status === "succeeded") {
    await db.query(`UPDATE ticket_orders SET status='paid', payment_id=$2, receipt=$3, hold_until=NULL WHERE id=$1`, [o.id, p.id, p.receipt]);
    await issueTickets(db, { id: o.qr_id, org_id: o.org_id }, o);
  } else if (p.status !== "pending" && o.payment_id === p.id) {
    await db.query(`UPDATE ticket_orders SET status='failed', hold_until=NULL WHERE id=$1 AND status='pending'`, [o.id]);
  }
}

/** Link a new STK push to the order and (re)hold its seats, if they are still available. */
export async function holdForPayment(qr: any, p: TicketPayload, orderId: string): Promise<string | null> {
  return system(async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`tickets|${qr.id}`]);
    const o = await one(db, `SELECT * FROM ticket_orders WHERE id=$1 AND qr_id=$2 FOR UPDATE`, [orderId, qr.id]);
    if (!o) return "Order not found";
    const holding = o.status === "pending" && o.hold_until && new Date(o.hold_until) > new Date();
    const sold = soldOutMessage(p, await taken(db, qr.id), o.lines, holding ? o.lines : []);
    if (sold) return sold;
    await db.query(`UPDATE ticket_orders SET status='pending', hold_until=$2 WHERE id=$1`, [o.id, new Date(Date.now() + TICKET_HOLD_MINUTES * 60_000)]);
    return null;
  });
}
export async function linkTicketPayment(orderId: string, paymentId: string): Promise<void> {
  await system((db) => db.query(`UPDATE ticket_orders SET payment_id=$2 WHERE id=$1 AND status='pending'`, [orderId, paymentId]));
}

export async function guestOrder(orderId: string, qrId: string) {
  return system(async (db) => {
    const o = await one(db, `SELECT * FROM ticket_orders WHERE id=$1 AND qr_id=$2`, [orderId, qrId]);
    if (!o) return null;
    // A pending order past its hold with no payment in flight has expired.
    if (o.status === "pending" && o.hold_until && new Date(o.hold_until) < new Date()) {
      const pay = o.payment_id ? await one(db, `SELECT status FROM shop_payments WHERE id=$1`, [o.payment_id]) : null;
      if (!pay || pay.status !== "pending") { await db.query(`UPDATE ticket_orders SET status='expired' WHERE id=$1 AND status='pending'`, [o.id]); o.status = "expired"; }
    }
    const tickets = await many(db, `SELECT * FROM tickets WHERE order_id=$1 ORDER BY number`, [o.id]);
    return { o, tickets };
  });
}

export async function publicTicket(qrId: string, code: string) {
  return system((db) => one(db, `SELECT t.*, o.number AS order_number, o.phone FROM tickets t JOIN ticket_orders o ON o.id=t.order_id WHERE t.code=$1 AND t.qr_id=$2`, [code, qrId]));
}

/** Admit a ticket once. `db` is the dashboard's RLS-scoped transaction or a system one (gate PIN). */
export async function checkIn(db: Db, qrId: string, code: string, by: { userId?: string | null; via: "scanner" | "pin" }): Promise<CheckInResult> {
  const t = await one(db, `UPDATE tickets SET checked_in_at=now(), checked_in_by=$3, checked_in_via=$4 WHERE code=$1 AND qr_id=$2 AND status='valid' AND checked_in_at IS NULL RETURNING id`, [code, qrId, by.userId ?? null, by.via]);
  if (t) {
    const row = mapTicket(await one(db, `${TICKET_SELECT} WHERE t.id=$1`, [t.id]));
    return { ok: true, ticket: row, message: `Admit ${row.holderName} · ${row.typeName}` };
  }
  const any = await one(db, `${TICKET_SELECT} WHERE t.code=$1`, [code]);
  if (!any) return { ok: false, reason: "unknown", message: "Not a ticket for this event" };
  const row = mapTicket(any);
  if (any.qr_id !== qrId) return { ok: false, reason: "other_event", message: "This ticket is for a different event" };
  if (any.status === "void") return { ok: false, reason: "void", ticket: row, message: "This ticket was cancelled" };
  return { ok: false, reason: "already", ticket: row, message: `Already checked in at ${new Date(any.checked_in_at).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Nairobi" })}` };
}

// ------------------------------------------------------------------ dashboard

export async function ticketSummary(db: Db, qr: any): Promise<TicketSummary> {
  const p = readTickets(qr);
  const issued = await many(db, `SELECT type_id, count(*) FILTER (WHERE status='valid')::int AS sold, count(*) FILTER (WHERE checked_in_at IS NOT NULL)::int AS cin FROM tickets WHERE qr_id=$1 GROUP BY 1`, [qr.id]);
  const held = await many(db, `SELECT l->>'typeId' AS tid, sum((l->>'qty')::int)::int AS n FROM ticket_orders o, jsonb_array_elements(o.lines) l WHERE o.qr_id=$1 AND o.status='pending' AND o.hold_until > now() GROUP BY 1`, [qr.id]);
  const r = (await one(db,
    `SELECT (SELECT coalesce(sum(total),0)::int FROM ticket_orders WHERE qr_id=$1 AND status='paid') AS revenue,
            (SELECT count(*)::int FROM ticket_orders WHERE qr_id=$1 AND status='pending' AND hold_until > now()) AS pending,
            (SELECT count(*)::int FROM tickets WHERE org_id=$2 AND created_at >= date_trunc('month', now())) AS month`, [qr.id, qr.org_id]))!;
  const { plan } = await getOrgPlan(db, qr.org_id);
  const types = (p?.ticketTypes ?? []).map((t) => {
    const i = issued.find((x) => x.type_id === t.id);
    return { id: t.id, name: t.name, price: t.price, quantity: t.quantity, sold: i?.sold ?? 0, held: held.find((x) => x.tid === t.id)?.n ?? 0, checkedIn: i?.cin ?? 0 };
  });
  return { types, sold: types.reduce((n, t) => n + t.sold, 0), checkedIn: types.reduce((n, t) => n + t.checkedIn, 0), revenue: r.revenue, ordersPending: r.pending, thisMonth: r.month, limit: plan.limits.ticketsPerMonth };
}

export async function listTicketOrders(db: Db, qrId: string, q: { status?: string; search?: string; page?: number; pageSize?: number }) {
  const where = ["o.qr_id=$1"];
  const vals: unknown[] = [qrId];
  if (q.status) { vals.push(q.status); where.push(`o.status=$${vals.length}`); }
  if (q.search) {
    const s = q.search.trim();
    vals.push(`%${s}%`);
    const ph = normalizeMpesaPhone(s);
    where.push(`(o.name ILIKE $${vals.length} OR o.phone LIKE $${vals.length} OR o.receipt ILIKE $${vals.length}${ph ? ` OR o.phone='${ph}'` : ""}${/^\d{1,7}$/.test(s) ? ` OR o.number=${Number(s)}` : ""})`);
  }
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM ticket_orders o WHERE ${where.join(" AND ")}`, vals))!.n;
  const rows = await many(db, `SELECT o.*, (SELECT count(*)::int FROM tickets t WHERE t.order_id=o.id) AS ticket_count FROM ticket_orders o WHERE ${where.join(" AND ")} ORDER BY o.created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  return { items: rows.map(mapOrder), total, page, pageSize };
}

export async function listTickets(db: Db, qrId: string, q: { search?: string; typeId?: string; checkedIn?: boolean; page?: number; pageSize?: number }) {
  const where = ["t.qr_id=$1"];
  const vals: unknown[] = [qrId];
  if (q.typeId) { vals.push(q.typeId); where.push(`t.type_id=$${vals.length}`); }
  if (q.checkedIn !== undefined) where.push(q.checkedIn ? "t.checked_in_at IS NOT NULL" : "t.checked_in_at IS NULL");
  if (q.search) {
    const s = q.search.trim().replace(/^T-/i, "");
    vals.push(`%${s}%`);
    const ph = normalizeMpesaPhone(s);
    where.push(`(t.holder_name ILIKE $${vals.length} OR o.phone LIKE $${vals.length}${ph ? ` OR o.phone='${ph}'` : ""}${/^\d{1,7}$/.test(s) ? ` OR t.number=${Number(s)}` : ""})`);
  }
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 500);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM tickets t JOIN ticket_orders o ON o.id=t.order_id WHERE ${where.join(" AND ")}`, vals))!.n;
  const rows = await many(db, `${TICKET_SELECT} WHERE ${where.join(" AND ")} ORDER BY t.number LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  return { items: rows.map(mapTicket), total, page, pageSize };
}

export async function setTicketVoided(db: Db, qrId: string, ticketId: string, voided: boolean): Promise<Ticket> {
  const r = await one(db, `UPDATE tickets SET status=$3 WHERE id=$1 AND qr_id=$2 RETURNING id`, [ticketId, qrId, voided ? "void" : "valid"]);
  if (!r) throw notFound("Ticket");
  return mapTicket(await one(db, `${TICKET_SELECT} WHERE t.id=$1`, [ticketId]));
}

/** Complimentary tickets from the dashboard (guests, press, sponsors). They count towards capacity and the plan. */
export async function issueComp(db: Db, qr: any, b: { typeId: string; qty: number; name: string; phone: string }, userId: string) {
  const p = readTickets(qr);
  const t = p?.ticketTypes.find((x) => x.id === b.typeId);
  if (!p || !t) throw badRequest("Choose a ticket type");
  const phone = normalizeMpesaPhone(b.phone) ?? b.phone;
  await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`tickets|${qr.id}`]);
  const q = await quotaLeft(db, qr.org_id);
  if (q.left < b.qty) throw planLimit(`Your ${q.plan.name} plan allows ${q.plan.limits.ticketsPerMonth.toLocaleString("en-KE")} tickets a month. Upgrade to issue more.`, { feature: "ticketsPerMonth", planId: q.plan.id });
  const lines: TicketLine[] = [{ typeId: t.id, name: t.name, price: 0, qty: b.qty }];
  const sold = soldOutMessage(p, await taken(db, qr.id), lines);
  if (sold) throw badRequest(sold);
  const n = (await one(db, `SELECT coalesce(max(number),0)+1 AS n FROM ticket_orders WHERE qr_id=$1`, [qr.id]))!.n;
  const viewToken = randomToken(24);
  const o = (await one(db,
    `INSERT INTO ticket_orders (org_id, qr_id, number, name, phone, lines, total, status, comp, view_token_hash, created_by) VALUES ($1,$2,$3,$4,$5,$6,0,'free',true,$7,$8) RETURNING *`,
    [qr.org_id, qr.id, n, b.name, phone, JSON.stringify(lines), sha256(viewToken), userId]))!;
  await issueTickets(db, qr, o);
  return { order: mapOrder({ ...o, ticket_count: b.qty }), link: `${shortUrl(qr.short_code)}/t/${o.id}?k=${encodeURIComponent(viewToken)}` };
}

export async function attendeesCsv(db: Db, qr: any) {
  const all = await allPages((page) => listTickets(db, qr.id, { page, pageSize: 500 }));
  return toCsv(["Ticket", "Type", "Name", "Phone", "Order", "Status", "Checked in"], all.map((t) => [ticketRef(t.number), t.typeName, t.holderName, t.phone, t.orderNumber, t.status, t.checkedInAt]));
}
