import { describe, it, expect } from "vitest";
import { checkPayInput, maskPhone, normalizeMpesaPhone, payPayload, summarizeContent, DYNAMIC_ONLY_TYPES, encodeContent, validatePayload, DEFAULT_PAYLOADS } from "./index.js";

const base = { accountId: "7b0c5d8e-3f2a-4b1c-9d6e-1a2b3c4d5e6f", title: "Mama Mboga" };

describe("pay payload", () => {
  it("defaults to an open amount and requires an amount when fixed", () => {
    const p = payPayload.parse(base);
    expect(p).toMatchObject({ amountMode: "open", minAmount: 1, maxAmount: 250000, acceptingPayments: true, askReference: false });
    expect(payPayload.safeParse({ ...base, amountMode: "fixed" }).success).toBe(false);
    expect(payPayload.safeParse({ ...base, amountMode: "fixed", amount: 99.5 }).success).toBe(false);
    expect(payPayload.safeParse({ ...base, amountMode: "fixed", amount: 300000 }).success).toBe(false);
    expect(payPayload.safeParse({ ...base, minAmount: 500, maxAmount: 100 }).success).toBe(false);
    expect(validatePayload("pay", { ...DEFAULT_PAYLOADS.pay })).toHaveProperty("accountId");
  });

  it("is a hosted, dynamic-only type with a readable summary", () => {
    expect(DYNAMIC_ONLY_TYPES).toContain("pay");
    expect(() => encodeContent("pay", base)).toThrow(/dynamic/);
    expect(summarizeContent("pay", { ...base, amountMode: "fixed", amount: 1500 })).toBe("Mama Mboga · KSh 1,500");
    expect(summarizeContent("pay", { ...base, amountMode: "open" })).toBe("Mama Mboga · any amount");
  });
});

describe("customer input", () => {
  const open = payPayload.parse({ ...base, minAmount: 10, maxAmount: 5000, askReference: true, referenceRequired: true, referenceLabel: "Table" });
  it("accepts commas and a KSh prefix, rejects decimals and out-of-range amounts", () => {
    expect(checkPayInput(open, { amount: "KSh 1,250", phone: "0712345678", reference: "T4" })).toMatchObject({ ok: true, amount: 1250, reference: "T4" });
    expect(checkPayInput(open, { amount: "12.5", phone: "0712345678", reference: "T4" }).errors.amount).toMatch(/whole shillings/);
    expect(checkPayInput(open, { amount: "5", phone: "0712345678", reference: "T4" }).errors.amount).toBe("The minimum is KSh 10");
    expect(checkPayInput(open, { amount: "9000", phone: "0712345678", reference: "T4" }).errors.amount).toBe("The maximum is KSh 5,000");
    expect(checkPayInput(open, { amount: "100", phone: "0712345678", reference: "" }).errors.reference).toBe("Enter your table");
  });
  it("uses the fixed amount whatever the customer sends", () => {
    const fixed = payPayload.parse({ ...base, amountMode: "fixed", amount: 80 });
    expect(checkPayInput(fixed, { amount: "1", phone: "+254 112 345 678" })).toMatchObject({ ok: true, amount: 80 });
  });
  it("normalises and masks Kenyan mobile numbers", () => {
    expect(normalizeMpesaPhone("0712 345 678")).toBe("254712345678");
    expect(normalizeMpesaPhone("+254-112-345-678")).toBe("254112345678");
    expect(normalizeMpesaPhone("712345678")).toBe("254712345678");
    expect(normalizeMpesaPhone("0201234567")).toBeNull();
    expect(normalizeMpesaPhone("12345")).toBeNull();
    expect(maskPhone("254712345678")).toBe("0712 ••• 678");
  });
});
