import { describe, expect, it } from "vitest";
import { fixWhatsappUrl, whatsappLink, whatsappNumber } from "./card.js";

describe("whatsappNumber", () => {
  it("turns Kenyan local numbers into international form", () => {
    expect(whatsappNumber("0712 345 678")).toBe("254712345678");
    expect(whatsappNumber("0112-345-678")).toBe("254112345678");
    expect(whatsappNumber("712345678")).toBe("254712345678");
    expect(whatsappNumber("+254 712 345 678")).toBe("254712345678");
    expect(whatsappNumber("254712345678")).toBe("254712345678");
    expect(whatsappNumber("+254 (0) 712 345 678")).toBe("254712345678");
    expect(whatsappNumber("00254712345678")).toBe("254712345678");
  });
  it("keeps other countries' international numbers", () => {
    expect(whatsappNumber("+44 7911 123456")).toBe("447911123456");
    expect(whatsappNumber("+1 (415) 555-2671")).toBe("14155552671");
    expect(whatsappNumber("+255 754 123 456")).toBe("255754123456");
  });
  it("rejects empty and too-short numbers", () => {
    expect(whatsappNumber("")).toBe("");
    expect(whatsappNumber(undefined)).toBe("");
    expect(whatsappNumber("123")).toBe("");
  });
});

describe("whatsappLink", () => {
  it("builds a wa.me chat link", () => {
    expect(whatsappLink("0712345678")).toBe("https://wa.me/254712345678");
    expect(whatsappLink("")).toBeNull();
  });
});

describe("fixWhatsappUrl", () => {
  it("fixes wa.me and api.whatsapp.com links typed with a local number", () => {
    expect(fixWhatsappUrl("https://wa.me/0712345678")).toBe("https://wa.me/254712345678");
    expect(fixWhatsappUrl("https://wa.me/+254712345678?text=Hi")).toBe("https://wa.me/254712345678?text=Hi");
    expect(fixWhatsappUrl("https://api.whatsapp.com/send?phone=0712345678&text=Hi")).toBe("https://api.whatsapp.com/send?phone=254712345678&text=Hi");
  });
  it("leaves other links alone", () => {
    expect(fixWhatsappUrl("https://wa.me/254712345678")).toBe("https://wa.me/254712345678");
    expect(fixWhatsappUrl("https://wa.me/message/ABC123")).toBe("https://wa.me/message/ABC123");
    expect(fixWhatsappUrl("https://chat.whatsapp.com/Invite123")).toBe("https://chat.whatsapp.com/Invite123");
    expect(fixWhatsappUrl("https://example.com/0712345678")).toBe("https://example.com/0712345678");
  });
});
