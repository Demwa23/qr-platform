import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Branch, Branding, Client } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Confirm, Empty, ErrorBox, Field, Input, Loading, Modal, PageHeader, Textarea, useToast } from "../components/ui";
import { useOrg } from "../components/OrgRefs";
import { UpgradePrompt } from "../components/Plans";
import { BrandingEditor } from "../components/Branding";
import { errorMessage, fmtNum, isPlanLimit, limitText } from "../lib/util";

export function Branches() {
  const s = useSession();
  const org = useOrg();
  const list = useQuery({ queryKey: ["branches", s.org?.id], queryFn: () => api.branches() });
  const [edit, setEdit] = useState<Branch | "new" | null>(null);
  const max = org.data?.plan.limits.maxBranches ?? 0;
  const canManage = s.can("branches:manage");
  const count = list.data?.items.length ?? 0;
  if (org.isLoading || list.isLoading) return <Loading />;
  if (list.error) return <ErrorBox error={list.error} />;
  return (
    <>
      <PageHeader title="Branches" subtitle={`Outlets, shops or offices. Branch managers see only their branch's codes and analytics. ${fmtNum(count)} of ${limitText(max)} used.`}
        actions={canManage && max !== 0 && (max < 0 || count < max) && <Button onClick={() => setEdit("new")}>+ New branch</Button>} />
      {max === 0 ? <UpgradePrompt title="Branches are part of the Business and Enterprise plans">Organise codes by outlet, give each branch manager their own access, and compare branch performance.</UpgradePrompt>
        : max > 0 && count >= max && <div className="mb-4"><UpgradePrompt compact title={`Your plan includes ${max} branch${max === 1 ? "" : "es"}`}>Enterprise has unlimited branches.</UpgradePrompt></div>}
      {!!list.data!.items.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{list.data!.items.map((b) => (
          <div key={b.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between"><span className="font-semibold">{b.name}</span>{!b.isActive && <Badge>inactive</Badge>}</div>
            <div className="text-xs text-slate-500">{[b.code, b.city, b.country].filter(Boolean).join(" · ") || "—"}</div>
            {b.address && <div className="mt-1 text-sm text-slate-600">{b.address}</div>}
            <div className="mt-2 text-sm">{fmtNum(b.qrCount ?? 0)} codes</div>
            <div className="mt-3 flex gap-2 text-sm">
              <Link className="text-blue-600 hover:underline" to={`/codes?branchId=${b.id}`}>Codes</Link>
              <Link className="text-blue-600 hover:underline" to={`/analytics?branchId=${b.id}`}>Analytics</Link>
              {canManage && <button className="ml-auto text-slate-600 hover:underline" onClick={() => setEdit(b)}>Edit</button>}
            </div>
          </div>))}
        </div>
      ) : max !== 0 && <Empty title="No branches yet" action={canManage ? <Button onClick={() => setEdit("new")}>Add a branch</Button> : undefined}>Add each outlet, then invite its manager from the Team page with access limited to that branch.</Empty>}
      {edit && <BranchModal branch={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function BranchModal({ branch, onClose }: { branch: Branch | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ name: branch?.name ?? "", code: branch?.code ?? "", address: branch?.address ?? "", city: branch?.city ?? "", country: branch?.country ?? "Kenya", phone: branch?.phone ?? "", email: branch?.email ?? "", isActive: branch?.isActive ?? true });
  const [del, setDel] = useState(false);
  const t = (v: string) => (v.trim() ? v.trim() : null);
  const body = () => ({ name: f.name.trim(), code: t(f.code), address: t(f.address), city: t(f.city), country: t(f.country), phone: t(f.phone), email: t(f.email), isActive: f.isActive });
  const done = (m: string) => { toast(m); qc.invalidateQueries({ queryKey: ["branches"] }); qc.invalidateQueries({ queryKey: ["org"] }); onClose(); };
  const save = useMutation({ mutationFn: () => (branch ? api.updateBranch(branch.id, body()) : api.createBranch(body())), onSuccess: () => done(branch ? "Branch saved" : "Branch added"), onError: (e) => toast(errorMessage(e), "error") });
  const remove = useMutation({ mutationFn: () => api.deleteBranch(branch!.id), onSuccess: () => done("Branch deleted"), onError: (e) => toast(errorMessage(e), "error") });
  const inp = (k: Exclude<keyof typeof f, "isActive">, label: string, type = "text") => <Field label={label}><Input type={type} value={f[k]} maxLength={200} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  return (
    <Modal open onClose={onClose} title={branch ? "Edit branch" : "New branch"} footer={<>
      {branch && <Button variant="ghost" className="mr-auto text-red-600" onClick={() => setDel(true)}>Delete</Button>}
      <Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.name.trim()} onClick={() => save.mutate()}>Save</Button>
    </>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {inp("name", "Name")}{inp("code", "Branch code")}
        <div className="sm:col-span-2">{inp("address", "Address")}</div>
        {inp("city", "City / town")}{inp("country", "Country")}{inp("phone", "Phone", "tel")}{inp("email", "Email", "email")}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Active</label>
      </div>
      <Confirm open={del} onClose={() => setDel(false)} danger title="Delete this branch?" confirmLabel="Delete" loading={remove.isPending} onConfirm={() => remove.mutate()} message="Its codes stay in the workspace and keep working, without a branch." />
    </Modal>
  );
}

export function Clients() {
  const s = useSession();
  const org = useOrg();
  const list = useQuery({ queryKey: ["clients", s.org?.id], queryFn: () => api.clients() });
  const [edit, setEdit] = useState<Client | "new" | null>(null);
  const max = org.data?.plan.limits.maxClients ?? 0;
  const canManage = s.can("clients:manage");
  const count = list.data?.items.length ?? 0;
  if (org.isLoading || list.isLoading) return <Loading />;
  if (list.error) return <ErrorBox error={list.error} />;
  return (
    <>
      <PageHeader title="Clients" subtitle={`For agencies: manage codes for each client under their own brand. ${fmtNum(count)} of ${limitText(max)} used.`}
        actions={canManage && max !== 0 && (max < 0 || count < max) && <Button onClick={() => setEdit("new")}>+ New client</Button>} />
      {max === 0 && <UpgradePrompt title="Client accounts are part of the Enterprise plan">Run codes for many brands from one workspace, white-label each client's landing pages, give clients their own logins and send them branded reports.</UpgradePrompt>}
      {!!list.data!.items.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{list.data!.items.map((c) => (
          <div key={c.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" style={{ borderTop: `4px solid ${c.branding.primaryColor ?? "#e2e8f0"}` }}>
            <div className="flex items-center justify-between"><span className="font-semibold">{c.name}</span>{!c.isActive && <Badge>inactive</Badge>}</div>
            <div className="text-xs text-slate-500">{[c.contactName, c.contactEmail].filter(Boolean).join(" · ") || "—"}</div>
            <div className="mt-2 text-sm">{fmtNum(c.qrCount ?? 0)} codes</div>
            <div className="mt-3 flex gap-2 text-sm">
              <Link className="text-blue-600 hover:underline" to={`/codes?clientId=${c.id}`}>Codes</Link>
              <Link className="text-blue-600 hover:underline" to={`/analytics?clientId=${c.id}`}>Report</Link>
              {canManage && <button className="ml-auto text-slate-600 hover:underline" onClick={() => setEdit(c)}>Edit</button>}
            </div>
          </div>))}
        </div>
      ) : max !== 0 && <Empty title="No clients yet" action={canManage ? <Button onClick={() => setEdit("new")}>Add a client</Button> : undefined}>Add a client, file their codes under them, and invite their staff from the Team page with access limited to that client.</Empty>}
      {edit && <ClientModal client={edit === "new" ? null : edit} whiteLabel={!!org.data?.plan.limits.whiteLabel} onClose={() => setEdit(null)} />}
    </>
  );
}

function ClientModal({ client, whiteLabel, onClose }: { client: Client | null; whiteLabel: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ name: client?.name ?? "", contactName: client?.contactName ?? "", contactEmail: client?.contactEmail ?? "", notes: client?.notes ?? "", isActive: client?.isActive ?? true });
  const [branding, setBranding] = useState<Branding>(client?.branding ?? {});
  const [del, setDel] = useState(false);
  const t = (v: string) => (v.trim() ? v.trim() : null);
  const { logoUrl: _l, ...brand } = branding;
  const body = () => ({ name: f.name.trim(), contactName: t(f.contactName), contactEmail: t(f.contactEmail), notes: t(f.notes), isActive: f.isActive, ...(whiteLabel ? { branding: brand } : {}) });
  const done = (m: string) => { toast(m); qc.invalidateQueries({ queryKey: ["clients"] }); qc.invalidateQueries({ queryKey: ["org"] }); onClose(); };
  const save = useMutation({ mutationFn: () => (client ? api.updateClient(client.id, body()) : api.createClient(body())), onSuccess: () => done(client ? "Client saved" : "Client added"), onError: (e) => toast(isPlanLimit(e) ? errorMessage(e) : errorMessage(e), "error") });
  const remove = useMutation({ mutationFn: () => api.deleteClient(client!.id), onSuccess: () => done("Client deleted"), onError: (e) => toast(errorMessage(e), "error") });
  return (
    <Modal open wide onClose={onClose} title={client ? "Edit client" : "New client"} footer={<>
      {client && <Button variant="ghost" className="mr-auto text-red-600" onClick={() => setDel(true)}>Delete</Button>}
      <Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.name.trim()} onClick={() => save.mutate()}>Save</Button>
    </>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Client name"><Input maxLength={160} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Contact person"><Input maxLength={160} value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} /></Field>
        <Field label="Contact email"><Input type="email" maxLength={200} value={f.contactEmail} onChange={(e) => setF({ ...f, contactEmail: e.target.value })} /></Field>
        <label className="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Active</label>
        <div className="sm:col-span-2"><Field label="Internal notes"><Textarea rows={2} maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field></div>
      </div>
      <h3 className="mb-2 mt-6 font-semibold">White-label branding</h3>
      {whiteLabel ? <BrandingEditor value={branding} onChange={setBranding} allowHidePoweredBy /> : <p className="text-sm text-slate-500">White-label branding needs the Enterprise plan.</p>}
      <Confirm open={del} onClose={() => setDel(false)} danger title="Delete this client?" confirmLabel="Delete" loading={remove.isPending} onConfirm={() => remove.mutate()} message="Their codes stay in the workspace and keep working, without client branding." />
    </Modal>
  );
}
