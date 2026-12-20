import { describe, expect, it } from "vitest";
import { formatSerial, normalizeSerial, verifyBatchInput, verifyPayload } from "./verify.js";

describe("product verification", () => {
  it("normalises typed serials (case, spaces, dashes, O→0, I/L→1)", () => {
    expect(normalizeSerial("7kq2m-9xd4p")).toBe("7KQ2M9XD4P");
    expect(normalizeSerial(" 7KQ2M 9XD4P ")).toBe("7KQ2M9XD4P");
    expect(normalizeSerial("O0IL1-ABCDE")).toBe("00111ABCDE");
    expect(normalizeSerial("7KQ2M9XD4")).toBeNull();
    expect(normalizeSerial("7KQ2M9XD4U")).toBeNull(); // U is not in the alphabet
    expect(formatSerial("7KQ2M9XD4P")).toBe("7KQ2M-9XD4P");
  });
  it("validates settings and batches", () => {
    expect(verifyPayload.parse({ title: "Seed" })).toMatchObject({ warnAfterDevices: 3, allowReports: true });
    expect(verifyPayload.safeParse({ title: "Seed", buyUrl: "javascript:alert(1)" }).success).toBe(false);
    expect(verifyBatchInput.safeParse({ label: "A", quantity: 5001 }).success).toBe(false);
    expect(verifyBatchInput.safeParse({ label: "A", quantity: 10, expiresOn: "30/06/2027" }).success).toBe(false);
    expect(verifyBatchInput.parse({ label: "A", quantity: 10 })).toMatchObject({ withPin: false, lot: "", expiresOn: "" });
  });
});
