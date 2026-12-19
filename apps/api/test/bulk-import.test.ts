import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import { api, authed, getApp, registerUser, type TestUser } from "./helpers.js";
import { drainJobs } from "../src/worker.js";

async function xlsx(rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Products");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function send(u: TestUser, url: string, file: Buffer, filename: string) {
  const boundary = "----qrnexusbulk";
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    file, Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const app = await getApp();
  return app.inject({ method: "POST", url: `/api/v1${url}`, headers: { ...authed(u), "content-type": `multipart/form-data; boundary=${boundary}` }, payload });
}

describe("bulk import with Excel, column mapping and preview", () => {
  it("parses Excel, suggests a mapping, previews invalid and duplicate rows, then generates only the chosen rows", async () => {
    const file = await xlsx([
      ["Product Name", "Link", "Group", "Labels"],
      ["Lamp", "https://shop.example.com/lamp", "Lighting", "promo;dec"],
      ["Kettle", "https://shop.example.com/kettle", "Kitchen", ""],
      ["Broken", "not a link", "Kitchen", ""],
      ["Lamp again", "https://shop.example.com/lamp", "Lighting", ""],
      [{ formula: "1+1", result: 2 }, "https://shop.example.com/two", "Misc", ""],
    ]);
    const starter = await registerUser({ plan: "starter" });
    expect((await send(starter, "/bulk/parse", file, "products.xlsx")).statusCode).toBe(402); // no bulk on Starter

    const u = await registerUser({ plan: "business" });
    const parsed = await send(u, "/bulk/parse", file, "products.xlsx");
    expect(parsed.statusCode, parsed.body).toBe(201);
    const p = parsed.json();
    expect(p).toMatchObject({ format: "xlsx", rowCount: 5, headers: ["Product Name", "Link", "Group", "Labels"] });
    expect(p.suggestedMapping).toMatchObject({ name: "Product Name", url: "Link", category: "Group", tags: "Labels" });
    expect(p.sample[4]["Product Name"]).toBe("2"); // formulas are read as their cached value, never evaluated

    const preview = (await api(u, "POST", "/bulk/preview", { uploadId: p.uploadId, mapping: p.suggestedMapping })).json();
    expect(preview).toMatchObject({ total: 5, valid: 4, invalidCount: 1, duplicateCount: 1 });
    expect(preview.invalid[0].row).toBe(3);
    expect(preview.duplicates[0]).toEqual({ row: 4, duplicateOf: 1 });

    // another org can't use this upload
    const other = await registerUser({ plan: "business" });
    expect((await api(other, "POST", "/bulk/preview", { uploadId: p.uploadId })).statusCode).toBe(404);

    const job = await api(u, "POST", "/bulk", { uploadId: p.uploadId, mapping: p.suggestedMapping, skipRows: [3, 4], options: { kind: "dynamic", format: "png" } });
    expect(job.statusCode, job.body).toBe(202);
    expect(job.json().total).toBe(3);
    await drainJobs(["bulk.process"]);
    expect((await api(u, "GET", `/bulk/${job.json().id}`)).json()).toMatchObject({ status: "completed", processed: 3, failed: 0 });
    const codes = (await api(u, "GET", "/qr?category=Lighting")).json();
    expect(codes.items.map((c: any) => c.name)).toEqual(["Lamp"]);
    expect(codes.items[0].tags).toEqual(["promo", "dec"]);

    // records export
    const csv = await api(u, "GET", "/qr-export?format=csv");
    expect(csv.body.split("\n")[0]).toContain("short_url");
    expect(csv.body.trim().split("\n")).toHaveLength(4);
    const x = await api(u, "GET", "/qr-export?format=xlsx");
    expect(x.headers["content-type"]).toContain("spreadsheetml");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.rawPayload as any);
    expect(wb.worksheets[0].rowCount).toBe(4);
    expect((await api(starter, "GET", "/qr-export?format=xlsx")).statusCode).toBe(402);
  });

  it("reports failed rows as a CSV that can be fixed and re-uploaded", async () => {
    const u = await registerUser({ plan: "business" });
    const r = await api(u, "POST", "/bulk", { rows: [{ name: "ok", url: "https://ok.example.com" }, { name: "bad", url: "ftp://x" }], options: { kind: "static", format: "png" } });
    await drainJobs(["bulk.process"]);
    const errs = await api(u, "GET", `/bulk/${r.json().id}/errors.csv`);
    const lines = errs.body.trim().split("\n");
    expect(lines[0]).toBe("row,error,name,url");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^2,/);
  });
});
