import { payloadSchemas, type QrType } from "@qr/shared";
import { Field, Input, Select, Textarea } from "./ui";

export const DEFAULT_PAYLOADS: Record<QrType, Record<string, unknown>> = {
  url: { url: "https://" },
  text: { text: "" },
  email: { to: "", subject: "", body: "" },
  phone: { number: "" },
  sms: { number: "", message: "" },
  wifi: { ssid: "", password: "", encryption: "WPA", hidden: false },
  vcard: { firstName: "", lastName: "", organization: "", title: "", phone: "", mobile: "", email: "", website: "", address: "", note: "" },
  geo: { latitude: 0, longitude: 0, label: "" },
  event: { title: "", start: "", end: "", location: "", description: "" },
};

/** Validate with the same schema the API uses; returns field → message. */
export function validatePayload(type: QrType, payload: Record<string, unknown>): Record<string, string> {
  const r = (payloadSchemas[type] as any).safeParse(payload);
  if (r.success) return {};
  const out: Record<string, string> = {};
  for (const i of r.error.issues) out[String(i.path[0] ?? "_")] ??= i.message;
  return out;
}

const toLocalInput = (iso: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 16);
};
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : "");

export function ContentForm({ type, value, onChange, errors, showErrors }: { type: QrType; value: Record<string, any>; onChange: (v: Record<string, any>) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const text = (k: string, label: string, props: Record<string, unknown> = {}) => (
    <Field label={label} error={err(k)}><Input value={value[k] ?? ""} onChange={(e) => set(k, e.target.value)} {...props} /></Field>
  );
  switch (type) {
    case "url":
      return text("url", "Website URL", { type: "url", placeholder: "https://example.com", inputMode: "url" });
    case "text":
      return <Field label="Text" error={err("text")} hint={`${String(value.text ?? "").length}/2000`}><Textarea rows={5} maxLength={2000} value={value.text ?? ""} onChange={(e) => set("text", e.target.value)} /></Field>;
    case "email":
      return <div className="space-y-4">{text("to", "Email address", { type: "email" })}{text("subject", "Subject")}<Field label="Message"><Textarea rows={3} value={value.body ?? ""} onChange={(e) => set("body", e.target.value)} /></Field></div>;
    case "phone":
      return text("number", "Phone number", { type: "tel", placeholder: "+254 700 000000" });
    case "sms":
      return <div className="space-y-4">{text("number", "Phone number", { type: "tel" })}<Field label="Message"><Textarea rows={3} maxLength={500} value={value.message ?? ""} onChange={(e) => set("message", e.target.value)} /></Field></div>;
    case "wifi":
      return (
        <div className="grid gap-4 sm:grid-cols-2">
          {text("ssid", "Network name (SSID)")}
          <Field label="Security"><Select value={value.encryption ?? "WPA"} onChange={(e) => set("encryption", e.target.value)}><option value="WPA">WPA/WPA2/WPA3</option><option value="WEP">WEP</option><option value="nopass">None (open)</option></Select></Field>
          {value.encryption !== "nopass" && text("password", "Password")}
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={!!value.hidden} onChange={(e) => set("hidden", e.target.checked)} /> Hidden network</label>
        </div>
      );
    case "vcard":
      return (
        <div className="grid gap-4 sm:grid-cols-2">
          {text("firstName", "First name")}{text("lastName", "Last name")}
          {text("organization", "Company")}{text("title", "Job title")}
          {text("phone", "Work phone", { type: "tel" })}{text("mobile", "Mobile", { type: "tel" })}
          {text("email", "Email", { type: "email" })}{text("website", "Website", { type: "url" })}
          <div className="sm:col-span-2">{text("address", "Address")}</div>
          <div className="sm:col-span-2"><Field label="Note"><Textarea rows={2} value={value.note ?? ""} onChange={(e) => set("note", e.target.value)} /></Field></div>
          {showErrors && errors._ && <p className="text-xs text-red-600 sm:col-span-2">{errors._}</p>}
        </div>
      );
    case "geo":
      return (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Latitude" error={err("latitude")}><Input type="number" step="any" value={value.latitude ?? 0} onChange={(e) => set("latitude", e.target.value === "" ? "" : Number(e.target.value))} /></Field>
          <Field label="Longitude" error={err("longitude")}><Input type="number" step="any" value={value.longitude ?? 0} onChange={(e) => set("longitude", e.target.value === "" ? "" : Number(e.target.value))} /></Field>
          <div className="sm:col-span-2">{text("label", "Place name (optional)")}</div>
          <button type="button" className="text-left text-sm text-blue-600 sm:col-span-2" onClick={() => navigator.geolocation?.getCurrentPosition((p) => onChange({ ...value, latitude: +p.coords.latitude.toFixed(6), longitude: +p.coords.longitude.toFixed(6) }))}>Use my current location</button>
        </div>
      );
    case "event":
      return (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">{text("title", "Event title")}</div>
          <Field label="Starts" error={err("start")}><Input type="datetime-local" value={toLocalInput(value.start)} onChange={(e) => set("start", fromLocalInput(e.target.value))} /></Field>
          <Field label="Ends" error={err("end") ?? (showErrors ? errors._ : undefined)}><Input type="datetime-local" value={toLocalInput(value.end)} onChange={(e) => set("end", fromLocalInput(e.target.value))} /></Field>
          <div className="sm:col-span-2">{text("location", "Location")}</div>
          <div className="sm:col-span-2"><Field label="Description"><Textarea rows={3} value={value.description ?? ""} onChange={(e) => set("description", e.target.value)} /></Field></div>
        </div>
      );
  }
}
