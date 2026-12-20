import { complaintRef, reviewPayload, type FeedbackEntry, type FeedbackInput, type FeedbackStatus, type FeedbackSummary, type ReviewPayload } from "@qr/shared";
import { many, one, system, type Db } from "../db.js";
import { notFound } from "../errors.js";
import { randomToken, sha256 } from "../security.js";
import { getOrgPlan } from "./plans.js";
import { notify, once } from "./notifications.js";
import { deviceHash, ipHash } from "./publicKit.js";
import { allPages, toCsv } from "./csv.js";
import { monthlyQuotaOk } from "./toolkit.js";

export function readReview(qr: { payload: unknown }): ReviewPayload | null {
  const r = reviewPayload.safeParse(qr.payload);
  return r.success ? r.data : null;
}

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

export function mapFeedback(r: any): FeedbackEntry {
  return {
    id: r.id, qrId: r.qr_id, reference: r.reference, kind: r.kind, rating: r.rating, category: r.category, comment: r.comment,
    name: r.name, phone: r.phone, email: r.email, status: r.status, response: r.response, internalNote: r.internal_note,
    createdAt: iso(r.created_at)!, resolvedAt: iso(r.resolved_at),
  };
}

export interface FeedbackQuery { kind?: "review" | "complaint"; status?: FeedbackStatus; rating?: number; search?: string; page?: number; pageSize?: number }

export async function listFeedback(db: Db, qrId: string, q: FeedbackQuery) {
  const where = ["qr_id=$1"];
  const vals: unknown[] = [qrId];
  const add = (sql: string, v: unknown) => { vals.push(v); where.push(sql.replace("?", `$${vals.length}`)); };
  if (q.kind) add("kind=?", q.kind);
  if (q.status) add("status=?", q.status);
  if (q.rating) add("rating=?", q.rating);
  if (q.search) add("(comment ILIKE '%' || ? || '%' OR name ILIKE '%' || ? || '%' OR phone LIKE '%' || ? || '%')".replace(/\?/g, () => `$${vals.length}`), q.search.trim());
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM feedback_entries WHERE ${where.join(" AND ")}`, vals))!.n;
  const rows = await many(db, `SELECT * FROM feedback_entries WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  return { items: rows.map(mapFeedback), total, page, pageSize };
}

export async function feedbackSummary(db: Db, qr: any, days = 30): Promise<FeedbackSummary> {
  const t = (await one(db,
    `SELECT count(*) FILTER (WHERE kind='review')::int AS reviews, count(*) FILTER (WHERE kind='complaint')::int AS complaints,
            count(*) FILTER (WHERE kind='complaint' AND status <> 'resolved')::int AS open,
            round(avg(rating)::numeric, 2)::float AS avg, count(*) FILTER (WHERE rating >= 4)::int AS happy,
            count(*) FILTER (WHERE rating=1)::int AS r1, count(*) FILTER (WHERE rating=2)::int AS r2, count(*) FILTER (WHERE rating=3)::int AS r3,
            count(*) FILTER (WHERE rating=4)::int AS r4, count(*) FILTER (WHERE rating=5)::int AS r5
     FROM feedback_entries WHERE qr_id=$1`, [qr.id]))!;
  const cats = await many(db,
    `SELECT category, count(*)::int AS n, round(avg(rating)::numeric, 2)::float AS avg FROM feedback_entries WHERE qr_id=$1 AND category IS NOT NULL AND category <> '' GROUP BY category ORDER BY n DESC`, [qr.id]);
  const series = await many(db,
    `SELECT to_char(d, 'YYYY-MM-DD') AS date,
            count(f.id) FILTER (WHERE f.kind='review')::int AS reviews, round(avg(f.rating)::numeric, 2)::float AS avg,
            count(f.id) FILTER (WHERE f.kind='complaint')::int AS complaints
     FROM generate_series((now() AT TIME ZONE 'Africa/Nairobi')::date - ($2::int - 1), (now() AT TIME ZONE 'Africa/Nairobi')::date, interval '1 day') d
     LEFT JOIN feedback_entries f ON f.qr_id=$1 AND (f.created_at AT TIME ZONE 'Africa/Nairobi')::date = d::date
     GROUP BY d ORDER BY d`, [qr.id, days]);
  const { plan } = await getOrgPlan(db, qr.org_id);
  const month = (await one(db, `SELECT count(*)::int AS n FROM feedback_entries WHERE org_id=$1 AND created_at >= date_trunc('month', now())`, [qr.org_id]))!.n;
  return {
    reviews: t.reviews, complaints: t.complaints, openComplaints: t.open, averageRating: t.avg,
    happyPercent: t.reviews ? Math.round((t.happy / t.reviews) * 100) : null,
    distribution: { 1: t.r1, 2: t.r2, 3: t.r3, 4: t.r4, 5: t.r5 },
    byCategory: cats.map((c) => ({ category: c.category, count: c.n, average: c.avg })),
    series: series.map((r) => ({ date: r.date, reviews: r.reviews, average: r.avg, complaints: r.complaints })),
    thisMonth: month, limit: plan.limits.feedbackPerMonth,
  };
}

export async function updateFeedback(db: Db, qrId: string, id: string, b: { status?: FeedbackStatus; response?: string | null; internalNote?: string | null }): Promise<FeedbackEntry> {
  const cur = await one(db, `SELECT * FROM feedback_entries WHERE id=$1 AND qr_id=$2`, [id, qrId]);
  if (!cur) throw notFound("Feedback");
  const status = b.status ?? cur.status;
  const r = await one(db,
    `UPDATE feedback_entries SET status=$3, response=$4, internal_note=$5,
       resolved_at = CASE WHEN $3='resolved' THEN coalesce(resolved_at, now()) ELSE NULL END
     WHERE id=$1 AND qr_id=$2 RETURNING *`,
    [id, qrId, status, b.response !== undefined ? b.response || null : cur.response, b.internalNote !== undefined ? b.internalNote || null : cur.internal_note]);
  return mapFeedback(r);
}

export async function feedbackCsv(db: Db, qrId: string): Promise<string> {
  const all = await allPages((page) => listFeedback(db, qrId, { page, pageSize: 200 }));
  return toCsv(["Date", "Reference", "Type", "Rating", "Category", "Comment", "Name", "Phone", "Email", "Status", "Reply to customer", "Internal note"],
    all.map((f) => [f.createdAt, f.kind === "complaint" ? complaintRef(f.reference) : f.reference, f.kind, f.rating, f.category, f.comment, f.name, f.phone, f.email, f.status, f.response, f.internalNote]));
}

// ---------------- customers ----------------

export type FeedbackOutcome =
  | { ok: true; id: string; reference: number; viewToken: string }
  | { ok: false; reason: "duplicate" | "flood" | "limit" };

/** Store one review or complaint. Reviews: one per phone per code every 12 hours. Complaints: five a day. */
export async function submitFeedback(qr: any, p: ReviewPayload, v: FeedbackInput, device: string, ip: string): Promise<FeedbackOutcome> {
  const dHash = deviceHash(`fb|${qr.id}`, device);
  const iHash = ipHash("feedback", ip);
  const viewToken = randomToken(24);
  return system(async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`fb|${qr.id}`]);
    if (v.kind === "review" && (await one(db, `SELECT 1 FROM feedback_entries WHERE qr_id=$1 AND device_hash=$2 AND kind='review' AND created_at > now() - interval '12 hours'`, [qr.id, dHash])))
      return { ok: false as const, reason: "duplicate" as const };
    if (v.kind === "complaint" && (await one(db, `SELECT count(*)::int AS n FROM feedback_entries WHERE qr_id=$1 AND device_hash=$2 AND kind='complaint' AND created_at > now() - interval '1 day'`, [qr.id, dHash]))!.n >= 5)
      return { ok: false as const, reason: "flood" as const };
    if ((await one(db, `SELECT count(*)::int AS n FROM feedback_entries WHERE ip_hash=$1 AND created_at > now() - interval '10 minutes'`, [iHash]))!.n >= 60)
      return { ok: false as const, reason: "flood" as const };
    if (!(await monthlyQuotaOk(db, qr, { limit: "feedbackPerMonth", table: "feedback_entries", what: "reviews and complaints", mark: "feedback" })))
      return { ok: false as const, reason: "limit" as const };
    const ref = (await one(db, `SELECT coalesce(max(reference),0)+1 AS n FROM feedback_entries WHERE qr_id=$1`, [qr.id]))!.n;
    const r = await one(db,
      `INSERT INTO feedback_entries (org_id, qr_id, reference, kind, rating, category, comment, name, phone, email, view_token_hash, device_hash, ip_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [qr.org_id, qr.id, ref, v.kind, v.rating, v.category || null, v.comment || null, v.name || null, v.phone || null, v.email || null, sha256(viewToken), dHash, iHash]);
    const link = `/codes/${qr.id}`;
    if (v.kind === "complaint") {
      await notify(db, qr.org_id, { roles: ["owner", "admin"] }, {
        type: "feedback.complaint", email: true, link, title: `New complaint ${complaintRef(ref)} at ${p.title}`,
        body: `${v.category ? `${v.category}: ` : ""}${v.comment.slice(0, 300)}${v.name ? `\nFrom ${v.name}` : ""}${v.phone ? ` · ${v.phone}` : ""}${v.email ? ` · ${v.email}` : ""}`,
      });
    } else if (p.alertAtOrBelow > 0 && v.rating != null && v.rating <= p.alertAtOrBelow) {
      // At most one low-rating alert per code per hour, so a bad evening doesn't flood inboxes.
      await once(db, qr.org_id, `fb-low-${qr.id}-${new Date().toISOString().slice(0, 13)}`, () =>
        notify(db, qr.org_id, { roles: ["owner", "admin"] }, {
          type: "feedback.low_rating", email: true, link, title: `${v.rating}-star review at ${p.title}`,
          body: `${v.comment ? `"${v.comment.slice(0, 300)}"` : "No comment left."}${v.name || v.phone ? `\nContact: ${[v.name, v.phone, v.email].filter(Boolean).join(" · ")}` : ""}`,
        }));
    }
    return { ok: true as const, id: r!.id, reference: ref, viewToken };
  });
}

export async function feedbackForCustomer(id: string, qrId: string) {
  return system((db) => one(db, `SELECT * FROM feedback_entries WHERE id=$1 AND qr_id=$2`, [id, qrId]));
}
