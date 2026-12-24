import { describe, expect, it } from "vitest";
import { businessOpenStatus, businessPayload, businessAddress, defaultBusinessPayload, defaultDays, formatBusinessTime, groupBusinessHours, type BusinessHours } from "./business.js";
import { encodeContent, summarizeContent, validatePayload, DEFAULT_PAYLOADS, DYNAMIC_ONLY_TYPES } from "./content.js";

const hours = (patch: Partial<BusinessHours> = {}): BusinessHours => ({ mode: "days", format: "12", timezone: "Africa/Nairobi", days: defaultDays(), ...patch });
// Nairobi is UTC+3 all year. 2026-12-21 is a Monday.
const nbo = (iso: string) => new Date(`${iso}+03:00`);

describe("business page payload", () => {
  it("needs only a company name and fills defaults", () => {
    const p = businessPayload.parse({ company: "Java House" });
    expect(p.hours.mode).toBe("none");
    expect(p.hours.days).toHaveLength(7);
    expect(p.socials).toEqual([]);
    expect(validatePayload("business", { ...DEFAULT_PAYLOADS.business })).toHaveProperty("company");
    expect(validatePayload("business", { ...defaultBusinessPayload(), company: "Java House" })).toEqual({});
  });

  it("normalises web addresses and rejects bad ones", () => {
    const p = businessPayload.parse({ company: "A", contact: { website: "example.co.ke" }, socials: [{ network: "instagram", url: "instagram.com/acme" }], button: { label: "Book a table", url: "https://acme.example/book" } });
    expect(p.contact.website).toBe("https://example.co.ke");
    expect(p.socials[0]!.url).toBe("https://instagram.com/acme");
    const bad = validatePayload("business", { company: "A", contact: { website: "javascript:alert(1)" } });
    expect(bad["contact.website"]).toMatch(/web address/);
    expect(validatePayload("business", { company: "A", button: { label: "Order", url: "" } })["button.url"]).toBeTruthy();
    expect(validatePayload("business", { company: "A", button: { label: "", url: "x.com" } })["button.label"]).toBeTruthy();
    expect(validatePayload("business", { company: "A", socials: [{ network: "x", url: "" }] })["socials.0.url"]).toBeTruthy();
  });

  it("checks opening hours and time zones", () => {
    const days = defaultDays();
    days[0] = { open: true, slots: [] };
    expect(validatePayload("business", { company: "A", hours: { mode: "days", days } })["hours.days.0.slots"]).toMatch(/Monday/);
    expect(validatePayload("business", { company: "A", hours: { mode: "days", timezone: "Mars/Olympus" } })["hours.timezone"]).toBeTruthy();
    expect(validatePayload("business", { company: "A", hours: { mode: "days", days: defaultDays().slice(0, 6) } })["hours.days"]).toBeTruthy();
  });

  it("is a hosted, dynamic-only type", () => {
    expect(DYNAMIC_ONLY_TYPES).toContain("business");
    expect(() => encodeContent("business", { company: "A" })).toThrow(/dynamic/);
    expect(summarizeContent("business", { company: "Java House", title: "Coffee & food" })).toBe("Java House · Coffee & food");
  });
});

describe("opening hours", () => {
  it("formats 12 and 24 hour times", () => {
    expect(formatBusinessTime("09:00", "12")).toBe("9:00 AM");
    expect(formatBusinessTime("00:30", "12")).toBe("12:30 AM");
    expect(formatBusinessTime("12:00", "12")).toBe("12:00 PM");
    expect(formatBusinessTime("19:05", "12")).toBe("7:05 PM");
    expect(formatBusinessTime("19:05", "24")).toBe("19:05");
  });

  it("groups days with the same hours", () => {
    expect(groupBusinessHours(hours())).toMatchObject([
      { days: "Mon – Fri", hours: "9:00 AM – 7:00 PM", closed: false, from: 0, to: 4 },
      { days: "Saturday", hours: "9:00 AM – 2:00 PM", closed: false },
      { days: "Sunday", hours: "Closed", closed: true },
    ]);
  });

  it("says whether the business is open now, in its own time zone", () => {
    const h = hours();
    expect(businessOpenStatus(h, nbo("2026-12-21T10:00:00"))).toEqual({ open: true, label: "Open now · closes 7:00 PM" });
    expect(businessOpenStatus(h, nbo("2026-12-21T07:30:00"))).toEqual({ open: false, label: "Closed · opens 9:00 AM" });
    expect(businessOpenStatus(h, nbo("2026-12-21T20:00:00"))).toEqual({ open: false, label: "Closed · opens tomorrow 9:00 AM" });
    // Saturday after 2 PM: closed Sunday, next opening Monday.
    expect(businessOpenStatus(h, nbo("2026-12-26T15:00:00"))).toEqual({ open: false, label: "Closed · opens Mon 9:00 AM" });
    expect(businessOpenStatus({ ...h, format: "24" }, nbo("2026-12-21T10:00:00"))!.label).toBe("Open now · closes 19:00");
    // The same instant in another zone.
    expect(businessOpenStatus({ ...h, timezone: "Europe/London" }, nbo("2026-12-21T10:00:00"))!.open).toBe(false);
  });

  it("handles late nights, split shifts, 24/7 and hidden hours", () => {
    const days = defaultDays();
    days[4] = { open: true, slots: [{ from: "18:00", to: "02:00" }] }; // Friday night club
    days[0] = { open: true, slots: [{ from: "08:00", to: "13:00" }, { from: "14:00", to: "18:00" }] };
    const h = hours({ days });
    expect(businessOpenStatus(h, nbo("2026-12-26T01:00:00"))).toEqual({ open: true, label: "Open now · closes 2:00 AM" });
    expect(businessOpenStatus(h, nbo("2026-12-21T13:30:00"))).toEqual({ open: false, label: "Closed · opens 2:00 PM" });
    // Sunday 23:00 → Monday 8 AM.
    expect(businessOpenStatus(h, nbo("2026-12-27T23:00:00"))).toEqual({ open: false, label: "Closed · opens tomorrow 8:00 AM" });
    expect(businessOpenStatus(hours({ mode: "always" }), new Date())).toEqual({ open: true, label: "Open 24 hours" });
    expect(businessOpenStatus(hours({ mode: "none" }), new Date())).toBeNull();
    // Sunday night 22:00–00:00 followed by Monday 00:00–03:00 reads as one stretch.
    const d2 = defaultDays();
    d2[6] = { open: true, slots: [{ from: "22:00", to: "00:00" }] };
    d2[0] = { open: true, slots: [{ from: "00:00", to: "03:00" }] };
    expect(businessOpenStatus(hours({ days: d2 }), nbo("2026-12-27T23:00:00"))!.label).toBe("Open now · closes 3:00 AM");
  });

  it("writes the address on one line", () => {
    expect(businessAddress({ mode: "manual", street: "Kimathi Street", postalCode: "00100", city: "Nairobi", state: "", country: "Kenya", url: "" })).toBe("Kimathi Street, 00100 Nairobi, Kenya");
  });
});
