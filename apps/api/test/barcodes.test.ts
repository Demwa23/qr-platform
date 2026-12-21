import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect } from "vitest";
import yauzl from "yauzl";
import { api, getApp, registerUser, type TestUser } from "./helpers.js";
import { decodeBarcodePng } from "./barcode-decode.js";

async function upload(u: TestUser, name: string, content: string | Buffer, options: object) {
  const app = await getApp();
  const boundary = "----bc" + Math.random().toString(16).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="options"\r\n\r\n${JSON.stringify(options)}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/csv\r\n\r\n`),
    Buffer.isBuffer(content) ? content : Buffer.from(content),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return app.inject({ method: "POST", url: "/api/v1/barcodes/import", payload: body, headers: { authorization: `Bearer ${u.token}`, "x-org-id": u.orgId, "content-type": `multipart/form-data; boundary=${boundary}` } });
}

function unzip(buf: Buffer): Promise<Record<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err);
      const out: Record<string, Buffer> = {};
      zip.readEntry();
      zip.on("entry", (e) => zip.openReadStream(e, (er, s) => {
        if (er || !s) return reject(er);
        const parts: Buffer[] = [];
        s.on("data", (c: Buffer) => parts.push(c));
        s.on("end", () => { out[e.fileName] = Buffer.concat(parts); zip.readEntry(); });
      }));
      zip.on("end", () => resolve(out));
    });
  });
}

const hasPdftoppm = (() => { try { execFileSync("pdftoppm", ["-v"], { stdio: "ignore" }); return true; } catch { return false; } })();
/** Rasterise page 1 of a PDF at printer resolution and cut out one label (mm box) to decode it like a scanner. */
function pdfPagePng(pdf: Buffer, dpi = 300): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bc-"));
  fs.writeFileSync(path.join(dir, "l.pdf"), pdf);
  execFileSync("pdftoppm", ["-png", "-r", String(dpi), "-f", "1", "-l", "1", "-singlefile", path.join(dir, "l.pdf"), path.join(dir, "p")]);
  return fs.readFileSync(path.join(dir, "p.png"));
}

describe("barcodes", () => {
  it("creates every type, validates check digits, serves PNG/SVG that scanners read", async () => {
    const u = await registerUser({ plan: "business" });
    const make = (b: object) => api(u, "POST", "/barcodes", b);
    const ean = await make({ symbology: "ean13", value: "616123456789", name: "Mandazi flour 2kg", extra: "KSh 230" });
    expect(ean.statusCode, ean.body).toBe(201);
    expect(ean.json()).toMatchObject({ symbology: "ean13", value: expect.stringMatching(/^616123456789\d$/), name: "Mandazi flour 2kg", extra: "KSh 230", item: null });
    const bad = await make({ symbology: "ean13", value: "6161234567891" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toMatch(/Wrong check digit/);
    expect((await make({ symbology: "ean13", value: ean.json().value })).statusCode).toBe(409);
    const all = {
      code128: (await make({ symbology: "code128", value: "PKG-2026-0001", name: "Packing sheet" })).json(),
      upca: (await make({ symbology: "upca", value: "03600029145" })).json(),
      code39: (await make({ symbology: "code39", value: "asset-0042" })).json(),
      itf14: (await make({ symbology: "itf14", value: "1616123456789" })).json(),
      ean13: ean.json(),
    };
    expect(all.code39.value).toBe("ASSET-0042");
    expect(all.itf14.value).toMatch(/^16161234567890?\d$/);

    for (const b of Object.values(all)) {
      const png = await api(u, "GET", `/barcodes/${b.id}/image.png`);
      expect(png.statusCode).toBe(200);
      expect(png.headers["content-type"]).toBe("image/png");
      expect(decodeBarcodePng(png.rawPayload)?.text, b.symbology).toBe(b.value);
      const svg = await api(u, "GET", `/barcodes/${b.id}/image.svg?download=true`);
      expect(svg.headers["content-type"]).toContain("image/svg+xml");
      expect(svg.headers["content-disposition"]).toContain("attachment");
      expect(svg.body).toContain("<svg");
    }
    const preview = await api(u, "GET", `/barcodes/render.png?symbology=code128&value=${encodeURIComponent("DN 4471/26")}`);
    expect(decodeBarcodePng(preview.rawPayload)?.text).toBe("DN 4471/26");
    expect((await api(u, "GET", `/barcodes/render.png?symbology=upca&value=1`)).statusCode).toBe(400);
    expect((await api(u, "POST", "/barcodes/check", { symbology: "itf14", value: "1001234567890" })).json()).toMatchObject({ ok: true, value: "10012345678902", addedCheckDigit: true });

    const list = (await api(u, "GET", "/barcodes?search=mandazi")).json();
    expect(list.total).toBe(1);
    const sum = (await api(u, "GET", "/barcodes/summary")).json();
    expect(sum).toMatchObject({ total: 5, bySymbology: { ean13: 1, upca: 1 }, limit: 50000, bulkRows: 10000 });

    // Another workspace can't see or print them.
    const other = await registerUser();
    expect((await api(other, "GET", `/barcodes/${all.ean13.id}/image.png`)).statusCode).toBe(404);
    expect((await api(other, "GET", "/barcodes")).json().total).toBe(0);
    expect((await api(other, "POST", "/barcodes/labels.pdf", { ids: [all.ean13.id], layout: "a4-21" })).statusCode).toBe(400);
  });

  it("imports from CSV and Excel with a preview, skips bad rows and duplicates, and numbers sequences", async () => {
    const u = await registerUser({ plan: "starter" });
    const csv = [
      "Barcode,Product,Price,Type",
      "6161234500019,Sugar 1kg,KSh 160,",
      "616123450002,Sugar 2kg,KSh 310,EAN-13",
      "6161234500017,Broken check digit,,",
      "PKG-0001,Packing sheet 1,,",
      "PKG-0001,Packing sheet 1 again,,",
      "box#1,Bad code 39,,Code 39",
      ",Empty,,",
      "1616123450001,Carton of 12,,ITF",
    ].join("\n");
    const dry = await upload(u, "products.csv", csv, { dryRun: true, batch: "December" });
    expect(dry.statusCode, dry.body).toBe(200);
    const d = dry.json();
    expect(d).toMatchObject({ dryRun: true, total: 8, created: 4, duplicates: 0 });
    expect(d.errors.map((e: any) => [e.row, e.error])).toEqual([
      [4, expect.stringContaining("Wrong check digit")], [6, "Repeated in this file"], [7, expect.stringContaining("Code 39 can't hold")], [8, "No barcode value"],
    ]);
    expect(d.preview.find((p: any) => p.name === "Sugar 2kg")).toMatchObject({ symbology: "ean13", addedCheckDigit: true });
    expect((await api(u, "GET", "/barcodes")).json().total).toBe(0);

    const real = await upload(u, "products.csv", csv, { batch: "December" });
    expect(real.json()).toMatchObject({ dryRun: false, created: 4 });
    const again = await upload(u, "products.csv", csv, {});
    expect(again.json()).toMatchObject({ created: 0, duplicates: 4 });
    expect((await api(u, "GET", "/barcodes?batch=December")).json().total).toBe(4);

    // Excel.
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sheet1");
    ws.addRow(["Code", "Description"]);
    ws.addRow(["DN-1001", "Delivery note 1001"]);
    ws.addRow([4006381333931, "Retail item"]);
    const xlsx = Buffer.from(await wb.xlsx.writeBuffer());
    const x = await upload(u, "notes.xlsx", xlsx, {});
    expect(x.statusCode, x.body).toBe(200);
    expect(x.json()).toMatchObject({ created: 2 });
    expect((await api(u, "GET", "/barcodes?symbology=ean13&search=4006381333931")).json().total).toBe(1);

    // JSON rows (mobile app / API).
    const j = await api(u, "POST", "/barcodes/import", { rows: [{ value: "ASSET-1" }], options: { symbology: "code39" } });
    expect(j.json()).toMatchObject({ created: 1 });

    const seq = await api(u, "POST", "/barcodes/sequence", { symbology: "code128", prefix: "PKG-", start: 1, count: 25, digits: 5, batch: "Packing" });
    expect(seq.statusCode, seq.body).toBe(200);
    expect(seq.json()).toMatchObject({ created: 25 });
    const eanSeq = await api(u, "POST", "/barcodes/sequence", { symbology: "ean13", prefix: "6169999", start: 1, count: 3 });
    expect(eanSeq.json().created).toBe(3);
    expect((await api(u, "POST", "/barcodes/sequence", { symbology: "ean13", prefix: "61699999999", start: 5, count: 10 })).statusCode).toBe(400);
    expect((await api(u, "POST", "/barcodes/sequence", { symbology: "code128", start: 1, count: 1001 })).statusCode).toBe(402);

    // Free plan: single barcodes only, and a cap on saved barcodes.
    const free = await registerUser();
    expect((await upload(free, "a.csv", "Barcode\nA1\n", {})).statusCode).toBe(402);
    expect((await api(free, "POST", "/barcodes/sequence", { symbology: "code128", start: 1, count: 2 })).statusCode).toBe(402);
    expect((await api(free, "POST", "/barcodes", { symbology: "code128", value: "A1" })).statusCode).toBe(201);
  });

  it("prints label sheets and roll labels that scan, and downloads ZIPs", async () => {
    const u = await registerUser({ plan: "business" });
    const ids: string[] = [];
    for (const [symbology, value, name] of [["ean13", "4006381333931", "Retail item"], ["code128", "PKG-000123", "Packing sheet 123"], ["itf14", "10012345678902", "Carton"]] as const) {
      ids.push((await api(u, "POST", "/barcodes", { symbology, value, name, extra: "KSh 99" })).json().id);
    }
    for (const layout of ["a4-21", "a4-24", "a4-40", "a4-65", "a4-8", "a4-list", "roll-50x25", "roll-100x150"]) {
      const r = await api(u, "POST", "/barcodes/labels.pdf", { ids, layout, copies: 2, skip: 1, outline: true });
      expect(r.statusCode, `${layout} ${r.body.slice(0, 200)}`).toBe(200);
      expect(r.headers["content-type"]).toBe("application/pdf");
      expect(r.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    }
    // Roll labels: one label per page.
    const roll = await api(u, "POST", "/barcodes/labels.pdf", { ids, layout: "roll-50x25", copies: 2 });
    expect((roll.rawPayload.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length).toBe(6);
    expect((await api(u, "POST", "/barcodes/labels.pdf", { ids, layout: "a5-weird" })).statusCode).toBe(400);
    // Everything matching a filter.
    expect((await api(u, "POST", "/barcodes/labels.pdf", { filter: { symbology: "ean13" }, layout: "a4-21" })).statusCode).toBe(200);

    if (hasPdftoppm) {
      // Print the retail barcode on a roll label, rasterise it like a printer would, and scan it.
      const one = await api(u, "POST", "/barcodes/labels.pdf", { ids: [ids[0]], layout: "roll-58x40" });
      expect(decodeBarcodePng(pdfPagePng(one.rawPayload))?.text).toBe("4006381333931");
      const pk = await api(u, "POST", "/barcodes/labels.pdf", { ids: [ids[1]], layout: "roll-50x25" });
      expect(decodeBarcodePng(pdfPagePng(pk.rawPayload))?.text).toBe("PKG-000123");
      const carton = await api(u, "POST", "/barcodes/labels.pdf", { ids: [ids[2]], layout: "roll-100x50" });
      expect(decodeBarcodePng(pdfPagePng(carton.rawPayload))?.text).toBe("10012345678902");
    }

    const zip = await api(u, "POST", "/barcodes/download.zip", { ids, format: "png" });
    expect(zip.statusCode).toBe(200);
    const files = await unzip(zip.rawPayload);
    expect(Object.keys(files).sort()).toEqual(["Carton-10012345678902.png", "Packing-sheet-123-PKG-000123.png", "Retail-item-4006381333931.png"]);
    expect(decodeBarcodePng(files["Carton-10012345678902.png"]!)?.text).toBe("10012345678902");
    const svgZip = await unzip((await api(u, "POST", "/barcodes/download.zip", { ids, format: "svg" })).rawPayload);
    expect(Object.values(svgZip).every((b) => b.toString().includes("<svg"))).toBe(true);

    const csv = await api(u, "GET", "/barcodes/export.csv");
    expect(csv.statusCode).toBe(200);
    expect(csv.body).toContain("EAN-13,4006381333931,Retail item");
    const free = await registerUser();
    expect((await api(free, "GET", "/barcodes/export.csv")).statusCode).toBe(402);

    // Delete.
    expect((await api(u, "DELETE", `/barcodes/${ids[2]}`)).statusCode).toBe(200);
    expect((await api(u, "POST", "/barcodes/delete", { ids: [ids[0], ids[1]] })).json()).toEqual({ deleted: 2 });
  });

  it("links barcodes to stock so a scan in the app updates the count", async () => {
    const u = await registerUser({ plan: "business" });
    const reg = (await api(u, "POST", "/qr", { name: "Main store", type: "inventory", kind: "dynamic", payload: { title: "Main store" } })).json();
    const sugar = (await api(u, "POST", `/qr/${reg.id}/inventory/items`, { name: "Sugar 2kg", sku: "SUG-2", unit: "bags", quantity: 20, reorderLevel: 5 })).json();
    const rice = (await api(u, "POST", `/qr/${reg.id}/inventory/items`, { name: "Rice 5kg", sku: "RICE 5/KG", quantity: 8 })).json();
    const laptop = (await api(u, "POST", `/qr/${reg.id}/inventory/items`, { name: "Laptop", kind: "asset" })).json();

    // A retail barcode linked by item id.
    const bc = await api(u, "POST", "/barcodes", { symbology: "ean13", value: "6161234500019", itemId: sugar.id, name: "Sugar 2kg" });
    expect(bc.statusCode, bc.body).toBe(201);
    expect(bc.json().item).toMatchObject({ id: sugar.id, name: "Sugar 2kg", qrId: reg.id, quantity: 20 });
    const items = (await api(u, "GET", "/barcodes/items?search=sug")).json().items;
    expect(items).toEqual([expect.objectContaining({ id: sugar.id, qrName: "Main store", barcodes: 1 })]);

    // Scan → lookup → issue 3 bags.
    const look = (await api(u, "GET", "/barcodes/lookup?code=6161234500019")).json();
    expect(look).toMatchObject({ matchedBy: "barcode", barcode: { value: "6161234500019" }, item: { id: sugar.id, quantity: 20, unit: "bags", low: false } });
    const out = await api(u, "POST", "/barcodes/stock", { itemId: sugar.id, movement: { kind: "out", qty: 16 } });
    expect(out.statusCode, out.body).toBe(201);
    expect(out.json()).toMatchObject({ message: "Issued 16 bags. 4 left.", item: { quantity: 4, low: true } });
    expect((await api(u, "POST", "/barcodes/stock", { itemId: sugar.id, movement: { kind: "count", qty: 10 } })).json().item.quantity).toBe(10);
    const hist = (await api(u, "GET", `/qr/${reg.id}/inventory/movements?itemId=${sugar.id}`)).json().items;
    expect(hist[0]).toMatchObject({ kind: "count", via: "barcode", byName: "Test User" });
    expect((await api(u, "POST", "/barcodes/stock", { itemId: laptop.id, movement: { kind: "in", qty: 1 } })).statusCode).toBe(400);

    // Scanning a code that matches an item's SKU, or its QR label tag, finds it without a saved barcode.
    expect((await api(u, "GET", `/barcodes/lookup?code=${encodeURIComponent("RICE 5/KG")}`)).json()).toMatchObject({ matchedBy: "sku", item: { id: rice.id } });
    expect((await api(u, "GET", `/barcodes/lookup?code=${encodeURIComponent(`https://qr.test/r/${reg.shortCode}/i/${laptop.tag}`)}`)).json()).toMatchObject({ matchedBy: "tag", item: { id: laptop.id } });
    expect((await api(u, "GET", "/barcodes/lookup?code=NOPE-123")).json()).toMatchObject({ barcode: null, item: null, matchedBy: null });

    // Make barcodes for every item that has none: SKU when it fits, label tag otherwise.
    const made = (await api(u, "POST", "/barcodes/from-inventory", { qrId: reg.id })).json();
    expect(made).toEqual({ created: 2, skipped: 0 });
    const linked = (await api(u, "GET", "/barcodes?linked=true")).json().items;
    expect(linked.map((b: any) => b.value).sort()).toEqual(["6161234500019", "RICE 5/KG", laptop.tag].sort());
    expect((await api(u, "POST", "/barcodes/from-inventory", { qrId: reg.id })).json()).toEqual({ created: 0, skipped: 0 });

    // Unlink and relink.
    const b0 = bc.json();
    expect((await api(u, "PATCH", `/barcodes/${b0.id}`, { itemId: null })).json().item).toBeNull();
    expect((await api(u, "PATCH", `/barcodes/${b0.id}`, { itemId: rice.id, extra: "KSh 160" })).json()).toMatchObject({ item: { id: rice.id }, extra: "KSh 160" });

    // UPC-A scanned as 13 digits with a leading zero still matches.
    await api(u, "POST", "/barcodes", { symbology: "upca", value: "036000291452", itemId: sugar.id });
    expect((await api(u, "GET", "/barcodes/lookup?code=0036000291452")).json()).toMatchObject({ item: { id: sugar.id } });

    // Other workspaces can't link to these items or move them.
    const other = await registerUser({ plan: "business" });
    expect((await api(other, "POST", "/barcodes", { symbology: "code128", value: "X1", itemId: sugar.id })).statusCode).toBe(400);
    expect((await api(other, "POST", "/barcodes/stock", { itemId: sugar.id, movement: { kind: "out", qty: 1 } })).statusCode).toBe(400);
    expect((await api(other, "GET", "/barcodes/lookup?code=6161234500019")).json().item).toBeNull();
  });
});

describe("custom label sizes", () => {
  it("prints on any roll or sheet size, saves sizes per workspace, and refuses sizes that don't fit", async () => {
    const u = await registerUser({ plan: "business" });
    const ids: string[] = [];
    for (const [symbology, value] of [["ean13", "4006381333931"], ["code128", "BIN-A-07"], ["code128", "BIN-A-08"]] as const) {
      ids.push((await api(u, "POST", "/barcodes", { symbology, value, name: "Shelf A" })).json().id);
    }
    // A one-off 3-across roll (3 × 32 × 25 mm on a 103 mm liner): one row of three labels per page.
    const roll = { kind: "roll", labelW: 32, labelH: 25, cols: 3, gapX: 2, marginLeft: 1.5 };
    const r = await api(u, "POST", "/barcodes/labels.pdf", { ids, layout: "custom", custom: roll, copies: 2 });
    expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
    expect(r.headers["content-disposition"]).toContain("barcode-labels-32x25mm.pdf");
    const raw = r.rawPayload.toString("latin1");
    expect((raw.match(/\/Type \/Page\b/g) ?? []).length).toBe(2); // 6 labels, 3 per row
    // 103 × 25 mm page = 291.97 × 70.87 pt.
    expect(raw).toMatch(/\/MediaBox \[0 0 291\.9\d+ 70\.8\d+\]/);

    // Validation without saving.
    expect((await api(u, "POST", "/barcodes/layouts/check", roll)).json()).toMatchObject({ ok: true, layout: { pageW: 103, pageH: 25 } });
    expect((await api(u, "POST", "/barcodes/layouts/check", { kind: "sheet", labelW: 70, labelH: 40, cols: 3, rows: 8 })).json()).toMatchObject({ ok: false, error: expect.stringContaining("297 mm tall") });
    expect((await api(u, "POST", "/barcodes/labels.pdf", { ids, layout: "custom", custom: { kind: "sheet", labelW: 80, labelH: 30, cols: 3, rows: 2 } })).statusCode).toBe(400);
    expect((await api(u, "POST", "/barcodes/labels.pdf", { ids, layout: "custom" })).json().message).toBe("Enter the label size");

    // Save sizes; the workspace's sizes come back with the built-in ones.
    const saved = await api(u, "POST", "/barcodes/layouts", { ...roll, name: "Xprinter 3-up" });
    expect(saved.statusCode, saved.body).toBe(201);
    const sheet = (await api(u, "POST", "/barcodes/layouts", { kind: "sheet", pageW: 215.9, pageH: 279.4, labelW: 66.7, labelH: 25.4, cols: 3, rows: 10, marginTop: 12.7, marginLeft: 4.8, gapX: 3.2 })).json();
    expect(sheet.name).toBe("Sheet of 30 labels (66.7 × 25.4 mm)");
    expect((await api(u, "POST", "/barcodes/layouts", { ...roll, name: "xprinter 3-UP" })).statusCode).toBe(409);
    const list = (await api(u, "GET", "/barcodes/layouts")).json();
    expect(list.layouts.length).toBeGreaterThanOrEqual(11);
    expect(list.saved.map((l: any) => l.name)).toEqual(["Sheet of 30 labels (66.7 × 25.4 mm)", "Xprinter 3-up"]);
    expect(list.saved[1]).toMatchObject({ custom: true, kind: "roll", pageW: 103, input: { labelW: 32, cols: 3 } });

    // Print with a saved size, then edit it.
    const id = saved.json().id;
    expect((await api(u, "POST", "/barcodes/labels.pdf", { ids, layout: id })).statusCode).toBe(200);
    const big = await api(u, "PUT", `/barcodes/layouts/${id}`, { kind: "roll", labelW: 60, labelH: 40, name: "Xprinter 60x40", padding: 1 });
    expect(big.json()).toMatchObject({ name: "Xprinter 60x40", pageW: 60, pageH: 40, padding: 1 });
    if (hasPdftoppm) {
      const one = await api(u, "POST", "/barcodes/labels.pdf", { ids: [ids[0]], layout: id });
      expect(decodeBarcodePng(pdfPagePng(one.rawPayload))?.text).toBe("4006381333931");
      const multi = await api(u, "POST", "/barcodes/labels.pdf", { ids: [ids[1]], layout: "custom", custom: { kind: "roll", labelW: 50, labelH: 30, cols: 2, gapX: 3 } });
      expect(decodeBarcodePng(pdfPagePng(multi.rawPayload))?.text).toBe("BIN-A-07");
    }

    // Other workspaces can't see or use them.
    const other = await registerUser({ plan: "business" });
    expect((await api(other, "GET", "/barcodes/layouts")).json().saved).toEqual([]);
    const otherId = (await api(other, "POST", "/barcodes", { symbology: "code128", value: "X1" })).json().id;
    expect((await api(other, "POST", "/barcodes/labels.pdf", { ids: [otherId], layout: id })).statusCode).toBe(400);
    expect((await api(other, "DELETE", `/barcodes/layouts/${id}`)).statusCode).toBe(404);

    expect((await api(u, "DELETE", `/barcodes/layouts/${id}`)).statusCode).toBe(200);
    expect((await api(u, "GET", "/barcodes/layouts")).json().saved).toHaveLength(1);
  });
});
