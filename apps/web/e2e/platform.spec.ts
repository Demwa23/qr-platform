import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";

const API = process.env.E2E_API_URL ?? "http://localhost:4000";
const DEMO = { email: process.env.SEED_EMAIL ?? "demo@example.com", password: process.env.SEED_PASSWORD ?? "demo-password-123" };

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
}

test("sign up on Free, create a dynamic code, download it; editing the destination needs an upgrade", async ({ page, request }) => {
  const email = `e2e-${Date.now()}@example.com`;
  await page.goto("/register");
  await page.getByLabel("Your name").fill("E2E Tester");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("e2e-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: /Welcome back, E2E/ })).toBeVisible();
  await expect(page.getByText("No QR codes yet")).toBeVisible();

  await page.getByRole("button", { name: "Create your first code" }).click();
  await page.getByLabel("Website URL").fill("https://first.example.com/");
  await page.getByLabel("Name").fill("Shop window");
  await page.getByRole("button", { name: "Next: design →" }).click();
  await page.getByRole("radiogroup", { name: "Dots" }).getByRole("radio", { name: "Dots", exact: true }).click();
  await page.getByRole("button", { name: "Create QR code" }).click();
  await expect(page.getByRole("heading", { name: "Shop window" })).toBeVisible();

  const shortUrl = (await page.locator("code").first().textContent())!.trim();
  expect(shortUrl).toMatch(/\/r\/[0-9A-Za-z]{7}$/);
  const r = await request.get(shortUrl.replace(/^https?:\/\/[^/]+/, API), { maxRedirects: 0 });
  expect(r.status()).toBe(302);
  expect(r.headers()["location"]).toBe("https://first.example.com/");

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "PNG" }).click()]);
  expect(download.suggestedFilename()).toBe("Shop-window.png");
  const file = await download.path();
  expect(fs.readFileSync(file!).subarray(1, 4).toString()).toBe("PNG");

  // Free plan: the code works and is tracked, but changing where it points is a paid feature.
  await expect(page.getByText("Changing a dynamic code's destination needs the Starter plan or higher")).toBeVisible();
  await expect(page.getByLabel("Website URL")).toBeDisabled();
  await page.getByRole("tab", { name: "Analytics" }).click();
  await expect(page.getByText("Unique visitors")).toBeVisible();
  await expect(page.getByText("See where, when and on what your codes are scanned")).toBeVisible();
});

test("paid plan: change where a dynamic code points, with history", async ({ page, request }) => {
  await login(page, DEMO.email, DEMO.password);
  await page.goto("/codes/new");
  await page.getByLabel("Website URL").fill("https://first.example.com/");
  await page.getByLabel("Name").fill(`Poster ${Date.now()}`);
  await page.getByRole("button", { name: "Next: design →" }).click();
  await page.getByRole("button", { name: "Create QR code" }).click();
  const shortUrl = (await page.locator("code").first().textContent())!.trim();
  await page.getByLabel("Website URL").fill("https://second.example.com/");
  await page.getByRole("button", { name: "Update destination" }).click();
  await expect(page.getByText("Saved")).toBeVisible();
  const r = await request.get(shortUrl.replace(/^https?:\/\/[^/]+/, API), { maxRedirects: 0 });
  expect(r.headers()["location"]).toBe("https://second.example.com/");
  await page.getByRole("tab", { name: "Change history" }).click();
  await expect(page.getByText("https://second.example.com/")).toBeVisible();
});

test("visitors see the marketing site and pricing in KES", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("QR codes that");
  await expect(page.getByRole("link", { name: "Create Your First QR Code", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Pricing" }).first().click();
  await expect(page).toHaveTitle(/Pricing · QR Nexus/);
  await expect(page.getByText("KSh 499").first()).toBeVisible();
  await expect(page.getByText("KSh 1,499").first()).toBeVisible();
  await page.getByRole("button", { name: /Annual/ }).click();
  await expect(page.getByText("KSh 4,990").first()).toBeVisible();
  await page.goto("/contact?topic=sales");
  await page.getByLabel("Your name").fill("Jane Buyer");
  await page.getByLabel("Email").fill(`lead-${Date.now()}@example.com`);
  await page.getByLabel("Message").fill("We have 40 branches and need white-label codes.");
  await page.getByRole("button", { name: "Contact Sales" }).click();
  await expect(page.getByText("Our sales team will contact you")).toBeVisible();
});

test("static Wi-Fi code with live studio preview", async ({ page }) => {
  await login(page, DEMO.email, DEMO.password);
  await page.goto("/codes/new");
  await page.getByRole("button", { name: /Wi-Fi network/ }).click();
  await page.getByLabel("Network name (SSID)").fill("Lobby");
  await page.getByLabel("Password").fill("welcome-123");
  await page.getByRole("radio", { name: /^static/i }).check();
  await page.getByRole("button", { name: "Next: design →" }).click();
  const preview = page.locator(".qr-preview").last();
  const before = await preview.innerHTML();
  await page.getByLabel("Foreground", { exact: true }).fill("#7c3aed");
  await expect.poll(async () => preview.innerHTML()).not.toBe(before);
  await page.getByRole("radio", { name: "Banner" }).click();
  await expect(preview.locator("text")).toHaveText("SCAN ME");
  await page.getByRole("button", { name: "Create QR code" }).click();
  await expect(page.getByRole("heading", { name: "Wi-Fi network code" })).toBeVisible();
});

test("URL code as a direct link encodes the website itself", async ({ page }) => {
  await login(page, DEMO.email, DEMO.password);
  await page.goto("/codes/new");
  await expect(page.getByRole("radio", { name: /Tracked link/ })).toBeChecked();
  await page.getByRole("radio", { name: /^Direct link/ }).check();
  await expect(page.getByText(/Direct links skip QR Nexus completely/)).toBeVisible();
  await page.getByLabel("Website URL").fill("https://direct.example.com/sale");
  await page.getByRole("button", { name: "Next: design →" }).click();
  await page.getByRole("button", { name: "Create QR code" }).click();
  await expect(page.getByText("direct link", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Website URL")).toHaveValue("https://direct.example.com/sale");
  await expect(page.getByRole("tab", { name: "Analytics" })).toHaveCount(0); // nothing to track
});

test("code list search and filters", async ({ page }) => {
  await login(page, DEMO.email, DEMO.password);
  await page.goto("/codes");
  await page.getByLabel("Search").fill("Menu");
  await expect(page.getByRole("link", { name: /Menu/ }).first()).toBeVisible();
  await page.getByLabel("Kind").selectOption("static");
  await expect(page.getByText("No codes match")).toBeVisible();
});

test("bulk generation from CSV", async ({ page }) => {
  await login(page, DEMO.email, DEMO.password);
  await page.goto("/bulk");
  // Upload → match columns (auto-suggested from headers) → check rows (one invalid, one duplicate) → generate.
  await page.getByLabel("Spreadsheet file").setInputFiles({ name: "codes.csv", mimeType: "text/csv", buffer: Buffer.from("Title,Link\nFlyer A,https://a.example.com\nFlyer B,https://b.example.com\nBroken,not a url\nFlyer A again,https://a.example.com\n") });
  await expect(page.getByText("4 rows found")).toBeVisible();
  await page.getByLabel("Column for url").selectOption("Link");
  await page.getByLabel("Column for name").selectOption("Title");
  await page.getByRole("button", { name: "Check rows" }).click();
  await expect(page.getByText("Skip 1 invalid row(s)")).toBeVisible();
  await expect(page.getByText("Skip 1 duplicate row(s)")).toBeVisible();
  await page.getByLabel("Code type").selectOption("static");
  await page.getByRole("button", { name: "Generate 2 code(s)" }).click();
  await expect(page.getByText("Bulk job started")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download ZIP" }).first()).toBeVisible({ timeout: 30_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download ZIP" }).first().click()]);
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
});

test("analytics, billing, team and admin pages load real data", async ({ page }) => {
  await login(page, DEMO.email, DEMO.password);
  await page.goto("/analytics");
  await expect(page.getByText("Scans over time")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Countries" })).toBeVisible();
  await page.goto("/billing");
  await expect(page.getByRole("heading", { name: "Current plan" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Business", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Invoices & receipts" })).toBeVisible();
  await page.goto("/team");
  await expect(page.getByText(DEMO.email).first()).toBeVisible();
  await page.goto("/admin");
  await expect(page.getByText("Workspaces").first()).toBeVisible();
  await page.getByRole("link", { name: "Users" }).click();
  await expect(page.getByRole("cell", { name: DEMO.email })).toBeVisible();
  await page.getByRole("link", { name: "Plans & limits" }).click();
  await page.getByRole("button", { name: "Edit" }).first().click();
  await expect(page.getByText("KES / month").first()).toBeVisible();
  await page.getByRole("link", { name: "Revenue & growth" }).click();
  await expect(page.getByText("MRR (self-serve)")).toBeVisible();
  await page.getByRole("link", { name: "Health" }).click();
  await expect(page.getByText("M-Pesa Daraja")).toBeVisible();
});

test("scanner reads a QR image", async ({ page }) => {
  await login(page, DEMO.email, DEMO.password);
  const res = await page.request.post(`${API}/api/v1/auth/login`, { data: DEMO });
  const { accessToken } = await res.json();
  const me = await (await page.request.get(`${API}/api/v1/me`, { headers: { authorization: `Bearer ${accessToken}` } })).json();
  const orgId = me.organizations[0].id;
  const list = await (await page.request.get(`${API}/api/v1/qr?search=Menu`, { headers: { authorization: `Bearer ${accessToken}`, "x-org-id": orgId } })).json();
  const png = await (await page.request.get(`${API}/api/v1/qr/${list.items[0].id}/download?format=png&size=600`, { headers: { authorization: `Bearer ${accessToken}`, "x-org-id": orgId } })).body();
  await page.goto("/scanner");
  await page.locator('input[type="file"]').setInputFiles({ name: "menu.png", mimeType: "image/png", buffer: png });
  await expect(page.getByText(list.items[0].shortUrl)).toBeVisible();
  await expect(page.getByText("This is your code")).toBeVisible();
});

test("folders and tags use in-app dialogs", async ({ page }) => {
  await login(page, DEMO.email, DEMO.password);
  await page.goto("/codes");
  const folder = `E2E folder ${Date.now()}`;
  await page.getByRole("button", { name: "Folders" }).click();
  await page.getByPlaceholder("New folder name").fill(folder);
  await page.getByPlaceholder("New folder name").press("Enter");
  const row = page.locator("li, tr, div").filter({ hasText: folder }).last();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Rename" }).click();
  const rename = page.getByRole("dialog", { name: "Rename folder" });
  await rename.getByLabel("Folder name").fill(`${folder} renamed`);
  await rename.getByRole("button", { name: "Rename" }).click();
  const renamed = page.locator("li, tr, div").filter({ hasText: `${folder} renamed` }).last();
  await expect(renamed).toBeVisible();
  await renamed.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Delete folder" }).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText(`${folder} renamed`)).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Tag the first code via the batch bar.
  const tag = `t${Date.now() % 100000}`;
  await page.getByRole("checkbox").nth(1).check();
  await page.getByRole("button", { name: "Add tag…" }).click();
  const dlg = page.getByRole("dialog", { name: "Add tag" });
  await dlg.getByLabel("Tag").fill(tag);
  await dlg.getByRole("button", { name: "Add tag" }).click();
  await expect(page.getByText(tag).first()).toBeVisible();
});
