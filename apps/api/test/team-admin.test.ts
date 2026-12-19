import { describe, it, expect } from "vitest";
import { api, getApp, registerUser } from "./helpers.js";

describe("teams, invitations and API keys", () => {
  it("free plan allows only one member", async () => {
    const u = await registerUser();
    const r = await api(u, "POST", "/invitations", { email: "friend@example.com", role: "editor" });
    expect(r.statusCode).toBe(402);
  });

  it("invites, accepts only with the invited email, changes roles and protects the last owner", async () => {
    const owner = await registerUser({ plan: "business" });
    const invitee = await registerUser();
    const stranger = await registerUser();
    const inv = (await api(owner, "POST", "/invitations", { email: invitee.email, role: "editor" })).json();
    const look = await api(null, "GET", `/invitations/lookup?token=${encodeURIComponent(inv.devToken)}`);
    expect(look.json()).toMatchObject({ email: invitee.email, role: "editor", orgName: "Test Org" });
    expect((await api(stranger, "POST", "/invitations/accept", { token: inv.devToken })).statusCode).toBe(403);
    expect((await api(invitee, "POST", "/invitations/accept", { token: inv.devToken })).statusCode).toBe(200);
    expect((await api(invitee, "POST", "/invitations/accept", { token: inv.devToken })).statusCode).toBe(400);
    const me = (await api(invitee, "GET", "/me")).json();
    expect(me.organizations.map((o: any) => o.id)).toContain(owner.orgId);

    const members = (await api(owner, "GET", "/members")).json().items;
    expect(members).toHaveLength(2);
    expect((await api(owner, "PATCH", `/members/${invitee.id}`, { role: "admin" })).statusCode).toBe(200);
    // an admin cannot demote the owner
    expect((await api(invitee, "PATCH", `/members/${owner.id}`, { role: "viewer" }, { "x-org-id": owner.orgId })).statusCode).toBe(403);
    // the last owner cannot leave
    expect((await api(owner, "DELETE", `/members/${owner.id}`)).statusCode).toBe(400);
    // a member can leave
    expect((await api(invitee, "DELETE", `/members/${invitee.id}`, undefined, { "x-org-id": owner.orgId })).statusCode).toBe(200);
    expect((await api(invitee, "GET", "/qr", undefined, { "x-org-id": owner.orgId })).statusCode).toBe(403);
    // activity log captured it
    const logs = (await api(owner, "GET", "/audit-logs")).json().items.map((l: any) => l.action);
    expect(logs).toEqual(expect.arrayContaining(["member.invited", "member.joined", "member.role_changed", "member.left"]));
  });

  it("API keys need the Enterprise plan, authenticate requests scoped to their org, and stop working when revoked", async () => {
    const free = await registerUser();
    expect((await api(free, "POST", "/api-keys", { name: "ci" })).statusCode).toBe(403);
    const biz = await registerUser({ plan: "enterprise" });
    const key = (await api(biz, "POST", "/api-keys", { name: "ci", role: "editor" })).json();
    expect(key.key, JSON.stringify(key)).toMatch(/^qrk_/);
    const app = await getApp();
    const h = { authorization: `Bearer ${key.key}` };
    const created = await app.inject({ method: "POST", url: "/api/v1/qr", headers: h, payload: { name: "From API", type: "url", kind: "dynamic", payload: { url: "https://api.example.com" } } });
    expect(created.statusCode).toBe(201);
    expect(created.json().orgId).toBe(biz.orgId);
    // keys cannot reach user-only endpoints or other orgs
    expect((await app.inject({ method: "GET", url: "/api/v1/me", headers: h })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/v1/api-keys", headers: h, payload: { name: "x" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "DELETE", url: `/api/v1/qr/${created.json().id}`, headers: h })).statusCode).toBe(403);
    expect((await api(biz, "GET", "/api-keys")).json().items[0].lastUsedAt).toBeDefined();
    await api(biz, "DELETE", `/api-keys/${key.id}`);
    expect((await app.inject({ method: "GET", url: "/api/v1/qr", headers: h })).statusCode).toBe(401);
  });

  it("creates additional workspaces and renames/deletes them", async () => {
    const u = await registerUser();
    const r = await api(u, "POST", "/orgs", { name: "Side project" });
    expect(r.statusCode).toBe(201);
    const id = r.json().id;
    expect((await api(u, "PATCH", "/org", { name: "Renamed" }, { "x-org-id": id })).statusCode).toBe(200);
    expect((await api(u, "GET", "/org", undefined, { "x-org-id": id })).json().name).toBe("Renamed");
    expect((await api(u, "DELETE", "/org", { confirm: "wrong" }, { "x-org-id": id })).statusCode).toBe(400);
    expect((await api(u, "DELETE", "/org", { confirm: "Renamed" }, { "x-org-id": id })).statusCode).toBe(200);
    expect((await api(u, "GET", "/me")).json().organizations).toHaveLength(1);
  });
});

describe("platform administration", () => {
  it("is closed to regular users", async () => {
    const u = await registerUser();
    for (const url of ["/admin/stats", "/admin/users", "/admin/orgs", "/admin/payments", "/admin/audit-logs", "/admin/plans", "/admin/qr"]) {
      expect((await api(u, "GET", url)).statusCode, url).toBe(403);
    }
  });

  it("shows stats, searches users and orgs, grants plans, edits plans, blocks codes and domains, and disables users", async () => {
    const admin = await registerUser({ admin: true });
    const victim = await registerUser();
    const stats = (await api(admin, "GET", "/admin/stats")).json();
    expect(stats.users).toBeGreaterThan(1);
    expect(stats.signups).toHaveLength(30);
    expect((await api(admin, "GET", `/admin/users?search=${encodeURIComponent(victim.email)}`)).json().items).toHaveLength(1);
    const orgs = (await api(admin, "GET", `/admin/orgs?search=Test`)).json();
    expect(orgs.total).toBeGreaterThan(0);

    expect((await api(admin, "POST", `/admin/orgs/${victim.orgId}/subscription`, { planId: "business", days: 60, note: "partner" })).statusCode).toBe(200);
    expect((await api(victim, "GET", "/billing/subscription")).json().plan.id).toBe("business");
    const detail = (await api(admin, "GET", `/admin/orgs/${victim.orgId}`)).json();
    expect(detail.payments[0]).toMatchObject({ provider: "manual", status: "succeeded" });

    const plan = (await api(admin, "PATCH", "/admin/plans/starter", { priceKes: 1700 })).json();
    expect(plan.priceKes).toBe(1700);
    expect((await api(admin, "PATCH", "/admin/plans/free", { isActive: false })).statusCode).toBe(400);
    await api(admin, "PATCH", "/admin/plans/starter", { priceKes: 499 });

    const qr = (await api(victim, "POST", "/qr", { name: "Phish", type: "url", kind: "dynamic", payload: { url: "https://bad.phish-site.test/login" } })).json();
    const app = await getApp();
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}` })).statusCode).toBe(302);
    expect((await api(admin, "PATCH", `/admin/qr/${qr.id}`, { blocked: true, reason: "phishing" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}` })).statusCode).toBe(410);
    expect((await api(victim, "PATCH", `/qr/${qr.id}`, { status: "active" })).statusCode).toBe(403);
    await api(admin, "PATCH", `/admin/qr/${qr.id}`, { blocked: false });

    expect((await api(admin, "POST", "/admin/blocked-domains", { domain: "phish-site.test", reason: "phishing" })).statusCode).toBe(201);
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}` })).statusCode).toBe(410); // existing codes blocked too
    expect((await api(victim, "POST", "/qr", { name: "x", type: "url", kind: "static", payload: { url: "https://phish-site.test" } })).statusCode).toBe(400);

    expect((await api(admin, "PATCH", `/admin/users/${victim.id}`, { disabled: true })).statusCode).toBe(200);
    expect((await api(victim, "GET", "/me")).statusCode).toBe(401);
    expect((await api(null, "POST", "/auth/login", { email: victim.email, password: victim.password })).statusCode).toBe(401);
    expect((await api(admin, "PATCH", `/admin/users/${admin.id}`, { disabled: true })).statusCode).toBe(400);

    const logs = (await api(admin, "GET", "/admin/audit-logs?action=admin.")).json().items.map((l: any) => l.action);
    expect(logs).toEqual(expect.arrayContaining(["admin.subscription_set", "admin.plan_updated", "admin.qr_blocked", "admin.domain_blocked", "admin.user_updated"]));
  });
});
