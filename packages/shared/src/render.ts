import QRCode from "qrcode";
import { normalizeStyle, type QrStyle, type QrStyleInput } from "./style.js";

export interface QrMatrix {
  size: number;
  /** Row-major; true = dark module. */
  isDark(x: number, y: number): boolean;
  version: number;
  errorCorrection: "L" | "M" | "Q" | "H";
}

export class QrCapacityError extends Error {
  constructor(message = "The content is too long to fit in a QR code. Shorten it or use a dynamic QR code.") {
    super(message);
    this.name = "QrCapacityError";
  }
}

export function effectiveErrorCorrection(style: Pick<QrStyle, "errorCorrection" | "logo">): "L" | "M" | "Q" | "H" {
  if (style.logo && (style.errorCorrection === "L" || style.errorCorrection === "M")) return "H";
  return style.errorCorrection;
}

export function createMatrix(text: string, errorCorrection: "L" | "M" | "Q" | "H" = "M"): QrMatrix {
  if (!text) throw new QrCapacityError("Content is empty.");
  let qr: any;
  try {
    qr = (QRCode as any).create(text, { errorCorrectionLevel: errorCorrection });
  } catch (e: any) {
    if (/too big|amount of data/i.test(String(e?.message))) throw new QrCapacityError();
    throw e;
  }
  const size: number = qr.modules.size;
  const data: Uint8Array = qr.modules.data;
  return {
    size,
    version: qr.version,
    errorCorrection,
    isDark: (x, y) => x >= 0 && y >= 0 && x < size && y < size && data[y * size + x] === 1,
  };
}

const f = (n: number) => (Math.round(n * 1000) / 1000).toString();

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
}

function roundedRectPath(x: number, y: number, w: number, h: number, tl: number, tr: number, br: number, bl: number): string {
  let p = `M${f(x + tl)} ${f(y)}H${f(x + w - tr)}`;
  if (tr) p += `A${f(tr)} ${f(tr)} 0 0 1 ${f(x + w)} ${f(y + tr)}`;
  p += `V${f(y + h - br)}`;
  if (br) p += `A${f(br)} ${f(br)} 0 0 1 ${f(x + w - br)} ${f(y + h)}`;
  p += `H${f(x + bl)}`;
  if (bl) p += `A${f(bl)} ${f(bl)} 0 0 1 ${f(x)} ${f(y + h - bl)}`;
  p += `V${f(y + tl)}`;
  if (tl) p += `A${f(tl)} ${f(tl)} 0 0 1 ${f(x + tl)} ${f(y)}`;
  return p + "Z";
}

function circlePath(cx: number, cy: number, r: number): string {
  return `M${f(cx - r)} ${f(cy)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
}

/** Alignment pattern centres for a QR version (ISO/IEC 18004 table E.1). */
function alignmentCenters(version: number): [number, number][] {
  if (version < 2) return [];
  const size = version * 4 + 17;
  const count = Math.floor(version / 7) + 2;
  const step = size === 145 ? 26 : Math.ceil((size - 13) / (2 * count - 2)) * 2;
  const coords = [size - 7];
  for (let i = 1; i < count - 1; i++) coords[i] = coords[i - 1]! - step;
  coords.push(6);
  coords.reverse();
  const out: [number, number][] = [];
  for (const r of coords)
    for (const c of coords) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      out.push([c, r]);
    }
  return out;
}

function inFinder(x: number, y: number, n: number): boolean {
  return (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
}

function eyeFramePath(x: number, y: number, style: QrStyle["eyeFrameStyle"]): string {
  switch (style) {
    case "circle":
      return circlePath(x + 3.5, y + 3.5, 3.5) + circlePath(x + 3.5, y + 3.5, 2.5);
    case "rounded":
      return roundedRectPath(x, y, 7, 7, 2, 2, 2, 2) + roundedRectPath(x + 1, y + 1, 5, 5, 1.4, 1.4, 1.4, 1.4);
    default:
      return roundedRectPath(x, y, 7, 7, 0, 0, 0, 0) + roundedRectPath(x + 1, y + 1, 5, 5, 0, 0, 0, 0);
  }
}

function eyeBallPath(x: number, y: number, style: QrStyle["eyeBallStyle"], frame: QrStyle["eyeFrameStyle"]): string {
  // Decoders check the 1:1:3:1:1 finder ratios along diagonals too, so the inner ball's shape must stay close to the
  // frame's shape. The chosen ball style sets the corner radius, kept within a range that matches the frame.
  const wanted = style === "circle" ? 1.5 : style === "rounded" ? 1 : 0;
  const r = frame === "square" ? Math.min(wanted, 0.5) : frame === "rounded" ? Math.min(Math.max(wanted, 0.6), 1.2) : Math.max(wanted, 1);
  if (r >= 1.5) return circlePath(x + 3.5, y + 3.5, 1.5);
  return roundedRectPath(x + 2, y + 2, 3, 3, r, r, r, r);
}

export interface RenderOptions {
  /** Output width in px (height grows when a frame adds a caption). */
  size?: number;
}

export interface RenderResult {
  svg: string;
  width: number;
  height: number;
  version: number;
  errorCorrection: "L" | "M" | "Q" | "H";
}

/**
 * Render content to a standalone SVG document using the platform style model.
 * This single renderer is used by the API (PNG/PDF/bulk exports), the web studio preview and the mobile app,
 * so every surface produces the identical code.
 */
export function renderQrSvg(content: string, styleInput: QrStyleInput | QrStyle | undefined, opts: RenderOptions = {}): RenderResult {
  const style = normalizeStyle(styleInput);
  const ecl = effectiveErrorCorrection(style);
  const m = createMatrix(content, ecl);
  const n = m.size;
  const margin = style.margin;
  const W = n + margin * 2; // QR area in module units
  const o = margin; // offset of module grid

  // Logo excavation area (module units, relative to the grid)
  let logoBox: { x: number; y: number; s: number } | null = null;
  if (style.logo) {
    const s = Math.max(3, Math.round(n * style.logo.sizeRatio));
    const start = (n - s) / 2;
    logoBox = { x: start, y: start, s };
  }
  const excavated = (x: number, y: number) =>
    !!logoBox && style.logo!.excavate && x + 1 > logoBox.x - 0.5 && x < logoBox.x + logoBox.s + 0.5 && y + 1 > logoBox.y - 0.5 && y < logoBox.y + logoBox.s + 0.5;

  const dark = (x: number, y: number) => m.isDark(x, y) && !inFinder(x, y, n) && !excavated(x, y);
  // Alignment patterns are drawn as solid squares whatever the dot style: decoders locate them by run-length ratios,
  // which round dots break at high resolutions.
  const aligned = new Set<number>();
  for (const [cx, cy] of alignmentCenters(m.version))
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) aligned.add((cy + dy) * n + (cx + dx));
  // Timing patterns (row 6 and column 6) likewise.
  for (let i = 8; i < n - 8; i++) { aligned.add(6 * n + i); aligned.add(i * n + 6); }
  let alignPath = "";

  // Data modules
  let dataPath = "";
  if (style.dotStyle === "square") {
    for (let y = 0; y < n; y++) {
      let x = 0;
      while (x < n) {
        if (dark(x, y)) {
          let run = 1;
          while (x + run < n && dark(x + run, y)) run++;
          dataPath += `M${o + x} ${o + y}h${run}v1h${-run}Z`;
          x += run;
        } else x++;
      }
    }
  } else {
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!dark(x, y)) continue;
        const X = o + x;
        const Y = o + y;
        if (aligned.has(y * n + x)) {
          alignPath += `M${X} ${Y}h1v1h-1Z`;
          continue;
        }
        if (style.dotStyle === "dots") {
          dataPath += circlePath(X + 0.5, Y + 0.5, 0.5);
        } else if (style.dotStyle === "extra-rounded") {
          dataPath += roundedRectPath(X + 0.07, Y + 0.07, 0.86, 0.86, 0.3, 0.3, 0.3, 0.3);
        } else {
          const t = dark(x, y - 1), b = dark(x, y + 1), l = dark(x - 1, y), r = dark(x + 1, y);
          const R = 0.5;
          let tl = !t && !l ? R : 0, tr = !t && !r ? R : 0, br = !b && !r ? R : 0, bl = !b && !l ? R : 0;
          if (style.dotStyle === "classy") { tr = 0; bl = 0; }
          dataPath += roundedRectPath(X, Y, 1, 1, tl, tr, br, bl);
        }
      }
    }
  }

  const eyes: [number, number][] = [[0, 0], [n - 7, 0], [0, n - 7]];
  let eyeFrame = "";
  let eyeBall = "";
  for (const [ex, ey] of eyes) {
    eyeFrame += eyeFramePath(o + ex, o + ey, style.eyeFrameStyle);
    eyeBall += eyeBallPath(o + ex, o + ey, style.eyeBallStyle, style.eyeFrameStyle);
  }

  // Frame geometry (module units)
  const frame = style.frame;
  const pad = frame.style === "none" ? 0 : Math.max(1, W * 0.04);
  const caption = frame.style === "none" ? 0 : W * 0.2;
  const bubbleTop = frame.style === "bubble";
  const totalW = W + pad * 2;
  const totalH = W + pad * 2 + caption + (frame.style === "bubble" ? pad : 0);
  const qrX = pad;
  const qrY = bubbleTop ? caption + pad * 2 : pad;

  const size = opts.size ?? 512;
  const scale = size / totalW;
  const width = Math.round(size);
  const height = Math.round(totalH * scale);

  const defs: string[] = [];
  let fill = style.fgColor;
  if (style.gradient.type !== "none") {
    if (style.gradient.type === "linear") {
      const a = ((style.gradient.rotation - 90) * Math.PI) / 180;
      const cx = o + n / 2, cy = o + n / 2, h = n / 2;
      defs.push(
        `<linearGradient id="qrg" gradientUnits="userSpaceOnUse" x1="${f(cx - Math.cos(a) * h)}" y1="${f(cy - Math.sin(a) * h)}" x2="${f(cx + Math.cos(a) * h)}" y2="${f(cy + Math.sin(a) * h)}"><stop offset="0" stop-color="${style.fgColor}"/><stop offset="1" stop-color="${style.gradient.color2}"/></linearGradient>`,
      );
    } else {
      defs.push(
        `<radialGradient id="qrg" gradientUnits="userSpaceOnUse" cx="${f(o + n / 2)}" cy="${f(o + n / 2)}" r="${f((n / 2) * 1.2)}"><stop offset="0" stop-color="${style.fgColor}"/><stop offset="1" stop-color="${style.gradient.color2}"/></radialGradient>`,
      );
    }
    fill = "url(#qrg)";
  }
  const eyeFill = style.eyeColor ?? fill;

  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${f(totalW)} ${f(totalH)}" shape-rendering="${style.dotStyle === "square" ? "crispEdges" : "geometricPrecision"}">`);
  if (defs.length) parts.push(`<defs>${defs.join("")}</defs>`);

  // Frame background
  if (frame.style === "banner" || frame.style === "bubble") {
    parts.push(`<rect x="0" y="0" width="${f(totalW)}" height="${f(totalH)}" rx="${f(pad * 1.5)}" fill="${frame.color}"/>`);
  } else if (frame.style === "box" && !style.transparentBg) {
    parts.push(`<rect x="0" y="0" width="${f(totalW)}" height="${f(totalH)}" fill="${style.bgColor}"/>`);
  }
  if (frame.style === "box") {
    const sw = Math.max(0.6, W * 0.015);
    parts.push(`<rect x="${f(sw / 2)}" y="${f(sw / 2)}" width="${f(totalW - sw)}" height="${f(totalH - sw)}" rx="${f(pad)}" fill="none" stroke="${frame.color}" stroke-width="${f(sw)}"/>`);
  }

  // QR area
  parts.push(`<g transform="translate(${f(qrX)} ${f(qrY)})">`);
  if (!style.transparentBg) parts.push(`<rect x="0" y="0" width="${W}" height="${W}" fill="${style.bgColor}"/>`);
  if (dataPath || alignPath) parts.push(`<path fill="${fill}" d="${dataPath}${alignPath}"/>`);
  parts.push(`<path fill="${eyeFill}" fill-rule="evenodd" d="${eyeFrame}"/>`);
  parts.push(`<path fill="${eyeFill}" d="${eyeBall}"/>`);
  if (style.logo && logoBox) {
    parts.push(
      `<image x="${f(o + logoBox.x)}" y="${f(o + logoBox.y)}" width="${logoBox.s}" height="${logoBox.s}" preserveAspectRatio="xMidYMid meet" href="${style.logo.dataUrl}" xlink:href="${style.logo.dataUrl}"/>`,
    );
  }
  parts.push(`</g>`);

  // Caption
  if (frame.style !== "none" && frame.text) {
    const fontSize = Math.min(caption * 0.55, (totalW * 0.85) / Math.max(4, frame.text.length) * 1.7);
    const textColor = frame.style === "box" ? frame.color : frame.textColor;
    const cy = bubbleTop ? pad + caption / 2 : qrY + W + pad + caption / 2 - pad / 2;
    parts.push(
      `<text x="${f(totalW / 2)}" y="${f(cy)}" fill="${textColor}" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${f(fontSize)}" text-anchor="middle" dominant-baseline="central">${escapeXml(frame.text)}</text>`,
    );
  }
  parts.push(`</svg>`);
  return { svg: parts.join(""), width, height, version: m.version, errorCorrection: ecl };
}
