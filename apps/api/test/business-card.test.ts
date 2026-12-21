import { describe, it, expect } from "vitest";
import { PNG } from "pngjs";
import { CARD_TEMPLATES } from "@qr/shared";
import { api, authed, getApp, registerUser, type TestUser } from "./helpers.js";
import { system } from "../src/db.js";
import { storage } from "../src/services/storage.js";
import { cardVcf, onColor, readCard, webUrl } from "../src/services/cardPage.js";

function tinyPng(w = 6, h = 6): Buffer {
  const png = new PNG({ width: w, height: h });
  png.data.fill(120);
  return PNG.sync.write(png);
}

async function uploadImage(u: TestUser) {
  const boundary = "----card" + Math.random().toString(16).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nimage\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="me.png"\r\nContent-Type: image/png\r\n\r\n`),
    tinyPng(),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const app = await getApp();
  const r = await app.inject({ method: "POST", url: "/api/v1/uploads", headers: { ...authed(u), "content-type": `multipart/form-data; boundary=${boundary}` }, payload: body });
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
}

const fullCard = (photoFileId = "") => ({
  firstName: "Wanjiku", lastName: "Kamau", organization: "Savanna Legal LLP", title: "Managing Partner",
  phone: "+254 20 123 4567", mobile: "+254 712 345 678", email: "wanjiku@savanna.example", website: "savanna.example",
  address: "Westlands, Nairobi", note: "Commercial & property law.\n<script>alert(1)</script>",
  whatsapp: "+254 799 000 111", photoFileId,
  socials: [{ network: "linkedin", url: "https://linkedin.com/in/wanjiku" }, { network: "x", url: "https://x.com/wanjiku" }],
  template: "executive", color: "#0f766e",
});

describe("digital business card (contact codes)", () => {
  it("renders a professional card page with photo, actions, details, socials and the chosen design", async () => {
    const u = await registerUser();
    const app = await getApp();
    const img = await uploadImage(u);
    const created = await api(u, "POST", "/qr", { name: "My card", type: "vcard", kind: "dynamic", payload: fullCard(img.id) });
    expect(created.statusCode, created.body).toBe(201);
    const qr = created.json();

    const page = await app.inject({ method: "GET", url: `/r/${qr.shortCode}` });
    expect(page.statusCode).toBe(200);
    const html = page.body;
    expect(html).toContain('class="vc t-executive"');
    expect(html).toContain("--vc:#0f766e");
    expect(html).toContain(`src="/r/${qr.shortCode}/photo"`);
    expect(html).toContain("Managing Partner");
    expect(html).toContain("Savanna Legal LLP");
    expect(html).toContain('href="tel:+254712345678"');
    expect(html).toContain('href="tel:+254201234567"');
    expect(html).toContain('href="https://wa.me/254799000111"');
    expect(html).toContain('href="mailto:wanjiku@savanna.example"');
    expect(html).toContain('href="https://savanna.example/"');
    expect(html).toContain("https://www.google.com/maps/search/?api=1&amp;query=Westlands%2C%20Nairobi");
    expect(html).toContain('href="https://linkedin.com/in/wanjiku"');
    expect(html).toContain('aria-label="LinkedIn"');
    expect(html).toContain(`href="/r/${qr.shortCode}?download=1"`);
    expect(html).toContain("Save contact");
    expect(html).toContain(encodeURIComponent(`https://qr.test/r/${qr.shortCode}`));
    // Owner text is escaped and the page still runs no scripts.
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");

    const photo = await app.inject({ method: "GET", url: `/r/${qr.shortCode}/photo` });
    expect(photo.statusCode).toBe(200);
    expect(photo.headers["content-type"]).toBe("image/png");

    const vcf = await app.inject({ method: "GET", url: `/r/${qr.shortCode}?download=1` });
    expect(vcf.headers["content-type"]).toContain("text/vcard");
    expect(vcf.body).toMatch(/^BEGIN:VCARD\r\n/);
    expect(vcf.body).toContain("FN:Wanjiku Kamau");
    expect(vcf.body).toContain("TITLE:Managing Partner");
    expect(vcf.body).toContain("item1.TEL:+254 799 000 111\r\nitem1.X-ABLabel:WhatsApp");
    expect(vcf.body).toContain("item2.URL:https://linkedin.com/in/wanjiku\r\nitem2.X-ABLabel:LinkedIn");
    expect(vcf.body).toContain("PHOTO;ENCODING=b;TYPE=PNG:");
    expect(vcf.body.trimEnd().endsWith("END:VCARD")).toBe(true);
    // Folded lines stay within the vCard line length.
    for (const line of vcf.body.split("\r\n")) expect(line.length).toBeLessThanOrEqual(75);
  });

  it("renders every template and keeps codes made before designs existed working", async () => {
    const u = await registerUser({ plan: "business" });
    const app = await getApp();
    for (const t of CARD_TEMPLATES) {
      const qr = (await api(u, "POST", "/qr", { name: t.label, type: "vcard", kind: "dynamic", payload: { ...fullCard(), template: t.id } })).json();
      const page = await app.inject({ method: "GET", url: `/r/${qr.shortCode}` });
      expect(page.statusCode, t.id).toBe(200);
      expect(page.body).toContain(`t-${t.id}`);
      expect(page.body, t.id).toContain("Wanjiku Kamau");
    }
    // An old payload stored without any card fields falls back to the classic design with initials.
    const old = (await api(u, "POST", "/qr", { name: "Old", type: "vcard", kind: "dynamic", payload: { firstName: "Ada", lastName: "Lovelace", email: "ada@example.com" } })).json();
    await system((db) => db.query(`UPDATE qr_codes SET payload=$2 WHERE id=$1`, [old.id, { firstName: "Ada", lastName: "Lovelace", organization: "", email: "ada@example.com" }]));
    const page = await app.inject({ method: "GET", url: `/r/${old.shortCode}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("t-classic");
    expect(page.body).toContain('<div class="vc-avatar vc-initials" aria-hidden="true">AL</div>');
    expect(page.body).not.toContain("Connect</h2>");
    expect((await app.inject({ method: "GET", url: `/r/${old.shortCode}/photo` })).statusCode).toBe(404);
  });

  it("uses the workspace brand colour when the card has none, and a readable button text colour", async () => {
    const u = await registerUser();
    const app = await getApp();
    const qr = (await api(u, "POST", "/qr", { name: "Card", type: "vcard", kind: "dynamic", payload: { ...fullCard(), color: "", template: "classic" } })).json();
    const html = (await app.inject({ method: "GET", url: `/r/${qr.shortCode}` })).body;
    expect(html).toContain("--vc:#1d4ed8;--vc-on:#ffffff");
    expect(onColor("#facc15")).toBe("#111827");
    expect(onColor("#0f172a")).toBe("#ffffff");
  });

  it("validates card fields and photo ownership", async () => {
    const a = await registerUser();
    const b = await registerUser();
    const theirs = await uploadImage(b);
    const bad = async (patch: object) => (await api(a, "POST", "/qr", { name: "x", type: "vcard", kind: "dynamic", payload: { ...fullCard(), ...patch } })).statusCode;
    expect(await bad({ photoFileId: theirs.id })).toBe(400);
    expect(await bad({ template: "neon" })).toBe(400);
    expect(await bad({ color: "red" })).toBe(400);
    expect(await bad({ socials: [{ network: "linkedin", url: "javascript:alert(1)" }] })).toBe(400);
    expect(await bad({ whatsapp: "call me" })).toBe(400);
    expect(await bad({ socials: Array.from({ length: 9 }, () => ({ network: "other", url: "https://e.example" })) })).toBe(400);
  });

  it("lets the Free plan change a card's design without unlocking destination edits", async () => {
    const u = await registerUser();
    const qr = (await api(u, "POST", "/qr", { name: "Card", type: "vcard", kind: "dynamic", payload: { firstName: "Ada", email: "ada@example.com" } })).json();
    const design = await api(u, "PATCH", `/qr/${qr.id}`, { payload: { firstName: "Ada", email: "ada@example.com", template: "modern", color: "#7c3aed" } });
    expect(design.statusCode, design.body).toBe(200);
    expect(design.json().payload.template).toBe("modern");
    const details = await api(u, "PATCH", `/qr/${qr.id}`, { payload: { firstName: "Ada", email: "new@example.com", template: "modern", color: "#7c3aed" } });
    expect(details.statusCode).toBe(402);
  });

  it("does not serve photos for other code types", async () => {
    const u = await registerUser();
    const app = await getApp();
    const qr = (await api(u, "POST", "/qr", { name: "Txt", type: "text", kind: "dynamic", payload: { text: "hi" } })).json();
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}/photo` })).statusCode).toBe(404);
  });

  it("normalises websites and builds a vCard without a photo", () => {
    expect(webUrl("example.com")).toBe("https://example.com/");
    expect(webUrl("https://a.example/x")).toBe("https://a.example/x");
    expect(webUrl("javascript:alert(1)")).toBeNull();
    expect(webUrl("not a site")).toBeNull();
    const vcf = cardVcf(readCard({ firstName: "Jo", mobile: "+254700000000", whatsapp: "+254 700 000 000" }), null);
    expect(vcf).not.toContain("WhatsApp"); // same number as mobile, not repeated
    expect(vcf).not.toContain("PHOTO");
  });

  it("opens WhatsApp for numbers typed in local form (07…)", async () => {
    const u = await registerUser();
    const app = await getApp();
    const qr = (await api(u, "POST", "/qr", { name: "Local", type: "vcard", kind: "dynamic", payload: {
      firstName: "Otieno", mobile: "0712 345 678", whatsapp: "0799 000 111",
      socials: [{ network: "other", url: "https://wa.me/0733111222" }],
    } })).json();
    const html = (await app.inject({ method: "GET", url: `/r/${qr.shortCode}` })).body;
    expect(html).toContain('href="https://wa.me/254799000111"');
    expect(html).toContain('href="https://wa.me/254733111222"');
    expect(html).not.toContain("wa.me/0");
  });

  it("shows initials and still saves the contact when the photo's stored bytes are gone", async () => {
    const u = await registerUser();
    const app = await getApp();
    const img = await uploadImage(u);
    const qr = (await api(u, "POST", "/qr", { name: "Lost photo", type: "vcard", kind: "dynamic", payload: fullCard(img.id) })).json();
    const key = (await system((db) => db.query(`SELECT storage_key FROM files WHERE id=$1`, [img.id]))).rows[0].storage_key;
    await storage.remove(key);
    const html = (await app.inject({ method: "GET", url: `/r/${qr.shortCode}` })).body;
    expect(html).not.toContain(`/r/${qr.shortCode}/photo`);
    expect(html).toContain("vc-initials");
    const vcf = await app.inject({ method: "GET", url: `/r/${qr.shortCode}?download=1` });
    expect(vcf.statusCode).toBe(200);
    expect(vcf.body).toContain("FN:Wanjiku Kamau");
    expect(vcf.body).not.toContain("PHOTO");
  });
});
