/** Development seed: a demo owner with an Enterprise workspace, sample codes and a few weeks of scan history. */
import crypto from "node:crypto";
import { system, one, pool } from "../db.js";
import { hashPassword } from "../security.js";
import { createOrgForUser } from "../services/auth.js";
import { activatePlan } from "../services/billing.js";
import { createQr } from "../services/qr.js";

const email = process.env.SEED_EMAIL ?? "demo@example.com";
const password = process.env.SEED_PASSWORD ?? "demo-password-123";

await system(async (db) => {
  if (await one(db, `SELECT 1 FROM users WHERE email=$1`, [email])) {
    console.info(`${email} already exists; skipping seed`);
    return;
  }
  const u = await one(db, `INSERT INTO users (email, name, password_hash, email_verified_at, is_platform_admin) VALUES ($1,'Demo Owner',$2,now(),true) RETURNING id`, [email, await hashPassword(password)]);
  const orgId = await createOrgForUser(db, u.id, "Demo Coffee Co.");
  await activatePlan(db, orgId, "enterprise", "manual", { days: 365 });
  const folder = await one(db, `INSERT INTO folders (org_id, name) VALUES ($1,'Marketing') RETURNING id`, [orgId]);
  const actor = { userId: u.id };
  const codes = [
    await createQr(db, orgId, actor, { name: "Menu", type: "url", kind: "dynamic", payload: { url: "https://example.com/menu" }, folderId: folder.id, tags: ["store"], style: { dotStyle: "rounded", fgColor: "#4b2e1e", eyeFrameStyle: "rounded" } }),
    await createQr(db, orgId, actor, { name: "Instagram", type: "url", kind: "dynamic", payload: { url: "https://instagram.com/example" }, folderId: folder.id, tags: ["social"] }),
    await createQr(db, orgId, actor, { name: "Guest Wi-Fi", type: "wifi", kind: "static", payload: { ssid: "DemoCoffee-Guest", password: "latte2027", encryption: "WPA" } }),
    await createQr(db, orgId, actor, { name: "Owner contact", type: "vcard", kind: "dynamic", payload: { firstName: "Demo", lastName: "Owner", organization: "Demo Coffee Co.", email, phone: "+254700000000" } }),
  ];
  const branch = await one(db, `INSERT INTO branches (org_id, name, code, city, country) VALUES ($1,'Westlands','WL01','Nairobi','Kenya') RETURNING id`, [orgId]);
  const campaign = await one(db, `INSERT INTO campaigns (org_id, name, description, status, starts_at, goal_scans, budget_kes, created_by) VALUES ($1,'December promo','Table and window posters',  'active', now() - interval '30 days', 500, 15000, $2) RETURNING id`, [orgId, u.id]);
  await db.query(`UPDATE qr_codes SET branch_id=$2, campaign_id=$3 WHERE org_id=$1 AND id = ANY($4::uuid[])`, [orgId, branch.id, campaign.id, codes.slice(0, 2).map((c) => c.id)]);
  const countries = ["KE", "KE", "KE", "UG", "TZ", "US", "GB", "NG"];
  const devices = [["mobile", "iOS", "Mobile Safari"], ["mobile", "Android", "Chrome"], ["mobile", "Android", "Samsung Internet"], ["desktop", "Windows", "Chrome"], ["tablet", "iOS", "Mobile Safari"]];
  for (const qr of codes.filter((c) => c.kind === "dynamic")) {
    const n = 80 + Math.floor(Math.random() * 200);
    for (let i = 0; i < n; i++) {
      const when = new Date(Date.now() - Math.random() * 45 * 86400_000);
      const [dt, os, br] = devices[Math.floor(Math.random() * devices.length)]!;
      await db.query(
        `INSERT INTO scan_events (qr_id, org_id, scanned_at, visitor_hash, is_unique, country, city, device_type, os, browser, branch_id, campaign_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [qr.id, orgId, when, crypto.randomBytes(8).toString("hex"), Math.random() < 0.7, countries[Math.floor(Math.random() * countries.length)], Math.random() < 0.6 ? "Nairobi" : null, dt, os, br, codes.slice(0, 2).some((c) => c.id === qr.id) ? branch.id : null, codes.slice(0, 2).some((c) => c.id === qr.id) ? campaign.id : null],
      );
    }
    await db.query(`UPDATE qr_codes SET scan_count=$2 WHERE id=$1`, [qr.id, n]);
  }
  console.info(`Seeded ${email} / ${password} (platform admin, Enterprise workspace "Demo Coffee Co.")`);
});
await pool.end();
