import { normalizeMpesaPhone, queueLabel, queuePayload, type QueuePayload, type QueueTicket, type QueueToday } from "@qr/shared";
import { many, one, system, type Db } from "../db.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { randomToken, sha256 } from "../security.js";
import { getOrgPlan, unlimited } from "./plans.js";
import { notify, once } from "./notifications.js";
import { allPages, toCsv } from "./csv.js";
import { eatDate } from "./attendance.js";
import { ipHash } from "./publicKit.js";
import { sendSms, smsConfigured, smsUsedThisMonth } from "./sms.js";
import { shortUrl } from "./qr.js";

export function readQueue(qr: { payload: unknown }): QueuePayload | null {
  const r = queuePayload.safeParse(qr.payload);
  return r.success ? r.data : null;
}

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
export const today = () => eatDate(new Date());
/** A Postgres DATE (parsed by pg as local midnight) back to YYYY-MM-DD. */
export const dayStr = (d: unknown): string => {
  if (typeof d === "string") return d.slice(0, 10);
  const x = d as Date;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

export function mapTicket(r: any, prefix: string): QueueTicket {
  return { id: r.id, number: r.number, label: queueLabel(prefix, r.number), name: r.name, phone: r.phone, status: r.status, counter: r.counter, calledAt: iso(r.called_at), servedAt: iso(r.served_at), recalls: r.recalls, createdAt: iso(r.created_at)! };
}

/** A text to send once the transaction that decided it has committed. */
export interface PendingSms { orgId: string; qrId: string; refId: string; to: string; message: string }
export async function flushSms(list: PendingSms[]) {
  for (const m of list) await sendSms(m);
}

export const trackUrl = (shortCode: string, ticketId: string, token: string) => `${shortUrl(shortCode)}/q/${ticketId}?k=${encodeURIComponent(token)}`;

export type JoinOutcome = { ok: true; ticket: any; token: string | null; existing: boolean; sms: PendingSms[] } | { ok: false; status: number; message: string };

/** Take a number. One active ticket per phone (browser) per day; walk-ins added by staff skip that check. */
export async function joinQueue(qr: any, p: QueuePayload, b: { name: string | null; phone: string | null; device?: string | null; ip?: string; userId?: string | null; code?: string }): Promise<JoinOutcome> {
  const token = randomToken(24);
  return system(async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`queue|${qr.id}`]);
    const day = today();
    if (b.device) {
      const mine = await one(db, `SELECT * FROM queue_tickets WHERE qr_id=$1 AND day=$2 AND device_hash=$3 AND status IN ('waiting','called') ORDER BY number DESC LIMIT 1`, [qr.id, day, b.device]);
      if (mine) return { ok: true as const, ticket: mine, token: null, existing: true, sms: [] };
    }
    if (b.ip) {
      const recent = (await one(db, `SELECT count(*)::int AS n FROM queue_tickets WHERE ip_hash=$1 AND created_at > now() - interval '10 minutes'`, [ipHash("queue", b.ip)]))!.n;
      if (recent >= 8) return { ok: false as const, status: 429, message: "Too many numbers from this network. Please wait a few minutes." };
    }
    if (p.maxWaiting > 0) {
      const waiting = (await one(db, `SELECT count(*)::int AS n FROM queue_tickets WHERE qr_id=$1 AND day=$2 AND status='waiting'`, [qr.id, day]))!.n;
      if (waiting >= p.maxWaiting) return { ok: false as const, status: 409, message: "The queue is full right now. Please try again a little later." };
    }
    const { plan } = await getOrgPlan(db, qr.org_id);
    const max = plan.limits.queueTicketsPerMonth;
    if (!unlimited(max)) {
      const used = (await one(db, `SELECT count(*)::int AS n FROM queue_tickets WHERE org_id=$1 AND created_at >= date_trunc('month', now())`, [qr.org_id]))!.n;
      if (used >= max) {
        await once(db, qr.org_id, `queue-quota-${new Date().toISOString().slice(0, 7)}`, () =>
          notify(db, qr.org_id, { roles: ["owner", "admin"] }, {
            type: "queue.quota_reached", email: true, link: "/billing", title: "Your queues reached this month's limit",
            body: `"${qr.name}" turned someone away because your ${plan.name} plan allows ${max.toLocaleString("en-KE")} queue tickets a month. Upgrade to keep the queue running.`,
          }));
        return { ok: false as const, status: 503, message: "This queue can't give out more numbers right now. Please ask at the desk." };
      }
    }
    const n = (await one(db, `SELECT coalesce(max(number),0)+1 AS n FROM queue_tickets WHERE qr_id=$1 AND day=$2`, [qr.id, day]))!.n;
    const t = (await one(db,
      `INSERT INTO queue_tickets (org_id, qr_id, day, number, name, phone, view_token_hash, device_hash, ip_hash, added_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [qr.org_id, qr.id, day, n, b.name, b.phone, sha256(token), b.device ?? null, b.ip ? ipHash("queue", b.ip) : null, b.userId ?? null]))!;
    const sms: PendingSms[] = [];
    if (p.smsEnabled && b.phone) {
      const ahead = (await one(db, `SELECT count(*)::int AS n FROM queue_tickets WHERE qr_id=$1 AND day=$2 AND status='waiting' AND number < $3`, [qr.id, day, n]))!.n;
      sms.push({ orgId: qr.org_id, qrId: qr.id, refId: t.id, to: b.phone, message: `${p.title}: your number is ${queueLabel(p.prefix, n)}. ${ahead === 0 ? "You're next." : `${ahead} ahead of you.`} We'll text you when it's nearly your turn. Track: ${trackUrl(qr.short_code ?? b.code, t.id, token)}` });
    }
    return { ok: true as const, ticket: t, token, existing: false, sms };
  });
}

export async function guestTicket(qrId: string, ticketId: string | null, token: string) {
  if (!token) return null;
  return system((db) => one(db, `SELECT * FROM queue_tickets WHERE qr_id=$1 AND view_token_hash=$2${ticketId ? " AND id=$3" : ""} ORDER BY created_at DESC LIMIT 1`, ticketId ? [qrId, sha256(token), ticketId] : [qrId, sha256(token)]));
}

/** Minutes between calls today (needs at least 2 calls), for wait estimates. */
async function avgCallGap(db: Db, qrId: string, day: string): Promise<number | null> {
  const r = await one(db, `SELECT count(*)::int AS n, extract(epoch FROM max(called_at) - min(called_at)) AS span FROM queue_tickets WHERE qr_id=$1 AND day=$2 AND called_at IS NOT NULL`, [qrId, day]);
  return r && r.n >= 2 ? Number(r.span) / 60 / (r.n - 1) : null;
}

export async function guestView(t: any) {
  return system(async (db) => {
    const ahead = t.status === "waiting" ? (await one(db, `SELECT count(*)::int AS n FROM queue_tickets WHERE qr_id=$1 AND day=$2 AND status='waiting' AND number < $3`, [t.qr_id, dayStr(t.day), t.number]))!.n : 0;
    const serving = await many(db, `SELECT number, counter FROM queue_tickets WHERE qr_id=$1 AND day=$2 AND status='called' ORDER BY called_at DESC LIMIT 5`, [t.qr_id, dayStr(t.day)]);
    return { ahead, serving, avgGap: await avgCallGap(db, t.qr_id, dayStr(t.day)) };
  });
}

export async function leaveQueue(qrId: string, ticketId: string): Promise<void> {
  await system((db) => db.query(`UPDATE queue_tickets SET status='cancelled' WHERE id=$1 AND qr_id=$2 AND status='waiting'`, [ticketId, qrId]));
}

/** After someone is called, text whoever is now `notifyAhead` places from the front (once per ticket). */
async function nearSms(db: Db, qr: any, p: QueuePayload, day: string): Promise<PendingSms[]> {
  if (!p.smsEnabled || p.notifyAhead <= 0) return [];
  const t = await one(db, `SELECT * FROM queue_tickets WHERE qr_id=$1 AND day=$2 AND status='waiting' ORDER BY number OFFSET $3 LIMIT 1`, [qr.id, day, p.notifyAhead - 1]);
  const due = await many(db, `SELECT * FROM queue_tickets WHERE qr_id=$1 AND day=$2 AND status='waiting' AND NOT near_sms_sent AND phone IS NOT NULL AND number <= $3`, [qr.id, day, t?.number ?? 2_000_000_000]);
  if (!due.length) return [];
  await db.query(`UPDATE queue_tickets SET near_sms_sent=true WHERE id = ANY($1::uuid[])`, [due.map((d) => d.id)]);
  return due.map((d) => ({ orgId: qr.org_id, qrId: qr.id, refId: d.id, to: d.phone, message: `${p.title}: ${queueLabel(p.prefix, d.number)}, it's almost your turn. Please come back now.` }));
}

const calledSms = (qr: any, p: QueuePayload, t: any): PendingSms[] =>
  p.smsEnabled && t.phone ? [{ orgId: qr.org_id, qrId: qr.id, refId: t.id, to: t.phone, message: `${p.title}: it's your turn! Number ${queueLabel(p.prefix, t.number)}, please go to ${t.counter ?? "the counter"}.` }] : [];

function checkCounter(p: QueuePayload, counter: string | null | undefined): string | null {
  if (!counter) return p.counters.length ? p.counters[0]! : null;
  if (p.counters.length && !p.counters.includes(counter)) throw badRequest(`"${counter}" isn't one of this queue's counters`);
  return counter;
}

/** Call the next waiting number to a counter. */
export async function callNext(db: Db, qr: any, counter: string | null | undefined): Promise<{ ticket: QueueTicket | null; sms: PendingSms[] }> {
  const p = readQueue(qr);
  if (!p) throw badRequest("This queue isn't set up correctly");
  const c = checkCounter(p, counter);
  const day = today();
  // Whoever was at this counter is now done.
  await db.query(`UPDATE queue_tickets SET status='served', served_at=now() WHERE qr_id=$1 AND day=$2 AND status='called' AND counter IS NOT DISTINCT FROM $3`, [qr.id, day, c]);
  const t = await one(db, `SELECT * FROM queue_tickets WHERE qr_id=$1 AND day=$2 AND status='waiting' ORDER BY number LIMIT 1 FOR UPDATE SKIP LOCKED`, [qr.id, day]);
  if (!t) return { ticket: null, sms: [] };
  const called = (await one(db, `UPDATE queue_tickets SET status='called', counter=$2, called_at=now() WHERE id=$1 RETURNING *`, [t.id, c]))!;
  return { ticket: mapTicket(called, p.prefix), sms: [...calledSms(qr, p, called), ...(await nearSms(db, qr, p, day))] };
}

export async function ticketAction(db: Db, qr: any, ticketId: string, action: "call" | "recall" | "served" | "no_show" | "cancel" | "requeue", counter?: string | null): Promise<{ ticket: QueueTicket; sms: PendingSms[] }> {
  const p = readQueue(qr);
  if (!p) throw badRequest("This queue isn't set up correctly");
  const t = await one(db, `SELECT * FROM queue_tickets WHERE id=$1 AND qr_id=$2 FOR UPDATE`, [ticketId, qr.id]);
  if (!t) throw notFound("Ticket");
  const allowed: Record<string, string[]> = { call: ["waiting"], recall: ["called"], served: ["called", "waiting"], no_show: ["called", "waiting"], cancel: ["waiting", "called"], requeue: ["no_show", "cancelled"] };
  if (!allowed[action]!.includes(t.status)) throw conflict(`Can't do that to a ticket that is ${t.status.replace("_", " ")}`);
  let r: any;
  let sms: PendingSms[] = [];
  switch (action) {
    case "call": {
      const c = checkCounter(p, counter);
      await db.query(`UPDATE queue_tickets SET status='served', served_at=now() WHERE qr_id=$1 AND day=$2 AND status='called' AND counter IS NOT DISTINCT FROM $3`, [qr.id, dayStr(t.day), c]);
      r = await one(db, `UPDATE queue_tickets SET status='called', counter=$2, called_at=now() WHERE id=$1 RETURNING *`, [t.id, c]);
      sms = [...calledSms(qr, p, r), ...(await nearSms(db, qr, p, dayStr(t.day)))];
      break;
    }
    case "recall": r = await one(db, `UPDATE queue_tickets SET recalls=recalls+1, called_at=now() WHERE id=$1 RETURNING *`, [t.id]); sms = calledSms(qr, p, r); break;
    case "served": r = await one(db, `UPDATE queue_tickets SET status='served', served_at=now() WHERE id=$1 RETURNING *`, [t.id]); break;
    case "no_show": r = await one(db, `UPDATE queue_tickets SET status='no_show' WHERE id=$1 RETURNING *`, [t.id]); break;
    case "cancel": r = await one(db, `UPDATE queue_tickets SET status='cancelled' WHERE id=$1 RETURNING *`, [t.id]); break;
    case "requeue": r = await one(db, `UPDATE queue_tickets SET status='waiting', counter=NULL, called_at=NULL WHERE id=$1 RETURNING *`, [t.id]); break;
  }
  return { ticket: mapTicket(r, p.prefix), sms };
}

export async function queueToday(db: Db, qr: any): Promise<QueueToday> {
  const p = readQueue(qr);
  const prefix = p?.prefix ?? "A";
  const day = today();
  const rows = await many(db, `SELECT * FROM queue_tickets WHERE qr_id=$1 AND day=$2 ORDER BY number`, [qr.id, day]);
  const w = await one(db, `SELECT avg(extract(epoch FROM called_at - created_at))/60 AS m FROM queue_tickets WHERE qr_id=$1 AND day=$2 AND called_at IS NOT NULL`, [qr.id, day]);
  const { plan } = await getOrgPlan(db, qr.org_id);
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  return {
    date: day,
    waiting: rows.filter((r) => r.status === "waiting").map((r) => mapTicket(r, prefix)),
    called: rows.filter((r) => r.status === "called").sort((a, b) => +new Date(b.called_at) - +new Date(a.called_at)).map((r) => mapTicket(r, prefix)),
    served: count("served"), noShow: count("no_show"), cancelled: count("cancelled"), issued: rows.length,
    avgWaitMinutes: w?.m == null ? null : Math.round(Number(w.m)),
    sms: { enabled: !!p?.smsEnabled, configured: smsConfigured(), sentThisMonth: await smsUsedThisMonth(db, qr.org_id), limit: plan.limits.smsPerMonth },
  };
}

export async function listQueueHistory(db: Db, qr: any, q: { from: string; to: string; page?: number; pageSize?: number }) {
  const prefix = readQueue(qr)?.prefix ?? "A";
  const pageSize = Math.min(Math.max(q.pageSize ?? 100, 1), 500);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM queue_tickets WHERE qr_id=$1 AND day BETWEEN $2 AND $3`, [qr.id, q.from, q.to]))!.n;
  const rows = await many(db, `SELECT * FROM queue_tickets WHERE qr_id=$1 AND day BETWEEN $2 AND $3 ORDER BY day DESC, number DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, [qr.id, q.from, q.to]);
  return { items: rows.map((r) => ({ ...mapTicket(r, prefix), day: dayStr(r.day) })), total, page, pageSize };
}

export async function queueCsv(db: Db, qr: any, from: string, to: string) {
  const all = await allPages((page) => listQueueHistory(db, qr, { from, to, page, pageSize: 500 }));
  const mins = (a: string | null, b: string | null) => (a && b ? Math.round((+new Date(b) - +new Date(a)) / 60000) : "");
  return toCsv(["Date", "Number", "Name", "Phone", "Status", "Counter", "Joined", "Called", "Served", "Wait (min)"],
    all.map((t) => [t.day, t.label, t.name, t.phone, t.status, t.counter, t.createdAt, t.calledAt, t.servedAt, mins(t.createdAt, t.calledAt)]));
}

export const cleanPhone = (raw: string) => (raw ? normalizeMpesaPhone(raw) : null);

/** This phone's ticket in today's queue (waiting or called), if any. */
export async function ticketByDevice(qrId: string, device: string) {
  return system((db) => one(db, `SELECT * FROM queue_tickets WHERE qr_id=$1 AND day=$2 AND device_hash=$3 ORDER BY (status IN ('waiting','called')) DESC, number DESC LIMIT 1`, [qrId, today(), device]));
}
