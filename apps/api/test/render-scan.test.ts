import { describe, it, expect } from "vitest";
import { renderQrSvg } from "@qr/shared";
import { svgToPng } from "../src/services/export.js";
import { decodePng } from "./helpers.js";

/** Every combination the customization studio offers must still produce a scannable code. */
describe("renderer scannability matrix", () => {
  const dotStyles = ["square", "rounded", "extra-rounded", "dots", "classy"] as const;
  const eyes = [["square", "square"], ["rounded", "rounded"], ["circle", "circle"], ["rounded", "circle"]] as const;
  const variants = [
    { name: "plain" },
    { name: "linear gradient", gradient: { type: "linear", color2: "#0f766e", rotation: 45 }, fgColor: "#1e3a8a" },
    { name: "radial gradient + eye colour", gradient: { type: "radial", color2: "#7c3aed", rotation: 0 }, fgColor: "#111827", eyeColor: "#dc2626" },
    { name: "banner frame", frame: { style: "banner", text: "SCAN ME", color: "#111827", textColor: "#ffffff" } },
    { name: "box frame", frame: { style: "box", text: "MENU", color: "#065f46", textColor: "#ffffff" } },
    { name: "bubble frame", frame: { style: "bubble", text: "SCAN", color: "#1d4ed8", textColor: "#ffffff" } },
  ];
  const content = "https://qr.test/r/Ab3dE9x";
  for (const dotStyle of dotStyles) {
    it(`${dotStyle} dots scan with every eye style, colour and frame`, () => {
      for (const [eyeFrameStyle, eyeBallStyle] of eyes) {
        for (const v of variants) {
          for (const size of [400, 1024]) {
            const { svg } = renderQrSvg(content, { ...v, dotStyle, eyeFrameStyle, eyeBallStyle, errorCorrection: "M" } as any, { size });
            expect(decodePng(svgToPng(svg, size)), `${dotStyle}/${eyeFrameStyle}/${eyeBallStyle}/${v.name}/${size}`).toBe(content);
          }
        }
      }
    });
  }

  it("a code with an excavated logo still scans", () => {
    // 8x8 red PNG
    const logo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC";
    for (const sizeRatio of [0.15, 0.22, 0.3]) {
      const { svg } = renderQrSvg(content, { logo: { dataUrl: logo, sizeRatio, excavate: true }, dotStyle: "rounded" }, { size: 800 });
      expect(decodePng(svgToPng(svg, 800)), `logo ${sizeRatio}`).toBe(content);
    }
  });

  it("long content at high error correction scans", () => {
    const long = "https://example.com/?" + "q=" + "a".repeat(600);
    const { svg } = renderQrSvg(long, { errorCorrection: "H", dotStyle: "classy" }, { size: 1600 });
    expect(decodePng(svgToPng(svg, 1600))).toBe(long);
  });
});
