import { describe, expect, it } from "vitest";
import { cardNumber, loyaltyPayload, STAFF_PIN_RE } from "./loyalty.js";
import { encodeContent } from "./content.js";

describe("loyalty", () => {
  it("validates the card settings and fills defaults", () => {
    const p = loyaltyPayload.parse({ title: "Coffee club", reward: "A free coffee", stampsRequired: 8 });
    expect(p).toMatchObject({ maxStampsPerDay: 1, acceptingMembers: true, description: "" });
    expect(loyaltyPayload.safeParse({ title: "x", reward: "y", stampsRequired: 1 }).success).toBe(false);
    expect(loyaltyPayload.safeParse({ title: "x", reward: "y", stampsRequired: 31 }).success).toBe(false);
    expect(loyaltyPayload.safeParse({ title: "x", reward: "", stampsRequired: 5 }).success).toBe(false);
  });
  it("PINs are 4 to 8 digits; card numbers are padded", () => {
    expect(STAFF_PIN_RE.test("1234")).toBe(true);
    expect(STAFF_PIN_RE.test("123")).toBe(false);
    expect(STAFF_PIN_RE.test("12a4")).toBe(false);
    expect(cardNumber(42)).toBe("00042");
  });
  it("is dynamic only", () => {
    expect(() => encodeContent("loyalty", { title: "x", reward: "y", stampsRequired: 5 } as any)).toThrow();
  });
});
