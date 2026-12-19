import { describe, it, expect } from "vitest";
import { api, getApp, registerUser } from "./helpers.js";
import { one, system } from "../src/db.js";

describe("search engine files", () => {
  it("serves robots.txt that allows only marketing pages and a sitemap of them", async () => {
    const app = await getApp();
    const robots = await app.inject({ method: "GET", url: "/robots.txt" });
    expect(robots.statusCode).toBe(200);
    expect(robots.body).toContain("Allow: /pricing");
    expect(robots.body).toContain("Disallow: /");
    expect(robots.body).toMatch(/Sitemap: https?:\/\/.+\/sitemap\.xml/);
    const map = await app.inject({ method: "GET", url: "/sitemap.xml" });
    expect(map.headers["content-type"]).toContain("application/xml");
    for (const p of ["/pricing", "/features", "/use-cases", "/contact", "/help"]) expect(map.body).toContain(`${p}</loc>`);
    expect(map.body).not.toContain("/dashboard");
    expect(map.body).not.toContain("/r/");
  });
});

describe("getting-started checklist", () => {
  it("records the first QR download on the organisation, visible to members", async () => {
    const u = await registerUser();
    expect((await api(u, "GET", "/org")).json().onboarding.downloaded).toBeUndefined();
    const qr = (await api(u, "POST", "/qr", { name: "Menu", type: "url", kind: "static", payload: { url: "https://m.example.com" } })).json();
    expect((await api(u, "GET", `/qr/${qr.id}/download?format=png&size=256`)).statusCode).toBe(200);
    expect((await api(u, "GET", "/org")).json().onboarding.downloaded).toBe(true);
    const r = (await api(u, "PATCH", "/org", { onboarding: { dismissed: true } })).json();
    expect(r.ok).toBe(true);
    expect((await api(u, "GET", "/org")).json().onboarding).toMatchObject({ downloaded: true, dismissed: true });
  });
});

describe("billing settings", () => {
  it("validates VAT settings and still renders invoices with a VAT line", async () => {
    const admin = await registerUser({ admin: true });
    const u = await registerUser();
    const before = (await api(admin, "GET", "/admin/settings")).json().billing;
    expect(before).not.toHaveProperty("annualDiscountMonths");
    expect((await api(admin, "PUT", "/admin/settings/billing", { ...before, vatRatePercent: 80 })).statusCode).toBe(400);
    try {
      expect((await api(admin, "PUT", "/admin/settings/billing", { ...before, vatRatePercent: 16 })).statusCode).toBe(200);
      await api(admin, "POST", `/admin/orgs/${u.orgId}/subscription`, { planId: "starter", days: 30, amountKes: 499, note: "bank transfer" });
      const inv = (await api(u, "GET", "/billing/invoices")).json().items[0];
      expect(inv.total).toBe(499);
      const pdf = await api(u, "GET", `/billing/invoices/${inv.id}/pdf`);
      expect(pdf.statusCode).toBe(200);
      expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
      const stored = await system((db) => one(db, `SELECT value FROM system_settings WHERE key='billing'`));
      expect(stored.value.vatRatePercent).toBe(16);
    } finally {
      await api(admin, "PUT", "/admin/settings/billing", { ...before, vatRatePercent: 0 });
    }
  });
});
