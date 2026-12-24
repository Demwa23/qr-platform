import { describe, expect, it } from "vitest";
import { DEFAULT_PAYLOADS, encodeContent, validatePayload } from "@qr/shared";
import { fromApiPayload, toApiPayload } from "../src/lib/payload";
import { shortCodeFrom } from "../src/lib/links";

describe("event payload round trip", () => {
  it("converts local datetime inputs to ISO timestamps the API accepts", () => {
    const form = { title: "Launch", start: "2027-03-01T09:00", end: "2027-03-01T17:00", location: "", description: "" };
    const out = toApiPayload("event", form);
    expect(validatePayload("event", out)).toEqual({});
    expect(new Date(out.start).getTime()).toBe(new Date("2027-03-01T09:00").getTime());
    expect(fromApiPayload("event", out)).toMatchObject({ start: "2027-03-01T09:00", end: "2027-03-01T17:00" });
    expect(encodeContent("event", out)).toContain("BEGIN:VEVENT");
  });

  it("flags end before start", () => {
    const out = toApiPayload("event", { title: "x", start: "2027-03-02T09:00", end: "2027-03-01T09:00" });
    expect(Object.keys(validatePayload("event", out))).not.toHaveLength(0);
  });

  it("coerces geo strings to numbers", () => {
    const out = toApiPayload("geo", { latitude: "-1.2921", longitude: "36.8219", label: "Nairobi" });
    expect(out).toMatchObject({ latitude: -1.2921, longitude: 36.8219 });
    expect(validatePayload("geo", out)).toEqual({});
  });

  it("leaves other types untouched", () => {
    const p = { url: "https://example.com" };
    expect(toApiPayload("url", p)).toBe(p);
    expect(fromApiPayload("url", p)).toBe(p);
  });
});

describe("shortCodeFrom", () => {
  it("extracts the code from a platform short link", () => {
    expect(shortCodeFrom("https://qr.example.com/r/AbC123xy")).toBe("AbC123xy");
    expect(shortCodeFrom(" http://localhost:4000/r/abcd1234/ ")).toBe("abcd1234");
  });
  it("rejects other links and other hosts", () => {
    expect(shortCodeFrom("https://example.com/menu")).toBeNull();
    expect(shortCodeFrom("https://example.com/r/abc")).toBeNull();
    expect(shortCodeFrom("https://evil.test/r/AbC123xy", "https://qr.example.com/r/zzzz9999")).toBeNull();
    expect(shortCodeFrom("https://qr.example.com/r/AbC123xy", "https://qr.example.com/r/zzzz9999")).toBe("AbC123xy");
  });
});

describe("poll payload", () => {
  it("the default poll from the builder needs a title and question text, then validates unchanged", () => {
    const fresh = DEFAULT_PAYLOADS.poll as any;
    const errs = validatePayload("poll", toApiPayload("poll", fresh));
    expect(errs.title).toBeTruthy();
    expect(errs["questions.0.label"]).toBeTruthy();
    const filled = { ...fresh, title: "Sync", questions: [{ ...fresh.questions[0], label: "Day?", options: ["Mon", "Tue"] }] };
    expect(toApiPayload("poll", filled)).toBe(filled);
    expect(validatePayload("poll", filled)).toEqual({});
  });
});

describe("barcode scanning helpers", () => {
  it("names camera barcode types and tells QR from striped barcodes", async () => {
    const { isLinear, scanTypeName, SCAN_TYPES } = await import("../src/lib/barcodes.names");
    expect(SCAN_TYPES).toEqual(expect.arrayContaining(["qr", "ean13", "upc_a", "code128", "code39", "itf14"]));
    expect(scanTypeName("ean13")).toBe("EAN-13");
    expect(scanTypeName("CODE128")).toBe("Code 128");
    expect(scanTypeName(undefined)).toBe("Barcode");
    expect(isLinear("qr")).toBe(false);
    expect(isLinear("itf14")).toBe(true);
  });
});

describe("business page form", () => {
  it("tidies typed opening times", async () => {
    const { normalizeTimeInput } = await import("../src/lib/payload");
    expect(normalizeTimeInput("9")).toBe("09:00");
    expect(normalizeTimeInput("930")).toBe("09:30");
    expect(normalizeTimeInput("1730")).toBe("17:30");
    expect(normalizeTimeInput("7:5")).toBe("07:05");
    expect(normalizeTimeInput("19.30")).toBe("19:30");
    expect(normalizeTimeInput("25:00")).toBe("25:00");
    expect(normalizeTimeInput("noon")).toBe("noon");
  });

  it("starts from a valid page once a company name is typed", () => {
    expect(validatePayload("business", { ...DEFAULT_PAYLOADS.business })).toHaveProperty("company");
    expect(validatePayload("business", { ...DEFAULT_PAYLOADS.business, company: "Duka" })).toEqual({});
  });
});
