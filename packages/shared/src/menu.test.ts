import { describe, expect, it } from "vitest";
import { menuPayload, priceOrder, validatePayload, DEFAULT_PAYLOADS, summarizeContent } from "./index.js";

const menu = menuPayload.parse({
  title: "Cafe", sections: [{ id: "s01", name: "Food", items: [{ id: "a01", name: "Chapati", price: 30 }, { id: "b01", name: "Beans", price: 120, available: false }, { id: "c01", name: "Tea", price: 0 }] }],
});

describe("menu orders", () => {
  it("prices orders from the menu and ignores empty or invalid quantities", () => {
    const r = priceOrder(menu, { a01: 3, c01: 1, zzz: 0, b01: 0 });
    expect(r.errors).toEqual([]);
    expect(r.total).toBe(90);
    expect(r.lines).toEqual([{ id: "a01", name: "Chapati", price: 30, qty: 3 }, { id: "c01", name: "Tea", price: 0, qty: 1 }]);
  });
  it("refuses sold-out dishes, unknown dishes, huge quantities and empty baskets", () => {
    expect(priceOrder(menu, { b01: 1 }).errors).toEqual(["Beans is sold out"]);
    expect(priceOrder(menu, { nope: 1 }).errors[0]).toMatch(/no longer on the menu/);
    expect(priceOrder(menu, { a01: 21 }).errors[0]).toMatch(/at most 20/);
    expect(priceOrder(menu, {}).errors).toEqual(["Choose at least one dish"]);
  });
  it("validates menus: payment needs an account, ids are unique, tables are unique", () => {
    expect(validatePayload("menu", { ...DEFAULT_PAYLOADS.menu, title: "X", sections: [{ id: "s01", name: "A", items: [{ id: "i01", name: "Tea", price: 50 }] }] })).toEqual({});
    const e = validatePayload("menu", { title: "X", sections: [{ id: "s01", name: "A", items: [{ id: "i01", name: "Tea", price: 50 }] }], payment: "required", tables: ["1", "1"] });
    expect(e.accountId).toMatch(/M-Pesa account/);
    expect(e.tables).toMatch(/listed twice/);
    expect(summarizeContent("menu", menu)).toBe("Cafe · 3 dishes");
  });
});
