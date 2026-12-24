import { expect, test } from "@playwright/test";

/**
 * Drives the Expo app's screens (web build of apps/mobile) against the real API and seeded data:
 * sign-in, dashboard, list, create a dynamic code, change its destination, and confirm the redirect follows it.
 */
const API = process.env.E2E_API_URL ?? "http://localhost:4000";

test("mobile app: sign in, create a dynamic code, change destination, redirect follows", async ({ page, request }) => {
  await page.goto("/");
  await page.getByLabel("Email").fill("demo@example.com");
  await page.getByLabel("Password").fill("demo-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();

  // Dashboard with real overview numbers.
  await expect(page.getByText("Total scans")).toBeVisible();
  await expect(page.getByText("Scans per day")).toBeVisible();

  // Code list from the API.
  await page.getByRole("tab", { name: /Codes/ }).click();
  await expect(page.getByText(/\d+ codes?/)).toBeVisible();

  // Create a dynamic URL code.
  const name = `Mobile e2e ${Date.now()}`;
  await page.getByRole("tab", { name: /Create/ }).click();
  await page.getByLabel("Code name").fill(name);
  await page.getByLabel("Website URL", { exact: true }).fill("https://example.com/first");
  await page.getByRole("button", { name: "Next: design" }).click();
  await page.getByRole("button", { name: "Dots", exact: true }).last().click(); // dot shape (the first "Dots" is a preset)
  await page.getByTestId("create-submit").click();

  // Detail screen: short link shown.
  await expect(page.getByText("Short link", { exact: true })).toBeVisible();
  const shortUrl = (await page.getByText(/\/r\/[A-Za-z0-9_-]+$/).first().textContent())!.trim();
  const code = shortUrl.split("/r/")[1];
  let r = await request.get(`${API}/r/${code}`, { maxRedirects: 0 });
  expect(r.status()).toBe(302);
  expect(r.headers().location).toBe("https://example.com/first");

  // Change the destination.
  await page.getByRole("button", { name: "Destination" }).click();
  await page.getByLabel("Website URL").last().fill("https://example.com/second"); // the Create tab stays mounted underneath
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Update destination" }).click();
  await expect.poll(async () => (await request.get(`${API}/r/${code}`, { maxRedirects: 0 })).headers().location).toBe("https://example.com/second");

  // History shows the change.
  await page.getByRole("button", { name: "History" }).click();
  await expect(page.getByText("https://example.com/second")).toBeVisible();

  // Back to the tabs; it appears in the list.
  await page.goBack();
  await page.getByRole("tab", { name: /Codes/ }).click();
  await page.getByLabel("Search codes").fill(name);
  await expect(page.getByText(name)).toBeVisible();

  r = await request.get(`${API}/r/${code}`, { maxRedirects: 0 });
  expect(r.status()).toBe(302);

  // Plan & billing: KES plans, monthly/annual, quote for an upgrade (the demo workspace is on Enterprise).
  await page.getByRole("tab", { name: /Account/ }).click();
  await page.getByRole("button", { name: "Plan & billing" }).click();
  await expect(page.getByText("Annual · 2 months free")).toBeVisible();
  await expect(page.getByText("KSh 1,499 / month")).toBeVisible();
  await expect(page.getByText("Invoices & receipts")).toBeVisible();
  await page.getByText("Annual · 2 months free").click();
  await expect(page.getByText("KSh 14,990 / year")).toBeVisible();
});

test("mobile app: create a business page code and open it", async ({ page, request }) => {
  await page.goto("/");
  await page.getByLabel("Email").fill("demo@example.com");
  await page.getByLabel("Password").fill("demo-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Total scans")).toBeVisible();

  await page.getByRole("tab", { name: /Create/ }).click();
  await page.getByLabel("Code name").fill(`Mobile business ${Date.now()}`);
  await page.getByRole("button", { name: "Business page" }).click();
  await page.getByRole("button", { name: "Colours #0f766e and #ccfbf1" }).click();
  await page.getByLabel("Company name *").fill("Duka la Mama");
  await page.getByLabel("Title", { exact: true }).fill("Groceries and M-Pesa agent");
  await page.getByLabel("Weekdays open").fill("7");
  await page.getByLabel("Weekdays close").fill("2030");
  await page.getByLabel("Weekdays close").blur();
  await page.getByRole("button", { name: "Apply to Mon – Fri" }).click();
  await expect(page.getByLabel("Friday closes")).toHaveValue("20:30");
  await expect(page.getByLabel("Monday opens")).toHaveValue("07:00");
  await page.getByLabel("Phone number").fill("0712 345 678");
  await page.getByRole("button", { name: "Map link" }).click();
  await page.getByLabel("Google Maps link").fill("https://maps.app.goo.gl/duka");
  await page.getByRole("button", { name: "M-Pesa accepted" }).click();
  await page.getByRole("button", { name: "Facebook", exact: true }).click();
  await page.getByLabel("Facebook link").fill("facebook.com/dukalamama");
  await page.screenshot({ path: "test-results/business-page-mobile-app.png", fullPage: true });
  await page.getByRole("button", { name: "Next: design" }).click();
  await page.getByTestId("create-submit").click();

  await expect(page.getByText("Short link", { exact: true })).toBeVisible();
  const shortUrl = (await page.getByText(/\/r\/[A-Za-z0-9_-]+$/).first().textContent())!.trim();
  const code = shortUrl.split("/r/")[1];
  const html = await (await request.get(`${API}/r/${code}`)).text();
  expect(html).toContain("Duka la Mama");
  expect(html).toContain("7:00 AM – 8:30 PM");
  expect(html).toContain('href="https://maps.app.goo.gl/duka"');
  expect(html).toContain("M-Pesa accepted");
  expect(html).toContain('href="https://facebook.com/dukalamama"');
});
