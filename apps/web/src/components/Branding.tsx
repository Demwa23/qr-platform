import { useRef, useState } from "react";
import type { Branding } from "@qr/shared";
import { api } from "../lib/session";
import { Button, Field, Input, useToast } from "./ui";
import { AuthImage } from "./AuthFile";
import { errorMessage } from "../lib/util";

/** Brand name, logo and colours shown on hosted landing pages (org branding or a client's white-label branding). */
export function BrandingEditor({ value, onChange, allowHidePoweredBy, disabled }: { value: Branding; onChange: (b: Branding) => void; allowHidePoweredBy: boolean; disabled?: boolean }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Branding>) => onChange({ ...value, ...p });
  const upload = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try { const u = await api.uploadFile(file, file.name, "logo"); set({ logoFileId: u.id }); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  };
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Brand name"><Input maxLength={80} value={value.brandName ?? ""} disabled={disabled} onChange={(e) => set({ brandName: e.target.value })} /></Field>
      <Field label="Logo" hint="PNG, JPEG or WebP, up to 5 MB">
        <div className="flex items-center gap-3">
          {value.logoFileId ? <AuthImage fileId={value.logoFileId} alt="Logo" className="h-12 w-12 rounded border object-contain" /> : <div className="flex h-12 w-12 items-center justify-center rounded border text-xs text-slate-400">None</div>}
          <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => upload(e.target.files?.[0])} />
          {!disabled && <Button type="button" variant="secondary" loading={busy} onClick={() => input.current?.click()}>Upload</Button>}
          {!disabled && value.logoFileId && <Button type="button" variant="ghost" onClick={() => set({ logoFileId: null })}>Remove</Button>}
        </div>
      </Field>
      <Field label="Primary colour"><Input type="color" className="h-10 w-20 p-1" value={value.primaryColor ?? "#1d4ed8"} disabled={disabled} onChange={(e) => set({ primaryColor: e.target.value })} /></Field>
      <Field label="Accent colour"><Input type="color" className="h-10 w-20 p-1" value={value.accentColor ?? "#0f172a"} disabled={disabled} onChange={(e) => set({ accentColor: e.target.value })} /></Field>
      {allowHidePoweredBy && (
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" disabled={disabled} checked={!!value.hidePoweredBy} onChange={(e) => set({ hidePoweredBy: e.target.checked })} /> Hide "Powered by QR Nexus" on landing pages</label>
      )}
    </div>
  );
}
