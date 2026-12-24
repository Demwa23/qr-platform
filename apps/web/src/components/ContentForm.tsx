import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { SOCIAL_NETWORKS, type QrType } from "@qr/shared";
import { Button, Field, Input, Select, Textarea, useToast } from "./ui";
import { api, useSession } from "../lib/session";
import { errorMessage } from "../lib/util";
import { PollBuilder } from "./PollBuilder";
import { CardForm } from "./CardForm";
import { BusinessForm } from "./BusinessForm";
import { PayForm } from "./PayForm";
import { MenuBuilder } from "../features/menu";
import { QueueForm } from "../features/queue";
import { InventoryForm } from "../features/inventory";
import { TicketForm } from "../features/tickets";
import { AttendanceForm } from "../features/attendance";
import { VerifyForm } from "../features/verify";
import { LoyaltyForm } from "../features/loyalty";
import { ReviewForm } from "../features/reviews";

const NETWORK_LABELS: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", x: "X (Twitter)", tiktok: "TikTok", linkedin: "LinkedIn", youtube: "YouTube", whatsapp: "WhatsApp", telegram: "Telegram", website: "Website", other: "Other link" };

function ProductPicker({ value, onChange, error }: { value: string; onChange: (id: string) => void; error?: string }) {
  const s = useSession();
  const products = useQuery({ queryKey: ["products", s.org?.id, "picker"], queryFn: () => api.products({ pageSize: 100 }) });
  return (
    <div className="space-y-2">
      <Field label="Product" error={error} hint={<>The code opens a hosted product page. <Link className="text-blue-600" to="/products">Manage products</Link></>}>
        <Select value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose a product…</option>
          {products.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}{p.sku ? ` (${p.sku})` : ""}{p.qrId ? " · has a code" : ""}</option>)}
        </Select>
      </Field>
      {products.data && products.data.items.length === 0 && <p className="text-sm text-slate-600">No products yet. <Link className="text-blue-600" to="/products?new=1">Create your first product</Link>.</p>}
    </div>
  );
}

function DocumentUpload({ value, onChange, error }: { value: Record<string, any>; onChange: (v: Record<string, any>) => void; error?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Field label="PDF document" error={error} hint={value.fileName ? `Uploaded: ${value.fileName}` : "PDF up to 15 MB. It opens in the browser when scanned."}>
      <div className="flex items-center gap-3">
        <input type="file" accept="application/pdf,.pdf" aria-label="PDF document" disabled={busy} className="text-sm" onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setBusy(true);
          try {
            const up = await api.uploadFile(f, f.name, "document");
            onChange({ ...value, fileId: up.id, fileName: up.filename, title: value.title || f.name.replace(/\.pdf$/i, "") });
            toast("Document uploaded");
          } catch (err) { toast(errorMessage(err), "error"); } finally { setBusy(false); e.target.value = ""; }
        }} />
        {busy && <span className="text-sm text-slate-500">Uploading…</span>}
      </div>
    </Field>
  );
}

export { DEFAULT_PAYLOADS, validatePayload } from "@qr/shared";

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
      return <CardForm value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "geo":
      return (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Latitude" error={err("latitude")}><Input type="number" step="any" value={value.latitude ?? 0} onChange={(e) => set("latitude", e.target.value === "" ? "" : Number(e.target.value))} /></Field>
          <Field label="Longitude" error={err("longitude")}><Input type="number" step="any" value={value.longitude ?? 0} onChange={(e) => set("longitude", e.target.value === "" ? "" : Number(e.target.value))} /></Field>
          <div className="sm:col-span-2">{text("label", "Place name (optional)")}</div>
          <button type="button" className="text-left text-sm text-blue-600 sm:col-span-2" onClick={() => navigator.geolocation?.getCurrentPosition((p) => onChange({ ...value, latitude: +p.coords.latitude.toFixed(6), longitude: +p.coords.longitude.toFixed(6) }))}>Use my current location</button>
        </div>
      );
    case "business":
      return <BusinessForm value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "poll":
      return <PollBuilder value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "pay":
      return <PayForm value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "menu":
      return <MenuBuilder value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "queue":
      return <QueueForm value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "inventory":
      return <InventoryForm value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "ticket":
      return <TicketForm value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "attendance":
      return <AttendanceForm value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "verify":
      return <VerifyForm value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "loyalty":
      return <LoyaltyForm value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "review":
      return <ReviewForm value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "product":
      return <ProductPicker value={value.productId} onChange={(id) => set("productId", id)} error={err("productId")} />;
    case "document":
      return (
        <div className="space-y-4">
          <DocumentUpload value={value} onChange={onChange} error={err("fileId")} />
          {text("title", "Title", { maxLength: 150 })}
          <Field label="Description (optional)"><Textarea rows={2} maxLength={500} value={value.description ?? ""} onChange={(e) => set("description", e.target.value)} /></Field>
        </div>
      );
    case "social": {
      const links: { network: string; label?: string; url: string }[] = value.links ?? [];
      const setLink = (i: number, patch: Record<string, string>) => set("links", links.map((l, j) => (j === i ? { ...l, ...patch } : l)));
      return (
        <div className="space-y-4">
          {text("title", "Page title", { maxLength: 100, placeholder: "Follow us" })}
          <Field label="Short description (optional)"><Textarea rows={2} maxLength={300} value={value.description ?? ""} onChange={(e) => set("description", e.target.value)} /></Field>
          <div className="space-y-2">
            <div className="text-sm font-medium text-slate-700">Links</div>
            {links.map((l, i) => (
              <div key={i} className="grid gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-[140px_1fr_1fr_auto]">
                <Select aria-label="Network" value={l.network} onChange={(e) => setLink(i, { network: e.target.value })}>{SOCIAL_NETWORKS.map((n) => <option key={n} value={n}>{NETWORK_LABELS[n]}</option>)}</Select>
                <Input aria-label="Link URL" type="url" placeholder="https://…" value={l.url} onChange={(e) => setLink(i, { url: e.target.value })} />
                <Input aria-label="Button label" placeholder="Button label (optional)" maxLength={60} value={l.label ?? ""} onChange={(e) => setLink(i, { label: e.target.value })} />
                <Button variant="ghost" aria-label="Remove link" onClick={() => set("links", links.filter((_, j) => j !== i))} disabled={links.length <= 1}>✕</Button>
              </div>
            ))}
            {showErrors && (errors.links || Object.entries(errors).find(([k]) => k.startsWith("links"))?.[1]) && <p className="text-xs text-red-600">{errors.links ?? Object.entries(errors).find(([k]) => k.startsWith("links"))?.[1]}</p>}
            <Button variant="secondary" disabled={links.length >= 12} onClick={() => set("links", [...links, { network: "website", label: "", url: "" }])}>+ Add link</Button>
          </div>
        </div>
      );
    }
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
