import { describe, expect, it } from "vitest";
import { priceTickets, ticketCodeFrom, ticketPayload } from "./tickets.js";

const base = { title: "Gig", startsAt: "2027-01-30T19:00", ticketTypes: [{ id: "reg001", name: "Regular", price: 500, quantity: 100 }, { id: "vip001", name: "VIP", price: 2000, quantity: 10, maxPerOrder: 2 }, { id: "off001", name: "Early bird", price: 300, quantity: 10, onSale: false }] };

describe("event tickets", () => {
  it("needs an M-Pesa account when any ticket costs money, and a sane date range", () => {
    expect(ticketPayload.safeParse(base).success).toBe(false);
    expect(ticketPayload.safeParse({ ...base, ticketTypes: [{ id: "f00001", name: "Free", price: 0, quantity: 5 }] }).success).toBe(true);
    expect(ticketPayload.safeParse({ ...base, accountId: "8f1d6c0e-1b7e-4e43-9b52-2b6d5b1f0a11", endsAt: "2027-01-29T19:00" }).success).toBe(false);
    expect(ticketPayload.safeParse({ ...base, startsAt: "tomorrow" }).success).toBe(false);
  });
  it("prices orders from the event and enforces per-order limits", () => {
    const p = ticketPayload.parse({ ...base, accountId: "8f1d6c0e-1b7e-4e43-9b52-2b6d5b1f0a11" });
    expect(priceTickets(p, { reg001: 2, vip001: 1 })).toMatchObject({ total: 3000, count: 3, errors: [] });
    expect(priceTickets(p, { vip001: 3 }).errors[0]).toMatch(/At most 2 VIP/);
    expect(priceTickets(p, { off001: 1 }).errors[0]).toMatch(/aren't on sale/);
    expect(priceTickets(p, {}).errors[0]).toMatch(/at least one/);
    expect(priceTickets(p, { reg001: 21 }).errors.length).toBeGreaterThan(0);
  });
  it("reads ticket codes from scanned links or typed text", () => {
    expect(ticketCodeFrom("https://qr.example/r/AbC123/k/54WAN0KRX54F")).toBe("54WAN0KRX54F");
    expect(ticketCodeFrom(" 54wan0krx54f ")).toBe("54WAN0KRX54F");
    expect(ticketCodeFrom("https://qr.example/r/AbC123")).toBeNull();
    expect(ticketCodeFrom("hello")).toBeNull();
  });
});
