import { test, expect } from "@playwright/test";

const DEMO = { email: process.env.SEED_EMAIL ?? "demo@example.com", password: process.env.SEED_PASSWORD ?? "demo-password-123" };

test("barcodes: create an EAN-13 with its check digit, link it to stock, print labels, scan it to receive stock", async ({ page, request }) => {
  // A stock register with one item, made through the API.
  const login = await (await request.post("/api/v1/auth/login", { data: DEMO })).json();
  const me = await (await request.get("/api/v1/me", { headers: { authorization: `Bearer ${login.accessToken}` } })).json();
  const headers = { authorization: `Bearer ${login.accessToken}`, "x-org-id": me.organizations[0].id };
  const stamp = String(Date.now()).slice(-5);
  const reg = await (await request.post("/api/v1/qr", { headers, data: { name: `Store ${stamp}`, type: "inventory", kind: "dynamic", payload: { title: `Store ${stamp}` } } })).json();
  const itemName = `Sugar 2kg ${stamp}`;
  await request.post(`/api/v1/qr/${reg.id}/inventory/items`, { headers, data: { name: itemName, unit: "bags", quantity: 10 } });

  await page.goto("/login");
  await page.getByLabel("Email").fill(DEMO.email);
  await page.getByLabel("Password").fill(DEMO.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();

  await page.getByRole("link", { name: "Barcodes" }).click();
  await expect(page.getByText("GS1 Kenya").first()).toBeVisible();
  await page.getByRole("tab", { name: "Create" }).click();
  await expect(async () => {
    await page.getByLabel("Type").selectOption("ean13");
    await expect(page.getByRole("textbox", { name: /^Number/ })).toBeVisible({ timeout: 1000 });
  }).toPass();
  const number = `6169${stamp}000`; // 12 digits: the app adds the 13th
  await page.getByRole("textbox", { name: /^Number/ }).fill(number);
  await expect(page.getByText("Check digit added:")).toBeVisible();
  const full = (await page.locator("text=Check digit added:").locator("b").textContent())!.trim();
  expect(full).toMatch(new RegExp(`^${number}\\d$`));
  await expect(page.getByRole("img", { name: `EAN-13 barcode ${full}` })).toBeVisible();
  await page.getByLabel("Name on the label (optional)").fill(itemName);
  await page.getByPlaceholder("Search your stock items and assets (optional)").fill(itemName);
  await page.getByRole("button", { name: new RegExp(itemName) }).click();
  await expect(page.getByText(`🔗 ${itemName}`)).toBeVisible();
  const [png] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download PNG" }).click()]);
  const pngPath = await png.path();
  await page.getByRole("button", { name: "Save barcode" }).click();
  await expect(page.getByText("Saved. Print it")).toBeVisible();

  // Library: find it and print labels.
  await page.getByRole("tab", { name: "Barcodes" }).click();
  await page.getByLabel("Search barcodes").fill(full);
  await expect(page.getByRole("link", { name: itemName })).toBeVisible();
  await page.getByLabel(`Select ${full}`).check();
  await page.getByRole("button", { name: "Print labels" }).click();
  await page.getByLabel("Label size").selectOption("roll-50x25");
  const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download PDF" }).click()]);
  expect(pdf.suggestedFilename()).toBe("barcode-labels-roll-50x25.pdf");

  // Own printer size: a 3-across roll of 32 × 25 mm labels.
  if (!(await page.getByLabel("Label size").isVisible())) await page.getByRole("button", { name: "Print labels" }).click();
  await page.getByLabel("Label size").selectOption("custom");
  await page.getByLabel("Label width (mm)").fill("32");
  await page.getByLabel("Label height (mm)").fill("25");
  await page.getByLabel("Labels across").fill("3");
  await expect(page.getByText("Each page is one row: 100 × 25 mm").first()).toBeVisible();
  const [custom] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download PDF" }).click()]);
  expect(custom.suggestedFilename()).toBe("barcode-labels-32x25mm.pdf");
  await page.keyboard.press("Escape");

  // Scanner: read the PNG like a camera would, then receive 5 bags.
  await page.getByRole("link", { name: "Scanner" }).click();
  await page.locator('input[type="file"]').setInputFiles(pngPath!);
  await expect(page.getByText(`Your barcode`)).toBeVisible();
  await expect(page.getByText("10 bags")).toBeVisible();
  await page.getByLabel("Quantity").fill("5");
  await page.getByRole("button", { name: "Receive" }).click();
  await expect(page.getByText("Received 5 bags. Now 15.")).toBeVisible();
});
