import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeStyle, renderQrSvg, STYLE_PRESETS, styleWarnings, type QrStyle, type QrStyleInput } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Button, Field, Input, QrPreview, Select, useToast } from "./ui";
import { errorMessage, saveBlob, slug } from "../lib/util";
import { Link } from "react-router-dom";
import { useOrg } from "./OrgRefs";

type S = QrStyle;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open className="group rounded-lg border border-slate-200 bg-white">
      <summary className="cursor-pointer select-none px-4 py-2.5 text-sm font-semibold">{title}</summary>
      <div className="space-y-3 border-t border-slate-100 p-4">{children}</div>
    </details>
  );
}

function Color({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-12 cursor-pointer rounded border border-slate-300" aria-label={`${label} picker`} />
        <Input value={value} onChange={(e) => /^#[0-9a-fA-F]{0,6}$/.test(e.target.value) && onChange(e.target.value)} className="font-mono" maxLength={7} aria-label={label} />
      </div>
    </Field>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <Field label={label}>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
        {options.map(([v, l]) => (
          <button type="button" key={v} role="radio" aria-checked={value === v} onClick={() => onChange(v)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium ${value === v ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 bg-white hover:bg-slate-50"}`}>{l}</button>
        ))}
      </div>
    </Field>
  );
}

/** Read an uploaded image, downscale it to at most 512px and return a PNG data URL (keeps payloads small and strips metadata). */
async function fileToLogo(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) throw new Error("Use a PNG, JPEG, WEBP or SVG image");
  if (file.size > 5 * 1024 * 1024) throw new Error("Image must be under 5 MB");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error("Could not read that image")); img.src = url; });
    const max = 512;
    const scale = Math.min(1, max / Math.max(img.naturalWidth || max, img.naturalHeight || max));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((img.naturalWidth || max) * scale));
    canvas.height = Math.max(1, Math.round((img.naturalHeight || max) * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function Studio({ content, value, onChange, name = "qr-code", exportable = false }: { content: string; value: QrStyleInput; onChange: (s: QrStyleInput) => void; name?: string; /** Only true when `content` is final (static codes), so a download is never a placeholder. */ exportable?: boolean }) {
  const toast = useToast();
  const sess = useSession();
  const qc = useQueryClient();
  const org = useOrg();
  const logoLocked = org.data ? !org.data.plan.limits.customLogo : false;
  const style: S = useMemo(() => { try { return normalizeStyle(value); } catch { return normalizeStyle({}); } }, [value]);
  const set = (patch: Partial<S>) => onChange({ ...style, ...patch });
  const warnings = styleWarnings(style);
  const templates = useQuery({ queryKey: ["templates", sess.org?.id], queryFn: () => api.templates() });
  const [tplName, setTplName] = useState("");
  const saveTpl = useMutation({
    mutationFn: () => api.saveTemplate(tplName.trim(), style),
    onSuccess: () => { toast("Template saved"); setTplName(""); qc.invalidateQueries({ queryKey: ["templates"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const exportLocal = async (format: "svg" | "png") => {
    const { svg } = renderQrSvg(content, style, { size: 1024 });
    if (format === "svg") return saveBlob(new Blob([svg], { type: "image/svg+xml" }), `${slug(name)}.svg`);
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    await new Promise((r) => { img.onload = r; img.src = url; });
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    c.getContext("2d")!.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    c.toBlob((b) => b && saveBlob(b, `${slug(name)}.png`), "image/png");
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-3">
        <Section title="Presets & templates">
          <div className="flex flex-wrap gap-2">
            {STYLE_PRESETS.map((p) => (
              <button type="button" key={p.name} onClick={() => onChange(normalizeStyle({ ...p.style, logo: style.logo }))} className="flex flex-col items-center gap-1 rounded-lg border border-slate-200 p-2 text-xs hover:border-blue-400">
                <QrPreview content="https://example.com" style={{ ...p.style, frame: { style: "none", text: "", color: "#000000", textColor: "#ffffff" } }} size={56} />{p.name}
              </button>
            ))}
            {templates.data?.items.map((t) => (
              <button type="button" key={t.id} onClick={() => onChange(normalizeStyle(t.style))} className="flex flex-col items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/40 p-2 text-xs hover:border-violet-400" title="Saved template">
                <QrPreview content="https://example.com" style={{ ...normalizeStyle(t.style), frame: { style: "none", text: "", color: "#000000", textColor: "#ffffff" } }} size={56} />{t.name}
              </button>
            ))}
          </div>
          {sess.can("qr:write") && (
            <div className="flex gap-2">
              <Input placeholder="Save current style as…" value={tplName} onChange={(e) => setTplName(e.target.value)} maxLength={60} />
              <Button type="button" variant="secondary" disabled={!tplName.trim()} loading={saveTpl.isPending} onClick={() => saveTpl.mutate()}>Save</Button>
            </div>
          )}
        </Section>
        <Section title="Colours">
          <div className="grid gap-3 sm:grid-cols-2">
            <Color label="Foreground" value={style.fgColor} onChange={(v) => set({ fgColor: v })} />
            <Color label="Background" value={style.bgColor} onChange={(v) => set({ bgColor: v })} />
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={style.transparentBg} onChange={(e) => set({ transparentBg: e.target.checked })} /> Transparent background</label>
          <Choice label="Gradient" value={style.gradient.type} options={[["none", "None"], ["linear", "Linear"], ["radial", "Radial"]]} onChange={(v) => set({ gradient: { ...style.gradient, type: v } })} />
          {style.gradient.type !== "none" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Color label="Second colour" value={style.gradient.color2} onChange={(v) => set({ gradient: { ...style.gradient, color2: v } })} />
              {style.gradient.type === "linear" && (
                <Field label={`Angle: ${style.gradient.rotation}°`}><input type="range" min={0} max={360} value={style.gradient.rotation} onChange={(e) => set({ gradient: { ...style.gradient, rotation: Number(e.target.value) } })} className="w-full" /></Field>
              )}
            </div>
          )}
        </Section>
        <Section title="Shapes">
          <Choice label="Dots" value={style.dotStyle} options={[["square", "Square"], ["rounded", "Rounded"], ["extra-rounded", "Soft"], ["dots", "Dots"], ["classy", "Classy"]]} onChange={(v) => set({ dotStyle: v })} />
          <Choice label="Corner frames" value={style.eyeFrameStyle} options={[["square", "Square"], ["rounded", "Rounded"], ["circle", "Circle"]]} onChange={(v) => set({ eyeFrameStyle: v })} />
          <Choice label="Corner centres" value={style.eyeBallStyle} options={[["square", "Square"], ["rounded", "Rounded"], ["circle", "Circle"]]} onChange={(v) => set({ eyeBallStyle: v })} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!style.eyeColor} onChange={(e) => set({ eyeColor: e.target.checked ? "#dc2626" : null })} /> Custom corner colour</label>
          {style.eyeColor && <Color label="Corner colour" value={style.eyeColor} onChange={(v) => set({ eyeColor: v })} />}
        </Section>
        <Section title="Logo">
          {logoLocked && !style.logo ? <p className="text-sm text-slate-600">Your current plan doesn't include logos in QR codes. <Link to="/billing" className="text-blue-600 hover:underline">Upgrade to Starter or above</Link> to add one.</p> : <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" aria-label="Upload logo" className="text-sm" onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            try { set({ logo: { dataUrl: await fileToLogo(f), sizeRatio: style.logo?.sizeRatio ?? 0.22, excavate: style.logo?.excavate ?? true } }); } catch (err) { toast(errorMessage(err), "error"); }
          }} />}
          {style.logo && (
            <>
              <Field label={`Logo size: ${Math.round(style.logo.sizeRatio * 100)}%`}><input type="range" min={10} max={30} value={Math.round(style.logo.sizeRatio * 100)} onChange={(e) => set({ logo: { ...style.logo!, sizeRatio: Number(e.target.value) / 100 } })} className="w-full" /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={style.logo.excavate} onChange={(e) => set({ logo: { ...style.logo!, excavate: e.target.checked } })} /> Clear dots behind the logo</label>
              <Button type="button" variant="secondary" onClick={() => set({ logo: null })}>Remove logo</Button>
            </>
          )}
          <p className="text-xs text-slate-500">Logos are included from the Starter plan up. Error correction is raised automatically so the code still scans.</p>
        </Section>
        <Section title="Frame & caption">
          <Choice label="Frame" value={style.frame.style} options={[["none", "None"], ["banner", "Banner"], ["box", "Outline"], ["bubble", "Top label"]]} onChange={(v) => set({ frame: { ...style.frame, style: v } })} />
          {style.frame.style !== "none" && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Caption"><Input value={style.frame.text} maxLength={40} onChange={(e) => set({ frame: { ...style.frame, text: e.target.value } })} /></Field>
              <Color label="Frame colour" value={style.frame.color} onChange={(v) => set({ frame: { ...style.frame, color: v } })} />
              {style.frame.style !== "box" && <Color label="Text colour" value={style.frame.textColor} onChange={(v) => set({ frame: { ...style.frame, textColor: v } })} />}
            </div>
          )}
        </Section>
        <Section title="Advanced">
          <Choice label="Error correction" value={style.errorCorrection} options={[["L", "Low 7%"], ["M", "Medium 15%"], ["Q", "Quartile 25%"], ["H", "High 30%"]]} onChange={(v) => set({ errorCorrection: v })} />
          <Field label={`Quiet zone: ${style.margin} modules`}><input type="range" min={0} max={10} value={style.margin} onChange={(e) => set({ margin: Number(e.target.value) })} className="w-full" /></Field>
        </Section>
      </div>
      <div className="lg:sticky lg:top-6 lg:self-start">
        <div className={`rounded-xl border border-slate-200 p-4 shadow-sm ${style.transparentBg ? "checker" : "bg-white"}`}>
          <QrPreview content={content} style={style} size={288} className="mx-auto" />
        </div>
        {warnings.length > 0 && (
          <ul className="mt-3 space-y-1 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">{warnings.map((w) => <li key={w}>⚠ {w}</li>)}</ul>
        )}
        {exportable && (
          <div className="mt-3 flex gap-2">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => exportLocal("png")}>Download PNG</Button>
            <Button type="button" variant="secondary" className="flex-1" onClick={() => exportLocal("svg")}>Download SVG</Button>
          </div>
        )}
        <Select aria-label="Reset" className="mt-2" value="" onChange={(e) => e.target.value === "reset" && onChange(normalizeStyle({}))}>
          <option value="">More…</option>
          <option value="reset">Reset to default style</option>
        </Select>
      </div>
    </div>
  );
}
