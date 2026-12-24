import { describe, it, expect } from "vitest";
import { PNG } from "pngjs";
import { defaultBusinessPayload, defaultDays } from "@qr/shared";
import { api, authed, getApp, registerUser, type TestUser } from "./helpers.js";
import { system } from "../src/db.js";
import { storage } from "../src/services/storage.js";
import { businessPage, businessVcf, readBusiness } from "../src/services/businessPage.js";

function tinyPng(w = 6, h = 6): Buffer {
  const png = new PNG({ width: w, height: h });
  png.data.fill(90);
  return PNG.sync.write(png);
}

async function uploadImage(u: TestUser, bytes = tinyPng()) {
  const boundary = "----biz" + Math.random().toString(16).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nimage\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="img.png"\r\nContent-Type: image/png\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const app = await getApp();
  return app.inject({ method: "POST", url: "/api/v1/uploads", headers: { ...authed(u), "content-type": `multipart/form-data; boundary=${boundary}` }, payload: body });
}

const fullPage = (imgs: { cover?: string; logo?: string; welcome?: string } = {}) => ({
  ...defaultBusinessPayload(),
  company: "Mama Oliech Restaurant", title: "Fresh fish since 1979", subtitle: "Nairobi's favourite fried tilapia. <b>Karibu!</b>",
  primaryColor: "#b91c1c", secondaryColor: "#fef3c7",
  coverFileId: imgs.cover ?? "", logoFileId: imgs.logo ?? "", welcomeFileId: imgs.welcome ?? "",
  button: { label: "Order on WhatsApp", url: "https://wa.me/0712345678" },
  hours: { mode: "days", format: "12", timezone: "Africa/Nairobi", days: defaultDays() },
  contact: { name: "Jane Oliech", phone: "+254 712 345 678", whatsapp: "0799 000 111", email: "hello@oliech.example", website: "oliech.example" },
  location: { mode: "manual", street: "Marcus Garvey Road", postalCode: "00100", city: "Nairobi", state: "", country: "Kenya", url: "" },
  facilities: ["wifi", "parking", "mpesa", "child"],
  about: "Family restaurant.\n<script>alert(1)</script>",
  socials: [{ network: "instagram", url: "instagram.com/oliech" }, { network: "tripadvisor", url: "https://tripadvisor.example/oliech" }],
});

describe("business page codes", () => {
  it("renders the hosted page with images, hours, contact, location, facilities, about and socials", async () => {
    const u = await registerUser();
    const app = await getApp();
    const [cover, logo, welcome] = await Promise.all([uploadImage(u), uploadImage(u), uploadImage(u)]).then((r) => r.map((x) => x.json()));
    const created = await api(u, "POST", "/qr", { name: "Restaurant", type: "business", kind: "dynamic", payload: fullPage({ cover: cover.id, logo: logo.id, welcome: welcome.id }) });
    expect(created.statusCode, created.body).toBe(201);
    const qr = created.json();
    expect(qr.payload.contact.website).toBe("https://oliech.example");

    const res = await app.inject({ method: "GET", url: `/r/${qr.shortCode}` });
    expect(res.statusCode).toBe(200);
    const html = res.body;
    expect(html).toContain("--bp:#b91c1c");
    expect(html).toContain("--bp2:#fef3c7");
    for (const slot of ["cover", "logo", "welcome"]) expect(html).toContain(`src="/r/${qr.shortCode}/image/${slot}"`);
    expect(html).toContain('class="bp-splash"');
    expect(html).toContain("Mama Oliech Restaurant");
    expect(html).toContain("Fresh fish since 1979");
    expect(html).toContain("&lt;b&gt;Karibu!&lt;/b&gt;");
    expect(html).toContain('href="https://wa.me/254712345678"'); // button link with a local number fixed
    expect(html).toContain(">Order on WhatsApp</a>");
    expect(html).toMatch(/bp-status is-(open|closed)/);
    expect(html).toContain("Mon – Fri");
    expect(html).toContain("9:00 AM – 7:00 PM");
    expect(html).toContain('href="tel:+254712345678"');
    expect(html).toContain('href="https://wa.me/254799000111"');
    expect(html).toContain('href="mailto:hello@oliech.example"');
    expect(html).toContain("Jane Oliech");
    expect(html).toContain("Marcus Garvey Road, 00100 Nairobi, Kenya");
    expect(html).toContain("https://www.google.com/maps/search/?api=1&amp;query=Mama%20Oliech%20Restaurant%2C%20Marcus%20Garvey%20Road");
    expect(html).toContain("M-Pesa accepted");
    expect(html).toContain("Child-friendly");
    expect(html).not.toContain("Pet-friendly");
    expect(html).toContain('href="https://instagram.com/oliech"');
    expect(html).toContain("Tripadvisor");
    expect(html).toContain(`href="/r/${qr.shortCode}?download=1"`);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");

    const img = await app.inject({ method: "GET", url: `/r/${qr.shortCode}/image/cover` });
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}/image/banner` })).statusCode).toBe(400);

    const vcf = await app.inject({ method: "GET", url: `/r/${qr.shortCode}?download=1` });
    expect(vcf.headers["content-type"]).toContain("text/vcard");
    expect(vcf.body).toContain("FN:Mama Oliech Restaurant");
    expect(vcf.body).toContain("ADR;TYPE=WORK:;;Marcus Garvey Road;Nairobi;;00100;Kenya");
    expect(vcf.body).toContain("item1.TEL:0799 000 111");
    expect(vcf.body).toContain("URL:https://oliech.example");
  });

  it("shows 24/7, hides hours when asked, and uses a pasted map link", async () => {
    const u = await registerUser();
    const app = await getApp();
    const base = { ...defaultBusinessPayload(), company: "Night Pharmacy" };
    const always = (await api(u, "POST", "/qr", { name: "a", type: "business", kind: "dynamic", payload: { ...base, hours: { mode: "always" }, location: { mode: "url", url: "https://maps.app.goo.gl/abc123" } } })).json();
    const h1 = (await app.inject({ method: "GET", url: `/r/${always.shortCode}` })).body;
    expect(h1).toContain("Open 24 hours, 7 days a week");
    expect(h1).toContain("bp-status is-open");
    expect(h1).toContain('href="https://maps.app.goo.gl/abc123"');
    expect(h1).not.toContain("<address>");
    // No images: a gradient cover and the company's initials instead of a logo, no welcome screen.
    expect(h1).toContain("bp-cover-plain");
    expect(h1).toContain('<div class="bp-logo bp-logo-text" aria-hidden="true">NI</div>');
    expect(h1).not.toContain('class="bp-splash"');

    const hidden = (await api(u, "POST", "/qr", { name: "b", type: "business", kind: "dynamic", payload: { ...base, hours: { mode: "none" } } })).json();
    const h2 = (await app.inject({ method: "GET", url: `/r/${hidden.shortCode}` })).body;
    expect(h2).not.toContain("Opening hours");
    expect(h2).not.toContain('class="bp-status');
  });

  it("validates content, links, image ownership and the static kind", async () => {
    const a = await registerUser();
    const b = await registerUser();
    const theirs = (await uploadImage(b)).json();
    const bad = async (patch: object, kind = "dynamic") => (await api(a, "POST", "/qr", { name: "x", type: "business", kind, payload: { ...fullPage(), ...patch } }));
    expect((await bad({ company: "" })).statusCode).toBe(400);
    expect((await bad({ coverFileId: theirs.id })).statusCode).toBe(400);
    expect((await bad({ logoFileId: theirs.id })).json().message ?? "").toBeTruthy();
    expect((await bad({ primaryColor: "red" })).statusCode).toBe(400);
    expect((await bad({ facilities: ["helipad"] })).statusCode).toBe(400);
    expect((await bad({ socials: [{ network: "x", url: "javascript:alert(1)" }] })).statusCode).toBe(400);
    expect((await bad({ button: { label: "Go", url: "" } })).statusCode).toBe(400);
    expect((await bad({}, "static")).statusCode).toBe(400);
  });

  it("blocks links to blocklisted domains", async () => {
    const u = await registerUser();
    await system((db) => db.query(`INSERT INTO blocked_domains (domain, reason) VALUES ('evil-biz.example','test') ON CONFLICT DO NOTHING`));
    const r = await api(u, "POST", "/qr", { name: "x", type: "business", kind: "dynamic", payload: { ...fullPage(), socials: [{ network: "other", url: "https://login.evil-biz.example/x" }] } });
    expect(r.statusCode).toBe(400);
    expect(r.body).toContain("evil-biz.example");
  });

  it("lets the Free plan edit wording, hours and images, but not the page's links", async () => {
    const u = await registerUser();
    const qr = (await api(u, "POST", "/qr", { name: "Biz", type: "business", kind: "dynamic", payload: fullPage() })).json();
    const img = (await uploadImage(u)).json();
    const days = defaultDays();
    days[6] = { open: true, slots: [{ from: "10:00", to: "16:00" }] };
    const content = await api(u, "PATCH", `/qr/${qr.id}`, { payload: { ...fullPage({ cover: img.id }), title: "New tagline", about: "Updated", facilities: ["wifi"], hours: { mode: "days", format: "24", timezone: "Africa/Nairobi", days }, contact: { ...fullPage().contact, phone: "+254 700 111 222" } } });
    expect(content.statusCode, content.body).toBe(200);
    expect(content.json().payload.title).toBe("New tagline");
    expect(content.json().payload.hours.format).toBe("24");
    const link = await api(u, "PATCH", `/qr/${qr.id}`, { payload: { ...fullPage(), contact: { ...fullPage().contact, website: "https://elsewhere.example" } } });
    expect(link.statusCode).toBe(402);
  });

  it("drops images whose stored bytes are gone and only serves images of business codes", async () => {
    const u = await registerUser();
    const app = await getApp();
    const img = (await uploadImage(u)).json();
    const qr = (await api(u, "POST", "/qr", { name: "Lost", type: "business", kind: "dynamic", payload: fullPage({ cover: img.id }) })).json();
    const key = (await system((db) => db.query(`SELECT storage_key FROM files WHERE id=$1`, [img.id]))).rows[0].storage_key;
    await storage.remove(key);
    const html = (await app.inject({ method: "GET", url: `/r/${qr.shortCode}` })).body;
    expect(html).toContain("bp-cover-plain");
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}/image/cover` })).statusCode).toBe(404);
    const txt = (await api(u, "POST", "/qr", { name: "Txt", type: "text", kind: "dynamic", payload: { text: "hi" } })).json();
    expect((await app.inject({ method: "GET", url: `/r/${txt.shortCode}/image/cover` })).statusCode).toBe(404);
  });

  it("refuses images over 5 MB", async () => {
    const u = await registerUser();
    const big = Buffer.concat([tinyPng(), Buffer.alloc(5 * 1024 * 1024 + 10, 0)]);
    const r = await uploadImage(u, big);
    expect(r.statusCode).toBe(400);
    expect(r.body).toContain("under 5 MB");
  });

  it("previews unsaved pages for the editor with the workspace's own images inlined", async () => {
    const u = await registerUser();
    const other = await registerUser();
    const mine = (await uploadImage(u)).json();
    const theirs = (await uploadImage(other)).json();
    const r = await api(u, "POST", "/qr/page-preview", { type: "business", payload: { ...fullPage({ cover: mine.id, logo: theirs.id, welcome: mine.id }), company: "Draft Cafe", primaryColor: "#7c3aed" } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers["content-type"]).toContain("text/html");
    expect(r.body).toContain("Draft Cafe");
    expect(r.body).toContain("--bp:#7c3aed");
    expect(r.body).toMatch(/<div class="bp-cover"><img src="data:image\/png;base64,/);
    expect(r.body).toContain("bp-logo-text"); // another workspace's file is never read
    expect(r.body).not.toContain('class="bp-splash"');
    const withWelcome = await api(u, "POST", "/qr/page-preview", { type: "business", payload: fullPage({ welcome: mine.id }), welcome: true });
    expect(withWelcome.body).toContain('class="bp-splash"');
    // Half-typed content still previews.
    const half = await api(u, "POST", "/qr/page-preview", { type: "business", payload: { ...fullPage(), company: "", contact: { ...fullPage().contact, email: "hello@" } } });
    expect(half.statusCode).toBe(200);
    expect(half.body).toContain("Your company name");
    expect(half.body).toContain("Mon – Fri"); // the rest of the page still shows
    expect((await api(null, "POST", "/qr/page-preview", { type: "business", payload: {} })).statusCode).toBe(401);
  });

  it("renders a stored payload that no longer validates", () => {
    const p = readBusiness({ company: "Old Shop", hours: { mode: "weird" } });
    expect(p.company).toBe("Old Shop");
    const out = businessPage(p, { code: "abcde12", images: {}, brandColor: "#0f766e", shareUrl: "https://qr.test/r/abcde12" });
    expect(out.body).toContain("Old Shop");
    expect(out.css).toContain("--bp:#0f766e");
    expect(businessVcf(p)).toContain("ORG:Old Shop");
  });
});
