import { describe, it, expect } from "vitest";
import { api, registerUser } from "./helpers.js";
import { tx, pool } from "../src/db.js";

describe("organization isolation and permissions", () => {
  it("API: one workspace cannot read, edit, download or analyse another workspace's codes", async () => {
    const a = await registerUser();
    const b = await registerUser();
    const qrB = (await api(b, "POST", "/qr", { name: "B secret", type: "url", kind: "dynamic", payload: { url: "https://b.example.com" } })).json();
    // a uses its own org header but B's id → not found
    expect((await api(a, "GET", `/qr/${qrB.id}`)).statusCode).toBe(404);
    expect((await api(a, "PATCH", `/qr/${qrB.id}`, { name: "pwned" })).statusCode).toBe(404);
    expect((await api(a, "DELETE", `/qr/${qrB.id}`)).statusCode).toBe(404);
    expect((await api(a, "GET", `/qr/${qrB.id}/download`)).statusCode).toBe(404);
    expect((await api(a, "GET", `/qr/${qrB.id}/analytics`)).statusCode).toBe(404);
    expect((await api(a, "POST", "/qr/batch", { ids: [qrB.id], action: "delete" })).json().affected).toBe(0);
    expect((await api(a, "GET", "/qr")).json().items.find((q: any) => q.id === qrB.id)).toBeUndefined();
    // a sends B's org header → not a member
    expect((await api(a, "GET", "/qr", undefined, { "x-org-id": b.orgId })).statusCode).toBe(403);
    expect((await api(b, "GET", `/qr/${qrB.id}`)).json().name).toBe("B secret");
  });

  it("database RLS: an org-scoped transaction only sees its own rows even without a WHERE clause", async () => {
    const a = await registerUser();
    const b = await registerUser();
    await api(a, "POST", "/qr", { name: "A1", type: "text", kind: "static", payload: { text: "a" } });
    await api(b, "POST", "/qr", { name: "B1", type: "text", kind: "static", payload: { text: "b" } });
    const rows = await tx({ orgId: a.orgId, userId: a.id }, async (db) => (await db.query(`SELECT org_id FROM qr_codes`)).rows);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.org_id === a.orgId)).toBe(true);
    const subs = await tx({ orgId: a.orgId, userId: a.id }, async (db) => (await db.query(`SELECT org_id FROM subscriptions`)).rows);
    expect(subs).toEqual([{ org_id: a.orgId }]);
    const users = await tx({ orgId: a.orgId, userId: a.id }, async (db) => (await db.query(`SELECT id FROM users`)).rows);
    expect(users).toEqual([{ id: a.id }]);
  });

  it("database RLS: writing a row into another org is rejected", async () => {
    const a = await registerUser();
    const b = await registerUser();
    await expect(
      tx({ orgId: a.orgId, userId: a.id }, (db) => db.query(`INSERT INTO folders (org_id, name) VALUES ($1, 'sneaky')`, [b.orgId])),
    ).rejects.toThrow(/row-level security/);
    const upd = await tx({ orgId: a.orgId, userId: a.id }, (db) => db.query(`UPDATE organizations SET name='x' WHERE id=$1`, [b.orgId]));
    expect(upd.rowCount).toBe(0);
  });

  it("database RLS: every commercial table is isolated per organization and internal tables are closed", async () => {
    const a = await registerUser({ plan: "enterprise" });
    const b = await registerUser({ plan: "enterprise" });
    for (const u of [a, b]) {
      await api(u, "POST", "/branches", { name: "Main" });
      await api(u, "POST", "/clients", { name: "Client" });
      await api(u, "POST", "/campaigns", { name: "Camp" });
      await api(u, "POST", "/products", { name: "Prod" });
    }
    const tables = ["branches", "clients", "campaigns", "products", "invoices", "refunds", "api_usage", "scan_bot_hits", "product_media", "payments"];
    for (const t of tables) {
      const rows = await tx({ orgId: a.orgId, userId: a.id }, async (db) => (await db.query(`SELECT org_id FROM ${t}`)).rows);
      expect(rows.every((r) => r.org_id === a.orgId), t).toBe(true);
    }
    await expect(tx({ orgId: a.orgId, userId: a.id }, (db) => db.query(`INSERT INTO products (org_id, name) VALUES ($1, 'x')`, [b.orgId]))).rejects.toThrow(/row-level security/);
    for (const t of ["promotions", "abuse_reports", "support_tickets", "support_messages", "system_settings", "sales_leads", "notification_marks"]) {
      const n = await tx({ orgId: a.orgId, userId: a.id }, async (db) => (await db.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
      expect(n, t).toBe(0);
    }
    // scoped context: a branch-limited member sees no rows of other branches even with direct SQL
    const branch = (await api(a, "GET", "/branches")).json().items[0];
    await api(a, "POST", "/qr", { name: "in", type: "text", kind: "static", payload: { text: "in" }, branchId: branch.id });
    await api(a, "POST", "/qr", { name: "out", type: "text", kind: "static", payload: { text: "out" } });
    const scoped = await tx({ orgId: a.orgId, userId: a.id, scopeBranches: [branch.id], scopeClients: null }, async (db) => (await db.query(`SELECT name FROM qr_codes`)).rows);
    expect(scoped.map((r) => r.name)).toEqual(["in"]);
    const none = await tx({ orgId: a.orgId, userId: a.id, scopeBranches: [], scopeClients: null }, async (db) => (await db.query(`SELECT count(*)::int AS n FROM qr_codes`)).rows[0].n);
    expect(none).toBe(0);
  });

  it("database RLS: with no context set, the app role sees nothing", async () => {
    await registerUser();
    const c = await pool.connect();
    try {
      for (const t of ["qr_codes", "users", "organizations", "payments", "scan_events", "auth_tokens", "jobs", "products", "campaigns", "branches", "clients", "invoices", "notifications", "promotions", "support_tickets", "abuse_reports"]) {
        const r = await c.query(`SELECT count(*)::int AS n FROM ${t}`);
        expect(r.rows[0].n, t).toBe(0);
      }
      const role = await c.query(`SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`);
      expect(role.rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
    } finally {
      c.release();
    }
  });

  it("roles: viewers read only, editors write but cannot delete or manage the team", async () => {
    const owner = await registerUser({ plan: "business" });
    const viewer = await registerUser();
    const editor = await registerUser();
    for (const [u, role] of [[viewer, "viewer"], [editor, "editor"]] as const) {
      const inv = (await api(owner, "POST", "/invitations", { email: u.email, role })).json();
      expect((await api(u, "POST", "/invitations/accept", { token: inv.devToken })).statusCode).toBe(200);
    }
    const qr = (await api(owner, "POST", "/qr", { name: "Shared", type: "url", kind: "dynamic", payload: { url: "https://s.example.com" } })).json();
    const asV = (m: string, url: string, p?: unknown) => api(viewer, m, url, p, { "x-org-id": owner.orgId });
    const asE = (m: string, url: string, p?: unknown) => api(editor, m, url, p, { "x-org-id": owner.orgId });
    expect((await asV("GET", `/qr/${qr.id}`)).statusCode).toBe(200);
    expect((await asV("GET", `/qr/${qr.id}/analytics`)).statusCode).toBe(200);
    expect((await asV("PATCH", `/qr/${qr.id}`, { name: "no" })).statusCode).toBe(403);
    expect((await asV("POST", "/qr", { name: "no", type: "text", kind: "static", payload: { text: "x" } })).statusCode).toBe(403);
    expect((await asE("PATCH", `/qr/${qr.id}`, { payload: { url: "https://edited.example.com" } })).statusCode).toBe(200);
    expect((await asE("DELETE", `/qr/${qr.id}`)).statusCode).toBe(403);
    expect((await asE("POST", "/invitations", { email: "x@example.com", role: "viewer" })).statusCode).toBe(403);
    expect((await asE("POST", "/billing/checkout", { planId: "business", provider: "stripe" })).statusCode).toBe(403);
    expect((await asE("GET", "/admin/stats")).statusCode).toBe(403);
  });
});
