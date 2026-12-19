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
