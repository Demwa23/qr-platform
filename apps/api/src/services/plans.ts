import type { Plan, PlanLimits, Usage, Subscription } from "@qr/shared";
import type { Db } from "../db.js";
import { one, many } from "../db.js";
import { planLimit } from "../errors.js";

export function mapPlan(r: any): Plan {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    priceUsdCents: r.price_usd_cents,
    priceKes: r.price_kes,
    interval: "month",
    limits: r.limits as PlanLimits,
    isActive: r.is_active,
    sortOrder: r.sort_order,
  };
}

export async function listPlans(db: Db, includeInactive = false): Promise<Plan[]> {
  const rows = await many(db, `SELECT * FROM plans ${includeInactive ? "" : "WHERE is_active"} ORDER BY sort_order`);
  return rows.map(mapPlan);
}

export async function getPlan(db: Db, id: string): Promise<Plan | null> {
  const r = await one(db, `SELECT * FROM plans WHERE id=$1`, [id]);
  return r ? mapPlan(r) : null;
}

/** The plan currently in force for an org. Lapsed paid plans fall back to free. */
export async function getOrgPlan(db: Db, orgId: string): Promise<{ plan: Plan; subscription: Subscription }> {
  const sub = await one(db, `SELECT * FROM subscriptions WHERE org_id=$1`, [orgId]);
  let planId = "free";
  if (sub && (sub.status === "active" || sub.status === "trialing" || sub.status === "past_due")) planId = sub.plan_id;
  const plan = (await getPlan(db, planId)) ?? (await getPlan(db, "free"))!;
  return {
    plan,
    subscription: {
      planId: plan.id,
      status: sub?.status ?? "none",
      provider: sub?.provider ?? null,
      currentPeriodEnd: sub?.current_period_end ? new Date(sub.current_period_end).toISOString() : null,
      cancelAtPeriodEnd: sub?.cancel_at_period_end ?? false,
    },
  };
}

export async function getUsage(db: Db, orgId: string): Promise<Usage> {
  const r = await one(
    db,
    `SELECT
       (SELECT count(*) FROM qr_codes WHERE org_id=$1 AND kind='dynamic' AND status <> 'archived') AS dynamic_qr,
       (SELECT count(*) FROM qr_codes WHERE org_id=$1 AND kind='static' AND status <> 'archived') AS static_qr,
       (SELECT count(*) FROM scan_events WHERE org_id=$1 AND scanned_at >= date_trunc('month', now())) AS scans,
       (SELECT count(*) FROM memberships WHERE org_id=$1) AS members`,
    [orgId],
  );
  return { dynamicQr: r.dynamic_qr, staticQr: r.static_qr, scansThisMonth: r.scans, members: r.members };
}

const unlimited = (n: number) => n < 0;

export async function assertCanCreateQr(db: Db, orgId: string, kind: "static" | "dynamic", count = 1): Promise<void> {
  const { plan } = await getOrgPlan(db, orgId);
  const usage = await getUsage(db, orgId);
  if (kind === "dynamic" && !unlimited(plan.limits.maxDynamicQr) && usage.dynamicQr + count > plan.limits.maxDynamicQr)
    throw planLimit(`Your ${plan.name} plan allows ${plan.limits.maxDynamicQr} dynamic QR codes. Upgrade to create more.`);
  if (kind === "static" && !unlimited(plan.limits.maxStaticQr) && usage.staticQr + count > plan.limits.maxStaticQr)
    throw planLimit(`Your ${plan.name} plan allows ${plan.limits.maxStaticQr} static QR codes. Upgrade to create more.`);
}

export async function assertCanAddMember(db: Db, orgId: string): Promise<void> {
  const { plan } = await getOrgPlan(db, orgId);
  const usage = await getUsage(db, orgId);
  const pending = await one(db, `SELECT count(*)::int AS n FROM invitations WHERE org_id=$1 AND accepted_at IS NULL AND expires_at > now()`, [orgId]);
  if (!unlimited(plan.limits.teamMembers) && usage.members + (pending?.n ?? 0) >= plan.limits.teamMembers)
    throw planLimit(`Your ${plan.name} plan allows ${plan.limits.teamMembers} team member(s). Upgrade to invite more.`);
}
