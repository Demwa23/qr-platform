import crypto from "node:crypto";
import { config } from "../config.js";

/**
 * Field-level encryption for third-party credentials (shops' Daraja keys). AES-256-GCM with a random IV per value;
 * the auth tag makes tampering detectable. Stored as "v1:<iv>:<tag>:<ciphertext>" in base64.
 */

function loadKey(): Buffer {
  const raw = config.PAYMENT_CREDENTIALS_KEY?.trim();
  if (raw) {
    const k = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (k.length !== 32) throw new Error("PAYMENT_CREDENTIALS_KEY must be 32 bytes (64 hex characters or 44 base64 characters)");
    return k;
  }
  return Buffer.from(crypto.hkdfSync("sha256", config.JWT_SECRET, "qr-nexus", "payment-credentials-v1", 32));
}

let key: Buffer | null = null;
const getKey = () => (key ??= loadKey());

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", getKey(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${enc.toString("base64")}`;
}

export function decryptSecret(stored: string): string {
  const [v, iv, tag, data] = stored.split(":");
  if (v !== "v1" || !iv || !tag || data === undefined) throw new Error("Unsupported secret format");
  const d = crypto.createDecipheriv("aes-256-gcm", getKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
}

/** For tests that change the key. */
export function resetSecretKey() { key = null; }
