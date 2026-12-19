import { describe, it, expect } from "vitest";
import { api, getApp, registerUser } from "./helpers.js";
import { system, one, many } from "../src/db.js";
import { runUsageAlerts } from "../src/services/usageAlerts.js";

const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const settle = () => new Promise((r) => setTimeout(r, 120));

describe("reports and performance", () => {
  it("downloads PDF and CSV reports with branch and campaign performance", async () => {
    const u = await registerUser({ plan: "business" });
    const branch = (await api(u, "POST", "/branches", { name: "Westlands" })).json();
    const qr = (await api(u, "POST", "/qr", { name: "Menu", type: "url", kind: "dynamic", payload: { url: "https://m.example.com" }, branchId: branch.id })).json();
    const app = await getApp();
    await app.inject({ method: "GET", url: `/r/${qr.shortCode}`, headers: { "user-agent": UA, referer: "https://www.instagram.com/p/x" }, remoteAddress: "192.0.2.10" });
    await settle();
    const perf = (await api(u, "GET", "/analytics/performance?by=branch")).json();
    expect(perf.items[0]).toMatchObject({ name: "Westlands", codes: 1, scans: 1, unique: 1 });
    expect((await api(u, "GET", `/analytics/overview?branchId=${branch.id}`)).json().byReferrer).toEqual([{ key: "www.instagram.com", count: 1 }]);
    const pdf = await api(u, "GET", "/analytics/report?format=pdf&days=7");
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    const csv = await api(u, "GET", `/analytics/report?format=csv&qrId=${qr.id}`);
    expect(csv.body).toContain("total,,1");
    expect(csv.body).toContain("referrer,www.instagram.com,1");
  });
});

describe("notifications, usage alerts and support", () => {
  it("alerts owners at 80% and 100% of a limit once per month, and lists and marks notifications read", async () => {
    const u = await registerUser(); // free: 3 dynamic
    for (let i = 0; i < 3; i++) await api(u, "POST", "/qr", { name: `d${i}`, type: "url", kind: "dynamic", payload: { url: "https://a.example.com" } });
    await runUsageAlerts();
    await runUsageAlerts();
    const list = (await api(u, "GET", "/notifications")).json();
    const usage = list.items.filter((n: any) => n.type === "usage.limit");
    expect(usage).toHaveLength(1);
    expect(usage[0].title).toMatch(/reached your dynamic QR codes limit/);
    expect(list.unread).toBeGreaterThan(0);
    const r = (await api(u, "POST", "/notifications/read", { all: true })).json();
    expect(r.unread).toBe(0);
    // notifications are private to their user
    const other = await registerUser();
    expect((await api(other, "GET", "/notifications")).json().items).toHaveLength(0);
  });

  it("notifies on password change and sign-in from a new browser", async () => {
    const u = await registerUser();
    const app = await getApp();
    await app.inject({ method: "POST", url: "/api/v1/auth/login", headers: { "user-agent": "Mozilla/5.0 NewLaptop" }, payload: { email: u.email, password: u.password } });
    expect((await api(u, "POST", "/me/password", { currentPassword: u.password, newPassword: "an0ther-Secret-pass" })).statusCode).toBeLessThan(300);
    const types = (await system((db) => many(db, `SELECT type FROM notifications WHERE user_id=$1`, [u.id]))).map((n) => n.type);
    expect(types).toEqual(expect.arrayContaining(["security.new_login", "security.password_changed"]));
  });

  it("support tickets: customers open and reply; staff reply; priority for plans with priority support", async () => {
    const ent = await registerUser({ plan: "enterprise" });
    const t = await api(ent, "POST", "/support/tickets", { subject: "Invoice question", category: "billing", body: "Please add our KRA PIN to invoices." });
    expect(t.statusCode, t.body).toBe(201);
    expect(t.json()).toMatchObject({ priority: "high", status: "open" });
    const admin = await registerUser({ admin: true });
    expect((await api(admin, "GET", "/admin/support/tickets")).json().items.some((x: any) => x.id === t.json().id)).toBe(true);
    expect((await api(admin, "POST", `/admin/support/tickets/${t.json().id}/reply`, { body: "Done: set it under Settings > Profile.", status: "resolved" })).statusCode).toBe(201);
    const detail = (await api(ent, "GET", `/support/tickets/${t.json().id}`)).json();
    expect(detail.status).toBe("resolved");
    expect(detail.messages.map((m: any) => m.isStaff)).toEqual([false, true]);
    const stranger = await registerUser();
    expect((await api(stranger, "GET", `/support/tickets/${t.json().id}`)).statusCode).toBe(404);
    expect((await api(stranger, "GET", "/admin/support/tickets")).statusCode).toBe(403);
    const app = await getApp();
    expect((await app.inject({ method: "POST", url: "/api/v1/public/contact", payload: { name: "Otieno", email: "otieno@example.com", subject: "Question", body: "Do you support M-Pesa?" } })).statusCode).toBe(202);
  });
});

describe("super-admin", () => {
  it("reports revenue and growth, manages promotions, refunds, suspensions, abuse reports, settings and health", async () => {
    const admin = await registerUser({ admin: true });
    const u = await registerUser();
    // a paid KES invoice through a manual grant with an amount
    expect((await api(admin, "POST", `/admin/orgs/${u.orgId}/grant`, { planId: "business", days: 30, amountKes: 1499, note: "Bank transfer" })).statusCode).toBe(200);
    const rev = (await api(admin, "GET", "/admin/revenue")).json();
    expect(rev.byMonth.some((m: any) => m.currency === "KES" && Number(m.gross) >= 1499)).toBe(true);
    expect(rev.growth).toHaveLength(12);
    expect((await api(admin, "GET", `/admin/subscriptions?status=active&orgId=${u.orgId}`)).json().items.some((s: any) => s.orgId === u.orgId)).toBe(true);
    expect((await api(admin, "GET", "/admin/volume")).json().days).toHaveLength(30);

    // refund (manual payments are recorded only)
    const pay = (await api(admin, "GET", `/admin/orgs/${u.orgId}`)).json().payments.find((p: any) => p.amount === 1499);
    expect((await api(admin, "POST", `/admin/payments/${pay.id}/refund`, { amount: 2000, reason: "too much" })).statusCode).toBe(400);
    expect((await api(admin, "POST", `/admin/payments/${pay.id}/refund`, { amount: 500, reason: "Goodwill credit", recordOnly: true })).statusCode).toBe(200);
    const inv = (await api(u, "GET", "/billing/invoices")).json().items[0];
    expect(inv).toMatchObject({ refunded: 500, status: "partially_refunded" });
    expect((await api(admin, "GET", "/admin/refunds")).json().items[0]).toMatchObject({ amount: 500, reason: "Goodwill credit" });

    // promotions
    const promo = await api(admin, "POST", "/admin/promotions", { code: `easter${Date.now() % 100000}`, percentOff: 25, description: "Easter" });
    expect(promo.statusCode, promo.body).toBe(201);
    expect(promo.json().code).toMatch(/^EASTER/);
    expect((await api(admin, "POST", "/admin/promotions", { code: "BOTH1", percentOff: 10, amountOffKes: 100 })).statusCode).toBe(400);
    const buyer = await registerUser();
    expect((await api(buyer, "POST", "/billing/quote", { planId: "starter", promoCode: promo.json().code })).json().discountAmount).toBe(124);
    await api(admin, "PATCH", `/admin/promotions/${promo.json().id}`, { isActive: false });
    expect((await api(buyer, "POST", "/billing/quote", { planId: "starter", promoCode: promo.json().code })).statusCode).toBe(400);

    // plan editor: new fields and limits merge
    const edited = (await api(admin, "PATCH", "/admin/plans/starter", { tagline: "Small business", limits: { maxDynamicQr: 30 } })).json();
    expect(edited).toMatchObject({ tagline: "Small business", limits: { maxDynamicQr: 30, customLogo: true } });
    await api(admin, "PATCH", "/admin/plans/starter", { tagline: "For small businesses getting started", limits: { maxDynamicQr: 25 } });

    // suspend an organization: read-only, hosted pages stop
    const qr = (await api(u, "POST", "/qr", { name: "x", type: "url", kind: "dynamic", payload: { url: "https://x.example.com" } })).json();
    expect((await api(admin, "PATCH", `/admin/orgs/${u.orgId}`, { suspended: true, reason: "Fraud investigation" })).statusCode).toBe(200);
    expect((await api(u, "POST", "/qr", { name: "y", type: "text", kind: "static", payload: { text: "y" } })).statusCode).toBe(423);
    expect((await api(u, "GET", "/qr")).statusCode).toBe(200);
    const app = await getApp();
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}` })).statusCode).toBe(410);
    await api(admin, "PATCH", `/admin/orgs/${u.orgId}`, { suspended: false });
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}`, headers: { "user-agent": UA } })).statusCode).toBe(302);

    // abuse report handling blocks the code
    await app.inject({ method: "POST", url: "/api/v1/public/abuse-reports", payload: { code: qr.shortCode, category: "scam" }, remoteAddress: "203.0.113.200" });
    const report = (await api(admin, "GET", "/admin/abuse-reports?status=open")).json().items.find((r: any) => r.qrId === qr.id);
    expect(report).toMatchObject({ category: "scam", orgName: "Test Org" });
    await api(admin, "PATCH", `/admin/abuse-reports/${report.id}`, { status: "actioned", blockQr: true, resolution: "Confirmed scam" });
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}` })).statusCode).toBe(410);

    // settings and health
    expect((await api(admin, "PUT", "/admin/settings/announcement", { enabled: true, text: "M-Pesa maintenance tonight", tone: "warning" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/v1/public/site" })).json().announcement).toMatchObject({ enabled: true, tone: "warning" });
    await api(admin, "PUT", "/admin/settings/announcement", { enabled: false, text: "", tone: "info" });
    expect((await api(admin, "PUT", "/admin/settings/billing", { graceDays: 999 })).statusCode).toBe(400);
    const health = (await api(admin, "GET", "/admin/health")).json();
    expect(health).toMatchObject({ providers: { stripe: true, mpesa: true } });
    expect(health.dbLatencyMs).toBeGreaterThanOrEqual(0);

    for (const url of ["/admin/revenue", "/admin/promotions", "/admin/abuse-reports", "/admin/settings", "/admin/health", "/admin/refunds", "/admin/sales-leads"])
      expect((await api(u, "GET", url)).statusCode, url).toBe(403);
    const logs = (await api(admin, "GET", "/admin/audit-logs?action=admin.")).json().items.map((l: any) => l.action);
    expect(logs).toEqual(expect.arrayContaining(["admin.org_suspended", "admin.promotion_created", "admin.settings_updated", "admin.abuse_report_handled"]));
    const grantInvoice = await system((db) => one(db, `SELECT count(*)::int AS n FROM invoices WHERE org_id=$1`, [u.orgId]));
    expect(grantInvoice.n).toBe(1);
  });
});
