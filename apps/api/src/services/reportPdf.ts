import PDFDocument from "pdfkit";
import type { ScanSummary } from "@qr/shared";
import { pdfToBuffer } from "./export.js";

type Row = { key: string; count: number };

/** A printable analytics report: totals, a daily bar chart and the main breakdowns. */
export async function renderReportPdf(opts: {
  brand: string; orgName: string; title: string; from: Date; to: Date; summary: ScanSummary;
  performance?: { label: string; rows: { name: string; codes: number; scans: number; unique: number }[] }[];
}): Promise<Buffer> {
  const s = opts.summary;
  const doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: opts.title, Author: opts.brand } });
  const W = 595 - 96;
  doc.fontSize(9).fillColor("#64748b").text(`${opts.brand} · ${opts.orgName}`, { align: "left" });
  doc.fontSize(20).fillColor("#0f172a").text(opts.title);
  doc.fontSize(10).fillColor("#475569").text(`${opts.from.toISOString().slice(0, 10)} to ${opts.to.toISOString().slice(0, 10)} · generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`);
  doc.moveDown();

  const kpis: [string, string][] = [["Total scans", String(s.total)], ["Unique visitors (est.)", String(s.unique)], ["Bot / preview hits filtered", String(s.botHits ?? 0)]];
  const y0 = doc.y;
  kpis.forEach(([k, v], i) => {
    const x = 48 + i * (W / 3);
    doc.roundedRect(x, y0, W / 3 - 8, 52, 6).fill("#f1f5f9");
    doc.fillColor("#64748b").fontSize(9).text(k, x + 10, y0 + 8, { width: W / 3 - 28 });
    doc.fillColor("#0f172a").fontSize(18).text(v, x + 10, y0 + 24);
  });
  doc.y = y0 + 66;

  // daily bars
  const series = s.series.slice(-60);
  if (series.length) {
    doc.x = 48;
    doc.fontSize(12).fillColor("#0f172a").text("Scans per day", 48);
    const top = doc.y + 6, h = 110, max = Math.max(1, ...series.map((d) => d.scans));
    const bw = W / series.length;
    series.forEach((d, i) => {
      const bh = (d.scans / max) * h;
      doc.rect(48 + i * bw + 1, top + h - bh, Math.max(1, bw - 2), bh).fill("#2563eb");
    });
    doc.fontSize(8).fillColor("#64748b").text(series[0].date, 48, top + h + 4).text(series.at(-1)!.date, 48, top + h + 4, { width: W, align: "right" }).text(`max ${max}`, 48, top - 2, { width: W, align: "right" });
    doc.y = top + h + 20;
  }

  const table = (title: string, rows: Row[]) => {
    if (!rows?.length) return;
    if (doc.y > 700) doc.addPage();
    doc.x = 48;
    doc.moveDown(0.6).fontSize(12).fillColor("#0f172a").text(title, 48);
    const total = rows.reduce((a, r) => a + r.count, 0) || 1;
    for (const r of rows.slice(0, 10)) {
      const y = doc.y + 2;
      doc.fontSize(9).fillColor("#334155").text(r.key, 48, y, { width: 200 });
      doc.rect(260, y + 2, (r.count / total) * 200, 7).fill("#93c5fd");
      doc.fillColor("#0f172a").text(`${r.count} (${Math.round((r.count / total) * 100)}%)`, 470, y, { width: 77, align: "right" });
      doc.y = y + 13;
    }
  };
  table("Devices", s.byDevice);
  table("Countries", s.byCountry);
  table("Regions", s.byRegion ?? []);
  table("Operating systems", s.byOs);
  table("Browsers", s.byBrowser);
  table("Referrers", s.byReferrer ?? []);
  if (s.byHour?.some((h) => h.scans)) table("Busiest hours", [...s.byHour].sort((a, b) => b.scans - a.scans).slice(0, 6).map((h) => ({ key: `${String(h.hour).padStart(2, "0")}:00`, count: h.scans })));
  if (s.topCodes?.length) table("Top QR codes", s.topCodes.map((c) => ({ key: c.name, count: c.scans })));
  for (const p of opts.performance ?? []) {
    if (!p.rows.length) continue;
    if (doc.y > 680) doc.addPage();
    doc.x = 48;
    doc.moveDown(0.6).fontSize(12).fillColor("#0f172a").text(p.label, 48);
    doc.fontSize(8).fillColor("#64748b").text("Name", 48, doc.y + 2).text("Codes", 320, doc.y - 9, { width: 60, align: "right" }).text("Scans", 390, doc.y - 9, { width: 70, align: "right" }).text("Unique", 470, doc.y - 9, { width: 77, align: "right" });
    for (const r of p.rows.slice(0, 25)) {
      const y = doc.y + 2;
      doc.fontSize(9).fillColor("#0f172a").text(r.name, 48, y, { width: 260 }).text(String(r.codes), 320, y, { width: 60, align: "right" }).text(String(r.scans), 390, y, { width: 70, align: "right" }).text(String(r.unique), 470, y, { width: 77, align: "right" });
      doc.y = y + 13;
    }
  }
  doc.fontSize(8).fillColor("#94a3b8").text("Unique visitors are estimated from a salted one-way hash per day; IP addresses are not stored.", 48, 790, { width: W, align: "center" });
  return pdfToBuffer(doc);
}
