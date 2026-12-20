import { describe, it, expect } from "vitest";
import { PAGE_TEMPLATES } from "@qr/shared";
import { api, getApp, registerUser } from "./helpers.js";

const body = async (code: string) => (await (await getApp()).inject({ method: "GET", url: `/r/${code}` })).body;

describe("scan page templates", () => {
  it("uses the workspace default on every page, lets a code override it, and falls back when the override is cleared", async () => {
    const u = await registerUser(); // Free plan: templates are on every plan
    expect((await api(u, "GET", "/org")).json().pageTemplate).toBe("classic");
    const text = (await api(u, "POST", "/qr", { name: "Note", type: "text", kind: "dynamic", payload: { text: "Welcome" } })).json();
    expect(text.pageTemplate).toBeNull();
    expect(await body(text.shortCode)).toContain('<body class="pt-classic">');

    expect((await api(u, "PATCH", "/org", { pageTemplate: "dark" })).statusCode).toBe(200);
    expect((await api(u, "GET", "/org")).json().pageTemplate).toBe("dark");
    const dark = await body(text.shortCode);
    expect(dark).toContain('<body class="pt-dark">');
    expect(dark).toContain(".pt-dark{background:#0b1120");

    const own = (await api(u, "POST", "/qr", { name: "Event", type: "event", kind: "dynamic", pageTemplate: "elegant", payload: { title: "Launch", start: "2027-01-10T09:00:00Z", end: "2027-01-10T11:00:00Z" } })).json();
    expect(own.pageTemplate).toBe("elegant");
    expect(await body(own.shortCode)).toContain('<body class="pt-elegant">');

    const patched = await api(u, "PATCH", `/qr/${text.id}`, { pageTemplate: "modern" });
    expect(patched.json().pageTemplate).toBe("modern");
    expect(await body(text.shortCode)).toContain('<body class="pt-modern">');
    expect((await api(u, "PATCH", `/qr/${text.id}`, { pageTemplate: null })).json().pageTemplate).toBeNull();
    expect(await body(text.shortCode)).toContain('<body class="pt-dark">');
  });

  it("styles poll pages and error pages too, but contact codes keep their business card designs", async () => {
    const u = await registerUser({ plan: "business" });
    await api(u, "PATCH", "/org", { pageTemplate: "minimal" });
    const poll = (await api(u, "POST", "/qr", { name: "Poll", type: "poll", kind: "dynamic", payload: { title: "Lunch?", questions: [{ id: "q1abc", kind: "single", label: "Pick", required: true, options: ["Rice", "Ugali"], ratingMax: 5 }] } }));
    expect(poll.statusCode, poll.body).toBe(201);
    expect(await body(poll.json().shortCode)).toContain('<body class="pt-minimal">');

    const paused = (await api(u, "POST", "/qr", { name: "P", type: "text", kind: "dynamic", payload: { text: "x" } })).json();
    await api(u, "PATCH", `/qr/${paused.id}`, { status: "paused" });
    expect(await body(paused.shortCode)).toContain('<body class="pt-minimal">');

    const card = (await api(u, "POST", "/qr", { name: "Card", type: "vcard", kind: "dynamic", payload: { firstName: "Ada", template: "executive" } })).json();
    const html = await body(card.shortCode);
    expect(html).toContain('<body class="pt-classic">');
    expect(html).toContain("t-executive");
  });

  it("rejects unknown templates and renders every template", async () => {
    const u = await registerUser({ plan: "business" });
    expect((await api(u, "PATCH", "/org", { pageTemplate: "neon" })).statusCode).toBe(400);
    expect((await api(u, "POST", "/qr", { name: "x", type: "text", kind: "dynamic", pageTemplate: "neon", payload: { text: "x" } })).statusCode).toBe(400);
    for (const t of PAGE_TEMPLATES) {
      const qr = (await api(u, "POST", "/qr", { name: t.id, type: "text", kind: "dynamic", pageTemplate: t.id, payload: { text: "Hello" } })).json();
      const html = await body(qr.shortCode);
      expect(html, t.id).toContain(`<body class="pt-${t.id}">`);
      if (t.id !== "classic") expect(html, t.id).toContain(`.pt-${t.id}`);
    }
  });
});
