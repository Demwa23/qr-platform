import { test, expect, devices } from "@playwright/test";

const DEMO = { email: process.env.SEED_EMAIL ?? "demo@example.com", password: process.env.SEED_PASSWORD ?? "demo-password-123" };

/** A 64×64 grey PNG. */
const png = () => Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAeElEQVR4AeXBAQEAAAiAIPP/iKbWD2H2ESZxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxB/RQAwDj5MhjAAAAAElFTkSuQmCC", "base64");

test("business page: owner fills every section with a live preview; a phone scan shows the page", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(DEMO.email);
  await page.getByLabel("Password").fill(DEMO.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();

  await page.goto("/codes/new");
  await page.getByRole("button", { name: /Business page/ }).click();
  await expect(page.getByText("Add content to the Business Page")).toBeVisible();

  // 1. Design
  await page.getByRole("button", { name: "Colours #b91c1c and #fee2e2" }).click();
  await page.getByLabel("Cover image").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: png() });
  await expect(page.getByText("Image uploaded").first()).toBeVisible();
  await page.getByLabel("Logo", { exact: true }).setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png() });
  // 2. Business information
  await page.getByLabel("Company name *").fill("Mama Oliech Restaurant");
  await page.getByLabel("Title", { exact: true }).fill("Fresh fish since 1979");
  await page.getByLabel("Subtitle", { exact: true }).fill("Fried tilapia, ugali and greens");
  await page.getByRole("button", { name: "Chat on WhatsApp" }).click();
  await page.getByLabel("Button link", { exact: true }).fill("wa.me/0712345678");
  // 3. Opening hours: Mon–Fri range, Saturday with a break, Sunday closed, 24-hour clock.
  await page.getByRole("radio", { name: "24 hrs" }).click();
  await page.getByLabel("Weekdays open").fill("08:00");
  await page.getByLabel("Weekdays close").fill("22:00");
  await page.getByRole("button", { name: "Apply to Mon – Fri" }).click();
  await expect(page.getByLabel("Friday closes")).toHaveValue("22:00");
  await page.getByText("+ Add a break / second period").nth(5).click(); // Saturday
  await expect(page.getByLabel("Remove Saturday period 2")).toBeVisible();
  // 4. Contact
  await page.getByLabel("Full name", { exact: true }).fill("Jane Oliech");
  await page.getByLabel("Phone number", { exact: true }).fill("+254 712 345 678");
  await page.getByLabel("WhatsApp (optional)").fill("0799 000 111");
  await page.getByLabel("Email", { exact: true }).fill("hello@oliech.example");
  await page.getByLabel("Website", { exact: true }).fill("oliech.example");
  // 5. Location
  await page.getByLabel("Street and building", { exact: true }).fill("Marcus Garvey Road");
  await page.getByLabel("City / town", { exact: true }).fill("Nairobi");
  await page.getByLabel("Country", { exact: true }).fill("Kenya");
  // 6. Facilities
  for (const f of ["Wi-Fi", "Parking", "M-Pesa accepted", "Child-friendly"]) await page.getByRole("button", { name: f, exact: true }).click();
  await expect(page.getByRole("button", { name: "✓ Wi-Fi" })).toHaveAttribute("aria-pressed", "true");
  // 7. About
  await page.getByLabel(/Summary/).fill("Family restaurant serving Lake Victoria fish.");
  // 8. Socials
  await page.getByRole("button", { name: "Instagram" }).first().click();
  await page.getByLabel("Instagram link").fill("instagram.com/oliech");
  await page.getByRole("button", { name: "Tripadvisor" }).click();
  await page.getByLabel("Tripadvisor link").fill("https://tripadvisor.example/oliech");
  // 9. Welcome screen
  await page.getByText("Welcome screen", { exact: true }).click();
  await page.getByLabel("Welcome screen image").setInputFiles({ name: "welcome.png", mimeType: "image/png", buffer: png() });

  // The live preview follows the form.
  const preview = page.frameLocator('iframe[title="Business page preview"]');
  await expect(preview.getByRole("heading", { name: "Mama Oliech Restaurant", exact: true })).toBeVisible();
  await expect(preview.getByText("Mon – Fri")).toBeVisible();
  await expect(preview.getByText("08:00 – 22:00")).toBeVisible();
  await expect(preview.getByText("M-Pesa accepted")).toBeVisible();
  await expect(page.getByRole("button", { name: "▶ Play welcome screen" })).toBeVisible();
  await page.screenshot({ path: "test-results/business-page-editor.png", fullPage: true });

  await page.getByLabel("QR code name").fill(`Business ${Date.now()}`);
  await page.getByRole("button", { name: "Next: design →" }).click();
  await page.getByRole("button", { name: "Create QR code" }).click();
  const shortUrl = (await page.locator("code").first().textContent())!.trim();
  expect(shortUrl).toMatch(/\/r\/[0-9A-Za-z]{7}$/);

  const phone = await browser.newContext({ ...devices["Pixel 7"] });
  const p = await phone.newPage();
  await p.goto(shortUrl);
  // The welcome screen shows first, then fades away.
  await expect(p.locator(".bp-splash img")).toBeVisible();
  await expect(p.locator(".bp-splash")).toBeHidden({ timeout: 5000 });
  await expect(p.getByRole("heading", { name: "Mama Oliech Restaurant", exact: true })).toBeVisible();
  await expect(p.locator(".bp-status")).toHaveText(/Open now|Closed/);
  await expect(p.getByRole("link", { name: "Chat on WhatsApp" })).toHaveAttribute("href", "https://wa.me/254712345678");
  await expect(p.getByRole("link", { name: "Get directions" })).toHaveAttribute("href", /google\.com\/maps\/search/);
  await expect(p.getByRole("link", { name: "Instagram" })).toHaveAttribute("href", "https://instagram.com/oliech");
  for (const sel of [".bp-cover img", "img.bp-logo"]) expect(await p.locator(sel).evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(64);
  // Nothing spills sideways on a phone.
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await p.screenshot({ path: "test-results/business-page-phone.png", fullPage: true });
  const [download] = await Promise.all([p.waitForEvent("download"), p.getByRole("link", { name: "Save contact" }).click()]);
  expect(download.suggestedFilename()).toBe("contact.vcf");
  await phone.close();

  // Editing later: the page shows the editor and saves a new title.
  await page.getByLabel("Title", { exact: true }).fill("Fresh fish since 1979, now in Westlands too");
  await page.getByRole("button", { name: "Save page" }).click();
  await expect(page.getByText("Saved")).toBeVisible();
});
