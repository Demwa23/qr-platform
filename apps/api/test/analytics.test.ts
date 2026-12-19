import { describe, it, expect } from "vitest";
import { api, getApp, registerUser } from "./helpers.js";

const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36";
const desktop = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

async function scan(code: string, ua: string, ip: string, country?: string) {
  const app = await getApp();
  const r = await app.inject({ method: "GET", url: `/r/${code}`, headers: { "user-agent": ua, ...(country ? { "cf-ipcountry": country } : {}) }, remoteAddress: ip });
  return r;
}

const settle = () => new Promise((r) => setTimeout(r, 150)); // scans are written asynchronously after the redirect

describe("scan analytics", () => {
  it("records scans with device, OS, browser, country and unique visitors", async () => {
    const u = await registerUser({ plan: "business" });
    const qr = (await api(u, "POST", "/qr", { name: "Poster", type: "url", kind: "dynamic", payload: { url: "https://poster.example.com" } })).json();
    await scan(qr.shortCode, iphone, "10.0.0.1", "KE");
    await scan(qr.shortCode, iphone, "10.0.0.1", "KE"); // same visitor again
    await scan(qr.shortCode, android, "10.0.0.2", "UG");
    await scan(qr.shortCode, desktop, "10.0.0.3");
    await settle();
    const a = (await api(u, "GET", `/qr/${qr.id}/analytics?days=7`)).json();
    expect(a.total).toBe(4);
    expect(a.unique).toBe(3);
    expect(a.byCountry).toEqual(expect.arrayContaining([{ key: "KE", count: 2 }, { key: "UG", count: 1 }, { key: "Unknown", count: 1 }]));
    expect(a.byDevice).toEqual(expect.arrayContaining([{ key: "mobile", count: 3 }, { key: "desktop", count: 1 }]));
    expect(a.byOs.map((x: any) => x.key)).toEqual(expect.arrayContaining(["iOS", "Android", "Windows"]));
    expect(a.series).toHaveLength(8);
    expect(a.series.reduce((s: number, d: any) => s + d.scans, 0)).toBe(4);
    expect((await api(u, "GET", `/qr/${qr.id}`)).json().scanCount).toBe(4);

    const ov = (await api(u, "GET", "/analytics/overview?days=30")).json();
    expect(ov.total).toBe(4);
    expect(ov.topCodes[0]).toMatchObject({ id: qr.id, scans: 4 });
    expect(ov.codes.dynamic).toBe(1);
    expect(ov.byHour).toHaveLength(24);
    expect(ov.byWeekday.reduce((n: number, d: any) => n + d.scans, 0)).toBe(4);
    expect(ov.byReferrer).toEqual([{ key: "Direct scan", count: 4 }]);
  });

  it("free plans get basic statistics only, limited to their analytics history", async () => {
    const u = await registerUser();
    const qr = (await api(u, "POST", "/qr", { name: "Poster", type: "url", kind: "dynamic", payload: { url: "https://poster.example.com" } })).json();
    await scan(qr.shortCode, iphone, "10.9.0.1", "KE");
    await settle();
    const a = (await api(u, "GET", `/qr/${qr.id}/analytics?days=365`)).json();
    expect(a).toMatchObject({ total: 1, unique: 1, locked: true, byCountry: [], byOs: [] });
    expect(a.byDevice).toEqual([{ key: "mobile", count: 1 }]);
    expect(a.series).toHaveLength(31); // 30-day history on Free
    expect((await api(u, "GET", "/analytics/performance?by=branch")).statusCode).toBe(402);
    expect((await api(u, "GET", "/analytics/report")).statusCode).toBe(402);
  });

  it("exports scans as CSV with formula-injection protection", async () => {
    const u = await registerUser();
    const qr = (await api(u, "POST", "/qr", { name: "=HYPERLINK(\"x\")", type: "url", kind: "dynamic", payload: { url: "https://csv.example.com" } })).json();
    await scan(qr.shortCode, iphone, "10.1.0.1", "KE");
    await settle();
    const csv = await api(u, "GET", `/qr/${qr.id}/scans.csv`);
    expect(csv.headers["content-type"]).toContain("text/csv");
    const lines = csv.body.trim().split("\n");
    expect(lines[0]).toContain("scanned_at,qr_name");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`"'=HYPERLINK(""x"")"`);
    const all = await api(u, "GET", "/analytics/export.csv");
    expect(all.body.trim().split("\n")).toHaveLength(2);
  });

  it("serves landing pages for non-URL dynamic codes and downloadable contacts/events", async () => {
    const u = await registerUser();
    const app = await getApp();
    const v = (await api(u, "POST", "/qr", { name: "Card", type: "vcard", kind: "dynamic", payload: { firstName: "<b>Jane</b>", lastName: "Doe", email: "jane@example.com" } })).json();
    const page = await app.inject({ method: "GET", url: `/r/${v.shortCode}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("&lt;b&gt;Jane&lt;/b&gt;");
    expect(page.body).not.toContain("<b>Jane</b>");
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    const vcf = await app.inject({ method: "GET", url: `/r/${v.shortCode}?download=1` });
    expect(vcf.headers["content-type"]).toContain("text/vcard");
    expect(vcf.body).toContain("BEGIN:VCARD");
    const g = (await api(u, "POST", "/qr", { name: "Map", type: "geo", kind: "dynamic", payload: { latitude: 1.5, longitude: 2.5 } })).json();
    const geo = await app.inject({ method: "GET", url: `/r/${g.shortCode}` });
    expect(geo.statusCode).toBe(302);
    expect(geo.headers.location).toContain("query=1.5,2.5");
  });

  it("accepts real IANA time zones and falls back to UTC for unknown ones instead of failing", async () => {
    const u = await registerUser();
    for (const tz of ["Africa/Nairobi", "America/Argentina/Buenos_Aires", "Etc/GMT+3", "Foo/Bar", "'; DROP TABLE x; --"]) {
      const r = await api(u, "GET", `/analytics/overview?days=7&tz=${encodeURIComponent(tz)}`);
      expect(r.statusCode, tz).toBe(200);
      expect(r.json().series.length).toBeGreaterThanOrEqual(7);
    }
  });
});
