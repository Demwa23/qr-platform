import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { config } from "../config.js";
import { one, type Db } from "../db.js";
import { badRequest } from "../errors.js";
import { storage } from "./storage.js";

export type UploadPurpose = "image" | "document" | "logo";

/** Allowed content, identified by magic bytes (the client's filename and MIME type are not trusted). */
const SIGNATURES: { mime: string; ext: string; kinds: UploadPurpose[]; test: (b: Buffer) => boolean }[] = [
  { mime: "image/png", ext: "png", kinds: ["image", "logo"], test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/jpeg", ext: "jpg", kinds: ["image", "logo"], test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/webp", ext: "webp", kinds: ["image", "logo"], test: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
  { mime: "application/pdf", ext: "pdf", kinds: ["document"], test: (b) => b.subarray(0, 5).toString("latin1") === "%PDF-" },
];

export function sniff(buf: Buffer, purpose: UploadPurpose) {
  const sig = SIGNATURES.find((s) => s.test(buf));
  if (!sig || !sig.kinds.includes(purpose))
    throw badRequest(purpose === "document" ? "Upload a PDF document" : "Upload a PNG, JPEG or WebP image (SVG and other formats are not accepted)");
  return sig;
}

/** Pixel size from PNG / JPEG / WebP headers, without decoding the image. */
export function imageSize(buf: Buffer, mime: string): { width: number; height: number } | null {
  try {
    if (mime === "image/png") return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (mime === "image/webp") {
      const chunk = buf.subarray(12, 16).toString("latin1");
      if (chunk === "VP8X") return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      if (chunk === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      if (chunk === "VP8L") { const b = buf.readUInt32LE(21); return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }; }
      return null;
    }
    if (mime === "image/jpeg") {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) return null;
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        i += 2 + len;
      }
    }
  } catch { /* fall through */ }
  return null;
}

const MAX_PIXELS = 50_000_000;

/** Validate and store one upload for an org. Returns the files row. */
export async function storeUpload(db: Db, orgId: string, userId: string | null, purpose: UploadPurpose, filename: string, data: Buffer) {
  const max = purpose === "document" ? config.UPLOAD_MAX_DOCUMENT_BYTES : config.UPLOAD_MAX_IMAGE_BYTES;
  if (!data.length) throw badRequest("The file is empty");
  if (data.length > max) throw badRequest(`Files must be under ${Math.round(max / 1024 / 1024)} MB`);
  const sig = sniff(data, purpose);
  let dims: { width: number; height: number } | null = null;
  if (sig.mime.startsWith("image/")) {
    dims = imageSize(data, sig.mime);
    if (!dims || dims.width < 1 || dims.height < 1 || dims.width * dims.height > MAX_PIXELS) throw badRequest("The image could not be read or is too large");
  }
  if (sig.mime === "application/pdf" && /\/(JavaScript|JS|Launch|EmbeddedFile)\b/.test(data.toString("latin1")))
    throw badRequest("PDFs with scripts, launch actions or embedded files are not accepted");
  const hash = crypto.createHash("sha256").update(data).digest("hex");
  const safeName = (filename || `upload.${sig.ext}`).replace(/[^\w.\- ]+/g, "_").replace(/\.[^.]*$/, "").slice(0, 80) + `.${sig.ext}`;
  const key = `${orgId}/${purpose}/${crypto.randomUUID()}.${sig.ext}`;
  await storage.put(key, data, sig.mime);
  return one(
    db,
    `INSERT INTO files (org_id, kind, filename, mime, size_bytes, storage_key, created_by, sha256, width, height)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [orgId, purpose, safeName, sig.mime, data.length, key, userId, hash, dims?.width ?? null, dims?.height ?? null],
  );
}

/** Read exactly one file part from a multipart request (field `file`), plus simple text fields. */
export async function readSingleFile(req: FastifyRequest, maxBytes: number): Promise<{ filename: string; data: Buffer; fields: Record<string, string> }> {
  if (!req.isMultipart()) throw badRequest("Send the file as multipart/form-data in the `file` field");
  let file: { filename: string; data: Buffer } | null = null;
  const fields: Record<string, string> = {};
  for await (const part of req.parts({ limits: { fileSize: maxBytes, files: 1, fields: 10 } })) {
    if (part.type === "file") {
      const data = await part.toBuffer();
      if ((part.file as any).truncated) throw badRequest(`Files must be under ${Math.round(maxBytes / 1024 / 1024)} MB`);
      file = { filename: part.filename, data };
    } else fields[part.fieldname] = String(part.value).slice(0, 500);
  }
  if (!file) throw badRequest("Attach a file in the `file` field");
  return { ...file, fields };
}

export const fileUrl = (fileId: string) => `/api/v1/files/${fileId}/download`;
