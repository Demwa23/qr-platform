import { Resvg } from "@resvg/resvg-js";
import PDFDocument from "pdfkit";
import { renderQrSvg, type QrStyle } from "@qr/shared";

export type ExportFormat = "png" | "svg" | "pdf";
export const MIME: Record<ExportFormat, string> = { png: "image/png", svg: "image/svg+xml", pdf: "application/pdf" };

export function svgToPng(svg: string, width: number): Buffer {
  const r = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    font: { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans" },
    imageRendering: 0,
    shapeRendering: 2,
  });
  return Buffer.from(r.render().asPng());
}

export function pdfToBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.end();
  });
}

export async function renderExport(content: string, style: QrStyle, format: ExportFormat, size = 1024, title?: string): Promise<Buffer> {
  const { svg, width, height } = renderQrSvg(content, style, { size });
  if (format === "svg") return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n${svg}`);
  const png = svgToPng(svg, Math.max(size, 256));
  if (format === "png") return png;
  // PDF: a page sized to the code (in points) plus a margin, with an optional caption.
  const pt = 288; // 4 inches wide
  const h = (pt * height) / width;
  const margin = 36;
  const doc = new PDFDocument({ size: [pt + margin * 2, h + margin * 2 + (title ? 24 : 0)], margin: 0, info: { Title: title ?? "QR code", Producer: "QR Platform" } });
  doc.image(png, margin, margin, { width: pt });
  if (title) doc.fontSize(11).fillColor("#111111").text(title, margin, h + margin + 8, { width: pt, align: "center", ellipsis: true, height: 16 });
  return pdfToBuffer(doc);
}

/** A printable A4 sheet: a grid of codes with their name and short link underneath. */
export async function renderPdfSheet(items: { name: string; content: string; style: QrStyle; caption?: string | null }[]): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 36, info: { Title: "QR codes", Producer: "QR Platform" } });
  const cols = 3, rows = 4;
  const pageW = doc.page.width - 72, pageH = doc.page.height - 72;
  const cellW = pageW / cols, cellH = pageH / rows;
  const img = Math.min(cellW - 24, cellH - 48);
  items.forEach((it, i) => {
    const pos = i % (cols * rows);
    if (i > 0 && pos === 0) doc.addPage();
    const cx = 36 + (pos % cols) * cellW;
    const cy = 36 + Math.floor(pos / cols) * cellH;
    const { svg } = renderQrSvg(it.content, { ...it.style, frame: { ...it.style.frame, style: "none" } }, { size: 600 });
    doc.image(svgToPng(svg, 600), cx + (cellW - img) / 2, cy + 4, { width: img });
    doc.fontSize(9).fillColor("#111111").text(it.name, cx + 6, cy + img + 8, { width: cellW - 12, align: "center", height: 12, ellipsis: true });
    if (it.caption) doc.fontSize(7).fillColor("#555555").text(it.caption, cx + 6, cy + img + 21, { width: cellW - 12, align: "center", height: 10, ellipsis: true });
  });
  if (!items.length) doc.fontSize(12).text("No codes were generated.");
  return pdfToBuffer(doc);
}
