import { describe, expect, it } from "vitest";
import { checkFeedback, reviewPayload, wantsContact, validatePayload } from "./index.js";

const p = reviewPayload.parse({ title: "Shop", categories: ["Service", "Food"] });
describe("feedback", () => {
  it("checks reviews and complaints", () => {
    expect(checkFeedback(p, { kind: "review", rating: "5", category: "food" }).value).toMatchObject({ kind: "review", rating: 5, category: "Food" });
    expect(checkFeedback(p, { kind: "review" }).errors.rating).toBeTruthy();
    expect(checkFeedback(p, { kind: "complaint", comment: "Rude staff at till" }).errors.phone).toMatch(/get back to you/);
    expect(checkFeedback(p, { kind: "complaint", comment: "Rude staff", email: "x@y.co", rating: "4" }).value.rating).toBeNull();
    expect(checkFeedback({ ...p, allowComplaints: false }, { kind: "complaint", rating: "3" }).value.kind).toBe("review");
    expect(checkFeedback(p, { kind: "review", rating: "9" }).errors.rating).toBeTruthy();
  });
  it("asks for contact details as configured", () => {
    expect(wantsContact(p, "review", 2)).toBe(true);
    expect(wantsContact(p, "review", 5)).toBe(false);
    expect(wantsContact({ ...p, askContact: "never" }, "complaint", null)).toBe(true);
    expect(validatePayload("review", { title: "x", categories: ["a", "A"] }).categories).toMatch(/twice/);
  });
});
