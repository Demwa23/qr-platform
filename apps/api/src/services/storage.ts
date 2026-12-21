import fs from "node:fs/promises";
import path from "node:path";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { config } from "../config.js";
import { system } from "../db.js";

export interface Storage {
  put(key: string, data: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
  /** Whether the bytes for this key are still there. */
  exists(key: string): Promise<boolean>;
}

function safeKey(key: string): string {
  if (!/^[a-zA-Z0-9/_.-]+$/.test(key) || key.includes("..")) throw new Error("Invalid storage key");
  return key;
}

class LocalStorage implements Storage {
  constructor(private root: string) {}
  private p(key: string) { return path.join(path.resolve(this.root), safeKey(key)); }
  async put(key: string, data: Buffer) {
    const file = this.p(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
  }
  async get(key: string) { return fs.readFile(this.p(key)); }
  async remove(key: string) { await fs.rm(this.p(key), { force: true }); }
  async exists(key: string) { return fs.access(this.p(key)).then(() => true, () => false); }
}

class S3Storage implements Storage {
  private client: S3Client;
  constructor(private bucket: string) {
    this.client = new S3Client({
      region: config.S3_REGION ?? "auto",
      endpoint: config.S3_ENDPOINT,
      forcePathStyle: !!config.S3_ENDPOINT,
      credentials: config.S3_ACCESS_KEY_ID ? { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY ?? "" } : undefined,
    });
  }
  async put(key: string, data: Buffer, mime: string) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: safeKey(key), Body: data, ContentType: mime }));
  }
  async get(key: string) {
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: safeKey(key) }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }
  async remove(key: string) { await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: safeKey(key) })); }
  async exists(key: string) {
    return this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: safeKey(key) })).then(() => true, () => false);
  }
}

/**
 * File bytes in PostgreSQL (table file_blobs). For hosts without a lasting disk, such as Render's free plan.
 * Reads fall back to the local directory, so files written there before the switch still load while the disk lasts.
 */
export class DbStorage implements Storage {
  private local: LocalStorage;
  constructor(dir: string) { this.local = new LocalStorage(dir); }
  async put(key: string, data: Buffer, mime: string) {
    await system((db) => db.query(
      `INSERT INTO file_blobs (key, mime, data) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, created_at = now()`,
      [safeKey(key), mime, data],
    ));
  }
  async get(key: string) {
    const r = await system((db) => db.query<{ data: Buffer }>(`SELECT data FROM file_blobs WHERE key = $1`, [safeKey(key)]));
    if (r.rows[0]) return r.rows[0].data;
    return this.local.get(key);
  }
  async remove(key: string) {
    await system((db) => db.query(`DELETE FROM file_blobs WHERE key = $1`, [safeKey(key)]));
    await this.local.remove(key);
  }
  async exists(key: string) {
    const r = await system((db) => db.query(`SELECT 1 FROM file_blobs WHERE key = $1`, [safeKey(key)]));
    return r.rowCount ? true : this.local.exists(key);
  }
}

function make(): Storage {
  if (config.STORAGE_DRIVER === "db") return new DbStorage(config.STORAGE_DIR);
  if (config.STORAGE_DRIVER === "s3") {
    if (!config.S3_BUCKET) throw new Error("S3_BUCKET is required when STORAGE_DRIVER=s3");
    return new S3Storage(config.S3_BUCKET);
  }
  return new LocalStorage(config.STORAGE_DIR);
}

export const storage: Storage = make();
