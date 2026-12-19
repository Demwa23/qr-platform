import { ApiRequestError } from "@qr/shared";

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const errorMessage = (e: unknown) =>
  e instanceof ApiRequestError ? e.message : e instanceof Error ? e.message : "Something went wrong";

export const isPlanLimit = (e: unknown) => e instanceof ApiRequestError && e.status === 402;

export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");
export const fmtDateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");
export const fmtNum = (n: number) => new Intl.NumberFormat().format(n);
export const fmtMoney = (amount: number, currency: string) =>
  currency.toLowerCase() === "usd" ? `$${(amount / 100).toFixed(2)}` : `${currency.toUpperCase()} ${fmtNum(amount)}`;
export const limitText = (n: number) => (n < 0 ? "Unlimited" : fmtNum(n));
export const browserTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const slug = (s: string) => s.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "qr-code";
