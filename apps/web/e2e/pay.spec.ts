import { test, expect } from "@playwright/test";

/**
 * Pay codes end to end: a new Free shop connects its M-Pesa Till, creates a Pay code, a customer opens the payment
 * page on a phone and presses Pay, and the shop sees the attempt under Payments.
 * The test environment can't reach Safaricom, so the STK push fails; the test checks that the failure is handled
 * and recorded. The success path (callback + status query) is covered by apps/api/test/shop-payments.test.ts.
 */
test("shop connects M-Pesa, creates a Pay code; customer page works; payment shows in the dashboard", async ({ page, browser }) => {
  const email = `pay-${Date.now()}@example.com`;
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Shop Owner");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("e2e-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: /Welcome back, Shop/ })).toBeVisible();

  // Connect a Till
  await page.getByRole("link", { name: "Payments" }).first().click();
  await page.getByRole("tab", { name: "M-Pesa accounts" }).click();
  await expect(page.getByText("No M-Pesa account connected")).toBeVisible();
  await page.getByRole("button", { name: "+ Connect M-Pesa account" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Name", { exact: true }).fill("Front till");
  await dlg.getByRole("textbox", { name: /^Till number/ }).fill("600980");
  await dlg.getByRole("textbox", { name: /^Store number/ }).fill("174379");
  await dlg.getByLabel("Environment").selectOption("sandbox");
  await dlg.getByLabel("Consumer key").fill("e2e-consumer-key-1234");
  await dlg.getByLabel("Consumer secret").fill("e2e-consumer-secret");
  await dlg.getByLabel("Passkey", { exact: true }).fill("e2e-passkey");
  await dlg.getByRole("button", { name: "Connect and test" }).click();
  await expect(page.getByText(/Front till/).first()).toBeVisible();
  await expect(page.getByText("600980")).toBeVisible();
  // Free plan: one account
  await expect(page.getByRole("button", { name: "+ Connect M-Pesa account" })).toBeDisabled();

  // Create the Pay code
  await page.getByRole("link", { name: "+ New Pay code" }).click();
  await expect(page.getByRole("button", { name: /Pay with M-Pesa/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("M-Pesa account").selectOption({ label: "Front till · Till 600980 (sandbox)" });
  await page.getByLabel("Shop or payment name").fill("E2E Mini Mart");
  await page.getByPlaceholder("Pay with M-Pesa code").fill("Counter code");
  await page.getByRole("button", { name: "Next: design →" }).click();
  await page.getByRole("button", { name: "Create QR code" }).click();
  await expect(page.getByRole("heading", { name: "Counter code" })).toBeVisible();
  await expect(page.getByText("No payments yet. Scan the code")).toBeVisible();
  const shortUrl = (await page.locator("code").filter({ hasText: "/r/" }).first().textContent())!.trim();
  const path = new URL(shortUrl).pathname;

  // Customer on a phone
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const customer = await phone.newPage();
  await customer.goto(path);
  await expect(customer.getByRole("heading", { name: "E2E Mini Mart" })).toBeVisible();
  await expect(customer.getByText("Till 600980")).toBeVisible();
  await customer.screenshot({ path: "test-results/pay-page-phone.png" });
  await customer.getByLabel("Amount").fill("250");
  await customer.getByLabel("Your M-Pesa phone number").fill("0712 000 111");
  await customer.waitForTimeout(1300); // the form refuses instant (scripted) submissions
  await customer.getByRole("button", { name: "Pay with M-Pesa" }).click();
  await expect(customer.getByRole("heading", { name: "M-Pesa couldn't send the prompt" })).toBeVisible();
  await phone.close();

  // The shop sees the failed attempt
  await page.getByRole("link", { name: "Payments" }).first().click();
  await expect(page.getByRole("cell", { name: "KSh 250" })).toBeVisible();
  await expect(page.getByRole("table").getByText("Failed", { exact: true })).toBeVisible();
  await expect(page.getByText("0712000111")).toBeVisible();
  await expect(page.getByText(/Export payments to CSV on the Starter plan/)).toBeVisible();
});
