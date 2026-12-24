import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DYNAMIC_ONLY_TYPES, encodeContent, normalizeStyle, PAGE_TEMPLATES, QR_TYPE_LABELS, QR_TYPES, type PageTemplate, type QrKind, type QrStyleInput, type QrType } from "@qr/shared";
import { useSearchParams } from "react-router-dom";
import { OrgRefFields, useOrgRefs } from "../components/OrgRefs";
import { api, useSession } from "../lib/session";
import { Button, Card, Field, Input, PageHeader, Select, useToast } from "../components/ui";
import { ContentForm, DEFAULT_PAYLOADS, validatePayload } from "../components/ContentForm";
import { Studio } from "../components/Studio";
import { hasScanPage } from "../components/PageTemplates";
import { errorMessage, isPlanLimit } from "../lib/util";

export const ICONS: Record<QrType, string> = { url: "🔗", text: "✎", email: "✉", phone: "☎", sms: "💬", wifi: "📶", vcard: "👤", geo: "📍", event: "📅", product: "🏷", social: "♥", document: "📄", poll: "📊", pay: "💳", menu: "🍽", review: "⭐", loyalty: "🎁", verify: "🛡", attendance: "🕘", ticket: "🎟", inventory: "📦", queue: "🔢", business: "🏪" };
const DESCRIPTIONS: Record<QrType, string> = {
  url: "Open a website or landing page", text: "Show a short message", email: "Start an email", phone: "Call a number", sms: "Send a text message",
  wifi: "Join a Wi-Fi network", vcard: "Save a contact", geo: "Open a map location", event: "Add to calendar",
  product: "Product page with photos, specs and documents", social: "All your social links on one page", document: "Share a PDF menu, brochure or certificate",
  poll: "Meeting polls and feedback, answered without sign-in",
  pay: "Customers pay your Till or Paybill by M-Pesa",
  menu: "Menu with table ordering and M-Pesa payment",
  queue: "Take-a-number queue with SMS alerts",
  inventory: "Label stock and equipment; staff update them by scanning",
  ticket: "Sell event tickets by M-Pesa and check them in at the gate",
  attendance: "Staff clock in and out with their phones; timesheets",
  verify: "Anti-counterfeit labels buyers scan to check a product is genuine",
  loyalty: "Digital stamp card customers keep on their phone",
  review: "Customer ratings and complaints, with alerts",
  business: "Your business on one page: hours, contact, location, socials",
};

/** URL codes call the two kinds "tracked link" and "direct link", which says plainly what a scan does. */
export function kindLabel(type: QrType, k: QrKind) {
  if (type === "url") return k === "dynamic" ? "Tracked link" : "Direct link";
  return k === "dynamic" ? "Dynamic" : "Static";
}

export function kindDescription(type: QrType, k: QrKind) {
  if (type === "url") {
    return k === "dynamic"
      ? "Scans open your website instantly through a short link, so you can count scans and change the website after printing."
      : "The code holds your website address itself. Phones open it with nothing in between, but scans aren't tracked and the link can't be changed.";
  }
  return k === "dynamic" ? "Editable after printing, with scan analytics. Uses a short link." : "Content is encoded directly. Can't be changed or tracked.";
}

export default function CreateCode() {
  const s = useSession();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [params] = useSearchParams();
  const initialType = (QR_TYPES as readonly string[]).includes(params.get("type") ?? "") ? (params.get("type") as QrType) : "url";
  const [type, setType] = useState<QrType>(initialType);
  const [payload, setPayload] = useState<Record<string, any>>(() => ({ ...DEFAULT_PAYLOADS[initialType], ...(params.get("productId") ? { productId: params.get("productId") } : {}) }));
  const [refs, setRefs] = useState<{ campaignId: string; branchId: string; clientId: string; category: string }>({ campaignId: params.get("campaignId") ?? "", branchId: s.scope?.branchIds?.[0] ?? "", clientId: s.scope?.clientIds?.[0] ?? "", category: "" });
  const orgRefs = useOrgRefs();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<QrKind>("dynamic");
  const [folderId, setFolderId] = useState("");
  const [pageTemplate, setPageTemplate] = useState<PageTemplate | "">("");
  const [tags, setTags] = useState("");
  const [style, setStyle] = useState<QrStyleInput>(normalizeStyle({}));
  const [step, setStep] = useState<1 | 2>(1);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const folders = useQuery({ queryKey: ["folders", s.org?.id], queryFn: () => api.folders() });

  const errors = useMemo(() => validatePayload(type, payload), [type, payload]);
  const valid = Object.keys(errors).length === 0;
  const previewContent = useMemo(() => {
    if (kind === "dynamic") return `${window.location.origin}/r/PREVIEW`;
    if (!valid) return "https://example.com";
    try { return encodeContent(type, payload); } catch { return "https://example.com"; }
  }, [kind, valid, type, payload]);

  if (!s.can("qr:write")) return <p className="text-slate-600">Your role can view codes but not create them. Ask an admin for editor access.</p>;

  const pickType = (t: QrType) => { setType(t); setPayload(DEFAULT_PAYLOADS[t]); setShowErrors(false); if (DYNAMIC_ONLY_TYPES.includes(t)) setKind("dynamic"); };
  const dynamicOnly = DYNAMIC_ONLY_TYPES.includes(type);

  const save = async () => {
    setShowErrors(true);
    if (!valid) { setStep(1); return; }
    setBusy(true);
    try {
      const qr = await api.createQr({
        name: name.trim() || `${QR_TYPE_LABELS[type]} code`,
        type, kind, payload, style,
        pageTemplate: kind === "dynamic" && hasScanPage(type) && pageTemplate ? pageTemplate : null,
        folderId: folderId || null,
        tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
        campaignId: refs.campaignId || null, branchId: refs.branchId || null, clientId: refs.clientId || null, category: refs.category || null,
      });
      qc.invalidateQueries({ queryKey: ["qr"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
      toast("QR code created");
      nav(`/codes/${qr.id}`);
    } catch (e) {
      toast(errorMessage(e), "error");
      if (isPlanLimit(e)) nav("/billing");
    } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Create a QR code" subtitle={step === 1 ? "Step 1 of 2: content" : "Step 2 of 2: design"}
        actions={<>
          {step === 2 && <Button variant="secondary" onClick={() => setStep(1)}>← Back</Button>}
          {step === 1 ? <Button onClick={() => { setShowErrors(true); if (valid) setStep(2); }}>Next: design →</Button> : <Button loading={busy} onClick={save}>Create QR code</Button>}
        </>} />
      {step === 1 ? (
        <div className="space-y-6">
          <Card title="What should the code do?">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {QR_TYPES.map((t) => (
                <button key={t} type="button" onClick={() => pickType(t)} aria-pressed={type === t}
                  className={`rounded-lg border p-3 text-left transition ${type === t ? "border-blue-600 bg-blue-50 ring-1 ring-blue-600" : "border-slate-200 hover:border-slate-300"}`}>
                  <div className="text-xl" aria-hidden>{ICONS[t]}</div>
                  <div className="mt-1 text-sm font-semibold">{QR_TYPE_LABELS[t]}</div>
                  <div className="text-xs text-slate-500">{DESCRIPTIONS[t]}</div>
                </button>
              ))}
            </div>
          </Card>
          <div className={`grid gap-6 ${type === "business" ? "" : "lg:grid-cols-[1fr_320px]"}`}>
            <Card title={type === "business" ? "Add content to the Business Page" : "Content"}>
              <ContentForm type={type} value={payload} onChange={setPayload} errors={errors} showErrors={showErrors} />
              {type === "product" && payload.productId && <p className="mt-3 text-xs text-slate-500">Tip: you can also create the code from the product page.</p>}
              {type === "pay" && <p className="mt-3 text-xs text-slate-500">After you print it, customers scan the code, enter their phone number and approve the M-Pesa prompt. Each payment shows up under Payments.</p>}
            </Card>
            <Card title="Settings">
              <div className="space-y-4">
                <Field label={type === "business" ? "QR code name" : "Name"} hint="Only you see this."><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={`${QR_TYPE_LABELS[type]} code`} maxLength={120} /></Field>
                <Field label="Type of code">
                  <div className="space-y-2">
                    {(["dynamic", "static"] as const).map((k) => (
                      <label key={k} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${kind === k ? "border-blue-600 bg-blue-50" : "border-slate-200"} ${k === "static" && dynamicOnly ? "opacity-50" : ""}`}>
                        <input type="radio" name="kind" checked={kind === k} disabled={k === "static" && dynamicOnly} onChange={() => setKind(k)} className="mt-1" />
                        <span className="text-sm"><b>{kindLabel(type, k)}</b><br /><span className="text-slate-600">{kindDescription(type, k)}</span></span>
                      </label>
                    ))}
                  </div>
                  {type === "url" && kind === "static" && (
                    <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
                      Direct links skip QR Nexus completely. You give up scan counts and analytics, and you can't change the website after printing: a new link means printing a new code.
                    </p>
                  )}
                </Field>
                {kind === "dynamic" && hasScanPage(type) && (
                  <Field label="Scan page design" hint="What people see after scanning. Change it any time.">
                    <Select value={pageTemplate} onChange={(e) => setPageTemplate(e.target.value as PageTemplate | "")}>
                      <option value="">Workspace default</option>
                      {PAGE_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}: {t.description}</option>)}
                    </Select>
                  </Field>
                )}
                <Field label="Folder">
                  <Select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
                    <option value="">No folder</option>
                    {folders.data?.items.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </Select>
                </Field>
                <Field label="Tags" hint="Comma separated"><Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="print, spring-campaign" /></Field>
                <OrgRefFields refs={orgRefs} value={refs} onChange={setRefs} />
              </div>
            </Card>
          </div>
        </div>
      ) : (
        <>
          {kind === "dynamic" && <p className="mb-4 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">The preview uses a placeholder link. Your code gets its own short link when you create it; download it from the next page.</p>}
          <Studio content={previewContent} value={style} onChange={setStyle} name={name || "qr-code"} exportable={kind === "static"} />
        </>
      )}
    </>
  );
}
