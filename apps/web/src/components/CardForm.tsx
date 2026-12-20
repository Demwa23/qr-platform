import { useState } from "react";
import { CARD_COLORS, CARD_SOCIAL_LABELS, CARD_SOCIALS, CARD_TEMPLATES, type CardTemplate } from "@qr/shared";
import { Button, Field, Input, Select, Textarea, useToast } from "./ui";
import { AuthImage } from "./AuthFile";
import { api } from "../lib/session";
import { errorMessage } from "../lib/util";

type V = Record<string, any>;

const initials = (v: V) => ([v.firstName, v.lastName].filter(Boolean).map((s: string) => s.trim()[0]).join("") || String(v.organization || "?").slice(0, 2)).toUpperCase();

/** A small picture of each card design, drawn with the owner's own name and colour. */
function TemplateThumb({ t, v, color }: { t: CardTemplate; v: V; color: string }) {
  const name = [v.firstName, v.lastName].filter(Boolean).join(" ") || v.organization || "Your name";
  const avatar = (cls: string) => <div className={`flex items-center justify-center rounded-full text-[10px] font-bold ${cls}`} style={{ background: `${color}22`, color }}>{initials(v)}</div>;
  if (t === "printed")
    return (
      <div className="relative flex h-16 w-full flex-col justify-between overflow-hidden rounded bg-white px-2 pb-2.5 pt-1.5 text-left shadow">
        <div className="truncate text-[7px] font-extrabold uppercase" style={{ color }}>{v.organization || "Company"}</div>
        <div className="min-w-0"><div className="truncate text-[10px] font-bold text-slate-900">{name}</div><div className="truncate text-[8px]" style={{ color }}>{v.title || "Job title"}</div></div>
        <div className="absolute inset-x-0 bottom-0 h-1" style={{ background: color }} />
      </div>
    );
  if (t === "minimal")
    return (
      <div className="flex h-16 w-full items-center gap-1.5 overflow-hidden rounded border border-slate-200 bg-white px-1.5 text-left" style={{ borderTop: `3px solid ${color}` }}>
        {avatar("h-6 w-6 shrink-0")}
        <div className="min-w-0"><div className="truncate text-[10px] font-bold text-slate-900">{name}</div><div className="truncate text-[8px]" style={{ color }}>{v.title || "Job title"}</div></div>
      </div>
    );
  const dark = t === "executive";
  const modern = t === "modern";
  return (
    <div className={`h-16 w-full overflow-hidden rounded ${dark ? "bg-slate-900" : modern ? "" : "bg-white shadow"}`} style={modern ? { background: color } : undefined}>
      <div className="h-4" style={{ background: dark ? "#1f2937" : modern ? "transparent" : color, borderBottom: dark ? `2px solid ${color}` : undefined }} />
      <div className="-mt-3 flex flex-col items-center pb-2">
        <div className={`flex h-7 w-7 items-center justify-center text-[10px] font-bold ${modern ? "rounded-md bg-white" : "rounded-full border-2"}`} style={{ borderColor: dark ? color : "#fff", background: modern ? "#fff" : dark ? "#1f2937" : "#eef2f7", color: dark ? "#fff" : color }}>{initials(v)}</div>
        <div className={`mt-1 max-w-full truncate px-1 text-[10px] font-bold ${dark || modern ? "text-white" : "text-slate-900"}`} style={dark ? { fontFamily: "Georgia, serif" } : undefined}>{name}</div>
        <div className="max-w-full truncate px-1 text-[8px]" style={{ color: modern ? "#fff" : color }}>{v.title || "Job title"}</div>
      </div>
    </div>
  );
}

function PhotoField({ value, onChange }: { value: V; onChange: (v: V) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <div>
      <div className="mb-1 text-sm font-medium text-slate-700">Photo or logo (optional)</div>
      <div className="flex flex-wrap items-center gap-3">
        {value.photoFileId ? <AuthImage fileId={value.photoFileId} alt="Card photo" className="h-14 w-14 rounded-full object-cover" /> : <div className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-sm font-bold text-slate-500">{initials(value)}</div>}
        <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Card photo" disabled={busy} className="text-sm" onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setBusy(true);
          try {
            const up = await api.uploadFile(f, f.name, "image");
            onChange({ ...value, photoFileId: up.id });
            toast("Photo uploaded");
          } catch (err) { toast(errorMessage(err), "error"); } finally { setBusy(false); e.target.value = ""; }
        }} />
        {busy && <span className="text-sm text-slate-500">Uploading…</span>}
        {value.photoFileId && !busy && <Button type="button" variant="ghost" onClick={() => onChange({ ...value, photoFileId: "" })}>Remove</Button>}
      </div>
      <p className="mt-1 text-xs text-slate-500">PNG, JPEG or WebP. A square headshot looks best. Without one, the card shows your initials.</p>
    </div>
  );
}

/** Editor for contact (vCard) codes: the contact details plus the design of the hosted business card. */
export function CardForm({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const text = (k: string, label: string, props: Record<string, unknown> = {}) => (
    <Field label={label} error={err(k)}><Input value={value[k] ?? ""} onChange={(e) => set(k, e.target.value)} {...props} /></Field>
  );
  const socials: { network: string; url: string }[] = value.socials ?? [];
  const setSocial = (i: number, patch: Partial<{ network: string; url: string }>) => set("socials", socials.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const template: CardTemplate = value.template || "classic";
  const color: string = /^#[0-9a-f]{6}$/i.test(value.color ?? "") ? value.color : "";
  const shown = color || "#1d4ed8";
  const socialError = Object.entries(errors).find(([k]) => k.startsWith("socials"))?.[1];

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        {text("firstName", "First name")}{text("lastName", "Last name")}
        {text("organization", "Company")}{text("title", "Job title")}
        {text("mobile", "Mobile", { type: "tel" })}{text("phone", "Work phone", { type: "tel" })}
        {text("whatsapp", "WhatsApp number (optional)", { type: "tel", placeholder: "+254 7…" })}{text("email", "Email", { type: "email" })}
        {text("website", "Website", { type: "url", placeholder: "example.com" })}{text("address", "Address", { placeholder: "Shown with a Directions button" })}
        <div className="sm:col-span-2"><Field label="About (optional)" hint="A line or two about you or your business."><Textarea rows={2} maxLength={500} value={value.note ?? ""} onChange={(e) => set("note", e.target.value)} /></Field></div>
        {showErrors && errors._ && <p className="text-xs text-red-600 sm:col-span-2">{errors._}</p>}
      </div>

      <div className="space-y-4 rounded-xl border border-slate-200 p-4">
        <div>
          <div className="text-sm font-semibold text-slate-800">Business card design</div>
          <p className="text-xs text-slate-500">Dynamic contact codes open this card when scanned, with Call, WhatsApp, Email, Website, Directions and Save contact buttons. You can change the design at any time without reprinting.</p>
        </div>
        <div role="radiogroup" aria-label="Card design" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {CARD_TEMPLATES.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={template === t.id} title={t.description} onClick={() => set("template", t.id)}
              className={`flex flex-col items-center gap-2 rounded-lg border-2 bg-slate-50 p-2 text-xs font-medium ${template === t.id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-600 hover:border-slate-300"}`}>
              <TemplateThumb t={t.id} v={value} color={shown} />
              {t.label}
            </button>
          ))}
        </div>
        <div role="group" aria-labelledby="card-colour-label">
          <div id="card-colour-label" className="mb-1 text-sm font-medium text-slate-700">Card colour</div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => set("color", "")} className={`h-8 rounded-full border px-3 text-xs ${!color ? "border-blue-600 text-blue-700" : "border-slate-300 text-slate-600"}`}>Brand default</button>
            {CARD_COLORS.map((c) => (
              <button key={c} type="button" aria-label={`Colour ${c}`} onClick={() => set("color", c)} className={`h-8 w-8 rounded-full ring-offset-2 ${color.toLowerCase() === c ? "ring-2 ring-blue-600" : ""}`} style={{ background: c }} />
            ))}
            <input type="color" aria-label="Custom colour" value={shown} onChange={(e) => set("color", e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-slate-300" />
          </div>
          {!color && <p className="mt-1 text-xs text-slate-500">Using your workspace brand colour.</p>}
          {err("color") && <p className="mt-1 text-xs text-red-600">{err("color")}</p>}
        </div>
        <PhotoField value={value} onChange={onChange} />
        <div className="space-y-2">
          <div className="text-sm font-medium text-slate-700">Social profiles (optional)</div>
          {socials.map((s, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[150px_1fr_auto]">
              <Select aria-label="Network" value={s.network} onChange={(e) => setSocial(i, { network: e.target.value })}>{CARD_SOCIALS.map((n) => <option key={n} value={n}>{CARD_SOCIAL_LABELS[n]}</option>)}</Select>
              <Input aria-label="Profile link" type="url" placeholder="https://…" value={s.url} onChange={(e) => setSocial(i, { url: e.target.value })} />
              <Button type="button" variant="ghost" aria-label="Remove profile" onClick={() => set("socials", socials.filter((_, j) => j !== i))}>✕</Button>
            </div>
          ))}
          {showErrors && socialError && <p className="text-xs text-red-600">{socialError}</p>}
          <Button type="button" variant="secondary" disabled={socials.length >= 8} onClick={() => set("socials", [...socials, { network: "linkedin", url: "https://" }])}>+ Add profile</Button>
        </div>
      </div>
    </div>
  );
}
