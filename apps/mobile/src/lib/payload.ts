import type { QrType } from "@qr/shared";

type V = Record<string, any>;

/** The event form takes local "YYYY-MM-DDTHH:MM"; the API wants ISO timestamps. */
export function toApiPayload(type: QrType, v: V): V {
  if (type === "event") {
    const iso = (x: string) => {
      if (!x) return "";
      const d = new Date(x);
      return Number.isNaN(d.getTime()) ? x : d.toISOString();
    };
    return { ...v, start: iso(v.start), end: v.end ? iso(v.end) : "" };
  }
  if (type === "geo") return { ...v, latitude: Number(v.latitude), longitude: Number(v.longitude) };
  return v;
}

/** Inverse of toApiPayload for editing an existing event. */
export function fromApiPayload(type: QrType, v: V): V {
  if (type !== "event") return v;
  const local = (iso: string) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  return { ...v, start: local(v.start), end: local(v.end ?? "") };
}

/** Tidy a typed time into HH:MM ("9" → "09:00", "930" → "09:30", "7:5" → "07:05", "1730" → "17:30"). Anything else is returned as typed. */
export function normalizeTimeInput(raw: string): string {
  const t = raw.trim().replace(/[.h]/gi, ":");
  let m = t.match(/^(\d{1,2})(?::(\d{1,2}))?$/);
  if (!m && /^\d{3,4}$/.test(t)) m = [t, t.slice(0, t.length - 2), t.slice(-2)] as unknown as RegExpMatchArray;
  if (!m) return raw;
  const h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (h > 23 || min > 59) return raw;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}
