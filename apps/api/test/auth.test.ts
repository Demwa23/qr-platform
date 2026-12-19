import { describe, it, expect } from "vitest";
import { api, getApp, latestEmailToken, registerUser, uniqueEmail } from "./helpers.js";

describe("authentication", () => {
  it("registers, creates an owned workspace on the free plan and returns tokens", async () => {
    const u = await registerUser();
    const me = await api(u, "GET", "/me");
    expect(me.statusCode).toBe(200);
    const body = me.json();
    expect(body.user.email).toBe(u.email);
    expect(body.user.emailVerified).toBe(false);
    expect(body.organizations).toHaveLength(1);
    expect(body.organizations[0]).toMatchObject({ id: u.orgId, role: "owner", planId: "free" });
  });

  it("rejects duplicate emails and weak passwords", async () => {
    const u = await registerUser();
    const dup = await api(null, "POST", "/auth/register", { email: u.email.toUpperCase(), password: "another-pass-123", name: "X" });
    expect(dup.statusCode).toBe(409);
    const weak = await api(null, "POST", "/auth/register", { email: uniqueEmail(), password: "short", name: "X" });
    expect(weak.statusCode).toBe(400);
  });

  it("logs in with the right password only", async () => {
    const u = await registerUser();
    expect((await api(null, "POST", "/auth/login", { email: u.email, password: "wrong-password-1" })).statusCode).toBe(401);
    const ok = await api(null, "POST", "/auth/login", { email: u.email, password: u.password });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().accessToken).toBeTruthy();
    expect(ok.headers["set-cookie"]).toContain("HttpOnly");
  });

  it("requires a token for protected routes", async () => {
    expect((await api(null, "GET", "/me")).statusCode).toBe(401);
    expect((await api(null, "GET", "/me", undefined, { authorization: "Bearer not-a-jwt" })).statusCode).toBe(401);
  });

  it("rotates refresh tokens and revokes the family when an old token is replayed", async () => {
    const u = await registerUser();
    const r1 = await api(null, "POST", "/auth/refresh", { refreshToken: u.refreshToken });
    expect(r1.statusCode).toBe(200);
    const next = r1.json().refreshToken;
    expect(next).not.toBe(u.refreshToken);
    // Replay of the rotated token = theft signal: it fails and kills the newer token too.
    expect((await api(null, "POST", "/auth/refresh", { refreshToken: u.refreshToken })).statusCode).toBe(401);
    expect((await api(null, "POST", "/auth/refresh", { refreshToken: next })).statusCode).toBe(401);
  });

  it("refreshes from the httpOnly cookie only with the CSRF header", async () => {
    const u = await registerUser();
    const app = await getApp();
    const cookie = `qr_rt=${u.refreshToken}`;
    const noHeader = await app.inject({ method: "POST", url: "/api/v1/auth/refresh", headers: { cookie } });
    expect(noHeader.statusCode).toBe(400);
    const ok = await app.inject({ method: "POST", url: "/api/v1/auth/refresh", headers: { cookie, "x-requested-with": "qr-web" } });
    expect(ok.statusCode).toBe(200);
  });

  it("verifies email with the emailed token", async () => {
    const u = await registerUser();
    const token = await latestEmailToken(u.email, "verify_email");
    expect((await api(null, "POST", "/auth/verify-email", { token })).statusCode).toBe(200);
    expect((await api(u, "GET", "/me")).json().user.emailVerified).toBe(true);
    // single use
    expect((await api(null, "POST", "/auth/verify-email", { token })).statusCode).toBe(400);
  });

  it("resets a forgotten password and revokes existing sessions", async () => {
    const u = await registerUser();
    const unknown = await api(null, "POST", "/auth/forgot-password", { email: uniqueEmail() });
    expect(unknown.statusCode).toBe(200); // never reveals whether an account exists
    expect((await api(null, "POST", "/auth/forgot-password", { email: u.email })).statusCode).toBe(200);
    const token = await latestEmailToken(u.email, "reset_password");
    expect((await api(null, "POST", "/auth/reset-password", { token, password: "brand-new-pass-77" })).statusCode).toBe(200);
    expect((await api(null, "POST", "/auth/refresh", { refreshToken: u.refreshToken })).statusCode).toBe(401);
    expect((await api(null, "POST", "/auth/login", { email: u.email, password: u.password })).statusCode).toBe(401);
    expect((await api(null, "POST", "/auth/login", { email: u.email, password: "brand-new-pass-77" })).statusCode).toBe(200);
  });

  it("changes password only with the current password", async () => {
    const u = await registerUser();
    expect((await api(u, "POST", "/me/password", { currentPassword: "nope-nope-123", newPassword: "next-password-99" })).statusCode).toBe(400);
    const r = await api(u, "POST", "/me/password", { currentPassword: u.password, newPassword: "next-password-99" });
    expect(r.statusCode).toBe(200);
    // Every old session is revoked; the device that changed the password gets a fresh one.
    expect((await api(null, "POST", "/auth/refresh", { refreshToken: u.refreshToken })).statusCode).toBe(401);
    expect((await api(null, "POST", "/auth/refresh", { refreshToken: r.json().refreshToken })).statusCode).toBe(200);
    expect((await api(null, "POST", "/auth/login", { email: u.email, password: "next-password-99" })).statusCode).toBe(200);
  });

  it("updates the profile name", async () => {
    const u = await registerUser();
    const r = await api(u, "PATCH", "/me", { name: "Renamed" });
    expect(r.json().user.name).toBe("Renamed");
  });
});
