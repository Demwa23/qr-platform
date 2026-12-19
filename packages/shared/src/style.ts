import { z } from "zod";

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a #RRGGBB colour");

/** Only inline raster/svg images are accepted for logos, never remote URLs. */
export const LOGO_DATA_URL = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

export const qrStyleSchema = z.object({
  fgColor: hex.default("#000000"),
  bgColor: hex.default("#ffffff"),
  transparentBg: z.boolean().default(false),
  gradient: z
    .object({
      type: z.enum(["none", "linear", "radial"]).default("none"),
      color2: hex.default("#3b82f6"),
      rotation: z.number().min(0).max(360).default(45),
    })
    .default({ type: "none", color2: "#3b82f6", rotation: 45 }),
  dotStyle: z.enum(["square", "rounded", "extra-rounded", "dots", "classy"]).default("square"),
  eyeFrameStyle: z.enum(["square", "rounded", "circle"]).default("square"),
  eyeBallStyle: z.enum(["square", "rounded", "circle"]).default("square"),
  eyeColor: hex.nullable().default(null),
  margin: z.number().int().min(0).max(10).default(4),
  errorCorrection: z.enum(["L", "M", "Q", "H"]).default("M"),
  logo: z
    .object({
      dataUrl: z.string().max(400_000).regex(LOGO_DATA_URL, "Logo must be an inline PNG, JPEG, WEBP or SVG image"),
      sizeRatio: z.number().min(0.1).max(0.3).default(0.22),
      excavate: z.boolean().default(true),
    })
    .nullable()
    .default(null),
  frame: z
    .object({
      style: z.enum(["none", "banner", "box", "bubble"]).default("none"),
      text: z.string().max(40).default("SCAN ME"),
      color: hex.default("#000000"),
      textColor: hex.default("#ffffff"),
    })
    .default({ style: "none", text: "SCAN ME", color: "#000000", textColor: "#ffffff" }),
});

export type QrStyle = z.infer<typeof qrStyleSchema>;
export type QrStyleInput = z.input<typeof qrStyleSchema>;

export const DEFAULT_STYLE: QrStyle = qrStyleSchema.parse({});

export function normalizeStyle(input: unknown): QrStyle {
  return qrStyleSchema.parse(input ?? {});
}

function luminance(hexColor: string): number {
  const n = parseInt(hexColor.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Warnings that a style may produce a code that scanners struggle with. */
export function styleWarnings(style: QrStyle): string[] {
  const w: string[] = [];
  const bg = style.transparentBg ? "#ffffff" : style.bgColor;
  if (contrastRatio(style.fgColor, bg) < 3) w.push("Low contrast between foreground and background may stop the code from scanning.");
  if (style.gradient.type !== "none" && contrastRatio(style.gradient.color2, bg) < 3)
    w.push("The second gradient colour has low contrast with the background.");
  if (luminance(style.fgColor) > luminance(bg)) w.push("Inverted codes (light on dark) are not supported by every scanner.");
  if (style.margin < 2) w.push("A quiet zone (margin) of at least 2 modules is recommended.");
  if (style.logo && (style.errorCorrection === "L" || style.errorCorrection === "M"))
    w.push("Logos cover data; error correction is raised to Q or H automatically.");
  return w;
}

export const STYLE_PRESETS: { name: string; style: QrStyleInput }[] = [
  { name: "Classic", style: {} },
  { name: "Ocean", style: { fgColor: "#0b3d91", gradient: { type: "linear", color2: "#0ea5e9", rotation: 45 }, dotStyle: "rounded", eyeFrameStyle: "rounded", eyeBallStyle: "rounded" } },
  { name: "Dots", style: { fgColor: "#111827", dotStyle: "dots", eyeFrameStyle: "circle", eyeBallStyle: "circle" } },
  { name: "Forest", style: { fgColor: "#14532d", eyeColor: "#16a34a", dotStyle: "classy", eyeFrameStyle: "rounded" } },
  { name: "Sunset", style: { fgColor: "#9a3412", gradient: { type: "radial", color2: "#db2777", rotation: 0 }, dotStyle: "extra-rounded", frame: { style: "banner", text: "SCAN ME", color: "#9a3412", textColor: "#ffffff" } } },
];
