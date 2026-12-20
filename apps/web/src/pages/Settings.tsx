import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { Branding, PageTemplate } from "@qr/shared";
import { PageTemplatePicker } from "../components/PageTemplates";
import type { OrgProfile } from "@qr/shared";
import { useOrg } from "../components/OrgRefs";
import { BrandingEditor } from "../components/Branding";
import { UpgradePrompt } from "../components/Plans";
import { adoptAccessToken, api, useSession } from "../lib/session";
import { Button, Card, Confirm, Field, Input, PageHeader, useToast } from "../components/ui";
import { errorMessage } from "../lib/util";

export default function Settings() {
  const s = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const [name, setName] = useState(s.user?.name ?? "");
  const [orgName, setOrgName] = useState(s.org?.name ?? "");
  const [pw, setPw] = useState({ current: "", next: "" });
  const [del, setDel] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try { await fn(); toast(ok); } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  };
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Your profile">
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run("name", async () => { await api.updateMe(name); await s.reload(); }, "Profile saved"); }}>
            <Field label="Email"><Input value={s.user?.email ?? ""} disabled /></Field>
            <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} /></Field>
            <Button type="submit" loading={busy === "name"}>Save</Button>
          </form>
        </Card>
        <Card title="Change password">
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run("pw", async () => { const r = await api.changePassword(pw.current, pw.next); adoptAccessToken(r.accessToken); setPw({ current: "", next: "" }); }, "Password changed. Your other devices were signed out."); }}>
            <Field label="Current password"><Input type="password" autoComplete="current-password" required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
            <Field label="New password" hint="At least 10 characters, with letters and numbers."><Input type="password" autoComplete="new-password" minLength={10} required value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
            <Button type="submit" loading={busy === "pw"}>Change password</Button>
          </form>
        </Card>
        {s.can("org:update") && (
          <Card title="Workspace">
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run("org", async () => { await api.renameOrg(orgName); await s.reload(); }, "Workspace renamed"); }}>
              <Field label="Workspace name"><Input value={orgName} onChange={(e) => setOrgName(e.target.value)} required maxLength={100} /></Field>
              <Button type="submit" loading={busy === "org"}>Save</Button>
            </form>
          </Card>
        )}
        {s.can("org:update") && <OrgProfileCard />}
        {s.can("org:update") && <OrgPageTemplateCard />}
        {s.can("org:update") && <OrgBrandingCard />}
        {s.can("org:delete") && (
          <Card title="Danger zone">
            <p className="mb-3 text-sm text-slate-600">Deleting the workspace removes every code, scan and file in it. Dynamic codes stop working immediately.</p>
            <Button variant="danger" onClick={() => setDel(true)}>Delete workspace</Button>
          </Card>
        )}
      </div>
      <Confirm open={del} onClose={() => setDel(false)} danger title="Delete this workspace?" confirmLabel="Delete forever" loading={busy === "del"}
        onConfirm={() => run("del", async () => { await api.deleteOrg(confirmName); setDel(false); await s.reload(); nav("/"); }, "Workspace deleted")}
        message={<div className="space-y-3"><p>Type <b>{s.org?.name}</b> to confirm.</p><Input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} aria-label="Workspace name" /></div>} />
    </>
  );
}

function OrgProfileCard() {
  const org = useOrg();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<OrgProfile | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (org.data) setF(org.data.profile); }, [org.data]);
  if (!f) return null;
  const set = (k: keyof OrgProfile, v: string) => setF({ ...f, [k]: v });
  const fields: [keyof OrgProfile, string, string?][] = [["legalName", "Registered business name"], ["taxPin", "KRA PIN (shown on invoices)"], ["email", "Billing email", "email"], ["phone", "Phone", "tel"], ["website", "Website", "url"], ["industry", "Industry"], ["country", "Country"]];
  return (
    <Card title="Business profile">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true);
        try {
          const clean = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === "string" && !v.trim() && k !== "country" ? null : v]));
          await api.updateOrg({ profile: clean as Partial<OrgProfile> }); toast("Business profile saved"); qc.invalidateQueries({ queryKey: ["org"] });
        } catch (err) { toast(errorMessage(err), "error"); } finally { setBusy(false); }
      }}>
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map(([k, label, type]) => <Field key={k} label={label}><Input type={type ?? "text"} maxLength={200} value={f[k] ?? ""} onChange={(e) => set(k, e.target.value)} /></Field>)}
          <div className="sm:col-span-2"><Field label="Address"><Input maxLength={300} value={f.address ?? ""} onChange={(e) => set("address", e.target.value)} /></Field></div>
        </div>
        <Button type="submit" loading={busy}>Save profile</Button>
      </form>
    </Card>
  );
}

function OrgPageTemplateCard() {
  const org = useOrg();
  const qc = useQueryClient();
  const toast = useToast();
  const [t, setT] = useState<PageTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (org.data) setT(org.data.pageTemplate ?? "classic"); }, [org.data]);
  if (!org.data || !t) return null;
  const color = org.data.plan.limits.customBranding && org.data.branding.primaryColor ? org.data.branding.primaryColor : "#1d4ed8";
  return (
    <Card title="Scan page design" actions={<Button loading={busy} disabled={t === org.data.pageTemplate} onClick={async () => {
      setBusy(true);
      try { await api.updateOrg({ pageTemplate: t }); toast("Scan page design saved"); qc.invalidateQueries({ queryKey: ["org"] }); }
      catch (err) { toast(errorMessage(err), "error"); } finally { setBusy(false); }
    }}>Save design</Button>}>
      <p className="mb-3 text-sm text-slate-600">The default look of every page your codes open when scanned: products, polls, documents, social links, events, Wi-Fi and messages. You can pick a different design for any single code on its page. Contact codes use their own business card designs.</p>
      <PageTemplatePicker value={t} onChange={(v) => v && setT(v)} color={color} />
    </Card>
  );
}

function OrgBrandingCard() {
  const org = useOrg();
  const qc = useQueryClient();
  const toast = useToast();
  const [b, setB] = useState<Branding | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (org.data) setB(org.data.branding); }, [org.data]);
  if (!b || !org.data) return null;
  const l = org.data.plan.limits;
  return (
    <Card title="Landing page branding">
      {!l.customBranding ? <UpgradePrompt compact title="Use your own logo and colours on landing pages">Available on the Business plan and above.</UpgradePrompt> : (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true);
          try { const { logoUrl: _u, ...rest } = b; await api.updateOrg({ branding: rest }); toast("Branding saved"); qc.invalidateQueries({ queryKey: ["org"] }); }
          catch (err) { toast(errorMessage(err), "error"); } finally { setBusy(false); }
        }}>
          <p className="text-sm text-slate-600">Shown on product, social, document, contact and Wi-Fi pages your codes open.</p>
          <BrandingEditor value={b} onChange={setB} allowHidePoweredBy={l.removeBranding} />
          <Button type="submit" loading={busy}>Save branding</Button>
        </form>
      )}
    </Card>
  );
}
