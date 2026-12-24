import { PAGE_TEMPLATES, type PageTemplate, type QrType } from "@qr/shared";

/** Types whose scans redirect straight to an app (or, for contacts, open the business card designs). */
const NO_PAGE: QrType[] = ["url", "geo", "email", "phone", "sms", "vcard", "business"];
export const hasScanPage = (type: QrType) => !NO_PAGE.includes(type);

const LOOK: Record<PageTemplate, { bg: string; card: string; text: string; head?: (c: string) => string; serif?: boolean; radius: string; shadow: string; border?: string }> = {
  classic: { bg: "#f4f6fb", card: "#fff", text: "#0f172a", radius: "8px", shadow: "0 4px 10px rgba(0,0,0,.08)" },
  modern: { bg: "#f1f5f9", card: "#fff", text: "#0f172a", head: (c) => c, radius: "12px", shadow: "0 6px 14px rgba(15,23,42,.14)" },
  minimal: { bg: "#fff", card: "#fff", text: "#111827", radius: "5px", shadow: "none", border: "1px solid #e5e7eb" },
  dark: { bg: "#0b1120", card: "#111827", text: "#f8fafc", radius: "8px", shadow: "0 6px 14px rgba(0,0,0,.5)", border: "1px solid #1f2937" },
  elegant: { bg: "#f7f3ec", card: "#fff", text: "#1c1917", serif: true, radius: "3px", shadow: "0 4px 10px rgba(41,37,36,.08)" },
};

/** A miniature landing page drawn in the given design and brand colour. */
export function PageThumb({ t, color }: { t: PageTemplate; color: string }) {
  const l = LOOK[t];
  return (
    <div className="relative h-20 w-full overflow-hidden rounded" style={{ background: l.bg, border: t === "minimal" ? "1px solid #e5e7eb" : undefined }} aria-hidden="true">
      {l.head && <div className="absolute inset-x-0 top-0 h-8" style={{ background: l.head(color) }} />}
      <div className="absolute inset-x-2 top-3 p-1.5" style={{ background: l.card, borderRadius: l.radius, boxShadow: l.shadow, border: l.border, borderTop: t === "elegant" ? `2px solid ${color}` : l.border }}>
        <div className="h-1.5 w-3/5 rounded-sm" style={{ background: l.text, opacity: 0.85, fontFamily: l.serif ? "Georgia" : undefined }} />
        <div className="mt-1 h-1 w-4/5 rounded-sm" style={{ background: l.text, opacity: 0.25 }} />
        <div className="mt-1 h-1 w-2/3 rounded-sm" style={{ background: l.text, opacity: 0.25 }} />
        <div className="mt-2 h-3" style={{ background: color, borderRadius: t === "modern" ? 99 : t === "elegant" ? 2 : 4 }} />
      </div>
    </div>
  );
}

/**
 * Picks a scan page design. With `defaultLabel`, an extra first choice means "use the workspace default" (value null).
 */
export function PageTemplatePicker({ value, onChange, color, defaultLabel, disabled }: { value: PageTemplate | null; onChange: (t: PageTemplate | null) => void; color: string; defaultLabel?: string; disabled?: boolean }) {
  const options: { id: PageTemplate | null; label: string; description: string; thumb: PageTemplate }[] = [
    ...(defaultLabel ? [{ id: null, label: "Workspace default", description: defaultLabel, thumb: "classic" as PageTemplate }] : []),
    ...PAGE_TEMPLATES.map((t) => ({ id: t.id, label: t.label, description: t.description, thumb: t.id })),
  ];
  return (
    <div role="radiogroup" aria-label="Scan page design" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {options.map((o) => {
        const on = value === o.id;
        return (
          <button key={o.id ?? "default"} type="button" role="radio" aria-checked={on} disabled={disabled} title={o.description} onClick={() => onChange(o.id)}
            className={`flex flex-col gap-1.5 rounded-lg border-2 bg-slate-50 p-2 text-left disabled:opacity-60 ${on ? "border-blue-600" : "border-transparent hover:border-slate-300"}`}>
            {o.id === null
              ? <div className="flex h-20 w-full items-center justify-center rounded border border-dashed border-slate-300 bg-white px-2 text-center text-[11px] text-slate-500">{o.description}</div>
              : <PageThumb t={o.thumb} color={color} />}
            <span className={`text-xs font-medium ${on ? "text-blue-700" : "text-slate-700"}`}>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
