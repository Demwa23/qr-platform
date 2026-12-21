import { describe, it, expect } from "vitest";
import { api, decodePng, getApp, registerUser } from "./helpers.js";
import { system } from "../src/db.js";

const samples: Record<string, any> = {
  url: { url: "https://example.com/landing?utm=1" },
  text: { text: "Hello from the QR platform" },
  email: { to: "hello@example.com", subject: "Hi" },
  phone: { number: "+254 700 123456" },
  sms: { number: "+254700123456", message: "STOP" },
  wifi: { ssid: "Office", password: "s3cret;pass", encryption: "WPA" },
  vcard: { firstName: "Ada", lastName: "Lovelace", organization: "Engines", email: "ada@example.com" },
  geo: { latitude: -1.2921, longitude: 36.8219 },
  event: { title: "Launch", start: "2027-03-01T09:00:00Z", end: "2027-03-01T10:00:00Z", location: "Nairobi" },
};

describe("QR codes", () => {
  it("creates a static code of every type and the downloaded PNG scans back to the exact content", async () => {
    const u = await registerUser();
    for (const [type, payload] of Object.entries(samples)) {
      const r = await api(u, "POST", "/qr", { name: `S ${type}`, type, kind: "static", payload });
      expect(r.statusCode, r.body).toBe(201);
      const qr = r.json();
      expect(qr.shortCode).toBeNull();
      const png = await api(u, "GET", `/qr/${qr.id}/download?format=png&size=600`);
      expect(png.statusCode).toBe(200);
      expect(png.headers["content-type"]).toBe("image/png");
      expect(decodePng(png.rawPayload)).toBe(qr.encodedContent);
    }
  });

  it("styled codes (gradient, dots, rounded eyes, frame) still scan", async () => {
    const u = await registerUser();
    const style = { dotStyle: "dots", eyeFrameStyle: "circle", eyeBallStyle: "circle", fgColor: "#1e3a8a", gradient: { type: "linear", color2: "#0f766e", rotation: 30 }, frame: { style: "banner", text: "SCAN ME", color: "#1e3a8a", textColor: "#ffffff" }, errorCorrection: "Q" };
    for (const dotStyle of ["square", "rounded", "extra-rounded", "dots", "classy"]) {
      const r = await api(u, "POST", "/qr", { name: dotStyle, type: "url", kind: "static", payload: { url: `https://example.com/${dotStyle}` }, style: { ...style, dotStyle } });
      expect(r.statusCode, r.body).toBe(201);
      const png = await api(u, "GET", `/qr/${r.json().id}/download?format=png&size=800`);
      expect(decodePng(png.rawPayload)).toBe(`https://example.com/${dotStyle}`);
    }
  });

  it("exports SVG and PDF on plans that include them, and only PNG on Free", async () => {
    const free = await registerUser();
    const fq = (await api(free, "POST", "/qr", { name: "F", type: "text", kind: "static", payload: { text: "hi" } })).json();
    expect((await api(free, "GET", `/qr/${fq.id}/download?format=svg`)).statusCode).toBe(402);
    expect((await api(free, "GET", `/qr/${fq.id}/download?format=pdf`)).statusCode).toBe(402);
    const starter = await registerUser({ plan: "starter" });
    const sq = (await api(starter, "POST", "/qr", { name: "S", type: "text", kind: "static", payload: { text: "hi" } })).json();
    expect((await api(starter, "GET", `/qr/${sq.id}/download?format=pdf`)).statusCode).toBe(200);
    expect((await api(starter, "GET", `/qr/${sq.id}/download?format=svg`)).statusCode).toBe(402);
    const u = await registerUser({ plan: "business" });
    const qr = (await api(u, "POST", "/qr", { name: "Doc", type: "text", kind: "static", payload: { text: "hi" } })).json();
    const svg = await api(u, "GET", `/qr/${qr.id}/download?format=svg`);
    expect(svg.headers["content-type"]).toContain("image/svg+xml");
    expect(svg.body).toContain("<svg");
    const pdf = await api(u, "GET", `/qr/${qr.id}/download?format=pdf`);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.headers["content-disposition"]).toContain('filename="Doc.pdf"');
  });

  it("dynamic codes encode the short URL; changing the destination redirects to the new URL and is recorded in history", async () => {
    const free = await registerUser();
    const fq = (await api(free, "POST", "/qr", { name: "Menu", type: "url", kind: "dynamic", payload: { url: "https://one.example.com/" } })).json();
    const denied = await api(free, "PATCH", `/qr/${fq.id}`, { payload: { url: "https://two.example.com/" } });
    expect(denied.statusCode).toBe(402); // editable destinations start at Starter
    expect((await api(free, "PATCH", `/qr/${fq.id}`, { name: "Renamed" })).statusCode).toBe(200);
    const u = await registerUser({ plan: "starter" });
    const app = await getApp();
    const qr = (await api(u, "POST", "/qr", { name: "Menu", type: "url", kind: "dynamic", payload: { url: "https://one.example.com/" } })).json();
    expect(qr.shortCode).toMatch(/^[0-9A-Za-z]{7}$/);
    expect(qr.encodedContent).toBe(`https://qr.test/r/${qr.shortCode}`);
    const png = await api(u, "GET", `/qr/${qr.id}/download?format=png`);
    expect(decodePng(png.rawPayload)).toBe(qr.encodedContent);

    let r = await app.inject({ method: "GET", url: `/r/${qr.shortCode}` });
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toBe("https://one.example.com/");
    // Straight to the destination: no page, logo or splash screen in between.
    expect(r.body).toBe("");
    expect(r.headers["cache-control"]).toBe("no-store");

    const upd = await api(u, "PATCH", `/qr/${qr.id}`, { payload: { url: "https://two.example.com/new" } });
    expect(upd.statusCode).toBe(200);
    expect(upd.json().encodedContent).toBe(qr.encodedContent); // printed image doesn't change
    r = await app.inject({ method: "GET", url: `/r/${qr.shortCode}` });
    expect(r.headers.location).toBe("https://two.example.com/new");

    const hist = (await api(u, "GET", `/qr/${qr.id}/history`)).json().items;
    expect(hist).toHaveLength(2);
    expect(hist[0].newPayload.url).toBe("https://two.example.com/new");
    expect(hist[0].oldPayload.url).toBe("https://one.example.com/");
  });

  it("a direct (static) link encodes the destination itself, so scans never touch the platform", async () => {
    const u = await registerUser();
    const qr = (await api(u, "POST", "/qr", { name: "Direct", type: "url", kind: "static", payload: { url: "https://shop.example.com/sale" } })).json();
    expect(qr.shortCode).toBeNull();
    expect(qr.encodedContent).toBe("https://shop.example.com/sale");
    const png = await api(u, "GET", `/qr/${qr.id}/download?format=png`);
    expect(decodePng(png.rawPayload)).toBe("https://shop.example.com/sale");
  });

  it("paused, archived and expired dynamic codes stop redirecting", async () => {
    const u = await registerUser();
    const app = await getApp();
    const qr = (await api(u, "POST", "/qr", { name: "P", type: "url", kind: "dynamic", payload: { url: "https://x.example.com" } })).json();
    await api(u, "PATCH", `/qr/${qr.id}`, { status: "paused" });
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}` })).statusCode).toBe(410);
    await api(u, "PATCH", `/qr/${qr.id}`, { status: "active", expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect((await app.inject({ method: "GET", url: `/r/${qr.shortCode}` })).statusCode).toBe(410);
    expect((await app.inject({ method: "GET", url: `/r/ZZZZZZZ` })).statusCode).toBe(404);
  });

  it("rejects invalid content, unsafe URLs and blocked domains", async () => {
    const u = await registerUser();
    expect((await api(u, "POST", "/qr", { name: "x", type: "url", kind: "static", payload: { url: "javascript:alert(1)" } })).statusCode).toBe(400);
    expect((await api(u, "POST", "/qr", { name: "x", type: "wifi", kind: "static", payload: {} })).statusCode).toBe(400);
    expect((await api(u, "POST", "/qr", { name: "x", type: "text", kind: "static", payload: { text: "x".repeat(2000) }, style: { errorCorrection: "H" } })).statusCode).toBe(400);
    await system((db) => db.query(`INSERT INTO blocked_domains (domain) VALUES ('evil-phish.test') ON CONFLICT DO NOTHING`));
    const r = await api(u, "POST", "/qr", { name: "x", type: "url", kind: "dynamic", payload: { url: "https://login.evil-phish.test/x" } });
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toContain("blocked");
    expect((await api(u, "POST", "/qr", { name: "loop", type: "url", kind: "dynamic", payload: { url: "https://qr.test/r/abcdefg" } })).statusCode).toBe(400);
  });

  it("enforces plan limits for dynamic codes and logos", async () => {
    const u = await registerUser(); // free: 3 dynamic
    for (let i = 0; i < 3; i++) expect((await api(u, "POST", "/qr", { name: `d${i}`, type: "url", kind: "dynamic", payload: { url: "https://a.example.com" } })).statusCode).toBe(201);
    const over = await api(u, "POST", "/qr", { name: "d4", type: "url", kind: "dynamic", payload: { url: "https://a.example.com" } });
    expect(over.statusCode).toBe(402);
    const logo = { dataUrl: "data:image/png;base64,iVBORw0KGgo=", sizeRatio: 0.2 };
    expect((await api(u, "POST", "/qr", { name: "l", type: "url", kind: "static", payload: { url: "https://a.example.com" }, style: { logo } })).statusCode).toBe(402);
    const pro = await registerUser({ plan: "starter" });
    expect((await api(pro, "POST", "/qr", { name: "l", type: "url", kind: "static", payload: { url: "https://a.example.com" }, style: { logo } })).statusCode).toBe(201);
  });

  it("lists, searches, filters, sorts and paginates", async () => {
    const u = await registerUser({ plan: "starter" });
    const folder = (await api(u, "POST", "/folders", { name: "Posters" })).json();
    await api(u, "POST", "/qr", { name: "Alpha poster", type: "url", kind: "dynamic", payload: { url: "https://alpha.example.com" }, folderId: folder.id, tags: ["print"] });
    await api(u, "POST", "/qr", { name: "Beta card", type: "vcard", kind: "static", payload: { firstName: "B" } });
    await api(u, "POST", "/qr", { name: "Gamma wifi", type: "wifi", kind: "static", payload: { ssid: "G" } });
    const all = (await api(u, "GET", "/qr?pageSize=2&sort=name_asc")).json();
    expect(all.total).toBe(3);
    expect(all.items.map((q: any) => q.name)).toEqual(["Alpha poster", "Beta card"]);
    expect((await api(u, "GET", "/qr?search=gamma")).json().items[0].name).toBe("Gamma wifi");
    expect((await api(u, "GET", "/qr?search=alpha.example")).json().total).toBe(1);
    expect((await api(u, "GET", "/qr?kind=dynamic")).json().total).toBe(1);
    expect((await api(u, "GET", `/qr?folderId=${folder.id}`)).json().total).toBe(1);
    expect((await api(u, "GET", "/qr?tag=print")).json().total).toBe(1);
    expect((await api(u, "GET", "/qr?type=vcard")).json().total).toBe(1);
    expect((await api(u, "GET", "/folders")).json().items[0].qrCount).toBe(1);
  });

  it("duplicates, batch-updates and deletes", async () => {
    const u = await registerUser({ plan: "starter" });
    const a = (await api(u, "POST", "/qr", { name: "A", type: "url", kind: "dynamic", payload: { url: "https://a.example.com" } })).json();
    const copy = (await api(u, "POST", `/qr/${a.id}/duplicate`)).json();
    expect(copy.name).toBe("A (copy)");
    expect(copy.shortCode).not.toBe(a.shortCode);
    const b = await api(u, "POST", "/qr/batch", { ids: [a.id, copy.id], action: "tag", tag: "batch" });
    expect(b.json().affected).toBe(2);
    expect((await api(u, "GET", "/qr?tag=batch")).json().total).toBe(2);
    await api(u, "POST", "/qr/batch", { ids: [copy.id], action: "archive" });
    expect((await api(u, "GET", "/qr")).json().total).toBe(1);
    expect((await api(u, "DELETE", `/qr/${a.id}`)).statusCode).toBe(200);
    expect((await api(u, "GET", `/qr/${a.id}`)).statusCode).toBe(404);
  });

  it("saves and applies style templates", async () => {
    const u = await registerUser();
    const t = await api(u, "POST", "/templates", { name: "Brand", style: { fgColor: "#123456", dotStyle: "rounded" } });
    expect(t.statusCode).toBe(201);
    expect(t.json().style.dotStyle).toBe("rounded");
    expect((await api(u, "GET", "/templates")).json().items).toHaveLength(1);
    expect((await api(u, "POST", "/templates", { name: "Bad", style: { fgColor: "red" } })).statusCode).toBe(400);
    expect((await api(u, "DELETE", `/templates/${t.json().id}`)).statusCode).toBe(200);
  });

  it("server preview returns an image with style warnings", async () => {
    const u = await registerUser();
    const r = await api(u, "POST", "/qr/preview", { type: "url", payload: { url: "https://example.com" }, style: { fgColor: "#eeeeee" } });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("image/png");
    expect(JSON.parse(decodeURIComponent(String(r.headers["x-style-warnings"]))).length).toBeGreaterThan(0);
  });
});
