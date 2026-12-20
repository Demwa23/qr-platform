import { many, system } from "../db.js";
import { notify, once } from "./notifications.js";
import { getOrgPlan, getUsage, unlimited } from "./plans.js";

/** Warn owners when a workspace reaches 80% and 100% of its plan's limits (once per threshold per month). */
export async function runUsageAlerts(): Promise<number> {
  let sent = 0;
  const month = new Date().toISOString().slice(0, 7);
  const orgs = await system((db) => many(db, `SELECT id FROM organizations WHERE suspended_at IS NULL`));
  for (const { id } of orgs) {
    await system(async (db) => {
      const { plan } = await getOrgPlan(db, id);
      const usage = await getUsage(db, id);
      const checks: [string, number, number, string][] = [
        ["dynamic", usage.dynamicQr, plan.limits.maxDynamicQr, "dynamic QR codes"],
        ["static", usage.staticQr, plan.limits.maxStaticQr, "static QR codes"],
        ["scans", usage.scansThisMonth, plan.limits.monthlyScans, "scans this month"],
        ["products", usage.products ?? 0, plan.limits.maxProducts, "product pages"],
        ["api", usage.apiRequestsThisMonth ?? 0, plan.limits.apiRequestsPerMonth, "API requests this month"],
        ["payments", usage.paymentRequestsThisMonth ?? 0, plan.limits.paymentRequestsPerMonth, "customer payments this month"],
        ["orders", usage.menuOrdersThisMonth ?? 0, plan.limits.menuOrdersPerMonth, "menu orders this month"],
        ["feedback", usage.feedbackThisMonth ?? 0, plan.limits.feedbackPerMonth, "reviews and complaints this month"],
      ];
      for (const [key, used, max, label] of checks) {
        if (unlimited(max) || max <= 0) continue;
        const pct = used / max;
        const level = pct >= 1 ? 100 : pct >= 0.8 ? 80 : 0;
        if (!level) continue;
        const ok = await once(db, id, `usage:${key}:${month}:${level}`, () =>
          notify(db, id, { roles: ["owner", "admin"] }, {
            type: "usage.limit", email: true, link: "/billing",
            title: level === 100 ? `You've reached your ${label} limit` : `You've used 80% of your ${label}`,
            body: `Your ${plan.name} plan includes ${max.toLocaleString("en-KE")} ${label}; you're at ${used.toLocaleString("en-KE")}.${key === "scans" ? " Your codes keep working; upgrade for more analytics capacity." : key === "payments" ? " At 100%, Pay codes stop taking payments until next month. Upgrade to keep taking payments." : " Upgrade your plan to keep growing."}`,
          }),
        );
        if (ok) sent++;
      }
    });
  }
  return sent;
}
