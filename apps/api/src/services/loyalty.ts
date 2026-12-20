import { loyaltyPayload, normalizeMpesaPhone, type LoyaltyEvent, type LoyaltyMember, type LoyaltyPayload, type LoyaltySummary } from "@qr/shared";
import { many, one, system, type Db } from "../db.js";
import { conflict, notFound } from "../errors.js";
import { randomToken, sha256 } from "../security.js";
import { getOrgPlan, unlimited } from "./plans.js";
import { allPages, toCsv } from "./csv.js";
import { eatDayStart, ipHash } from "./publicKit.js";

export function readLoyalty(qr: { payload: unknown }): LoyaltyPayload | null {
  const r = loyaltyPayload.safeParse(qr.payload);
  return r.success ? r.data : null;
}

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

export function mapMember(r: any, required: number): LoyaltyMember {
  return {
    id: r.id, number: r.number, name: r.name, phone: r.phone, stamps: r.stamps, lifetimeStamps: r.lifetime_stamps, rewardsRedeemed: r.rewards_redeemed,
    rewardReady: r.stamps >= required, lastVisitAt: iso(r.last_visit_at), createdAt: iso(r.created_at)!,
  };
}

export async function listMembers(db: Db, qr: any, q: { search?: string; ready?: boolean; page?: number; pageSize?: number }) {
  const p = readLoyalty(qr);
  const req = p?.stampsRequired ?? 10;
  const where = ["qr_id=$1"];
  const vals: unknown[] = [qr.id];
  if (q.search) {
    const s = q.search.trim();
    const phone = normalizeMpesaPhone(s);
    vals.push(`%${s}%`);
    where.push(`(name ILIKE $${vals.length} OR phone LIKE $${vals.length}${phone ? ` OR phone = '${phone}'` : ""}${/^\d{1,6}$/.test(s) ? ` OR number = ${Number(s)}` : ""})`);
  }
  if (q.ready) { vals.push(req); where.push(`stamps >= $${vals.length}`); }
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
  const page = Math.max(q.page ?? 1, 1);
  const total = (await one(db, `SELECT count(*)::int AS n FROM loyalty_cards WHERE ${where.join(" AND ")}`, vals))!.n;
  const rows = await many(db, `SELECT * FROM loyalty_cards WHERE ${where.join(" AND ")} ORDER BY coalesce(last_visit_at, created_at) DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, vals);
  return { items: rows.map((r) => mapMember(r, req)), total, page, pageSize };
}

export async function loyaltySummary(db: Db, qr: any): Promise<LoyaltySummary> {
  const p = readLoyalty(qr);
  const r = (await one(db,
    `SELECT (SELECT count(*)::int FROM loyalty_cards WHERE qr_id=$1) AS members,
            (SELECT count(*)::int FROM loyalty_cards WHERE qr_id=$1 AND created_at >= date_trunc('month', now())) AS new_month,
            (SELECT count(*)::int FROM loyalty_cards WHERE qr_id=$1 AND stamps >= $3) AS ready,
            (SELECT coalesce(sum(count),0)::int FROM loyalty_events WHERE qr_id=$1 AND kind='stamp' AND created_at >= $2) AS stamps_today,
            (SELECT coalesce(sum(count),0)::int FROM loyalty_events WHERE qr_id=$1 AND kind='stamp' AND created_at >= date_trunc('month', now())) AS stamps_month,
            (SELECT count(*)::int FROM loyalty_events WHERE qr_id=$1 AND kind='redeem' AND created_at >= date_trunc('month', now())) AS redeemed_month`,
    [qr.id, eatDayStart(), p?.stampsRequired ?? 10]))!;
  const { plan } = await getOrgPlan(db, qr.org_id);
  return { members: r.members, newThisMonth: r.new_month, stampsToday: r.stamps_today, stampsThisMonth: r.stamps_month, rewardsReady: r.ready, rewardsRedeemedThisMonth: r.redeemed_month, membersLimit: plan.limits.loyaltyMembers };
}

export async function memberEvents(db: Db, qrId: string, cardId: string): Promise<LoyaltyEvent[]> {
  const rows = await many(db, `SELECT e.*, u.name AS by_name FROM loyalty_events e LEFT JOIN users u ON u.id=e.by_user_id WHERE e.qr_id=$1 AND e.card_id=$2 AND e.kind <> 'pin_fail' ORDER BY e.created_at DESC LIMIT 100`, [qrId, cardId]);
  return rows.map((r) => ({ id: r.id, kind: r.kind, count: r.count, via: r.via, byName: r.by_name, createdAt: iso(r.created_at)! }));
}

export type StampOutcome = { ok: true; card: any } | { ok: false; status: number; message: string };

/**
 * Add stamps or redeem a full card. Runs in the caller's transaction (dashboard: RLS-scoped; staff PIN: system).
 * The daily stamp cap applies to both, so a leaked PIN can't fill a card in one go.
 */
export async function applyLoyalty(db: Db, qr: any, cardId: string, action: { kind: "stamp"; count: number } | { kind: "redeem" }, by: { via: "pin" | "dashboard"; userId?: string | null; ip?: string }): Promise<StampOutcome> {
  const p = readLoyalty(qr);
  if (!p) return { ok: false, status: 409, message: "This loyalty programme isn't set up correctly." };
  const card = await one(db, `SELECT * FROM loyalty_cards WHERE id=$1 AND qr_id=$2 FOR UPDATE`, [cardId, qr.id]);
  if (!card) return { ok: false, status: 404, message: "Card not found" };
  if (action.kind === "stamp") {
    const today = (await one(db, `SELECT coalesce(sum(count),0)::int AS n FROM loyalty_events WHERE card_id=$1 AND kind='stamp' AND created_at >= $2`, [cardId, eatDayStart()]))!.n;
    const room = p.maxStampsPerDay - today;
    if (room <= 0) return { ok: false, status: 409, message: `This card already got ${p.maxStampsPerDay === 1 ? "its stamp" : `${p.maxStampsPerDay} stamps`} today.` };
    const n = Math.min(action.count, room);
    await db.query(`UPDATE loyalty_cards SET stamps=stamps+$2, lifetime_stamps=lifetime_stamps+$2, last_visit_at=now() WHERE id=$1`, [cardId, n]);
    await db.query(`INSERT INTO loyalty_events (org_id, qr_id, card_id, kind, count, via, by_user_id, ip_hash) VALUES ($1,$2,$3,'stamp',$4,$5,$6,$7)`, [qr.org_id, qr.id, cardId, n, by.via, by.userId ?? null, by.ip ? ipHash("loyalty", by.ip) : null]);
  } else {
    if (card.stamps < p.stampsRequired) return { ok: false, status: 409, message: `The card needs ${p.stampsRequired - card.stamps} more stamp${p.stampsRequired - card.stamps === 1 ? "" : "s"} first.` };
    await db.query(`UPDATE loyalty_cards SET stamps=stamps-$2, rewards_redeemed=rewards_redeemed+1, last_visit_at=now() WHERE id=$1`, [cardId, p.stampsRequired]);
    await db.query(`INSERT INTO loyalty_events (org_id, qr_id, card_id, kind, count, via, by_user_id, ip_hash) VALUES ($1,$2,$3,'redeem',$4,$5,$6,$7)`, [qr.org_id, qr.id, cardId, p.stampsRequired, by.via, by.userId ?? null, by.ip ? ipHash("loyalty", by.ip) : null]);
  }
  return { ok: true, card: await one(db, `SELECT * FROM loyalty_cards WHERE id=$1`, [cardId]) };
}

export async function membersCsv(db: Db, qr: any): Promise<string> {
  const all = await allPages((page) => listMembers(db, qr, { page, pageSize: 200 }));
  return toCsv(["Card", "Name", "Phone", "Stamps", "Reward ready", "Lifetime stamps", "Rewards redeemed", "Last visit", "Joined"],
    all.map((m) => [m.number, m.name, m.phone, m.stamps, m.rewardReady ? "yes" : "no", m.lifetimeStamps, m.rewardsRedeemed, m.lastVisitAt, m.createdAt]));
}

// ---------------- customers ----------------

export type JoinOutcome = { ok: true; cardId: string; token: string } | { ok: false; status: number; message: string; exists?: boolean };

/** Create a card for a phone number. A number that already has a card can only be restored with the staff PIN. */
export async function joinLoyalty(qr: any, name: string, phone: string, restore: boolean): Promise<JoinOutcome> {
  const token = randomToken(24);
  return system(async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`loyalty|${qr.id}`]);
    const existing = await one(db, `SELECT id FROM loyalty_cards WHERE qr_id=$1 AND phone=$2`, [qr.id, phone]);
    if (existing) {
      if (!restore) return { ok: false as const, status: 409, exists: true, message: "This number already has a card. Ask a staff member to restore it on this phone with their PIN." };
      await db.query(`UPDATE loyalty_cards SET card_token_hash=$2 WHERE id=$1`, [existing.id, sha256(token)]);
      return { ok: true as const, cardId: existing.id, token };
    }
    const { plan } = await getOrgPlan(db, qr.org_id);
    const max = plan.limits.loyaltyMembers;
    const used = (await one(db, `SELECT count(*)::int AS n FROM loyalty_cards WHERE org_id=$1`, [qr.org_id]))!.n;
    if (!unlimited(max) && used >= max) return { ok: false as const, status: 503, message: "This loyalty programme is full right now. Please ask at the counter." };
    const n = (await one(db, `SELECT coalesce(max(number),0)+1 AS n FROM loyalty_cards WHERE qr_id=$1`, [qr.id]))!.n;
    const r = await one(db, `INSERT INTO loyalty_cards (org_id, qr_id, number, name, phone, card_token_hash) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [qr.org_id, qr.id, n, name || null, phone, sha256(token)]);
    return { ok: true as const, cardId: r!.id, token };
  });
}

export async function cardByToken(qrId: string, token: string | null) {
  if (!token || token.length > 80) return null;
  return system((db) => one(db, `SELECT * FROM loyalty_cards WHERE qr_id=$1 AND card_token_hash=$2`, [qrId, sha256(token)]));
}

