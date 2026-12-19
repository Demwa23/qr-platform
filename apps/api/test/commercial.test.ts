import { describe, it, expect } from "vitest";
import { PNG } from "pngjs";
import { api, authed, getApp, registerUser, type TestUser } from "./helpers.js";
import { system, one, many } from "../src/db.js";

const PHONE_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";

function tinyPng(w = 4, h = 3): Buffer {
  const png = new PNG({ width: w, height: h });
  png.data.fill(200);
  return PNG.sync.write(png);
}
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

async function upload(u: TestUser, url: string, file: Buffer, filename: string, fields: Record<string, string> = {}, orgId = u.orgId) {
  const boundary = "----qrnexus" + Math.random().toString(16).slice(2);
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`), file, Buffer.from(`\r\n--${boundary}--\r\n`));
  const app = await getApp();
  return app.inject({ method: "POST", url: `/api/v1${url}`, headers: { ...authed(u, orgId), "content-type": `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat(parts) });
}

async function scan(code: string, ua = PHONE_UA, ip = "198.51.100.7") {
  const app = await getApp();
  const r = await app.inject({ method: "GET", url: `/r/${code}`, headers: { "user-agent": ua }, remoteAddress: ip });
  await new Promise((res) => setTimeout(res, 60)); // scans are recorded asynchronously
  return r;
}

describe("product QR module", () => {
  it("creates a product with images and documents, and its dynamic QR opens a public product page without private data", async () => {
    const u = await registerUser({ plan: "business" });
    const p = await api(u, "POST", "/products", {
      name: "Solar Lamp X2", description: "Bright, rechargeable.", sku: "SL-X2", barcode: "6161234567890", brand: "SunCo", category: "Lighting",
      manufacturer: "SunCo Ltd", specs: [{ label: "Battery", value: "4000 mAh" }], price: 2499, websiteUrl: "https://sunco.example.com",
      purchaseUrl: "https://shop.example.com/x2", warranty: "2 years", contact: { phone: "+254700111222", email: "care@sunco.example.com" }, theme: { primaryColor: "#0f766e" },
    });
    expect(p.statusCode, p.body).toBe(201);
    const product = p.json();
    expect(product).toMatchObject({ sku: "SL-X2", price: 2499, status: "published", images: [], documents: [] });

    // uploads are validated by content, not by name
    expect((await upload(u, `/products/${product.id}/media`, Buffer.from("<svg onload=alert(1)>"), "x.png", { kind: "image" })).statusCode).toBe(400);
    expect((await upload(u, `/products/${product.id}/media`, PDF, "photo.png", { kind: "image" })).statusCode).toBe(400);
    expect((await upload(u, `/products/${product.id}/media`, Buffer.from("%PDF-1.4 /JavaScript (app.alert(1))"), "x.pdf", { kind: "document" })).statusCode).toBe(400);
    const img = await upload(u, `/products/${product.id}/media`, tinyPng(), "lamp.png", { kind: "image", label: "Front" });
    expect(img.statusCode, img.body).toBe(201);
    const doc = await upload(u, `/products/${product.id}/media`, PDF, "kebs-cert.pdf", { kind: "document", label: "KEBS certificate" });
    expect(doc.statusCode).toBe(201);
    const stored = await system((db) => one(db, `SELECT sha256, width, height FROM files WHERE id=$1`, [img.json().fileId]));
    expect(stored).toMatchObject({ width: 4, height: 3 });
    expect(stored.sha256).toMatch(/^[0-9a-f]{64}$/);

    const qr = await api(u, "POST", `/products/${product.id}/qr`, {});
    expect(qr.statusCode, qr.body).toBe(201);
    expect(qr.json()).toMatchObject({ type: "product", kind: "dynamic", productId: product.id });
    expect((await api(u, "POST", `/products/${product.id}/qr`, {})).statusCode).toBe(400);
    expect((await api(u, "GET", `/products/${product.id}`)).json().shortUrl).toBe(qr.json().shortUrl);

    const page = await scan(qr.json().shortCode);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Solar Lamp X2");
    expect(page.body).toContain("4000 mAh");
    expect(page.body).toContain("KSh 2,499");
    expect(page.body).toContain("KEBS certificate");
    expect(page.body).toContain("#0f766e");
    expect(page.body).not.toContain(u.email); // no owner/account data on the public page
    expect(page.body).not.toContain(u.orgId);
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");

    const app = await getApp();
    const media = await app.inject({ method: "GET", url: `/r/${qr.json().shortCode}/media/${img.json().id}` });
    expect(media.headers["content-type"]).toBe("image/png");
    expect(media.headers["x-content-type-options"]).toBe("nosniff");
    // Media is not reachable through another code, and disappears when the product is unpublished.
    const other = (await api(u, "POST", "/qr", { name: "o", type: "url", kind: "dynamic", payload: { url: "https://o.example.com" } })).json();
    expect((await app.inject({ method: "GET", url: `/r/${other.shortCode}/media/${img.json().id}` })).statusCode).toBe(404);
    await api(u, "PATCH", `/products/${product.id}`, { status: "draft" });
    expect((await scan(qr.json().shortCode)).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/r/${qr.json().shortCode}/media/${img.json().id}` })).statusCode).toBe(404);

    // Another organization can neither read nor attach to the product.
    const stranger = await registerUser({ plan: "business" });
    expect((await api(stranger, "GET", `/products/${product.id}`)).statusCode).toBe(404);
    expect((await api(stranger, "POST", "/qr", { name: "steal", type: "product", kind: "dynamic", payload: { productId: product.id } })).statusCode).toBe(400);
    expect((await api(stranger, "GET", `/files/${img.json().fileId}/download`)).statusCode).toBe(404);
  });

  it("enforces the plan's product limit and SKU uniqueness, and product codes must be dynamic", async () => {
    const free = await registerUser(); // 1 product
    expect((await api(free, "POST", "/products", { name: "A", sku: "A1" })).statusCode).toBe(201);
    const second = await api(free, "POST", "/products", { name: "B" });
    expect(second.statusCode).toBe(402);
    const biz = await registerUser({ plan: "business" });
    expect((await api(biz, "POST", "/products", { name: "A", sku: "dup" })).statusCode).toBe(201);
    expect((await api(biz, "POST", "/products", { name: "B", sku: "DUP" })).statusCode).toBe(400);
    const pid = (await api(biz, "GET", "/products")).json().items[0].id;
    expect((await api(biz, "POST", "/qr", { name: "s", type: "product", kind: "static", payload: { productId: pid } })).statusCode).toBe(400);
    expect((await api(biz, "GET", "/products?search=dup")).json().total).toBe(1);
  });
});

describe("social, document and campaign codes", () => {
  it("serves a social links page and a hosted document", async () => {
    const u = await registerUser({ plan: "starter" });
    const social = await api(u, "POST", "/qr", { name: "Socials", type: "social", kind: "dynamic", payload: { title: "Mama Mboga", links: [{ network: "instagram", url: "https://instagram.com/mamamboga" }, { network: "whatsapp", url: "https://wa.me/254700000000" }] } });
    expect(social.statusCode, social.body).toBe(201);
    const page = await scan(social.json().shortCode);
    expect(page.body).toContain("https://instagram.com/mamamboga");
    expect(page.body).toContain(">WhatsApp<");
    expect(page.body).toContain("Powered by");
    expect((await api(u, "POST", "/qr", { name: "bad", type: "social", kind: "dynamic", payload: { title: "x", links: [{ network: "x", url: "javascript:alert(1)" }] } })).statusCode).toBe(400);

    const f = await upload(u, "/uploads", PDF, "menu.pdf", { purpose: "document" });
    expect(f.statusCode, f.body).toBe(201);
    const doc = (await api(u, "POST", "/qr", { name: "Menu", type: "document", kind: "dynamic", payload: { fileId: f.json().id, title: "Our menu" } })).json();
    const app = await getApp();
    expect((await scan(doc.shortCode)).body).toContain("Our menu");
    const file = await app.inject({ method: "GET", url: `/r/${doc.shortCode}/file` });
    expect(file.headers["content-type"]).toBe("application/pdf");
    expect(file.headers["content-security-policy"]).toContain("sandbox");
    const other = await registerUser({ plan: "starter" });
    expect((await api(other, "POST", "/qr", { name: "x", type: "document", kind: "dynamic", payload: { fileId: f.json().id, title: "x" } })).statusCode).toBe(400);
  });

  it("campaigns need the Business plan, group codes, stop scans after the end date and report performance", async () => {
    const starter = await registerUser({ plan: "starter" });
    expect((await api(starter, "POST", "/campaigns", { name: "Launch" })).statusCode).toBe(402);
    const u = await registerUser({ plan: "business" });
    const c = (await api(u, "POST", "/campaigns", { name: "December promo", goalScans: 4, budgetKes: 1000, stopScansAfterEnd: true, endsAt: new Date(Date.now() + 86400_000).toISOString() })).json();
    const a = (await api(u, "POST", "/qr", { name: "Poster", type: "url", kind: "dynamic", payload: { url: "https://promo.example.com/a" }, campaignId: c.id })).json();
    const b = (await api(u, "POST", "/qr", { name: "Flyer", type: "url", kind: "dynamic", payload: { url: "https://promo.example.com/b" } })).json();
    expect((await api(u, "POST", "/qr/batch", { ids: [b.id], action: "campaign", campaignId: c.id })).json().affected).toBe(1);
    await scan(a.shortCode, PHONE_UA, "198.51.100.1");
    await scan(a.shortCode, PHONE_UA, "198.51.100.2");
    await scan(b.shortCode, PHONE_UA, "198.51.100.3");
    await scan(a.shortCode, "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)");
    const report = (await api(u, "GET", `/campaigns/${c.id}/report`)).json();
    expect(report.totals).toMatchObject({ scans: 3, unique_scans: 3, qrCount: 2, goalProgress: 0.75 });
    expect(report.topCodes[0]).toMatchObject({ name: "Poster", scans: 2 });
    const second = (await api(u, "POST", "/campaigns", { name: "Other" })).json();
    const cmp = (await api(u, "GET", `/campaigns-compare?ids=${c.id},${second.id}`)).json();
    expect(cmp.items.find((x: any) => x.id === c.id)).toMatchObject({ scans: 3, qrCount: 2, scansPerCode: 1.5 });
    // link-preview bots are counted separately and never as scans
    const bots = await system((db) => one(db, `SELECT sum(hits)::int AS n FROM scan_bot_hits WHERE org_id=$1`, [u.orgId]));
    expect(bots.n).toBe(1);
    expect((await api(u, "GET", `/qr/${a.id}`)).json()).toMatchObject({ scanCount: 2, uniqueScanCount: 2 });

    await api(u, "PATCH", `/campaigns/${c.id}`, { endsAt: new Date(Date.now() - 1000).toISOString(), startsAt: null });
    const ended = await scan(a.shortCode);
    expect(ended.statusCode).toBe(410);
    expect(ended.body).toContain("campaign has ended");
    expect((await api(u, "GET", `/qr?campaignId=${c.id}`)).json().total).toBe(2);
  });
});

describe("branches, branch managers and agency clients", () => {
  it("a branch manager only sees and edits their branch's codes, analytics and products", async () => {
    const owner = await registerUser({ plan: "enterprise" });
    const nairobi = (await api(owner, "POST", "/branches", { name: "Nairobi CBD" })).json();
    const mombasa = (await api(owner, "POST", "/branches", { name: "Mombasa" })).json();
    const nq = (await api(owner, "POST", "/qr", { name: "NBO menu", type: "url", kind: "dynamic", payload: { url: "https://n.example.com" }, branchId: nairobi.id })).json();
    const mq = (await api(owner, "POST", "/qr", { name: "MSA menu", type: "url", kind: "dynamic", payload: { url: "https://m.example.com" }, branchId: mombasa.id })).json();
    const hq = (await api(owner, "POST", "/qr", { name: "HQ", type: "url", kind: "dynamic", payload: { url: "https://hq.example.com" } })).json();
    await scan(mq.shortCode);
    await scan(nq.shortCode);

    const manager = await registerUser();
    const inv = (await api(owner, "POST", "/invitations", { email: manager.email, role: "editor", scopeBranchIds: [nairobi.id] })).json();
    expect((await api(manager, "POST", "/invitations/accept", { token: inv.devToken })).statusCode).toBe(200);
    const as = (m: string, url: string, p?: unknown) => api(manager, m, url, p, { "x-org-id": owner.orgId });

    const list = (await as("GET", "/qr")).json();
    expect(list.items.map((q: any) => q.name)).toEqual(["NBO menu"]);
    expect((await as("GET", `/qr/${mq.id}`)).statusCode).toBe(404);
    expect((await as("GET", `/qr/${hq.id}`)).statusCode).toBe(404);
    expect((await as("PATCH", `/qr/${mq.id}`, { name: "hijack" })).statusCode).toBe(404);
    expect((await as("GET", "/branches")).json().items.map((b: any) => b.name)).toEqual(["Nairobi CBD"]);
    expect((await as("GET", "/analytics/overview")).json().total).toBe(1);
    // must create inside their branch
    expect((await as("POST", "/qr", { name: "x", type: "url", kind: "dynamic", payload: { url: "https://x.example.com" } })).statusCode).toBe(403);
    expect((await as("POST", "/qr", { name: "x", type: "url", kind: "dynamic", payload: { url: "https://x.example.com" }, branchId: mombasa.id })).statusCode).toBe(403);
    expect((await as("POST", "/qr", { name: "NBO flyer", type: "url", kind: "dynamic", payload: { url: "https://x.example.com" }, branchId: nairobi.id })).statusCode).toBe(201);
    expect((await as("PATCH", `/qr/${nq.id}`, { branchId: mombasa.id })).statusCode).toBe(403);
    // and never manages org-wide settings
    expect((await as("POST", "/branches", { name: "Kisumu" })).statusCode).toBe(403);
    expect((await as("GET", "/audit-logs")).statusCode).toBe(403);

    // the owner still sees everything, including per-branch reporting
    expect((await api(owner, "GET", "/qr")).json().total).toBe(4);
    const branches = (await api(owner, "GET", "/branches")).json().items;
    expect(branches.find((b: any) => b.name === "Nairobi CBD").qrCount).toBe(2);
    const members = (await api(owner, "GET", "/members")).json().items;
    expect(members.find((m: any) => m.userId === manager.id).scopeBranchIds).toEqual([nairobi.id]);
    // widening access applies immediately
    await api(owner, "PATCH", `/members/${manager.id}`, { scopeBranchIds: null });
    expect((await as("GET", "/qr")).json().total).toBe(4);
  });

  it("branches respect the plan limit; client branding needs white-label and appears on the client's hosted pages", async () => {
    const biz = await registerUser({ plan: "business" }); // 1 branch, no clients
    expect((await api(biz, "POST", "/branches", { name: "One" })).statusCode).toBe(201);
    expect((await api(biz, "POST", "/branches", { name: "Two" })).statusCode).toBe(402);
    expect((await api(biz, "POST", "/clients", { name: "Acme" })).statusCode).toBe(402);

    const agency = await registerUser({ plan: "enterprise" });
    const logo = await upload(agency, "/uploads", tinyPng(), "acme.png", { purpose: "logo" });
    const client = (await api(agency, "POST", "/clients", { name: "Acme Foods", branding: { brandName: "Acme Foods", primaryColor: "#b91c1c", logoFileId: logo.json().id, hidePoweredBy: true } })).json();
    const qr = (await api(agency, "POST", "/qr", { name: "Acme socials", type: "social", kind: "dynamic", payload: { title: "Follow Acme", links: [{ network: "website", url: "https://acme.example.com" }] }, clientId: client.id })).json();
    const page = await scan(qr.shortCode);
    expect(page.body).toContain("Acme Foods");
    expect(page.body).toContain("#b91c1c");
    expect(page.body).toContain(`/r/${qr.shortCode}/logo`);
    expect(page.body).not.toContain("Powered by");
    const app = await getApp();
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}/logo` })).headers["content-type"]).toBe("image/png");
    expect((await api(agency, "GET", `/qr?clientId=${client.id}`)).json().total).toBe(1);
  });

  it("org profile and branding: custom branding and hiding the platform badge are plan features", async () => {
    const free = await registerUser();
    expect((await api(free, "PATCH", "/org", { profile: { legalName: "Free Ltd", taxPin: "P051234567X" } })).statusCode).toBe(200);
    expect((await api(free, "PATCH", "/org", { branding: { primaryColor: "#000000" } })).statusCode).toBe(402);
    expect((await api(free, "PATCH", "/org", { branding: { hidePoweredBy: true } })).statusCode).toBe(402);
    const biz = await registerUser({ plan: "business" });
    expect((await api(biz, "PATCH", "/org", { branding: { brandName: "Kahawa House", primaryColor: "#7c2d12", hidePoweredBy: true } })).statusCode).toBe(200);
    const org = (await api(biz, "GET", "/org")).json();
    expect(org.branding).toMatchObject({ brandName: "Kahawa House", hidePoweredBy: true });
    const qr = (await api(biz, "POST", "/qr", { name: "t", type: "text", kind: "dynamic", payload: { text: "Karibu" } })).json();
    const page = await scan(qr.shortCode);
    expect(page.body).toContain("Kahawa House");
    expect(page.body).not.toContain("Powered by");
    expect((await api(free, "GET", "/org")).json().profile).toMatchObject({ legalName: "Free Ltd", taxPin: "P051234567X" });
  });
});

describe("QR management", () => {
  it("folders are a paid feature; batch edits set category, expiry, owner and remove tags; facets list tags and categories", async () => {
    const free = await registerUser();
    expect((await api(free, "POST", "/folders", { name: "x" })).statusCode).toBe(402);
    const u = await registerUser({ plan: "starter" });
    const ids: string[] = [];
    for (const n of ["a", "b", "c"]) ids.push((await api(u, "POST", "/qr", { name: n, type: "url", kind: "dynamic", payload: { url: `https://${n}.example.com` }, tags: ["print"] })).json().id);
    expect((await api(u, "POST", "/qr/batch", { ids, action: "category", category: "Menus" })).json().affected).toBe(3);
    expect((await api(u, "POST", "/qr/batch", { ids: ids.slice(0, 1), action: "untag", tag: "print" })).json().affected).toBe(1);
    const until = new Date(Date.now() + 5 * 86400_000).toISOString();
    expect((await api(u, "POST", "/qr/batch", { ids, action: "expiry", expiresAt: until })).json().affected).toBe(3);
    expect((await api(u, "GET", "/qr?expiry=expiring")).json().total).toBe(3);
    expect((await api(u, "POST", "/qr/batch", { ids, action: "owner", userId: free.id })).statusCode).toBe(400);
    expect((await api(u, "POST", "/qr/batch", { ids, action: "owner", userId: u.id })).json().affected).toBe(3);
    const facets = (await api(u, "GET", "/qr-facets")).json();
    expect(facets.categories).toEqual([{ name: "Menus", count: 3 }]);
    expect(facets.tags).toEqual([{ name: "print", count: 2 }]);
    expect((await api(u, "GET", "/qr?category=Menus")).json().total).toBe(3);
    const other = await registerUser({ plan: "starter" });
    expect((await api(other, "POST", "/qr/batch", { ids, action: "archive" })).json().affected).toBe(0);
  });
});

describe("public forms", () => {
  it("repeated abuse reports from different people auto-suspend a code and notify the owner", async () => {
    const u = await registerUser();
    const qr = (await api(u, "POST", "/qr", { name: "Sus", type: "url", kind: "dynamic", payload: { url: "https://sus.example.com" } })).json();
    const app = await getApp();
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({ method: "POST", url: "/api/v1/public/abuse-reports", payload: { code: qr.shortUrl, category: "phishing", details: "asks for M-Pesa PIN" }, remoteAddress: `203.0.113.${i + 1}` });
      expect(r.statusCode).toBe(202);
    }
    expect((await scan(qr.shortCode)).statusCode).toBe(410);
    const notes = await system((db) => many(db, `SELECT type FROM notifications WHERE user_id=$1`, [u.id]));
    expect(notes.map((n) => n.type)).toContain("qr.suspended");
  });

  it("records sales enquiries and emails the sales inbox", async () => {
    const app = await getApp();
    const r = await app.inject({ method: "POST", url: "/api/v1/public/sales-leads", payload: { name: "Wanjiku", email: "wanjiku@example.com", company: "Duka Chain", message: "40 branches", planInterest: "enterprise" } });
    expect(r.statusCode).toBe(202);
    const lead = await system((db) => one(db, `SELECT * FROM sales_leads WHERE email='wanjiku@example.com'`));
    expect(lead).toMatchObject({ company: "Duka Chain", plan_interest: "enterprise", status: "new" });
    const site = (await app.inject({ method: "GET", url: "/api/v1/public/site" })).json();
    expect(site.brand.name).toBe("QR Nexus");
  });
});
