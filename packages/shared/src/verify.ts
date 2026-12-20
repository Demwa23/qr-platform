import { z } from "zod";

/**
 * Anti-counterfeit product verification. The brand prints one label per item, each with its own serial (and
 * optionally a scratch-off PIN). Buyers scan it to see whether the item is genuine; repeated checks of the same serial
 * from different phones, used PINs and unknown serials are flagged as suspicious.
 */

const httpUrl = z.string().trim().max(500).refine((v) => {
  try { const u = new URL(v); return u.protocol === "https:" || u.protocol === "http:"; } catch { return false; }
}, "Must be a valid http(s) link");

export const verifyPayload = z.object({
  /** Product (or product range) name shown on the result page. */
  title: z.string().trim().min(1, "Enter the product name").max(100),
  brand: z.string().trim().max(80).optional().default(""),
  description: z.string().trim().max(400).optional().default(""),
  /** Warn once a serial (without PIN) has been checked on more than this many different phones. */
  warnAfterDevices: z.number().int().min(1, "At least 1").max(20, "At most 20").optional().default(3),
  allowReports: z.boolean().optional().default(true),
  supportPhone: z.string().trim().max(30).optional().default(""),
  /** "Where to buy genuine" link shown with warnings. */
  buyUrl: httpUrl.or(z.literal("")).optional().default(""),
});
export type VerifyPayload = z.infer<typeof verifyPayload>;

/** Crockford base32 (no I, L, O, U): easy to read off a label and type in. */
export const SERIAL_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** 10 characters (50 bits) shown as XXXXX-XXXXX. */
export const SERIAL_LENGTH = 10;
export const MAX_BATCH_SIZE = 5000;
export const LABELS_PER_PDF = 600;

/** Normalise what a buyer typed: upper case, drop spaces and dashes, read O as 0 and I/L as 1. */
export function normalizeSerial(raw: string): string | null {
  const s = String(raw ?? "").toUpperCase().replace(/[\s-]+/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (s.length !== SERIAL_LENGTH) return null;
  for (const ch of s) if (!SERIAL_ALPHABET.includes(ch)) return null;
  return s;
}
export const formatSerial = (s: string) => `${s.slice(0, 5)}-${s.slice(5)}`;

export const verifyBatchInput = z.object({
  label: z.string().trim().min(1, "Name this batch").max(80),
  quantity: z.number({ error: "Enter how many labels" }).int().min(1, "At least 1 label").max(MAX_BATCH_SIZE, `At most ${MAX_BATCH_SIZE.toLocaleString("en-KE")} labels per batch`),
  withPin: z.boolean().optional().default(false),
  lot: z.string().trim().max(60).optional().default(""),
  expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-06-30").or(z.literal("")).optional().default(""),
});
export type VerifyBatchInput = z.input<typeof verifyBatchInput>;

export const VERIFY_RESULTS = ["genuine", "warning", "pin_wrong", "void", "unknown"] as const;
export type VerifyResult = (typeof VERIFY_RESULTS)[number];
export const VERIFY_RESULT_LABELS: Record<VerifyResult, string> = {
  genuine: "Genuine", warning: "Suspicious", pin_wrong: "Wrong PIN", void: "Cancelled code", unknown: "Unknown serial",
};

export interface VerifyBatch {
  id: string;
  label: string;
  quantity: number;
  withPin: boolean;
  lot: string | null;
  expiresOn: string | null;
  voided: boolean;
  checked: number;
  flagged: number;
  createdAt: string;
}

export interface VerifySerial {
  serial: string;
  batchId: string;
  batchLabel: string;
  withPin: boolean;
  voided: boolean;
  checks: number;
  devices: number;
  firstCheckedAt: string | null;
  lastCheckedAt: string | null;
  pinUsedAt: string | null;
}

export interface VerifyCheck { id: string; serial: string; result: VerifyResult; batchLabel: string | null; country: string | null; createdAt: string }

export const REPORT_STATUSES = ["new", "investigating", "closed"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export interface VerifyReport { id: string; serial: string | null; place: string | null; phone: string | null; comment: string | null; status: ReportStatus; createdAt: string }

export interface VerifySummary {
  serials: number;
  serialsLimit: number;
  batches: number;
  checked: number;
  checksThisMonth: number;
  genuine30d: number;
  flagged30d: number;
  unknown30d: number;
  openReports: number;
}
