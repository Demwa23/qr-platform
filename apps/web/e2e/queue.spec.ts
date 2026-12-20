import { test, expect, devices } from "@playwright/test";

const DEMO = { email: process.env.SEED_EMAIL ?? "demo@example.com", password: process.env.SEED_PASSWORD ?? "demo-password-123" };

test("queue: customers take numbers on their phones, staff call them to counters, the TV board shows who is served", async ({ page, browser }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(DEMO.email);
  await page.getByLabel("Password").fill(DEMO.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();

  await page.goto("/codes/new");
  await page.getByRole("button", { name: /Queue tickets/ }).click();
  await page.getByLabel("Place or service").fill("Customer service");
  await page.getByLabel("Number prefix").fill("c");
  await page.getByLabel("Counters or desks").fill("Desk 1, Desk 2");
  await page.getByRole("textbox", { name: /^Name/ }).fill(`Queue ${Date.now()}`);
  await page.getByRole("button", { name: "Next: design →" }).click();
  await page.getByRole("button", { name: "Create QR code" }).click();

  await expect(page.getByRole("tab", { name: "Queue", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Nobody is waiting.")).toBeVisible();
  await page.getByRole("tab", { name: "Queue settings" }).click();
  const shortUrl = (await page.locator("code").first().textContent())!.trim();
  await page.getByRole("tab", { name: "Queue", exact: true }).click();

  const phones = [];
  for (const name of ["Wanjiku", "Otieno"]) {
    const ctx = await browser.newContext({ ...devices["Pixel 7"] });
    const p = await ctx.newPage();
    await p.goto(shortUrl);
    await expect(p.getByRole("heading", { name: "Customer service" })).toBeVisible();
    await p.getByLabel("Your name").fill(name);
    await p.waitForTimeout(600);
    await p.getByRole("button", { name: "Get my number" }).click();
    phones.push(p);
  }
  await expect(phones[0]!.getByText("C-001")).toBeVisible();
  await expect(phones[1]!.getByText("C-002")).toBeVisible();
  await expect(phones[1]!.getByText("person ahead")).toBeVisible();

  // Staff at Desk 2 call the next number.
  await expect(page.getByTestId("queue-row")).toHaveCount(2, { timeout: 10_000 });
  await page.getByLabel("I'm at").selectOption("Desk 2");
  await page.getByRole("button", { name: "Call next" }).click();
  await expect(page.getByText("Calling C-001 (Wanjiku)")).toBeVisible();
  await phones[0]!.reload();
  await expect(phones[0]!.getByText("It's your turn! Please go to Desk 2.")).toBeVisible();
  await phones[1]!.reload();
  await expect(phones[1]!.getByText("0", { exact: true })).toBeVisible();

  const [tv] = await Promise.all([page.context().waitForEvent("page"), page.getByRole("link", { name: /Now serving/ }).click()]);
  await expect(tv.getByText("C-001")).toBeVisible();
  await expect(tv.getByText("Desk 2")).toBeVisible();

  // Otieno leaves the queue from his phone.
  await phones[1]!.getByRole("button", { name: "Leave the queue" }).click();
  await expect(phones[1]!.getByRole("button", { name: "Get my number" })).toBeVisible();
  await expect(page.getByText("Nobody is waiting.")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Left the queue")).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: "test-results/queue-dashboard.png", fullPage: true });
  await phones[0]!.screenshot({ path: "test-results/queue-phone.png" });
  await tv.screenshot({ path: "test-results/queue-tv.png" });
});
