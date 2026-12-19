import ExcelJS from "exceljs";
import { QR_TYPES, payloadSchemas, type QrType } from "@qr/shared";
import { badRequest } from "../errors.js";
import { parseCsv, rowToInput } from "./bulk.js";

export const isXlsx = (buf: Buffer) => buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    if ("text" in v && typeof (v as any).text === "string") return (v as any).text; // hyperlink
    if ("result" in v) return cellText((v as any).result as ExcelJS.CellValue); // formula: use the cached value, never evaluate
    if ("richText" in v) return (v as any).richText.map((r: any) => r.text).join("");
    return "";
  }
  return String(v);
}

/** Read the first worksheet of an .xlsx file into rows keyed by the header row. */
export async function parseXlsx(buf: Buffer, maxRows: number): Promise<Record<string, string>[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as any);
  } catch (e: any) {
    throw badRequest(`Could not read the Excel file: ${e.message}`);
  }
  const ws = wb.worksheets[0];
  if (!ws) throw badRequest("The workbook has no sheets");
  const headers: string[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (c, col) => { headers[col] = cellText(c.value).trim(); });
  if (!headers.filter(Boolean).length) throw badRequest("The first row must contain column headings");
  const rows: Record<string, string>[] = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n === 1) return;
    if (rows.length > maxRows) return;
    const rec: Record<string, string> = {};
    let any = false;
    row.eachCell({ includeEmpty: false }, (c, col) => {
      const h = headers[col];
      if (!h) return;
      const t = cellText(c.value).trim();
      if (t) { rec[h] = t; any = true; }
    });
    if (any) rows.push(rec);
  });
  return rows;
}

export async function parseSpreadsheet(buf: Buffer, filename: string, maxRows = 20000): Promise<{ rows: Record<string, string>[]; format: "csv" | "xlsx" }> {
  if (isXlsx(buf) || /\.xlsx$/i.test(filename)) return { rows: await parseXlsx(buf, maxRows), format: "xlsx" };
  return { rows: parseCsv(buf), format: "csv" };
}

export function headersOf(rows: Record<string, string>[]): string[] {
  const set = new Set<string>();
  for (const r of rows.slice(0, 500)) for (const k of Object.keys(r)) set.add(k);
  return [...set];
}

/** Every field a column can be mapped to. */
export function mappableFields(): string[] {
  const f = new Set<string>(["name", "type", "tags", "category", "content"]);
  for (const t of QR_TYPES) for (const k of Object.keys((payloadSchemas as any)[t].shape ?? {})) f.add(k);
  return [...f];
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const ALIASES: Record<string, string[]> = {
  name: ["name", "title", "label", "productname", "codename", "qrname"],
  url: ["url", "link", "website", "destination", "destinationurl", "targeturl"],
  phone: ["phone", "phonenumber", "tel", "telephone", "mobile number"],
  email: ["email", "emailaddress", "mail"],
  tags: ["tags", "tag", "labels"],
  category: ["category", "group"],
  type: ["type", "qrtype"],
};

/** Guess a mapping of target field → source column from header names. */
export function suggestMapping(headers: string[]): Record<string, string> {
  const fields = mappableFields();
  const out: Record<string, string> = {};
  for (const h of headers) {
    const s = squash(h);
    const direct = fields.find((f) => squash(f) === s);
    const alias = Object.entries(ALIASES).find(([, a]) => a.map(squash).includes(s))?.[0];
    const target = direct ?? alias;
    if (target && !out[target]) out[target] = h;
  }
  return out;
}

export function applyMapping(rows: Record<string, string>[], mapping?: Record<string, string> | null): Record<string, string>[] {
  if (!mapping || !Object.keys(mapping).length) return rows;
  return rows.map((r) => {
    const o: Record<string, string> = {};
    for (const [target, source] of Object.entries(mapping)) if (source && r[source] !== undefined) o[target] = r[source];
    return o;
  });
}

/** Validate every row (without creating anything) and find duplicates within the file. */
export function previewRows(rows: Record<string, string>[], defaultType: QrType) {
  const invalid: { row: number; error: string }[] = [];
  const duplicates: { row: number; duplicateOf: number }[] = [];
  const seen = new Map<string, number>();
  const preview: { row: number; name: string; type: QrType; payload: Record<string, unknown> }[] = [];
  rows.forEach((r, i) => {
    try {
      const input = rowToInput(r, defaultType, i);
      const parsed = (payloadSchemas as any)[input.type].safeParse(input.payload);
      if (!parsed.success) throw new Error(parsed.error.issues.map((x: any) => `${x.path.join(".") || input.type}: ${x.message}`).join("; "));
      const key = `${input.type}|${JSON.stringify(parsed.data)}`;
      if (seen.has(key)) duplicates.push({ row: i + 1, duplicateOf: seen.get(key)! });
      else seen.set(key, i + 1);
      if (preview.length < 20) preview.push({ row: i + 1, name: input.name, type: input.type, payload: parsed.data });
    } catch (e: any) {
      invalid.push({ row: i + 1, error: String(e.message).slice(0, 300) });
    }
  });
  return { total: rows.length, valid: rows.length - invalid.length, invalid: invalid.slice(0, 500), invalidCount: invalid.length, duplicates: duplicates.slice(0, 500), duplicateCount: duplicates.length, preview };
}

/** Write rows to an .xlsx buffer (records export). */
export async function toXlsx(sheetName: string, header: string[], rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "QR Nexus";
  const ws = wb.addWorksheet(sheetName.slice(0, 31));
  ws.addRow(header).font = { bold: true };
  for (const r of rows) ws.addRow(r.map((v) => (v instanceof Date ? v.toISOString() : typeof v === "string" && /^[=+\-@]/.test(v) ? `'${v}` : v)));
  ws.columns.forEach((c) => { c.width = 22; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
