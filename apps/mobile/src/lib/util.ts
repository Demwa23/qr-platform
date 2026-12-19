import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { ApiRequestError } from "@qr/shared";
import { API_BASE, authHeaders } from "./session";

export const isPlanLimit = (e: unknown) => e instanceof ApiRequestError && e.status === 402;
export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");
export const fmtDateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");
export const fmtMoney = (amount: number, currency: string) =>
  currency.toLowerCase() === "usd" ? `$${(amount / 100).toFixed(2)}` : `${currency.toUpperCase()} ${amount.toLocaleString()}`;
export const limitText = (n: number) => (n < 0 ? "Unlimited" : n.toLocaleString());
export const deviceTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const slug = (v: string) => v.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "qr-code";
export const statusTone = (st: string) => (st === "active" ? "success" : st === "paused" ? "warn" : "neutral") as "success" | "warn" | "neutral";

const MIME = { png: "image/png", svg: "image/svg+xml", pdf: "application/pdf", csv: "text/csv" } as const;

/** Download an authenticated API file into the cache and open the native share sheet. */
export async function downloadAndShare(path: string, filename: string, kind: keyof typeof MIME) {
  const dest = new File(Paths.cache, filename);
  const file = await File.downloadFileAsync(`${API_BASE}/api/v1${path}`, dest, { headers: await authHeaders(), idempotent: true });
  if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing is not available on this device");
  await Sharing.shareAsync(file.uri, { mimeType: MIME[kind], dialogTitle: filename });
}

export { shortCodeFrom } from "./links";

/** Upload a local file (from the document or image picker) as multipart form data; React Native sends it by uri. */
export async function uploadNative<T = any>(path: string, file: { uri: string; name: string; mimeType: string }, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append("file", { uri: file.uri, name: file.name, type: file.mimeType } as unknown as Blob);
  const res = await fetch(`${API_BASE}/api/v1${path}`, { method: "POST", headers: await authHeaders(), body: form });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiRequestError(res.status, body.error ?? "error", body.message ?? `Upload failed (${res.status})`, body.details);
  return body as T;
}
