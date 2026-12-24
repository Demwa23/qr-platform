import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  BUSINESS_COLOR_PAIRS, BUSINESS_DAY_LABELS, BUSINESS_DAYS, BUSINESS_FACILITIES, BUSINESS_SOCIALS, defaultDays, formatBusinessTime,
  type BusinessDayHours,
} from "@qr/shared";
import { Button, Field, Input, Select, Textarea, useToast } from "./ui";
import { AuthImage } from "./AuthFile";
import { api } from "../lib/session";
import { errorMessage } from "../lib/util";

type V = Record<string, any>;
type Props = { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean };

const MAX_IMAGE_MB = 5;
const TIMEZONES = ["Africa/Nairobi", "Africa/Kampala", "Africa/Dar_es_Salaam", "Africa/Kigali", "Africa/Addis_Ababa", "Africa/Lagos", "Africa/Johannesburg", "Africa/Cairo", "Europe/London", "Europe/Berlin", "Asia/Dubai", "Asia/Kolkata", "America/New_York", "UTC"];

/** One collapsible editor section, numbered like the steps of a form. */
function Section({ n, title, hint, children, open = true }: { n: number; title: string; hint: string; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group rounded-xl border border-slate-200 bg-white">
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-bold text-blue-700">{n}</span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-800">{title}</span><span className="block text-xs text-slate-500">{hint}</span></span>
        <span className="text-slate-400 transition group-open:rotate-180" aria-hidden>▾</span>
      </summary>
      <div className="space-y-4 border-t border-slate-100 p-4">{children}</div>
    </details>
  );
}

function ImageField({ label, hint, fileId, onChange, shape = "wide" }: { label: string; hint: string; fileId: string; onChange: (id: string) => void; shape?: "wide" | "square" }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const box = shape === "wide" ? "h-20 w-36" : "h-20 w-20";
  return (
    <div>
      <div className="mb-1 text-sm font-medium text-slate-700">{label}</div>
      <div className="flex flex-wrap items-center gap-3">
        {fileId ? <AuthImage fileId={fileId} alt={label} className={`${box} rounded-lg border border-slate-200 object-cover`} /> : <div className={`${box} flex items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-400`}>No image</div>}
        <label className={`inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 ${busy ? "pointer-events-none opacity-60" : ""}`}>
          {busy ? "Uploading…" : fileId ? "Replace" : "Upload image"}
          <input type="file" accept="image/png,image/jpeg,image/webp" aria-label={label} className="sr-only" disabled={busy} onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            if (f.size > MAX_IMAGE_MB * 1024 * 1024) { toast(`That image is ${(f.size / 1024 / 1024).toFixed(1)} MB. The maximum is ${MAX_IMAGE_MB} MB.`, "error"); return; }
            setBusy(true);
            try {
              const up = await api.uploadFile(f, f.name, "image");
              onChange(up.id);
              toast("Image uploaded");
            } catch (err) { toast(errorMessage(err), "error"); } finally { setBusy(false); }
          }} />
        </label>
        {fileId && !busy && <Button type="button" variant="ghost" onClick={() => onChange("")}>Remove</Button>}
      </div>
      <p className="mt-1 text-xs text-slate-500">{hint} JPG, PNG or WebP, up to {MAX_IMAGE_MB} MB.</p>
    </div>
  );
}

function ColorInput({ label, value, fallback, onChange }: { label: string; value: string; fallback: string; onChange: (v: string) => void }) {
  const shown = /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  return (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <input type="color" aria-label={`${label} picker`} value={shown} onChange={(e) => onChange(e.target.value)} className="h-10 w-12 cursor-pointer rounded border border-slate-300" />
        <Input aria-label={label} value={value} placeholder={fallback} maxLength={7} onChange={(e) => onChange(e.target.value.trim())} />
      </div>
    </Field>
  );
}

/** Live phone-sized preview of the page, rendered by the server exactly as a scan would show it. */
function PhonePreview({ value }: { value: V }) {
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");
  const [welcome, setWelcome] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const h = await api.previewBusinessPage(value, welcome > 0);
        if (n === seq.current) { setHtml(h); setError(""); }
      } catch (e) { if (n === seq.current) setError(errorMessage(e)); }
    }, 450);
    return () => clearTimeout(t);
  }, [value, welcome]);
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Live preview</div>
      <div className="w-[300px] rounded-[2.2rem] border-[10px] border-slate-900 bg-slate-900 shadow-xl">
        <div className="mx-auto mb-1 h-4 w-24 rounded-b-xl bg-slate-900" />
        <div className="h-[560px] overflow-hidden rounded-[1.5rem] bg-white">
          {html ? <iframe key={welcome} title="Business page preview" sandbox="" srcDoc={html} className="h-full w-full border-0" /> : <div className="flex h-full items-center justify-center text-sm text-slate-400">{error || "Loading preview…"}</div>}
        </div>
      </div>
      {value.welcomeFileId && <Button type="button" variant="ghost" onClick={() => setWelcome((w) => w + 1)}>▶ Play welcome screen</Button>}
      {error && html && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

function DayRow({ label, day, onChange, format, error }: { label: string; day: BusinessDayHours; onChange: (d: BusinessDayHours) => void; format: "12" | "24"; error?: string }) {
  const setSlot = (i: number, patch: Partial<{ from: string; to: string }>) => onChange({ ...day, slots: day.slots.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  return (
    <div className="grid gap-2 border-b border-slate-100 py-2 last:border-0 sm:grid-cols-[130px_1fr]">
      <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
        <input type="checkbox" checked={day.open} aria-label={`Open on ${label}`} onChange={(e) => onChange({ open: e.target.checked, slots: e.target.checked && !day.slots.length ? [{ from: "09:00", to: "17:00" }] : day.slots })} />
        {label}
      </label>
      <div className="space-y-2">
        {!day.open ? <span className="text-sm text-slate-400">Closed</span> : day.slots.map((s, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <div className="w-36"><Input type="time" aria-label={`${label} opens`} value={s.from} onChange={(e) => setSlot(i, { from: e.target.value })} /></div>
            <span className="text-slate-400">to</span>
            <div className="w-36"><Input type="time" aria-label={`${label} closes`} value={s.to} onChange={(e) => setSlot(i, { to: e.target.value })} /></div>
            <span className="text-xs text-slate-400">{s.from && s.to ? `${formatBusinessTime(s.from, format)} – ${formatBusinessTime(s.to, format)}${s.to <= s.from ? " (next day)" : ""}` : ""}</span>
            {day.slots.length > 1 && <Button type="button" variant="ghost" aria-label={`Remove ${label} period ${i + 1}`} onClick={() => onChange({ ...day, slots: day.slots.filter((_, j) => j !== i) })}>✕</Button>}
          </div>
        ))}
        {day.open && day.slots.length < 3 && <button type="button" className="text-xs font-medium text-blue-600" onClick={() => onChange({ ...day, slots: [...day.slots, { from: "14:00", to: "18:00" }] })}>+ Add a break / second period</button>}
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
    </div>
  );
}

function Hours({ value, onChange, errors }: { value: V; onChange: (h: V) => void; errors: (k: string) => string | undefined }) {
  const h: V & { format: "12" | "24"; timezone: string; mode: string } = { mode: "none", format: "12", timezone: "Africa/Nairobi", days: defaultDays(), ...(value ?? {}) };
  const days: BusinessDayHours[] = h.days?.length === 7 ? h.days : defaultDays();
  const set = (patch: V) => onChange({ ...h, days, ...patch });
  const [range, setRange] = useState({ from: "09:00", to: "19:00" });
  const modeBtn = (m: string, label: string) => (
    <button type="button" role="radio" aria-checked={h.mode === m} onClick={() => set({ mode: m })} className={`rounded-lg border px-3 py-2 text-sm font-medium ${h.mode === m ? "border-blue-600 bg-blue-50 text-blue-700" : "border-slate-300 text-slate-600 hover:bg-slate-50"}`}>{label}</button>
  );
  return (
    <>
      <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Opening hours">
        {modeBtn("days", "Set hours")}{modeBtn("always", "Open 24/7")}{modeBtn("none", "Don't show hours")}
        {h.mode === "days" && (
          <div className="ml-auto inline-flex overflow-hidden rounded-lg border border-slate-300 text-sm" role="radiogroup" aria-label="Clock">
            {(["12", "24"] as const).map((f) => <button key={f} type="button" role="radio" aria-checked={h.format === f} onClick={() => set({ format: f })} className={`px-3 py-2 ${h.format === f ? "bg-slate-900 text-white" : "bg-white text-slate-600"}`}>{f === "12" ? "AM/PM" : "24 hrs"}</button>)}
          </div>
        )}
      </div>
      {h.mode === "days" && (
        <>
          <div className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-3">
            <div className="text-sm font-medium text-slate-700 sm:w-full">Monday – Friday</div>
            <div className="w-36"><Input type="time" aria-label="Weekdays open" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></div>
            <span className="pb-2 text-slate-400">to</span>
            <div className="w-36"><Input type="time" aria-label="Weekdays close" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
            <Button type="button" variant="secondary" onClick={() => set({ days: days.map((d, i) => (i < 5 ? { open: true, slots: [{ ...range }] } : d)) })}>Apply to Mon – Fri</Button>
          </div>
          <div className="text-xs text-slate-500">Or set each day:</div>
          <div>
            {BUSINESS_DAYS.map((d, i) => (
              <DayRow key={d} label={BUSINESS_DAY_LABELS[d]} day={days[i]!} format={h.format} error={errors(`hours.days.${i}.slots`) ?? errors(`hours.days.${i}.slots.0.to`)} onChange={(nd) => set({ days: days.map((x, j) => (j === i ? nd : x)) })} />
            ))}
          </div>
          <Field label="Time zone" hint="Used for the “Open now” label customers see.">
            <Select value={h.timezone} onChange={(e) => set({ timezone: e.target.value })}>{[...new Set([h.timezone, ...TIMEZONES])].map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}</Select>
          </Field>
        </>
      )}
      {h.mode === "always" && <p className="text-sm text-slate-600">Your page shows “Open 24 hours, 7 days a week”.</p>}
    </>
  );
}

/** Editor for Business Page codes: everything shown on the hosted page, with a live phone preview. */
export function BusinessForm({ value, onChange, errors, showErrors }: Props) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const setIn = (group: string, k: string, v: unknown) => onChange({ ...value, [group]: { ...(value[group] ?? {}), [k]: v } });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const groupText = (group: string, k: string, label: string, props: Record<string, unknown> = {}) => (
    <Field label={label} error={err(`${group}.${k}`)}><Input value={value[group]?.[k] ?? ""} onChange={(e) => setIn(group, k, e.target.value)} {...props} /></Field>
  );
  const facilities: string[] = value.facilities ?? [];
  const socials: { network: string; url: string }[] = value.socials ?? [];
  const loc = value.location ?? {};

  return (
    <div className="@container"><div className="grid gap-6 @3xl:grid-cols-[1fr_320px]">
      <div className="min-w-0 space-y-3">
        <Section n={1} title="Design and colours" hint="Choose your colour scheme">
          <div className="flex flex-wrap gap-2" aria-label="Colour suggestions">
            {BUSINESS_COLOR_PAIRS.map(([a, b]) => (
              <button key={a} type="button" aria-label={`Colours ${a} and ${b}`} onClick={() => onChange({ ...value, primaryColor: a, secondaryColor: b })}
                className={`flex h-9 w-14 overflow-hidden rounded-lg border-2 ${value.primaryColor === a && value.secondaryColor === b ? "border-blue-600" : "border-transparent"}`}>
                <span className="h-full w-1/2" style={{ background: a }} /><span className="h-full w-1/2" style={{ background: b }} />
              </button>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <ColorInput label="Primary colour" value={value.primaryColor ?? ""} fallback="#1d4ed8" onChange={(v) => set("primaryColor", v)} />
            <ColorInput label="Secondary colour" value={value.secondaryColor ?? ""} fallback="#e0e7ff" onChange={(v) => set("secondaryColor", v)} />
          </div>
          {(err("primaryColor") || err("secondaryColor")) && <p className="text-xs text-red-600">{err("primaryColor") ?? err("secondaryColor")}</p>}
          <p className="text-xs text-slate-500">Primary colours the header, buttons and icons. Secondary is the page background. Leave primary empty to use your workspace brand colour.</p>
          <ImageField label="Cover image" hint="Shown across the top of the page. A wide photo (about 1200 × 600) works best." fileId={value.coverFileId ?? ""} onChange={(id) => set("coverFileId", id)} />
          <ImageField label="Logo" hint="Shown over the cover. Without one, the page shows your initials." shape="square" fileId={value.logoFileId ?? ""} onChange={(id) => set("logoFileId", id)} />
        </Section>

        <Section n={2} title="Business information" hint="Name, tagline and a main button">
          <Field label="Company name *" error={err("company")}><Input value={value.company ?? ""} maxLength={120} onChange={(e) => set("company", e.target.value)} placeholder="e.g. Mama Oliech Restaurant" /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Title" error={err("title")}><Input value={value.title ?? ""} maxLength={120} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Fresh fish since 1979" /></Field>
            <Field label="Subtitle" error={err("subtitle")}><Input value={value.subtitle ?? ""} maxLength={300} onChange={(e) => set("subtitle", e.target.value)} placeholder="One line about what you offer" /></Field>
          </div>
          <div className="rounded-lg bg-slate-50 p-3">
            <div className="mb-2 text-sm font-medium text-slate-700">Button (optional)</div>
            <div className="grid gap-3 sm:grid-cols-[200px_1fr]">
              <Field label="Button text" error={err("button.label")}><Input value={value.button?.label ?? ""} maxLength={40} onChange={(e) => setIn("button", "label", e.target.value)} placeholder="Book a table" /></Field>
              <Field label="Button link" error={err("button.url")}><Input value={value.button?.url ?? ""} onChange={(e) => setIn("button", "url", e.target.value)} placeholder="https://… or wa.me/2547…" inputMode="url" /></Field>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {["Book now", "Order online", "Chat on WhatsApp", "View menu", "Shop now", "Get a quote"].map((l) => <button key={l} type="button" className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-600 hover:border-blue-400" onClick={() => setIn("button", "label", l)}>{l}</button>)}
            </div>
          </div>
        </Section>

        <Section n={3} title="Opening hours" hint="If applicable, provide your business hours">
          <Hours value={value.hours} onChange={(h) => set("hours", h)} errors={err} />
        </Section>

        <Section n={4} title="Contact information" hint="Call, WhatsApp, email and website buttons">
          <div className="grid gap-4 sm:grid-cols-2">
            {groupText("contact", "name", "Full name", { placeholder: "Contact person" })}
            {groupText("contact", "phone", "Phone number", { type: "tel", placeholder: "+254 7…" })}
            {groupText("contact", "whatsapp", "WhatsApp (optional)", { type: "tel", placeholder: "07… or +254 7…" })}
            {groupText("contact", "email", "Email", { type: "email" })}
            <div className="sm:col-span-2">{groupText("contact", "website", "Website", { placeholder: "example.co.ke", inputMode: "url" })}</div>
          </div>
        </Section>

        <Section n={5} title="Location" hint="Provide your business address if you have one">
          <div className="inline-flex overflow-hidden rounded-lg border border-slate-300 text-sm" role="radiogroup" aria-label="Location type">
            {([["manual", "Manual"], ["url", "Map link"]] as const).map(([m, l]) => <button key={m} type="button" role="radio" aria-checked={(loc.mode ?? "manual") === m} onClick={() => setIn("location", "mode", m)} className={`px-4 py-2 ${(loc.mode ?? "manual") === m ? "bg-slate-900 text-white" : "bg-white text-slate-600"}`}>{l}</button>)}
          </div>
          {(loc.mode ?? "manual") === "manual" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">{groupText("location", "street", "Street and building", { placeholder: "e.g. Kimathi Street, Hilton Arcade" })}</div>
              {groupText("location", "postalCode", "Postal code")}{groupText("location", "city", "City / town")}
              {groupText("location", "state", "County / state")}{groupText("location", "country", "Country", { placeholder: "Kenya" })}
            </div>
          ) : groupText("location", "url", "Google Maps link", { placeholder: "https://maps.app.goo.gl/…", inputMode: "url" })}
          <p className="text-xs text-slate-500">Customers get a “Get directions” button that opens their maps app.</p>
        </Section>

        <Section n={6} title="Facilities" hint="Select icons to showcase your facilities">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {BUSINESS_FACILITIES.map((f) => {
              const on = facilities.includes(f.id);
              return (
                <button key={f.id} type="button" aria-pressed={on} onClick={() => set("facilities", on ? facilities.filter((x) => x !== f.id) : [...facilities, f.id])}
                  className={`rounded-lg border px-3 py-2 text-left text-sm ${on ? "border-blue-600 bg-blue-50 font-semibold text-blue-700" : "border-slate-200 text-slate-600 hover:border-slate-300"}`}>{on ? "✓ " : ""}{f.label}</button>
              );
            })}
          </div>
        </Section>

        <Section n={7} title="About the company" hint="Provide a summary about your company">
          <Field label="Summary" error={err("about")} hint={`${String(value.about ?? "").length}/2000`}><Textarea rows={4} maxLength={2000} value={value.about ?? ""} onChange={(e) => set("about", e.target.value)} /></Field>
        </Section>

        <Section n={8} title="Social networks" hint="Click a channel to add it to your page">
          <div className="flex flex-wrap gap-1.5">
            {BUSINESS_SOCIALS.map((s) => (
              <button key={s.id} type="button" disabled={socials.length >= 20} onClick={() => set("socials", [...socials, { network: s.id, url: "" }])}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-slate-400 disabled:opacity-40">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />{s.label}
              </button>
            ))}
          </div>
          {socials.map((s, i) => {
            const meta = BUSINESS_SOCIALS.find((x) => x.id === s.network);
            return (
              <div key={i} className="grid items-start gap-2 sm:grid-cols-[150px_1fr_auto]">
                <div className="flex h-10 items-center gap-2 text-sm font-medium"><span className="h-3 w-3 rounded-full" style={{ background: meta?.color }} />{meta?.label ?? s.network}</div>
                <Field label="" error={err(`socials.${i}.url`)}><Input aria-label={`${meta?.label ?? "Channel"} link`} placeholder="https://…" value={s.url} onChange={(e) => set("socials", socials.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} /></Field>
                <Button type="button" variant="ghost" aria-label={`Remove ${meta?.label ?? "channel"}`} onClick={() => set("socials", socials.filter((_, j) => j !== i))}>✕</Button>
              </div>
            );
          })}
        </Section>

        <Section n={9} title="Welcome screen" hint="Display your logo while the page is loading" open={false}>
          <ImageField label="Welcome screen image" hint="Shown full-screen for about a second when someone scans, on your secondary colour." shape="square" fileId={value.welcomeFileId ?? ""} onChange={(id) => set("welcomeFileId", id)} />
        </Section>
        {showErrors && errors._ && <p className="text-xs text-red-600">{errors._}</p>}
      </div>
      <div className="@3xl:sticky @3xl:top-4 @3xl:self-start"><PhonePreview value={value} /></div>
    </div></div>
  );
}
