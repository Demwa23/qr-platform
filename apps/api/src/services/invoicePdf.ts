import PDFDocument from "pdfkit";
import { pdfToBuffer } from "./export.js";
import { getSetting, type BillingSettings, type BrandSettings } from "./settings.js";

const money = (currency: string, v: number) =>
  currency.toLowerCase() === "usd" ? `USD ${(v / 100).toFixed(2)}` : `KES ${Number(v).toLocaleString("en-KE")}`;

/** Render an invoice row (with joined payment fields) as a PDF that doubles as the payment receipt. */
export async function renderInvoicePdf(inv: any, planName: string): Promise<Buffer> {
  const brand = await getSetting<BrandSettings>("brand");
  const billing = await getSetting<BillingSettings>("billing");
  const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `${brand.name} invoice ${inv.number}`, Author: brand.name } });
  const billTo = inv.bill_to ?? {};
  const status = String(inv.status).replace("_", " ").toUpperCase();

  doc.fontSize(22).fillColor("#0f172a").text(brand.name, 50, 50);
  doc.fontSize(9).fillColor("#475569").text([brand.supportEmail, brand.supportPhone, brand.address, brand.taxPin ? `PIN ${brand.taxPin}` : null].filter(Boolean).join("\n"), 50, 78);
  doc.fontSize(18).fillColor("#0f172a").text("INVOICE / RECEIPT", 300, 50, { width: 245, align: "right" });
  doc.fontSize(10).fillColor("#334155").text(
    [`Invoice: ${inv.number}`, `Issued: ${new Date(inv.issued_at).toISOString().slice(0, 10)}`, `Payment ref: ${inv.reference ?? "-"}`, inv.provider_receipt ? `Provider receipt: ${inv.provider_receipt}` : null, `Status: ${status}`].filter(Boolean).join("\n"),
    300, 76, { width: 245, align: "right" },
  );

  doc.moveDown(3);
  const y = 170;
  doc.fontSize(10).fillColor("#64748b").text("BILL TO", 50, y);
  doc.fontSize(11).fillColor("#0f172a").text([billTo.name, billTo.email, billTo.address, billTo.country, billTo.taxPin ? `KRA PIN ${billTo.taxPin}` : null].filter(Boolean).join("\n"), 50, y + 14);

  const ty = 270;
  doc.rect(50, ty, 495, 22).fill("#f1f5f9");
  doc.fillColor("#334155").fontSize(10).text("Description", 60, ty + 6).text("Amount", 400, ty + 6, { width: 135, align: "right" });
  const period = inv.period_start && inv.period_end
    ? `${new Date(inv.period_start).toISOString().slice(0, 10)} to ${new Date(inv.period_end).toISOString().slice(0, 10)}` : "";
  const rows: [string, string][] = [[`${planName} plan, ${inv.billing_interval === "year" ? "annual" : "monthly"}${period ? ` (${period})` : ""}`, money(inv.currency, inv.subtotal)]];
  if (inv.discount) rows.push(["Promotion discount", `- ${money(inv.currency, inv.discount)}`]);
  if (inv.credit) rows.push(["Credit for unused time on previous plan", `- ${money(inv.currency, inv.credit)}`]);
  let ry = ty + 30;
  doc.fillColor("#0f172a");
  for (const [d, a] of rows) {
    doc.text(d, 60, ry, { width: 330 }).text(a, 400, ry, { width: 135, align: "right" });
    ry += 22;
  }
  doc.moveTo(50, ry).lineTo(545, ry).strokeColor("#cbd5e1").stroke();
  ry += 8;
  doc.fontSize(12).text("Total paid", 60, ry).text(money(inv.currency, inv.total), 400, ry, { width: 135, align: "right" });
  // Prices are VAT-inclusive; when the operator is VAT registered, show the VAT contained in the total.
  const vatRate = Number(billing.vatRatePercent ?? 0);
  if (vatRate > 0) {
    ry += 18;
    const vat = Math.round((Number(inv.total) * vatRate) / (100 + vatRate));
    doc.fontSize(9).fillColor("#475569").text(`Includes VAT at ${vatRate}%`, 60, ry).text(money(inv.currency, vat), 400, ry, { width: 135, align: "right" });
    doc.fillColor("#0f172a");
  }
  if (inv.refunded) {
    ry += 20;
    doc.fontSize(10).fillColor("#b91c1c").text("Refunded", 60, ry).text(`- ${money(inv.currency, inv.refunded)}`, 400, ry, { width: 135, align: "right" });
  }
  doc.fontSize(9).fillColor("#64748b").text(
    `Paid via ${inv.provider === "mpesa" ? "M-Pesa" : inv.provider === "stripe" ? "card (Stripe)" : inv.provider}. Thank you for choosing ${brand.name}. Questions? ${brand.supportEmail}`,
    50, 760, { width: 495, align: "center" },
  );
  return pdfToBuffer(doc);
}
