import { test, expect, devices } from "@playwright/test";

const DEMO = { email: process.env.SEED_EMAIL ?? "demo@example.com", password: process.env.SEED_PASSWORD ?? "demo-password-123" };

test("meeting poll: build questions, participants answer on their phones, host sees live results and presents them", async ({ page, browser }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(DEMO.email);
  await page.getByLabel("Password").fill(DEMO.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();

  await page.goto("/codes/new");
  await page.getByRole("button", { name: /Poll \/ feedback/ }).click();
  await page.getByLabel("Poll title").fill("Monday sync");
  await page.getByLabel("Question 1", { exact: true }).fill("Which day for the offsite?");
  await page.getByLabel("Option 1", { exact: true }).fill("Thursday");
  await page.getByLabel("Option 2", { exact: true }).fill("Friday");
  await page.getByRole("button", { name: "+ Add question" }).click();
  const q2 = page.getByTestId("poll-question").nth(1);
  await q2.getByLabel("Question 2", { exact: true }).fill("How useful was today's meeting?");
  await q2.getByLabel("Answer type").selectOption("rating");
  await page.getByRole("button", { name: "+ Add question" }).click();
  const q3 = page.getByTestId("poll-question").nth(2);
  await q3.getByLabel("Question 3", { exact: true }).fill("Any other ideas?");
  await q3.getByLabel("Answer type").selectOption("text");
  await q3.getByLabel("Required").uncheck();
  await page.getByLabel("Name").fill(`Poll ${Date.now()}`);
  await page.getByRole("button", { name: "Next: design →" }).click();
  await page.getByRole("button", { name: "Create QR code" }).click();

  // Lands on the Responses tab of the new code.
  await expect(page.getByRole("tab", { name: "Responses" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("No responses yet")).toBeVisible();
  const shortUrl = (await page.locator("code").first().textContent())!.trim();
  expect(shortUrl).toMatch(/\/r\/[0-9A-Za-z]{7}$/);

  // Two participants on phones, no account.
  for (const [day, stars, idea] of [["Friday", "5", "Bring snacks"], ["Thursday", "4", ""]] as const) {
    const phone = await browser.newContext({ ...devices["Pixel 7"] });
    const p = await phone.newPage();
    await p.goto(shortUrl);
    await expect(p.getByRole("heading", { name: "Monday sync" })).toBeVisible();
    await expect(p.getByText("no sign-in needed")).toBeVisible();
    await p.getByText(day, { exact: true }).click();
    await p.locator(`input[type=radio][value="${stars}"]`).check({ force: true });
    if (idea) await p.locator("textarea").fill(idea);
    await p.waitForTimeout(1600);
    await p.getByRole("button", { name: "Submit answers" }).click();
    await expect(p.getByRole("heading", { name: "Thank you!" })).toBeVisible();
    await p.goto(shortUrl);
    await expect(p.getByRole("heading", { name: "You've already answered" })).toBeVisible();
    await phone.close();
  }

  // The host's results refresh by themselves.
  await expect(page.getByText("Bring snacks")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("4.5")).toBeVisible();
  await expect(page.getByText("50% (1)").first()).toBeVisible();

  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download CSV" }).click()]);
  expect(csv.suggestedFilename()).toMatch(/-responses\.csv$/);

  await page.goto(page.url() + "/present");
  await expect(page.getByText("Scan to answer")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Which day for the offsite?" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("heading", { name: "How useful was today's meeting?" })).toBeVisible();
  await page.screenshot({ path: "test-results/poll-present.png" });
  await page.getByRole("link", { name: "Exit" }).click();

  await page.getByRole("button", { name: "Close poll" }).click();
  await expect(page.getByText("Closed", { exact: true })).toBeVisible();
  const late = await browser.newContext({ ...devices["Pixel 7"] });
  const lp = await late.newPage();
  await lp.goto(shortUrl);
  await expect(lp.getByRole("heading", { name: "This poll is closed" })).toBeVisible();
  await late.close();
});
