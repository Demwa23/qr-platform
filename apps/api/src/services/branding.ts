import { z } from "zod";
import type { Branding, Plan } from "@qr/shared";
import { one, type Db } from "../db.js";
import { badRequest } from "../errors.js";
import { showsPlatformBranding } from "./plans.js";
import { fileUrl } from "./uploads.js";

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #1d4ed8");
export const brandingSchema = z.object({
  brandName: z.string().trim().max(80).optional(),
  logoFileId: z.uuid().nullable().optional(),
  primaryColor: color.optional(),
  accentColor: color.optional(),
  hidePoweredBy: z.boolean().optional(),
});

export function mapBranding(b: any): Branding {
  const v = b ?? {};
  return { ...v, logoUrl: v.logoFileId ? fileUrl(v.logoFileId) : null };
}

/** A logo must be an uploaded logo/image of the same org. */
export async function assertLogo(db: Db, orgId: string, fileId: string | null | undefined) {
  if (!fileId) return;
  const f = await one(db, `SELECT 1 FROM files WHERE id=$1 AND org_id=$2 AND kind IN ('logo','image')`, [fileId, orgId]);
  if (!f) throw badRequest("Upload the logo first");
}

/**
 * Branding shown on a hosted page: org branding when the plan allows custom branding, overridden by the agency
 * client's branding when the plan includes white-label. Platform branding stays unless the plan removes it.
 */
export function effectiveBranding(plan: Plan, org: { name: string; branding: any }, client: { name: string; branding: any } | null) {
  let b: Branding = {};
  let name = org.name;
  if (plan.limits.customBranding) { b = { ...(org.branding ?? {}) }; name = b.brandName || org.name; }
  if (client && plan.limits.whiteLabel) { b = { ...b, ...(client.branding ?? {}) }; name = client.branding?.brandName || client.name; }
  return { name, logoFileId: b.logoFileId ?? null, primaryColor: b.primaryColor ?? "#1d4ed8", accentColor: b.accentColor ?? "#0f172a", poweredBy: showsPlatformBranding(plan, b) };
}
