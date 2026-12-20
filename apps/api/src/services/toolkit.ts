import type { FastifyReply } from "fastify";
import { one, type Db } from "../db.js";
import { badRequest, notFound, planLimit } from "../errors.js";
import { getOrgPlan, unlimited } from "./plans.js";
import { notify, once } from "./notifications.js";
import type { PlanLimits } from "@qr/shared";

/** A code of the caller's org of one business-tool type (RLS already limits what is visible). */
export async function getTypedQr(db: Db, orgId: string, id: string, type: string, label: string) {
  const r = await one(db, `SELECT * FROM qr_codes WHERE id=$1 AND org_id=$2`, [id, orgId]);
  if (!r) throw notFound("QR code");
  if (r.type !== type) throw badRequest(`This QR code is not ${label}`);
  return r;
}

export const csvName = (name: string, what: string) => `${name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "export"}-${what}.csv`;
export const sendCsv = (reply: FastifyReply, name: string, what: string, csv: string) =>
  reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="${csvName(name, what)}"`).send(csv);

/**
 * Monthly quota for things the public creates (orders, reviews, tickets…). Returns true when there is room;
 * otherwise tells owners and admins once a month and returns false.
 */
export async function monthlyQuotaOk(db: Db, qr: { org_id: string; name: string }, o: { limit: keyof PlanLimits; table: string; what: string; mark: string; extraWhere?: string }): Promise<boolean> {
  const { plan } = await getOrgPlan(db, qr.org_id);
  const max = plan.limits[o.limit] as number;
  if (unlimited(max)) return true;
  const used = (await one(db, `SELECT count(*)::int AS n FROM ${o.table} WHERE org_id=$1 AND created_at >= date_trunc('month', now())${o.extraWhere ? ` AND ${o.extraWhere}` : ""}`, [qr.org_id]))!.n;
  if (used < max) return true;
  await once(db, qr.org_id, `${o.mark}-quota-${new Date().toISOString().slice(0, 7)}`, () =>
    notify(db, qr.org_id, { roles: ["owner", "admin"] }, {
      type: `${o.mark}.quota_reached`, email: true, link: "/billing", title: `You reached this month's limit for ${o.what}`,
      body: `"${qr.name}" turned someone away because your ${plan.name} plan allows ${max.toLocaleString("en-KE")} ${o.what} a month. Upgrade to keep going.`,
    }));
  return false;
}

/** Count-based limit (members, staff, items, serials) for a plan. */
export async function assertCount(db: Db, orgId: string, limit: keyof PlanLimits, current: number, add: number, label: string): Promise<void> {
  const { plan } = await getOrgPlan(db, orgId);
  const max = plan.limits[limit] as number;
  if (!unlimited(max) && current + add > max)
    throw planLimit(max === 0 ? `${label} are not included in your ${plan.name} plan. Upgrade your plan to unlock them.` : `Your ${plan.name} plan allows ${max.toLocaleString("en-KE")} ${label.toLowerCase()}. Upgrade to add more.`, { feature: limit, planId: plan.id });
}
