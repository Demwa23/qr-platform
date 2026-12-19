import { useState } from "react";
import { useNavigate } from "react-router-dom";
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
