import { z } from "zod";

/**
 * Linear (1D) barcodes for papers, packing sheets, shelves, cartons and retail products.
 *
 * Everything here is pure TypeScript so the web app, the mobile app and the API draw exactly the same bars: the
 * encoders turn a value into bar/space widths, `barcodeLayout` turns those into rectangles and text in module units,
 * and the SVG, PNG (API) and PDF (API) renderers only paint that layout.
 */

export const SYMBOLOGIES = ["code128", "ean13", "upca", "code39", "itf14"] as const;
export type Symbology = (typeof SYMBOLOGIES)[number];

export interface SymbologyInfo {
  id: Symbology;
  name: string;
  /** What it is for, in plain words. */
  use: string;
  /** What the value may contain. */
  accepts: string;
  example: string;
  /** Digits-only symbologies with a GS1 check digit. */
  gtin: boolean;
}

export const SYMBOLOGY_INFO: Record<Symbology, SymbologyInfo> = {
  code128: { id: "code128", name: "Code 128", use: "Internal papers, packing sheets, delivery notes, stock and shelf labels", accepts: "Letters, digits and symbols (up to 60 characters)", example: "PKG-000123", gtin: false },
  ean13: { id: "ean13", name: "EAN-13", use: "Retail products sold in supermarkets (needs a GS1 number)", accepts: "12 digits, or 13 with the check digit", example: "6161234567890", gtin: true },
  upca: { id: "upca", name: "UPC-A", use: "Retail products for the US and Canada (needs a GS1 number)", accepts: "11 digits, or 12 with the check digit", example: "036000291452", gtin: true },
  code39: { id: "code39", name: "Code 39", use: "Older scanners, asset tags, ID cards and industrial labels", accepts: "A–Z, 0–9, space and - . $ / + % (up to 40 characters)", example: "ASSET-0042", gtin: false },
  itf14: { id: "itf14", name: "ITF-14", use: "Outer cartons and cases of retail products (needs a GS1 number)", accepts: "13 digits, or 14 with the check digit", example: "16161234567897", gtin: true },
};

/** Kenya's GS1 prefix. EAN-13 numbers that start with 616 were issued through GS1 Kenya. */
export const GS1_KENYA_PREFIX = "616";

// ---------------------------------------------------------------------------------------------------------------
// Validation

/** The GS1 mod-10 check digit for the given digits (EAN-13, UPC-A, ITF-14, GTIN). */
export function gs1CheckDigit(digits: string): number {
  if (!/^\d+$/.test(digits)) throw new Error("Digits only");
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const d = digits.charCodeAt(digits.length - 1 - i) - 48;
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
}

export type BarcodeCheck = { ok: true; value: string; addedCheckDigit: boolean; warning?: string } | { ok: false; error: string };

const GTIN_LENGTH: Partial<Record<Symbology, number>> = { ean13: 13, upca: 12, itf14: 14 };
export const CODE128_MAX = 60;
export const CODE39_MAX = 40;
const CODE39_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";

/**
 * Check a value for a symbology and return the value that will be printed. For EAN-13, UPC-A and ITF-14 the check
 * digit is added when it is missing and verified when it is given. Code 39 is upper-cased.
 */
export function checkBarcode(symbology: Symbology, raw: string): BarcodeCheck {
  const info = SYMBOLOGY_INFO[symbology];
  if (!info) return { ok: false, error: "Unknown barcode type" };
  let v = String(raw ?? "");
  const full = GTIN_LENGTH[symbology];
  if (full) {
    v = v.replace(/[\s-]/g, "");
    if (!v) return { ok: false, error: "Enter the number" };
    if (!/^\d+$/.test(v)) return { ok: false, error: `${info.name} numbers contain digits only` };
    if (v.length === full - 1) {
      return { ok: true, value: v + gs1CheckDigit(v), addedCheckDigit: true, warning: retailWarning(symbology, v) };
    }
    if (v.length !== full) return { ok: false, error: `${info.name} needs ${full - 1} digits, or ${full} with the check digit (you entered ${v.length})` };
    const want = gs1CheckDigit(v.slice(0, -1));
    if (Number(v[v.length - 1]) !== want) return { ok: false, error: `Wrong check digit: the last digit should be ${want}. Check the number for typing mistakes.` };
    return { ok: true, value: v, addedCheckDigit: false, warning: retailWarning(symbology, v) };
  }
  if (symbology === "code39") {
    v = v.trim().toUpperCase();
    if (!v) return { ok: false, error: "Enter the value" };
    if (v.length > CODE39_MAX) return { ok: false, error: `Code 39 holds up to ${CODE39_MAX} characters. Use Code 128 for longer values.` };
    const bad = [...v].find((c) => !CODE39_CHARS.includes(c));
    if (bad) return { ok: false, error: `Code 39 can't hold "${bad}". Use A–Z, 0–9, space and - . $ / + %, or choose Code 128.` };
    return { ok: true, value: v, addedCheckDigit: false };
  }
  // Code 128: printable ASCII.
  v = v.trim();
  if (!v) return { ok: false, error: "Enter the value" };
  if (v.length > CODE128_MAX) return { ok: false, error: `Code 128 labels hold up to ${CODE128_MAX} characters so they stay scannable` };
  const bad = [...v].find((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) > 126);
  if (bad) return { ok: false, error: `"${bad}" can't go in a barcode. Use letters, digits and common symbols.` };
  return { ok: true, value: v, addedCheckDigit: false };
}

function retailWarning(symbology: Symbology, v: string): string | undefined {
  if (symbology === "ean13" && v.startsWith("2")) return "Numbers starting with 2 are for in-store use only (weighed goods, coupons). They won't work in other shops.";
  if (symbology === "ean13" && (v.startsWith("977") || v.startsWith("978") || v.startsWith("979"))) return "This is a magazine or book number (ISSN/ISBN).";
  return undefined;
}

/** Guess the best symbology for a value from a spreadsheet when no type is given. */
export function guessSymbology(raw: string): Symbology {
  const v = String(raw ?? "").replace(/[\s-]/g, "");
  if (/^\d{13}$/.test(v)) return "ean13";
  if (/^\d{14}$/.test(v)) return "itf14";
  // 12 digits: a complete UPC-A, or an EAN-13 typed without its check digit (always for Kenyan 616 numbers).
  if (/^\d{12}$/.test(v)) return !v.startsWith(GS1_KENYA_PREFIX) && checkBarcode("upca", v).ok ? "upca" : "ean13";
  return "code128";
}

/**
 * The values a scanned code could be stored under. Phones report UPC-A as a 13-digit EAN with a leading 0 on some
 * devices and as 12 digits on others, so both forms are tried.
 */
export function scanCandidates(raw: string): string[] {
  const v = String(raw ?? "").trim();
  const out = new Set<string>([v]);
  if (/^0\d{12}$/.test(v)) out.add(v.slice(1));
  if (/^\d{12}$/.test(v)) out.add("0" + v);
  if (/^[a-z0-9 .$/+%-]+$/.test(v)) out.add(v.toUpperCase());
  return [...out].filter(Boolean);
}

export const barcodeValueInput = z.object({
  symbology: z.enum(SYMBOLOGIES),
  value: z.string().max(200),
});

/** Create one barcode. `name` and `extra` are printed on labels (e.g. product name and price). */
export const barcodeInput = barcodeValueInput.extend({
  name: z.string().trim().max(100).optional().default(""),
  extra: z.string().trim().max(60).optional().default(""),
  /** Link to a tracked stock item or asset so scanning the barcode in the app can update it. */
  itemId: z.uuid().nullable().optional(),
  batch: z.string().trim().max(60).optional().default(""),
});
export type BarcodeInput = z.input<typeof barcodeInput>;

/** Generate numbered barcodes: prefix + a running number (with GS1 check digits for retail types). */
export const barcodeSequenceInput = z.object({
  symbology: z.enum(SYMBOLOGIES),
  prefix: z.string().max(40).optional().default(""),
  start: z.number().int().min(0).max(999_999_999_999),
  count: z.number().int().min(1).max(20_000),
  /** Zero-pad the running number to this many digits (0 = no padding). For EAN/UPC/ITF it is worked out automatically. */
  digits: z.number().int().min(0).max(13).optional().default(0),
  name: z.string().trim().max(100).optional().default(""),
  extra: z.string().trim().max(60).optional().default(""),
  batch: z.string().trim().max(60).optional().default(""),
});
export type BarcodeSequenceInput = z.input<typeof barcodeSequenceInput>;

/** The values a sequence will produce (validated); throws a readable error for impossible sequences. */
export function sequenceValues(s: z.output<typeof barcodeSequenceInput>): string[] {
  const full = GTIN_LENGTH[s.symbology];
  const prefix = full ? s.prefix.replace(/[\s-]/g, "") : s.prefix;
  if (full && !/^\d*$/.test(prefix)) throw new Error(`${SYMBOLOGY_INFO[s.symbology].name} prefixes contain digits only`);
  const width = full ? full - 1 - prefix.length : s.digits;
  if (full && width < 1) throw new Error(`The prefix is too long: ${SYMBOLOGY_INFO[s.symbology].name} has ${full - 1} digits before the check digit`);
  const last = s.start + s.count - 1;
  if (full && String(last).length > width) throw new Error(`The numbers run past ${"9".repeat(width)}. With this prefix there is room for ${width} more digit${width === 1 ? "" : "s"}.`);
  const out: string[] = [];
  for (let n = s.start; n <= last; n++) {
    const raw = prefix + (width ? String(n).padStart(width, "0") : String(n));
    const c = checkBarcode(s.symbology, raw);
    if (!c.ok) throw new Error(`${raw}: ${c.error}`);
    out.push(c.value);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Encoders: each returns element widths in modules, alternating bar, space, bar, ... starting with a bar.

const C128 = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];
const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";

/** Code 128 symbol values (start, data, checksum, stop), switching to code set C for runs of digits. */
export function code128Values(text: string): number[] {
  const digitRun = (k: number) => { let n = 0; while (isDigit(text[k + n])) n++; return n; };
  const codes: number[] = [];
  const run0 = digitRun(0);
  let set: "B" | "C";
  if ((run0 === text.length && run0 >= 2 && run0 % 2 === 0) || run0 >= 4) { set = "C"; codes.push(105); } else { set = "B"; codes.push(104); }
  let i = 0;
  while (i < text.length) {
    if (set === "C") {
      if (digitRun(i) >= 2) { codes.push(Number(text.slice(i, i + 2))); i += 2; continue; }
      codes.push(100); set = "B"; continue;
    }
    const r = digitRun(i);
    if (r >= 4 && (i + r === text.length || r >= 6)) {
      if (r % 2 === 1) { codes.push(text.charCodeAt(i) - 32); i++; }
      codes.push(99); set = "C"; continue;
    }
    codes.push(text.charCodeAt(i) - 32);
    i++;
  }
  let sum = codes[0]!;
  for (let k = 1; k < codes.length; k++) sum += codes[k]! * k;
  codes.push(sum % 103, 106);
  return codes;
}

function encodeCode128(text: string): number[] {
  return code128Values(text).flatMap((c) => [...C128[c]!].map(Number));
}

const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const EAN_G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
const EAN_R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
const EAN_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

/** EAN-13 as a 95-module bit string (UPC-A is EAN-13 with a leading 0). */
export function ean13Bits(code13: string): string {
  const d = [...code13].map(Number);
  const parity = EAN_PARITY[d[0]!]!;
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === "L" ? EAN_L : EAN_G)[d[i]!];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += EAN_R[d[i]!];
  return bits + "101";
}

function bitsToWidths(bits: string): number[] {
  const out: number[] = [];
  let cur = bits[0]!;
  let n = 0;
  for (const b of bits) {
    if (b === cur) n++;
    else { out.push(n); cur = b; n = 1; }
  }
  out.push(n);
  return out;
}

// Code 39: 9 elements per character (bar, space, ... bar), 1 = wide.
const C39: Record<string, string> = {
  "0": "000110100", "1": "100100001", "2": "001100001", "3": "101100000", "4": "000110001", "5": "100110000", "6": "001110000", "7": "000100101",
  "8": "100100100", "9": "001100100", A: "100001001", B: "001001001", C: "101001000", D: "000011001", E: "100011000", F: "001011000",
  G: "000001101", H: "100001100", I: "001001100", J: "000011100", K: "100000011", L: "001000011", M: "101000010", N: "000010011",
  O: "100010010", P: "001010010", Q: "000000111", R: "100000110", S: "001000110", T: "000010110", U: "110000001", V: "011000001",
  W: "111000000", X: "010010001", Y: "110010000", Z: "011010000", "-": "010000101", ".": "110000100", " ": "011000100", "$": "010101000",
  "/": "010100010", "+": "010001010", "%": "000101010", "*": "010010100",
};
const WIDE = 3;

function encodeCode39(text: string): number[] {
  const out: number[] = [];
  const chars = `*${text}*`;
  [...chars].forEach((ch, i) => {
    for (const b of C39[ch]!) out.push(b === "1" ? WIDE : 1);
    if (i < chars.length - 1) out.push(1); // narrow gap between characters
  });
  return out;
}

const ITF = ["00110", "10001", "01001", "11000", "00101", "10100", "01100", "00011", "10010", "01010"];

function encodeItf(digits: string): number[] {
  const out = [1, 1, 1, 1];
  for (let i = 0; i < digits.length; i += 2) {
    const a = ITF[Number(digits[i])]!, b = ITF[Number(digits[i + 1])]!;
    for (let k = 0; k < 5; k++) out.push(a[k] === "1" ? WIDE : 1, b[k] === "1" ? WIDE : 1);
  }
  out.push(WIDE, 1, 1);
  return out;
}

/** Bar/space widths for a value that already passed `checkBarcode`. */
export function encodeBarcode(symbology: Symbology, value: string): number[] {
  switch (symbology) {
    case "code128": return encodeCode128(value);
    case "ean13": return bitsToWidths(ean13Bits(value));
    case "upca": return bitsToWidths(ean13Bits("0" + value));
    case "code39": return encodeCode39(value);
    case "itf14": return encodeItf(value);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Layout: rectangles and text in module units.

export interface BarcodeRect { x: number; y: number; w: number; h: number }
export interface BarcodeText { x: number; y: number; text: string; size: number; anchor: "start" | "middle" | "end" }
export interface BarcodeLayout { width: number; height: number; rects: BarcodeRect[]; texts: BarcodeText[]; symbology: Symbology; value: string }

export interface BarcodeLayoutOptions {
  /** Bar height in modules (default depends on the type). */
  barHeight?: number;
  /** Print the human-readable value under the bars (default true). */
  showText?: boolean;
  /** Font size of the value, in modules. */
  fontSize?: number;
  /**
   * ITF-14 bearer bars: thick bars above and below that stop a scanner misreading a partly scanned carton code.
   * GS1 only asks for the full frame on plate-printed corrugated board; laser, inkjet and thermal labels use top and bottom bars.
   */
  bearer?: boolean;
}

const QUIET: Record<Symbology, [number, number]> = { code128: [10, 10], ean13: [11, 7], upca: [9, 9], code39: [10, 10], itf14: [12, 12] };
export const DEFAULT_BAR_HEIGHT: Record<Symbology, number> = { code128: 50, ean13: 69, upca: 69, code39: 50, itf14: 40 };

/** Lay out a barcode. Throws if the value is invalid for the symbology. */
export function barcodeLayout(symbology: Symbology, raw: string, opts: BarcodeLayoutOptions = {}): BarcodeLayout {
  const c = checkBarcode(symbology, raw);
  if (!c.ok) throw new Error(c.error);
  const value = c.value;
  const widths = encodeBarcode(symbology, value);
  const showText = opts.showText ?? true;
  const barH = Math.max(5, opts.barHeight ?? DEFAULT_BAR_HEIGHT[symbology]);
  const retail = symbology === "ean13" || symbology === "upca";
  const fontSize = opts.fontSize ?? (retail ? 10 : 9);
  const bearer = symbology === "itf14" && (opts.bearer ?? true) ? 5 : 0;
  const [ql, qr] = QUIET[symbology];
  const left = ql;
  const top = bearer;
  const rects: BarcodeRect[] = [];
  const texts: BarcodeText[] = [];
  const guardExtra = retail && showText ? fontSize / 2 : 0;

  // Retail guard bars (start, middle, end) run down between the digits.
  const guardModules = new Set<number>();
  if (retail) for (const m of [0, 2, 46, 48, 92, 94]) guardModules.add(m);
  if (symbology === "upca") for (let m = 3; m < 10; m++) guardModules.add(m), guardModules.add(m + 82); // first and last digit bars too

  let x = 0;
  widths.forEach((w, i) => {
    if (i % 2 === 0) {
      const long = retail && guardModules.has(x);
      rects.push({ x: left + x, y: top, w, h: barH + (long ? guardExtra : 0) });
    }
    x += w;
  });
  const codeW = x;
  const width = left + codeW + qr;
  let height = top + barH + bearer;

  if (bearer) rects.push({ x: 0, y: 0, w: width, h: bearer }, { x: 0, y: top + barH, w: width, h: bearer });

  if (showText) {
    const ty = height + fontSize * 0.95;
    if (symbology === "ean13") {
      texts.push({ x: left - 2, y: ty, text: value[0]!, size: fontSize, anchor: "end" });
      for (let i = 0; i < 6; i++) texts.push({ x: left + 3 + i * 7 + 3.5, y: ty, text: value[i + 1]!, size: fontSize, anchor: "middle" });
      for (let i = 0; i < 6; i++) texts.push({ x: left + 50 + i * 7 + 3.5, y: ty, text: value[i + 7]!, size: fontSize, anchor: "middle" });
    } else if (symbology === "upca") {
      texts.push({ x: left - 2, y: ty, text: value[0]!, size: fontSize * 0.75, anchor: "end" });
      for (let i = 0; i < 5; i++) texts.push({ x: left + 10 + i * 7 + 3.5, y: ty, text: value[i + 1]!, size: fontSize, anchor: "middle" });
      for (let i = 0; i < 5; i++) texts.push({ x: left + 50 + i * 7 + 3.5, y: ty, text: value[i + 6]!, size: fontSize, anchor: "middle" });
      texts.push({ x: left + codeW + 2, y: ty, text: value[11]!, size: fontSize * 0.75, anchor: "start" });
    } else {
      const shown = symbology === "itf14" ? `${value[0]} ${value.slice(1, 3)} ${value.slice(3, 8)} ${value.slice(8, 13)} ${value[13]}` : value;
      texts.push({ x: width / 2, y: ty + (bearer ? 1 : 0), text: shown, size: fontSize, anchor: "middle" });
    }
    height = ty + fontSize * 0.3 + (bearer ? 1 : 0);
  }
  return { width, height, rects: mergeRects(rects), texts, symbology, value };
}

function mergeRects(rects: BarcodeRect[]): BarcodeRect[] {
  return rects.filter((r) => r.w > 0 && r.h > 0);
}

// ---------------------------------------------------------------------------------------------------------------
// SVG

export interface BarcodeSvgOptions extends BarcodeLayoutOptions {
  /** Pixels (SVG user units) per module. Default 2. */
  moduleWidth?: number;
  color?: string;
  background?: string;
}

const escXml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const num = (n: number) => String(Math.round(n * 1000) / 1000);
const safeColor = (c: string | undefined, d: string) => (c && /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : d);

export const BARCODE_FONT = "'DejaVu Sans Mono', 'Liberation Mono', Menlo, Consolas, 'Courier New', monospace";

/** A self-contained SVG of the barcode. */
export function renderBarcodeSvg(symbology: Symbology, value: string, opts: BarcodeSvgOptions = {}): { svg: string; width: number; height: number; value: string } {
  const L = barcodeLayout(symbology, value, opts);
  const m = Math.max(0.5, Math.min(20, opts.moduleWidth ?? 2));
  const W = L.width * m, H = L.height * m;
  const fg = safeColor(opts.color, "#000000"), bg = safeColor(opts.background, "#ffffff");
  const bars = L.rects.map((r) => `M${num(r.x * m)} ${num(r.y * m)}h${num(r.w * m)}v${num(r.h * m)}h${num(-r.w * m)}z`).join("");
  const texts = L.texts.map((t) => `<text x="${num(t.x * m)}" y="${num(t.y * m)}" font-size="${num(t.size * m)}" text-anchor="${t.anchor}">${escXml(t.text)}</text>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${num(W)}" height="${num(H)}" viewBox="0 0 ${num(W)} ${num(H)}" shape-rendering="crispEdges">`
    + `<rect width="100%" height="100%" fill="${bg}"/><path fill="${fg}" d="${bars}"/>`
    + (texts ? `<g fill="${fg}" font-family="${escXml(BARCODE_FONT)}">${texts}</g>` : "")
    + `</svg>`;
  return { svg, width: W, height: H, value: L.value };
}

// ---------------------------------------------------------------------------------------------------------------
// Label sheets

export interface LabelLayout {
  id: string;
  name: string;
  kind: "sheet" | "roll";
  /** Page size in mm. */
  pageW: number;
  pageH: number;
  cols: number;
  rows: number;
  /** Label size in mm. */
  labelW: number;
  labelH: number;
  marginTop: number;
  marginLeft: number;
  gapX: number;
  gapY: number;
  /** Matching products people can buy, to help pick the right one. */
  hint: string;
  /** Blank space inside each label, in mm (default: worked out from the label size). */
  padding?: number;
  /** Saved by the workspace (not one of the built-in sizes). */
  custom?: boolean;
}

const sheet = (id: string, name: string, cols: number, rows: number, labelW: number, labelH: number, marginTop: number, marginLeft: number, gapX: number, hint: string): LabelLayout =>
  ({ id, name, kind: "sheet", pageW: 210, pageH: 297, cols, rows, labelW, labelH, marginTop, marginLeft, gapX, gapY: 0, hint });
const roll = (w: number, h: number, hint: string): LabelLayout =>
  ({ id: `roll-${w}x${h}`, name: `Roll label ${w} × ${h} mm`, kind: "roll", pageW: w, pageH: h, cols: 1, rows: 1, labelW: w, labelH: h, marginTop: 0, marginLeft: 0, gapX: 0, gapY: 0, hint });

export const LABEL_LAYOUTS: LabelLayout[] = [
  sheet("a4-21", "A4 sheet, 21 labels (63.5 × 38.1 mm)", 3, 7, 63.5, 38.1, 15.15, 7.21, 2.54, "Avery L7160, J8160 and equivalents"),
  sheet("a4-24", "A4 sheet, 24 labels (70 × 37 mm)", 3, 8, 70, 37, 0.5, 0, 0, "Avery 3474 and equivalents"),
  sheet("a4-40", "A4 sheet, 40 labels (52.5 × 29.7 mm)", 4, 10, 52.5, 29.7, 0, 0, 0, "Avery 3651 and equivalents"),
  sheet("a4-65", "A4 sheet, 65 labels (38.1 × 21.2 mm)", 5, 13, 38.1, 21.2, 10.7, 4.75, 2.5, "Avery L7651, J8651 and equivalents"),
  sheet("a4-8", "A4 sheet, 8 labels (99.1 × 67.7 mm)", 2, 4, 99.1, 67.7, 13.1, 4.65, 2.5, "Avery L7165 — cartons and packing sheets"),
  sheet("a4-list", "A4 plain paper, 30 barcodes (list)", 3, 10, 63.3, 27.7, 10, 10, 0, "Plain paper: cut out or paste into papers"),
  roll(50, 25, "Thermal printers (Zebra, Xprinter, TSC): shelf and item labels"),
  roll(40, 30, "Thermal printers: small product labels"),
  roll(58, 40, "Thermal printers: product and price labels"),
  roll(100, 50, "Thermal printers: carton and crate labels"),
  roll(100, 150, "Thermal printers: shipping and packing labels (4 × 6 in)"),
];

/** Paper sizes for custom sheets, in mm. */
export const PAGE_SIZES = [
  { id: "a4", name: "A4 (210 × 297 mm)", w: 210, h: 297 },
  { id: "letter", name: "US Letter (216 × 279 mm)", w: 215.9, h: 279.4 },
  { id: "a5", name: "A5 (148 × 210 mm)", w: 148, h: 210 },
  { id: "a3", name: "A3 (297 × 420 mm)", w: 297, h: 420 },
] as const;

const mm = (min: number, max: number) => z.number().min(min).max(max);

/**
 * A label size of the workspace's own: any sheet of labels, or any roll for a thermal barcode printer (including
 * rolls with 2 or 3 labels across). All sizes in mm.
 */
export const customLayoutInput = z.object({
  name: z.string().trim().max(60).optional().default(""),
  kind: z.enum(["sheet", "roll"]),
  labelW: mm(10, 300),
  labelH: mm(5, 300),
  /** Labels across (sheets and multi-label rolls). */
  cols: z.number().int().min(1).max(12).optional().default(1),
  /** Labels down a sheet (rolls print one row per page). */
  rows: z.number().int().min(1).max(40).optional().default(1),
  /** Sheet paper size; ignored for rolls, where the page is the row of labels. */
  pageW: mm(30, 500).optional(),
  pageH: mm(30, 1000).optional(),
  /** Sheet: space above the first row. Roll: not used. */
  marginTop: mm(0, 100).optional().default(0),
  /** Space left of the first label (sheets) or the liner edge (rolls). */
  marginLeft: mm(0, 100).optional().default(0),
  gapX: mm(0, 50).optional().default(0),
  gapY: mm(0, 50).optional().default(0),
  padding: mm(0, 20).optional(),
});
export type CustomLayoutInput = z.input<typeof customLayoutInput>;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Turn a custom size into a layout, or explain why it can't print. */
export function resolveCustomLayout(c: z.output<typeof customLayoutInput>, id = "custom"): { layout: LabelLayout } | { error: string } {
  const across = c.cols;
  const rowW = c.marginLeft * 2 + across * c.labelW + (across - 1) * c.gapX;
  let pageW: number, pageH: number, rows: number, marginTop: number;
  if (c.kind === "roll") {
    pageW = rowW;
    pageH = c.labelH;
    rows = 1;
    marginTop = 0;
    if (pageW > 500) return { error: `That roll is ${r2(pageW)} mm wide. Rolls up to 500 mm are supported.` };
  } else {
    pageW = c.pageW ?? 210;
    pageH = c.pageH ?? 297;
    rows = c.rows;
    marginTop = c.marginTop;
    const usedW = c.marginLeft + across * c.labelW + (across - 1) * c.gapX;
    const usedH = marginTop + rows * c.labelH + (rows - 1) * c.gapY;
    if (usedW > pageW + 0.5) return { error: `The labels need ${r2(usedW)} mm across but the page is ${r2(pageW)} mm wide. Reduce the labels across, the label width, the gaps or the left margin.` };
    if (usedH > pageH + 0.5) return { error: `The labels need ${r2(usedH)} mm down but the page is ${r2(pageH)} mm tall. Reduce the rows, the label height, the gaps or the top margin.` };
  }
  const pad = c.padding;
  if (pad !== undefined && (pad * 2 >= c.labelW || pad * 2 >= c.labelH)) return { error: "The padding leaves no room for the barcode. Make it smaller." };
  const size = `${r2(c.labelW)} × ${r2(c.labelH)} mm`;
  const name = c.name || (c.kind === "roll" ? `Roll ${size}${across > 1 ? `, ${across} across` : ""}` : `Sheet of ${across * rows} labels (${size})`);
  return {
    layout: {
      id, name, kind: c.kind, pageW: r2(pageW), pageH: r2(pageH), cols: across, rows, labelW: c.labelW, labelH: c.labelH,
      marginTop, marginLeft: c.marginLeft, gapX: c.gapX, gapY: c.kind === "roll" ? 0 : c.gapY, hint: c.kind === "roll" ? "Your own roll size" : "Your own sheet size",
      padding: pad, custom: true,
    },
  };
}

/** Saved custom sizes, as the API returns them. */
export interface SavedLabelLayout extends LabelLayout { input: z.output<typeof customLayoutInput>; createdAt: string }

export const labelPrintInput = z.object({
  ids: z.array(z.uuid()).min(1).max(5000),
  /** A built-in size id, the id of a size saved in the workspace, or "custom" together with `custom`. */
  layout: z.string().min(1, "Choose a label size").max(60),
  custom: customLayoutInput.optional(),
  copies: z.number().int().min(1).max(500).optional().default(1),
  /** Skip this many labels on the first sheet (to reuse a part-used sheet). */
  skip: z.number().int().min(0).max(479).optional().default(0),
  showName: z.boolean().optional().default(true),
  showExtra: z.boolean().optional().default(true),
  showText: z.boolean().optional().default(true),
  /** Draw light cut lines around each label (useful on plain paper). */
  outline: z.boolean().optional().default(false),
});
export type LabelPrintInput = z.input<typeof labelPrintInput>;

/** Blank space inside a label (mm): the layout's own, or 6% of the width up to 2.5 mm. */
export const labelPadding = (l: Pick<LabelLayout, "labelW" | "padding">) => l.padding ?? Math.min(2.5, l.labelW * 0.06);

/** How big the bars come out on a label: module width in mm, and whether common scanners will read it. */
export function labelFit(layout: LabelLayout, symbology: Symbology, value: string, opts: { showName?: boolean; showExtra?: boolean; showText?: boolean } = {}) {
  const pad = labelPadding(layout);
  const L = barcodeLayout(symbology, value, { showText: opts.showText ?? true });
  const availW = layout.labelW - pad * 2;
  const moduleMm = availW / L.width;
  // Retail barcodes: GS1 allows 80% to 200% of 0.33 mm.
  const retail = symbology === "ean13" || symbology === "upca";
  const min = retail ? 0.264 : symbology === "itf14" ? 0.495 : 0.19;
  const max = retail ? 0.66 : symbology === "itf14" ? 1.016 : 1;
  const used = Math.min(moduleMm, max);
  return { moduleMm: Math.round(used * 1000) / 1000, ok: moduleMm >= min, minMm: min, tooSmallMessage: moduleMm >= min ? null : `The bars would be ${moduleMm.toFixed(2)} mm wide, below the ${min} mm most scanners need. Choose bigger labels${symbology === "code128" ? " or a shorter value" : ""}.` };
}

// ---------------------------------------------------------------------------------------------------------------
// API shapes

export interface Barcode {
  id: string;
  symbology: Symbology;
  value: string;
  name: string | null;
  extra: string | null;
  batch: string | null;
  itemId: string | null;
  item: { id: string; name: string; qrId: string; qrName: string; kind: "stock" | "asset"; quantity: number; unit: string; sku: string | null; tag: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface BarcodeSummary { total: number; linked: number; bySymbology: Partial<Record<Symbology, number>>; limit: number; bulkRows: number }

export interface BarcodeImportResult {
  dryRun: boolean;
  total: number;
  created: number;
  duplicates: number;
  errors: { row: number; value: string; error: string }[];
  preview: { row: number; symbology: Symbology; value: string; name: string; extra: string; item: string | null; addedCheckDigit: boolean }[];
}

/** What a scan found: barcodes saved in the workspace and stock items they (or the SKU) point to. */
export interface BarcodeLookup {
  code: string;
  barcode: Barcode | null;
  item: (NonNullable<Barcode["item"]> & { low: boolean; reorderLevel: number; location: string | null; status: string | null; assignedTo: string | null }) | null;
  /** How the item was found. */
  matchedBy: "barcode" | "sku" | "tag" | null;
}

/** Items that can be linked to barcodes, across every stock register in the workspace. */
export interface LinkableItem { id: string; name: string; sku: string | null; tag: string; kind: "stock" | "asset"; qrId: string; qrName: string; barcodes: number }
