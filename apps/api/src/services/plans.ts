import { DEFAULT_LIMITS, type Plan, type PlanLimits, type Usage, type Subscription, type ExportFormat } from "@qr/shared";
import type { Db } from "../db.js";
import { one, many } from "../db.js";
import { config } from "../config.js";
import { planLimit } from "../errors.js";

export function normalizeLimits(raw: unknown): PlanLimits {
  const l = { ...DEFAULT_LIMITS, ...((raw as object) ?? {}) } as PlanLimits;
  if (!Array.isArray(l.exportFormats) || !l.exportFormats.length) l.exportFormats = ["png"];
  return l;
}

export function mapPlan(r: any): Plan {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    tagline: r.tagline ?? "",
    highlights: r.highlights ?? [],
    priceUsdCents: r.price_usd_cents,
    priceKes: r.price_kes,
    priceUsdCentsAnnual: r.price_usd_cents_annual ?? 0,
    priceKesAnnual: r.price_kes_annual ?? 0,
    interval: "month",
    limits: normalizeLimits(r.limits),
    isActive: r.is_active,
    isPublic: r.is_public ?? true,
    contactSales: r.contact_sales ?? false,
    sortOrder: r.sort_order,
  };
}

export async function listPlans(db: Db, includeInactive = false): Promise<Plan[]> {
  const rows = await many(db, `SELECT * FROM plans ${includeInactive ? "" : "WHERE is_active AND is_public"} ORDER BY sort_order, id`);
  return rows.map(mapPlan);
}

export async function getPlan(db: Db, id: string): Promise<Plan | null> {
  const r = await one(db, `SELECT * FROM plans WHERE id=$1`, [id]);
  return r ? mapPlan(r) : null;
}

export const PAID_STATUSES = ["active", "trialing", "past_due"];

export function mapSubscription(sub: any, planId: string): Subscription {
  const end = sub?.current_period_end ? new Date(sub.current_period_end) : null;
  return {
    planId,
    status: sub?.status ?? "none",
    provider: sub?.provider ?? null,
    currentPeriodEnd: end ? end.toISOString() : null,
    cancelAtPeriodEnd: sub?.cancel_at_period_end ?? false,
    interval: sub?.billing_interval ?? "month",
    pendingPlanId: sub?.pending_plan_id ?? null,
    pendingInterval: sub?.pending_interval ?? null,
    autoRenew: sub?.auto_renew ?? false,
    renewalPhone: sub?.renewal_phone ? `•••• ${String(sub.renewal_phone).slice(-3)}` : null,
    graceEndsAt: sub?.status === "past_due" && end ? new Date(end.getTime() + config.SUBSCRIPTION_GRACE_DAYS * 86400_000).toISOString() : null,
  };
}

/** The plan currently in force for an org. Lapsed paid plans fall back to free. */
export async function getOrgPlan(db: Db, orgId: string): Promise<{ plan: Plan; subscription: Subscription; raw: any }> {
  const sub = await one(db, `SELECT * FROM subscriptions WHERE org_id=$1`, [orgId]);
  let planId = "free";
  if (sub && PAID_STATUSES.includes(sub.status)) planId = sub.plan_id;
  const plan = (await getPlan(db, planId)) ?? (await getPlan(db, "free"))!;
  return { plan, subscription: mapSubscription(sub, plan.id), raw: sub };
}

export async function getUsage(db: Db, orgId: string): Promise<Usage> {
  const r = await one(
    db,
    `SELECT
       (SELECT count(*) FROM qr_codes WHERE org_id=$1 AND kind='dynamic' AND status <> 'archived') AS dynamic_qr,
       (SELECT count(*) FROM qr_codes WHERE org_id=$1 AND kind='static' AND status <> 'archived') AS static_qr,
       (SELECT count(*) FROM scan_events WHERE org_id=$1 AND scanned_at >= date_trunc('month', now())) AS scans,
       (SELECT count(*) FROM memberships WHERE org_id=$1) AS members,
       (SELECT count(*) FROM products WHERE org_id=$1 AND status <> 'archived') AS products,
       (SELECT count(*) FROM branches WHERE org_id=$1) AS branches,
       (SELECT count(*) FROM clients WHERE org_id=$1) AS clients,
       (SELECT coalesce(sum(requests),0) FROM api_usage WHERE org_id=$1 AND day >= date_trunc('month', now())::date) AS api_requests,
       (SELECT count(*) FROM poll_responses WHERE org_id=$1 AND created_at >= date_trunc('month', now())) AS poll_responses,
       (SELECT count(*) FROM shop_payments WHERE org_id=$1 AND created_at >= date_trunc('month', now())) AS payment_requests,
       (SELECT count(*) FROM payment_accounts WHERE org_id=$1) AS payment_accounts,
       (SELECT count(*) FROM menu_orders WHERE org_id=$1 AND created_at >= date_trunc('month', now())) AS menu_orders,
       (SELECT count(*) FROM feedback_entries WHERE org_id=$1 AND created_at >= date_trunc('month', now())) AS feedback,
       (SELECT count(*) FROM loyalty_cards WHERE org_id=$1) AS loyalty_members,
       (SELECT count(*) FROM verify_serials WHERE org_id=$1) AS verify_serials,
       (SELECT count(*) FROM attendance_staff WHERE org_id=$1 AND active) AS attendance_staff,
       (SELECT count(*) FROM tickets WHERE org_id=$1 AND created_at >= date_trunc('month', now())) AS tickets_month,
       (SELECT count(*) FROM inventory_items WHERE org_id=$1 AND active) AS inventory_items,
       (SELECT count(*) FROM barcodes WHERE org_id=$1) AS barcodes,
       (SELECT count(*) FROM queue_tickets WHERE org_id=$1 AND created_at >= date_trunc('month', now())) AS queue_tickets,
       (SELECT count(*) FROM sms_messages WHERE org_id=$1 AND status IN ('pending','sent') AND created_at >= date_trunc('month', now())) AS sms_sent`,
    [orgId],
  );
  return {
    dynamicQr: r.dynamic_qr, staticQr: r.static_qr, scansThisMonth: r.scans, members: r.members,
    products: r.products, branches: r.branches, clients: r.clients, apiRequestsThisMonth: r.api_requests,
    pollResponsesThisMonth: r.poll_responses,
    paymentRequestsThisMonth: r.payment_requests, paymentAccounts: r.payment_accounts,
    menuOrdersThisMonth: r.menu_orders,
    queueTicketsThisMonth: r.queue_tickets,
    smsThisMonth: r.sms_sent,
    inventoryItems: r.inventory_items,
    barcodes: r.barcodes,
    ticketsThisMonth: r.tickets_month,
    attendanceStaff: r.attendance_staff,
    verifySerials: r.verify_serials,
    loyaltyMembers: r.loyalty_members,
    feedbackThisMonth: r.feedback,
  };
}

export const unlimited = (n: number) => n < 0;

const UPGRADE = "Upgrade your plan to unlock it.";

/** Throw a 402 unless the org's plan includes a boolean feature. */
export async function assertFeature(db: Db, orgId: string, feature: keyof PlanLimits, what: string): Promise<{ plan: Plan }> {
  const { plan } = await getOrgPlan(db, orgId);
  if (!plan.limits[feature]) throw planLimit(`${what} is not included in your ${plan.name} plan. ${UPGRADE}`, { feature, planId: plan.id });
  return { plan };
}

export async function assertExportFormat(db: Db, orgId: string, format: ExportFormat): Promise<void> {
  const { plan } = await getOrgPlan(db, orgId);
  if (!plan.limits.exportFormats.includes(format))
    throw planLimit(`${format.toUpperCase()} downloads are not included in your ${plan.name} plan. ${UPGRADE}`, { feature: "exportFormats", planId: plan.id });
}

export async function assertCanCreateQr(db: Db, orgId: string, kind: "static" | "dynamic", count = 1): Promise<void> {
  const { plan } = await getOrgPlan(db, orgId);
  const usage = await getUsage(db, orgId);
  if (kind === "dynamic" && !unlimited(plan.limits.maxDynamicQr) && usage.dynamicQr + count > plan.limits.maxDynamicQr)
    throw planLimit(`Your ${plan.name} plan allows ${plan.limits.maxDynamicQr} dynamic QR codes. Upgrade to create more.`, { feature: "maxDynamicQr", planId: plan.id });
  if (kind === "static" && !unlimited(plan.limits.maxStaticQr) && usage.staticQr + count > plan.limits.maxStaticQr)
    throw planLimit(`Your ${plan.name} plan allows ${plan.limits.maxStaticQr} static QR codes. Upgrade to create more.`, { feature: "maxStaticQr", planId: plan.id });
}

/** Count-based limits for products, branches and clients. */
export async function assertCountLimit(db: Db, orgId: string, key: "maxProducts" | "maxBranches" | "maxClients", label: string, add = 1): Promise<void> {
  const { plan } = await getOrgPlan(db, orgId);
  const usage = await getUsage(db, orgId);
  const max = plan.limits[key];
  const cur = key === "maxProducts" ? usage.products! : key === "maxBranches" ? usage.branches! : usage.clients!;
  if (!unlimited(max) && cur + add > max)
    throw planLimit(max === 0 ? `${label} are not included in your ${plan.name} plan. ${UPGRADE}` : `Your ${plan.name} plan allows ${max} ${label.toLowerCase()}. Upgrade to add more.`, { feature: key, planId: plan.id });
}

export async function assertCanAddMember(db: Db, orgId: string): Promise<void> {
  const { plan } = await getOrgPlan(db, orgId);
  const usage = await getUsage(db, orgId);
  const pending = await one(db, `SELECT count(*)::int AS n FROM invitations WHERE org_id=$1 AND accepted_at IS NULL AND expires_at > now()`, [orgId]);
  if (!unlimited(plan.limits.teamMembers) && usage.members + (pending?.n ?? 0) >= plan.limits.teamMembers)
    throw planLimit(`Your ${plan.name} plan allows ${plan.limits.teamMembers} team member(s). Upgrade to invite more.`, { feature: "teamMembers", planId: plan.id });
}

/** Whether the org's hosted pages show "Powered by QR Nexus". */
export function showsPlatformBranding(plan: Plan, branding: { hidePoweredBy?: boolean } | null | undefined): boolean {
  return !(plan.limits.removeBranding && (branding?.hidePoweredBy ?? true));
}
