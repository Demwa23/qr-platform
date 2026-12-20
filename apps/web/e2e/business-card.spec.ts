import { test, expect, devices } from "@playwright/test";

const DEMO = { email: process.env.SEED_EMAIL ?? "demo@example.com", password: process.env.SEED_PASSWORD ?? "demo-password-123" };

/** A 64×64 grey PNG. */
const photo = () => Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAeElEQVR4AeXBAQEAAAiAIPP/iKbWD2H2ESZxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxEidxB/RQAwDj5MhjAAAAAElFTkSuQmCC", "base64");

test("business card: owner picks a design, colour, photo and socials; a phone scan shows the professional card", async ({ page, browser }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(DEMO.email);
  await page.getByLabel("Password").fill(DEMO.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();

  await page.goto("/codes/new");
  await page.getByRole("button", { name: /Contact card/ }).click();
  await page.getByLabel("First name").fill("Wanjiku");
  await page.getByLabel("Last name").fill("Kamau");
  await page.getByLabel("Company").fill("Savanna Legal LLP");
  await page.getByLabel("Job title").fill("Managing Partner");
  await page.getByLabel("Mobile").fill("+254 712 345 678");
  await page.getByLabel("WhatsApp number (optional)").fill("+254 799 000 111");
  await page.getByLabel("Email").fill("wanjiku@savanna.example");
  await page.getByLabel("Website").fill("savanna.example");
  await page.getByLabel("Address").fill("Westlands, Nairobi");

  await page.getByRole("radio", { name: /Executive/ }).click();
  await expect(page.getByRole("radio", { name: /Executive/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Colour #0f766e" }).click();
  await page.getByLabel("Card photo").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: photo() });
  await expect(page.getByText("Photo uploaded")).toBeVisible();
  await page.getByRole("button", { name: "+ Add profile" }).click();
  await page.getByLabel("Profile link").fill("https://linkedin.com/in/wanjiku");

  await page.getByText("Business card design").locator("..").locator("..").screenshot({ path: "test-results/business-card-editor.png" });
  await page.getByPlaceholder("Contact card (vCard) code").fill(`Card ${Date.now()}`);
  await page.getByRole("button", { name: "Next: design →" }).click();
  await page.getByRole("button", { name: "Create QR code" }).click();
  const shortUrl = (await page.locator("code").first().textContent())!.trim();
  expect(shortUrl).toMatch(/\/r\/[0-9A-Za-z]{7}$/);

  const phone = await browser.newContext({ ...devices["Pixel 7"] });
  const p = await phone.newPage();
  await p.goto(shortUrl);
  await expect(p.getByRole("heading", { name: "Wanjiku Kamau" })).toBeVisible();
  await expect(p.locator("article.vc.t-executive")).toBeVisible();
  await expect(p.getByText("Managing Partner")).toBeVisible();
  await expect(p.getByRole("link", { name: "WhatsApp" }).first()).toHaveAttribute("href", "https://wa.me/254799000111");
  await expect(p.getByRole("link", { name: "LinkedIn" })).toHaveAttribute("href", "https://linkedin.com/in/wanjiku");
  const img = p.locator("img.vc-avatar");
  await expect(img).toBeVisible();
  expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(64);
  const [download] = await Promise.all([p.waitForEvent("download"), p.getByRole("link", { name: "Save contact" }).click()]);
  expect(download.suggestedFilename()).toBe("contact.vcf");
  await p.screenshot({ path: "test-results/business-card-phone.png", fullPage: true });
  await phone.close();
});
