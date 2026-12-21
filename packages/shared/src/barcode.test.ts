import { describe, expect, it } from "vitest";
import {
  barcodeLayout, checkBarcode, code128Values, ean13Bits, encodeBarcode, gs1CheckDigit, guessSymbology, LABEL_LAYOUTS, labelFit, renderBarcodeSvg,
  scanCandidates, sequenceValues, barcodeSequenceInput, SYMBOLOGIES,
} from "./barcode.js";

describe("GS1 check digits", () => {
  it("matches published numbers", () => {
    expect(gs1CheckDigit("400638133393")).toBe(1); // 4006381333931
    expect(gs1CheckDigit("03600029145")).toBe(2); // UPC-A 036000291452
    expect(gs1CheckDigit("1001234567890")).toBe(2); // ITF-14 10012345678902
    expect(gs1CheckDigit("590123412345")).toBe(7);
  });

  it("adds a missing check digit and rejects a wrong one", () => {
    expect(checkBarcode("ean13", "400638133393")).toEqual({ ok: true, value: "4006381333931", addedCheckDigit: true, warning: undefined });
    expect(checkBarcode("ean13", "4006381333931")).toMatchObject({ ok: true, addedCheckDigit: false });
    expect(checkBarcode("ean13", "4006381333932")).toEqual({ ok: false, error: expect.stringContaining("the last digit should be 1") });
    expect(checkBarcode("ean13", "616 1234 56789")).toMatchObject({ ok: true, value: expect.stringMatching(/^616123456789\d$/) });
    expect(checkBarcode("ean13", "12345")).toMatchObject({ ok: false, error: expect.stringContaining("needs 12 digits") });
    expect(checkBarcode("ean13", "12345678901a")).toMatchObject({ ok: false, error: expect.stringContaining("digits only") });
    expect(checkBarcode("upca", "03600029145")).toMatchObject({ ok: true, value: "036000291452" });
    expect(checkBarcode("upca", "036000291453")).toMatchObject({ ok: false });
    expect(checkBarcode("itf14", "1001234567890")).toMatchObject({ ok: true, value: "10012345678902" });
    expect(checkBarcode("itf14", "10012345678903")).toMatchObject({ ok: false });
    expect(checkBarcode("ean13", "2001234567893")).toMatchObject({ ok: true, warning: expect.stringContaining("in-store") });
  });

  it("checks Code 39 and Code 128 characters", () => {
    expect(checkBarcode("code39", "asset-0042")).toMatchObject({ ok: true, value: "ASSET-0042" });
    expect(checkBarcode("code39", "BOX#1")).toMatchObject({ ok: false, error: expect.stringContaining('"#"') });
    expect(checkBarcode("code39", "X".repeat(41))).toMatchObject({ ok: false });
    expect(checkBarcode("code128", "  Invoice #77/2026 ")).toMatchObject({ ok: true, value: "Invoice #77/2026" });
    expect(checkBarcode("code128", "café")).toMatchObject({ ok: false });
    expect(checkBarcode("code128", "")).toMatchObject({ ok: false });
    expect(checkBarcode("code128", "A".repeat(61))).toMatchObject({ ok: false });
  });

  it("guesses the type of spreadsheet values", () => {
    expect(guessSymbology("4006381333931")).toBe("ean13");
    expect(guessSymbology("036000291452")).toBe("upca");
    expect(guessSymbology("10012345678902")).toBe("itf14");
    expect(guessSymbology("4006381333932")).toBe("ean13"); // wrong check digit: reported as a typing mistake, not printed as Code 128
    expect(guessSymbology("616123450001")).toBe("ean13"); // Kenyan number without its check digit
    expect(guessSymbology("PKG-1")).toBe("code128");
  });
});

describe("encoders", () => {
  it("Code 128 uses set C for digit runs and computes the checksum", () => {
    // "PJJ123C": Start B, P J J 1 2 3 C, checksum (104+48+84+126+68+90+114+245) mod 103 = 55, stop.
    expect(code128Values("PJJ123C")).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
    // All digits, even length: Start C, pairs.
    expect(code128Values("123456")).toEqual([105, 12, 34, 56, (105 + 12 + 34 * 2 + 56 * 3) % 103, 106]);
    // Long digit run in the middle switches to C.
    const v = code128Values("AB123456CD");
    expect(v.slice(0, 4)).toEqual([104, 33, 34, 99]);
    expect(v).toContain(100);
  });

  it("EAN-13 has 95 modules with the published pattern", () => {
    const bits = ean13Bits("4006381333931");
    expect(bits).toHaveLength(95);
    expect(bits.startsWith("101")).toBe(true);
    expect(bits.slice(45, 50)).toBe("01010");
    expect(bits.endsWith("101")).toBe(true);
    // First data digit 0 with parity L (first digit 4 → LGLLGG).
    expect(bits.slice(3, 10)).toBe("0001101");
  });

  it("every symbology produces whole module widths", () => {
    const samples = { code128: "PKG-000123", ean13: "4006381333931", upca: "036000291452", code39: "ASSET-0042", itf14: "10012345678902" } as const;
    for (const s of SYMBOLOGIES) {
      const w = encodeBarcode(s, samples[s]);
      expect(w.length % 2, s).toBe(1); // starts and ends with a bar
      expect(w.every((x) => Number.isInteger(x) && x >= 1 && x <= 4), s).toBe(true);
    }
    expect(encodeBarcode("ean13", "4006381333931").reduce((a, b) => a + b, 0)).toBe(95);
    expect(encodeBarcode("upca", "036000291452").reduce((a, b) => a + b, 0)).toBe(95);
  });
});

describe("layout and SVG", () => {
  it("draws quiet zones, guard bars and the human-readable digits", () => {
    const L = barcodeLayout("ean13", "400638133393");
    expect(L.value).toBe("4006381333931");
    expect(L.width).toBe(11 + 95 + 7);
    expect(L.texts.map((t) => t.text).join("")).toBe("4006381333931");
    const tall = L.rects.filter((r) => r.h > 69);
    expect(tall).toHaveLength(6); // start, middle and end guards
    const itf = barcodeLayout("itf14", "1001234567890");
    expect(itf.texts[0]!.text).toBe("1 00 12345 67890 2");
    expect(barcodeLayout("code128", "A1", { showText: false }).texts).toHaveLength(0);
    expect(() => barcodeLayout("ean13", "123")).toThrow(/needs 12 digits/);
  });

  it("renders escaped, self-contained SVG", () => {
    const { svg, value } = renderBarcodeSvg("code128", "<A&B>", { moduleWidth: 2, color: "javascript:alert(1)" });
    expect(value).toBe("<A&B>");
    expect(svg).toContain("&lt;A&amp;B&gt;");
    expect(svg).not.toContain("javascript");
    expect(svg.startsWith("<svg")).toBe(true);
  });
});

describe("sequences, scans and labels", () => {
  it("numbers sequences with check digits", () => {
    const seq = (o: object) => sequenceValues(barcodeSequenceInput.parse(o));
    expect(seq({ symbology: "code128", prefix: "PKG-", start: 7, count: 3, digits: 5 })).toEqual(["PKG-00007", "PKG-00008", "PKG-00009"]);
    const ean = seq({ symbology: "ean13", prefix: "6161234", start: 1, count: 2 });
    expect(ean).toHaveLength(2);
    expect(ean[0]).toMatch(/^616123400001\d$/);
    expect(checkBarcode("ean13", ean[1]!).ok).toBe(true);
    expect(() => seq({ symbology: "ean13", prefix: "6161234567", start: 999, count: 5 })).toThrow(/run past 99\. With this prefix there is room for 2 more digits/);
    expect(() => seq({ symbology: "ean13", prefix: "61612345678901", start: 1, count: 1 })).toThrow(/too long/);
  });

  it("tries both UPC-A forms when looking up a scan", () => {
    expect(scanCandidates("0036000291452")).toEqual(["0036000291452", "036000291452"]);
    expect(scanCandidates("036000291452")).toEqual(["036000291452", "0036000291452"]);
    expect(scanCandidates("asset-1")).toContain("ASSET-1");
  });

  it("label layouts fit their paper and warn when bars get too thin", () => {
    for (const l of LABEL_LAYOUTS.filter((x) => x.kind === "sheet")) {
      expect(l.marginLeft * 2 + l.cols * l.labelW + (l.cols - 1) * l.gapX, l.id).toBeLessThanOrEqual(210.01);
      expect(l.marginTop + l.rows * l.labelH + (l.rows - 1) * l.gapY, l.id).toBeLessThanOrEqual(297.01);
    }
    const big = LABEL_LAYOUTS.find((l) => l.id === "a4-21")!;
    const tiny = LABEL_LAYOUTS.find((l) => l.id === "a4-65")!;
    expect(labelFit(big, "ean13", "4006381333931").ok).toBe(true);
    expect(labelFit(tiny, "code128", "A-VERY-LONG-PACKING-SHEET-REFERENCE-2026").ok).toBe(false);
  });
});

describe("custom label sizes", () => {
  it("builds roll layouts (including several labels across) and checks sheets fit the paper", async () => {
    const { customLayoutInput, resolveCustomLayout, labelPadding } = await import("./barcode.js");
    const make = (o: object) => resolveCustomLayout(customLayoutInput.parse(o));
    const roll = make({ kind: "roll", labelW: 32, labelH: 25, cols: 3, gapX: 2, marginLeft: 1.5 });
    expect(roll).toMatchObject({ layout: { kind: "roll", pageW: 103, pageH: 25, cols: 3, rows: 1, name: "Roll 32 × 25 mm, 3 across", custom: true } });
    const sheet = make({ kind: "sheet", pageW: 210, pageH: 297, labelW: 48.5, labelH: 25.4, cols: 4, rows: 10, marginTop: 21.5, marginLeft: 8, gapX: 0, name: "Shop sheet" });
    expect(sheet).toMatchObject({ layout: { name: "Shop sheet", pageW: 210, cols: 4, rows: 10 } });
    expect(make({ kind: "sheet", labelW: 70, labelH: 40, cols: 3, rows: 8 })).toEqual({ error: expect.stringContaining("320 mm down but the page is 297 mm") });
    expect(make({ kind: "sheet", labelW: 80, labelH: 30, cols: 3, rows: 2 })).toEqual({ error: expect.stringContaining("240 mm across") });
    expect(make({ kind: "roll", labelW: 20, labelH: 10, padding: 6 })).toEqual({ error: expect.stringContaining("padding") });
    expect(() => customLayoutInput.parse({ kind: "roll", labelW: 2, labelH: 10 })).toThrow();
    expect(labelPadding({ labelW: 30 })).toBeCloseTo(1.8);
    expect(labelPadding({ labelW: 30, padding: 0.5 })).toBe(0.5);
  });
});
