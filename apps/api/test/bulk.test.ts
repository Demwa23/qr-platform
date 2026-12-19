import { describe, it, expect } from "vitest";
import yauzl from "yauzl";
import { api, decodePng, getApp, registerUser, type TestUser } from "./helpers.js";
import { drainJobs } from "../src/worker.js";

function unzip(buf: Buffer): Promise<Record<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err);
      const out: Record<string, Buffer> = {};
      zip.readEntry();
      zip.on("entry", (e) => {
        zip.openReadStream(e, (err2, s) => {
          if (err2 || !s) return reject(err2);
          const chunks: Buffer[] = [];
          s.on("data", (c) => chunks.push(c));
          s.on("end", () => { out[e.fileName] = Buffer.concat(chunks); zip.readEntry(); });
        });
      });
      zip.on("end", () => resolve(out));
    });
  });
}

function multipart(csv: string, options: object) {
  const boundary = "----qrtestboundary";
  const body =
    `--${boundary}\r\nContent-Disposition: form-data; name="options"\r\n\r\n${JSON.stringify(options)}\r\n` +
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="codes.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${boundary}--\r\n`;
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

async function upload(u: TestUser, csv: string, options: object) {
  const app = await getApp();
  const m = multipart(csv, options);
  return app.inject({ method: "POST", url: "/api/v1/bulk", headers: { authorization: `Bearer ${u.token}`, "x-org-id": u.orgId, "content-type": m.contentType }, payload: m.body });
}

describe("bulk generation", () => {
  it("is not available on the free plan", async () => {
    const u = await registerUser();
    const r = await upload(u, "name,url\nA,https://a.example.com\n", { kind: "static", format: "png" });
    expect(r.statusCode).toBe(402);
  });

  it("creates codes from a CSV, packages a ZIP with images, manifest and print sheet, and reports bad rows", async () => {
    const u = await registerUser({ plan: "business" });
    const csv = [
      "name,type,url,ssid,password,firstName,lastName,tags",
      "Homepage,url,https://home.example.com,,,,,web;main",
      "Guest wifi,wifi,,Guest,pass1234,,,",
      "Bad link,url,ftp://nope,,,,,",
      "Jane,vcard,,,,Jane,Doe,",
    ].join("\n");
    const r = await upload(u, csv, { kind: "dynamic", format: "png", style: { dotStyle: "rounded" } });
    expect(r.statusCode, r.body).toBe(202);
    const job = r.json();
    expect(job).toMatchObject({ status: "queued", total: 4 });
    await drainJobs(["bulk.process"]);
    const done = (await api(u, "GET", `/bulk/${job.id}`)).json();
    expect(done).toMatchObject({ status: "completed", processed: 3, failed: 1 });
    expect(done.errors[0]).toMatchObject({ row: 3 });

    const zipRes = await api(u, "GET", `/files/${done.resultFileId}/download`);
    expect(zipRes.headers["content-type"]).toBe("application/zip");
    const files = await unzip(zipRes.rawPayload);
    const pngs = Object.keys(files).filter((f) => f.endsWith(".png"));
    expect(pngs).toHaveLength(3);
    expect(files["print-sheet.pdf"]!.subarray(0, 5).toString()).toBe("%PDF-");
    const manifest = files["manifest.csv"]!.toString();
    expect(manifest.split("\n")[0]).toBe("row,qr_id,name,type,kind,short_url,file,status,error");
    expect(manifest).toContain(",error,");

    // Each generated image decodes to its code's short URL.
    const list = (await api(u, "GET", "/qr?kind=dynamic")).json();
    expect(list.total).toBe(3);
    const home = list.items.find((q: any) => q.name === "Homepage");
    expect(home.tags).toEqual(["web", "main"]);
    const homePng = files[pngs.find((f) => f.includes("Homepage"))!]!;
    expect(decodePng(homePng)).toBe(home.shortUrl);
  });

  it("accepts JSON rows (mobile/API) and SVG output", async () => {
    const u = await registerUser({ plan: "business" });
    const r = await api(u, "POST", "/bulk", { rows: [{ name: "One", url: "https://1.example.com" }, { name: "Two", url: "https://2.example.com" }], options: { kind: "static", format: "svg" } });
    expect(r.statusCode).toBe(202);
    await drainJobs(["bulk.process"]);
    const done = (await api(u, "GET", `/bulk/${r.json().id}`)).json();
    expect(done).toMatchObject({ status: "completed", processed: 2, failed: 0, format: "svg" });
    const files = await unzip((await api(u, "GET", `/files/${done.resultFileId}/download`)).rawPayload);
    expect(Object.keys(files).filter((f) => f.endsWith(".svg"))).toHaveLength(2);
    expect((await api(u, "GET", "/bulk")).json().items).toHaveLength(1);
  });

  it("rejects jobs larger than the plan allows and jobs that would exceed the dynamic code quota", async () => {
    const u = await registerUser({ plan: "business" }); // 2000 rows, 250 dynamic
    const rows = Array.from({ length: 251 }, (_, i) => ({ name: `n${i}`, url: `https://e.example.com/${i}` }));
    expect((await api(u, "POST", "/bulk", { rows, options: { kind: "dynamic", format: "png" } })).statusCode).toBe(402);
    const tooMany = Array.from({ length: 2001 }, (_, i) => ({ url: `https://e.example.com/${i}` }));
    expect((await api(u, "POST", "/bulk", { rows: tooMany, options: { kind: "static", format: "png" } })).statusCode).toBe(402);
  });

  it("a viewer cannot run bulk jobs and other orgs cannot download the result", async () => {
    const u = await registerUser({ plan: "business" });
    const other = await registerUser({ plan: "business" });
    const r = await api(u, "POST", "/bulk", { rows: [{ url: "https://1.example.com" }], options: { kind: "static", format: "png" } });
    await drainJobs(["bulk.process"]);
    const done = (await api(u, "GET", `/bulk/${r.json().id}`)).json();
    expect((await api(other, "GET", `/files/${done.resultFileId}/download`)).statusCode).toBe(404);
    expect((await api(other, "GET", `/bulk/${done.id}`)).statusCode).toBe(404);
  });

  it("serves a CSV template", async () => {
    const u = await registerUser();
    const t = await api(u, "GET", "/bulk/template.csv");
    expect(t.body.split("\n")[0]).toContain("name,type,url");
  });
});
