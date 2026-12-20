import { test, expect, devices } from "@playwright/test";

const DEMO = { email: process.env.SEED_EMAIL ?? "demo@example.com", password: process.env.SEED_PASSWORD ?? "demo-password-123" };

test("scan page designs: workspace default in Settings, per-code choice on create and on the code page", async ({ page, browser }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(DEMO.email);
  await page.getByLabel("Password").fill(DEMO.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();

  // Workspace default.
  await page.goto("/settings");
  await page.getByRole("radio", { name: "Dark" }).click();
  await page.getByRole("button", { name: "Save design" }).click();
  await expect(page.getByText("Scan page design saved")).toBeVisible();

  // A new text code uses the default.
  await page.goto("/codes/new");
  await page.getByRole("button", { name: /Plain text/ }).click();
  await page.getByLabel("Text").fill("Welcome to Demo Coffee. Free Wi-Fi password is on the counter.");
  await expect(page.getByLabel(/Scan page design/)).toHaveValue("");
  await page.getByPlaceholder("Plain text code").fill(`Welcome ${Date.now()}`);
  await page.getByRole("button", { name: "Next: design →" }).click();
  await page.getByRole("button", { name: "Create QR code" }).click();
  const shortUrl = (await page.locator("code").first().textContent())!.trim();

  const phone = await browser.newContext({ ...devices["Pixel 7"] });
  const p = await phone.newPage();
  await p.goto(shortUrl);
  await expect(p.locator("body.pt-dark")).toBeVisible();

  // Override on the code page.
  await page.getByRole("radio", { name: "Elegant" }).click();
  await page.getByRole("button", { name: "Save design" }).click();
  await expect(page.getByText("Scan page design saved")).toBeVisible();
  await p.reload();
  await expect(p.locator("body.pt-elegant")).toBeVisible();
  await p.screenshot({ path: "test-results/page-templates-elegant-phone.png" });

  // Back to the workspace default.
  await page.getByRole("radio", { name: "Workspace default" }).click();
  await page.getByRole("button", { name: "Save design" }).click();
  await expect(page.getByText("Scan page design saved")).toBeVisible();
  await p.reload();
  await expect(p.locator("body.pt-dark")).toBeVisible();
  await phone.close();

  // Leave the demo workspace on Classic for other tests.
  await page.goto("/settings");
  await page.getByRole("radio", { name: "Classic" }).click();
  await page.getByRole("button", { name: "Save design" }).click();
  await expect(page.getByText("Scan page design saved")).toBeVisible();
});
