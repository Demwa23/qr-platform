import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against a running stack (API on :4000 with worker, web on :5173, seeded demo data).
 * See docs/TESTING.md. Uses the system Chrome when E2E_CHROME=1, otherwise Playwright's Chromium.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...(process.env.E2E_CHROME === "1" ? { channel: "chrome" } : {}),
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...(process.env.E2E_CHROME === "1" ? { channel: "chrome" } : {}) }, testIgnore: /(responsive|mobile-app)\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"], ...(process.env.E2E_CHROME === "1" ? { channel: "chrome" } : {}) }, testMatch: /responsive\.spec\.ts/ },
    // The Expo app's web build (apps/mobile), served on :8081 — exercises the mobile screens against the real API.
    { name: "mobile-app", use: { ...devices["Pixel 7"], baseURL: process.env.E2E_MOBILE_URL ?? "http://localhost:8081", ...(process.env.E2E_CHROME === "1" ? { channel: "chrome" } : {}) }, testMatch: /mobile-app\.spec\.ts/ },
  ],
});
