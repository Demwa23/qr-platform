import { describe, it, expect } from "vitest";
import { renderQrSvg, createMatrix, QrCapacityError } from "./render.js";
import { encodeContent } from "./content.js";
import { styleWarnings, normalizeStyle } from "./style.js";
import { can } from "./types.js";

describe("content encoding", () => {
  it("encodes wifi with escaping", () => {
    expect(encodeContent("wifi", { ssid: "My;Net", password: "p:w", encryption: "WPA" })).toBe("WIFI:T:WPA;S:My\\;Net;P:p\\:w;;");
  });
  it("encodes open wifi without password", () => {
    expect(encodeContent("wifi", { ssid: "Cafe", encryption: "nopass" })).toBe("WIFI:T:nopass;S:Cafe;;");
  });
  it("encodes vcard", () => {
    const v = encodeContent("vcard", { firstName: "Jane", lastName: "Doe", email: "j@x.io", organization: "Acme, Inc" });
    expect(v).toContain("BEGIN:VCARD");
    expect(v).toContain("N:Doe;Jane;;;");
    expect(v).toContain("ORG:Acme\\, Inc");
  });
  it("encodes email, sms, phone, geo, event", () => {
    expect(encodeContent("email", { to: "a@b.co", subject: "Hi there" })).toBe("mailto:a@b.co?subject=Hi%20there");
    expect(encodeContent("sms", { number: "+254 700 000000", message: "Hi" })).toBe("SMSTO:+254700000000:Hi");
    expect(encodeContent("phone", { number: "+1 (555) 010-999" })).toBe("tel:+1555010999");
    expect(encodeContent("geo", { latitude: -1.28, longitude: 36.82 })).toBe("geo:-1.28,36.82");
    expect(encodeContent("event", { title: "Launch", start: "2027-01-01T10:00:00Z", end: "2027-01-01T11:00:00Z" })).toContain("DTSTART:20270101T100000Z");
  });
  it("rejects non-http urls", () => {
    expect(() => encodeContent("url", { url: "javascript:alert(1)" })).toThrow();
  });
});

describe("renderer", () => {
  it("produces an svg for each dot style", () => {
    for (const dotStyle of ["square", "rounded", "extra-rounded", "dots", "classy"] as const) {
      const r = renderQrSvg("https://example.com", { dotStyle });
      expect(r.svg.startsWith("<svg")).toBe(true);
      expect(r.svg).toContain("</svg>");
    }
  });
  it("raises error correction when a logo is present", () => {
    const logo = { dataUrl: "data:image/png;base64,iVBORw0KGgo=", sizeRatio: 0.2, excavate: true };
    const r = renderQrSvg("https://example.com", { logo, errorCorrection: "L" });
    expect(r.errorCorrection).toBe("H");
    expect(r.svg).toContain("<image");
  });
  it("escapes frame text", () => {
    const r = renderQrSvg("x", { frame: { style: "banner", text: "<script>", color: "#000000", textColor: "#ffffff" } });
    expect(r.svg).not.toContain("<script>");
    expect(r.svg).toContain("&lt;script&gt;");
    expect(r.height).toBeGreaterThan(r.width);
  });
  it("throws a capacity error for huge content", () => {
    expect(() => createMatrix("x".repeat(5000), "H")).toThrow(QrCapacityError);
  });
  it("rejects remote logo urls", () => {
    expect(() => normalizeStyle({ logo: { dataUrl: "https://evil.example/logo.png" } })).toThrow();
  });
  it("warns on low contrast", () => {
    expect(styleWarnings(normalizeStyle({ fgColor: "#eeeeee" })).length).toBeGreaterThan(0);
  });
});

describe("permissions", () => {
  it("maps roles", () => {
    expect(can("viewer", "qr:write")).toBe(false);
    expect(can("editor", "qr:write")).toBe(true);
    expect(can("admin", "billing:manage")).toBe(false);
    expect(can("owner", "billing:manage")).toBe(true);
  });
});
