import { describe, expect, it } from "vitest";
import { inventoryItemInput, inventoryPayload, movementInput } from "./inventory.js";

describe("stock and assets", () => {
  it("validates settings, items and movements", () => {
    expect(inventoryPayload.parse({ title: "Store" })).toMatchObject({ publicDetails: false, lowStockAlerts: true, locations: [] });
    expect(inventoryItemInput.parse({ name: "Sugar" })).toMatchObject({ kind: "stock", unit: "pcs", quantity: 0 });
    expect(inventoryItemInput.safeParse({ name: "Sugar", quantity: -1 }).success).toBe(false);
    expect(movementInput.safeParse({ kind: "in", qty: 0 }).success).toBe(false);
    expect(movementInput.safeParse({ kind: "count", qty: 0 }).success).toBe(true);
    expect(movementInput.safeParse({ kind: "status", status: "stolen" }).success).toBe(false);
    expect(movementInput.safeParse({ kind: "note", note: "" }).success).toBe(false);
    expect(movementInput.parse({ kind: "assign", assignedTo: "" })).toMatchObject({ kind: "assign", assignedTo: "" });
  });
});
