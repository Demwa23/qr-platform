import { one, system, type Db } from "../db.js";

export interface BrandSettings { name: string; supportEmail: string; salesEmail: string; supportPhone?: string; address?: string; taxPin?: string }
export interface BillingSettings { graceDays: number; renewalReminderDays: number[]; annualDiscountMonths: number; vatRatePercent: number }

const DEFAULTS: Record<string, any> = {
  brand: { name: "QR Nexus", supportEmail: "support@qrnexus.co.ke", salesEmail: "sales@qrnexus.co.ke" },
  signup: { enabled: true },
  announcement: { enabled: false, text: "", tone: "info" },
  billing: { graceDays: 3, renewalReminderDays: [7, 3, 1], annualDiscountMonths: 2, vatRatePercent: 0 },
  abuse: { autoSuspendReports: 5 },
};
export const SETTING_KEYS = Object.keys(DEFAULTS);

const cache = new Map<string, { v: any; at: number }>();
export function clearSettingsCache() { cache.clear(); }

/** System-wide settings managed by platform admins (cached for 30 s). */
export async function getSetting<T = any>(key: string, db?: Db): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  const row = db ? await one(db, `SELECT value FROM system_settings WHERE key=$1`, [key]) : await system((d) => one(d, `SELECT value FROM system_settings WHERE key=$1`, [key]));
  const v = { ...(DEFAULTS[key] ?? {}), ...(row?.value ?? {}) };
  cache.set(key, { v, at: Date.now() });
  return v as T;
}

export async function setSetting(db: Db, key: string, value: unknown, userId: string) {
  await db.query(
    `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ($1,$2,$3,now())
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`,
    [key, JSON.stringify(value), userId],
  );
  cache.delete(key);
}
