import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Role } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Confirm, Field, Input, Loading, Modal, PageHeader, Select, useToast } from "../components/ui";
import type { Member } from "@qr/shared";
import { useOrg, useOrgRefs, type OrgRefsData } from "../components/OrgRefs";
import { errorMessage, fmtDate, fmtDateTime } from "../lib/util";

export default function Team() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const manage = s.can("team:manage");
  const members = useQuery({ queryKey: ["members", s.org?.id], queryFn: () => api.members() });
  const invites = useQuery({ queryKey: ["invites", s.org?.id], queryFn: () => api.invitations(), enabled: manage });
  const logs = useQuery({ queryKey: ["audit", s.org?.id], queryFn: () => api.auditLogs(), enabled: manage });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Exclude<Role, "owner">>("editor");
  const [scope, setScope] = useState<Scope>({ branchIds: null, clientIds: null });
  const [access, setAccess] = useState<Member | null>(null);
  const refs = useOrgRefs();
  const org = useOrg();
  const seats = org.data ? `${org.data.usage.members} of ${org.data.plan.limits.teamMembers < 0 ? "unlimited" : org.data.plan.limits.teamMembers} seats used` : "";
  const [removing, setRemoving] = useState<{ id: string; email: string } | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["members"] }); qc.invalidateQueries({ queryKey: ["invites"] }); qc.invalidateQueries({ queryKey: ["audit"] }); };
  const invite = useMutation({ mutationFn: () => api.invite(email.trim(), role, { scopeBranchIds: role === "admin" ? null : scope.branchIds, scopeClientIds: role === "admin" ? null : scope.clientIds }), onSuccess: () => { toast(`Invitation sent to ${email}`); setEmail(""); setScope({ branchIds: null, clientIds: null }); refresh(); }, onError: (e) => toast(errorMessage(e), "error") });
  const setMemberRole = useMutation({ mutationFn: (v: { id: string; role: Role }) => api.setMemberRole(v.id, v.role), onSuccess: () => { toast("Role updated"); refresh(); }, onError: (e) => toast(errorMessage(e), "error") });
  const remove = useMutation({
    mutationFn: (id: string) => api.removeMember(id),
    onSuccess: async (_r, id) => { setRemoving(null); if (id === s.user?.id) { await s.reload(); } else { toast("Member removed"); refresh(); } },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  return (
    <>
      <PageHeader title="Team" subtitle={<>Owners manage billing; admins manage the team; editors create and edit codes; viewers can only look. Branch managers and client users only see their branches or clients. {seats}</>} />
      {manage && (
        <Card title="Invite someone" className="mb-6">
          <form className="grid gap-3 sm:grid-cols-[1fr_160px_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); invite.mutate(); }}>
            <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Role"><Select value={role} onChange={(e) => setRole(e.target.value as any)}>{s.org?.role === "owner" && <option value="admin">Admin</option>}<option value="editor">Editor</option><option value="viewer">Viewer</option></Select></Field>
            <Button type="submit" loading={invite.isPending}>Send invite</Button>
          </form>
          {role !== "admin" && <div className="mt-4"><ScopePicker refs={refs} value={scope} onChange={setScope} /></div>}
        </Card>
      )}
      <Card title="Members">
        {members.isLoading ? <Loading /> : (
          <ul className="divide-y divide-slate-100">
            {members.data?.items.map((m) => (
              <li key={m.userId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div><div className="font-medium">{m.name || m.email} {m.userId === s.user?.id && <Badge>you</Badge>}</div><div className="text-sm text-slate-500">{m.title ? `${m.title} · ` : ""}{m.email} · joined {fmtDate(m.joinedAt)}</div>{scopeText(m, refs) && <div className="text-xs text-violet-700">{scopeText(m, refs)}</div>}</div>
                <div className="flex items-center gap-2">
                  {manage && (m.role !== "owner" || s.org?.role === "owner") ? (
                    <Select aria-label={`Role for ${m.email}`} value={m.role} onChange={(e) => setMemberRole.mutate({ id: m.userId, role: e.target.value as Role })} className="w-auto">
                      {s.org?.role === "owner" && <option value="owner">Owner</option>}<option value="admin">Admin</option><option value="editor">Editor</option><option value="viewer">Viewer</option>
                    </Select>
                  ) : <Badge tone="blue">{m.role}</Badge>}
                  {manage && (m.role === "editor" || m.role === "viewer") && (refs.branches.length > 0 || refs.clients.length > 0) && <Button variant="ghost" onClick={() => setAccess(m)}>Access</Button>}
                  {(manage || m.userId === s.user?.id) && <Button variant="ghost" onClick={() => setRemoving({ id: m.userId, email: m.email })}>{m.userId === s.user?.id ? "Leave" : "Remove"}</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {manage && !!invites.data?.items.length && (
        <Card title="Pending invitations" className="mt-6">
          <ul className="divide-y divide-slate-100">
            {invites.data.items.map((i) => (
              <li key={i.id} className="flex items-center justify-between py-2 text-sm">
                <span>{i.email} · <Badge>{i.role}</Badge>{scopeText(i, refs) && <span className="text-violet-700"> · {scopeText(i, refs)}</span>} · expires {fmtDate(i.expiresAt)}</span>
                <Button variant="ghost" onClick={async () => { try { await api.revokeInvitation(i.id); refresh(); toast("Invitation revoked"); } catch (e) { toast(errorMessage(e), "error"); } }}>Revoke</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {manage && (
        <Card title="Activity log" className="mt-6">
          {logs.isLoading ? <Loading /> : (
            <ul className="max-h-96 divide-y divide-slate-100 overflow-auto text-sm">
              {logs.data?.items.map((l) => (
                <li key={l.id} className="flex justify-between gap-3 py-2"><span><code className="text-xs">{l.action}</code> {l.actorEmail && <span className="text-slate-500">by {l.actorEmail}</span>}</span><span className="whitespace-nowrap text-slate-400">{fmtDateTime(l.createdAt)}</span></li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {access && <AccessModal member={access} refs={refs} onClose={() => setAccess(null)} onSaved={refresh} />}
      <Confirm open={!!removing} onClose={() => setRemoving(null)} danger title={removing?.id === s.user?.id ? "Leave this workspace?" : `Remove ${removing?.email}?`} confirmLabel={removing?.id === s.user?.id ? "Leave" : "Remove"}
        loading={remove.isPending} message="They'll lose access to all codes and analytics in this workspace." onConfirm={() => removing && remove.mutate(removing.id)} />
    </>
  );
}

type Scope = { branchIds: string[] | null; clientIds: string[] | null };

function scopeText(m: { scopeBranchIds?: string[] | null; scopeClientIds?: string[] | null }, refs: OrgRefsData) {
  const parts: string[] = [];
  if (m.scopeBranchIds) parts.push(`Branches: ${m.scopeBranchIds.map((id) => refs.branches.find((b) => b.id === id)?.name ?? "removed").join(", ") || "none"}`);
  if (m.scopeClientIds) parts.push(`Clients: ${m.scopeClientIds.map((id) => refs.clients.find((c) => c.id === id)?.name ?? "removed").join(", ") || "none"}`);
  return parts.join(" · ");
}

/** Limit a member to some branches and/or clients; null means the whole workspace. */
function ScopePicker({ refs, value, onChange }: { refs: OrgRefsData; value: Scope; onChange: (s: Scope) => void }) {
  const group = (label: string, items: { id: string; name: string }[], key: keyof Scope) => items.length > 0 && (
    <fieldset className="rounded-lg border border-slate-200 p-3">
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <label className="mr-4 inline-flex items-center gap-2 text-sm"><input type="radio" checked={value[key] === null} onChange={() => onChange({ ...value, [key]: null })} /> All</label>
      <label className="inline-flex items-center gap-2 text-sm"><input type="radio" checked={value[key] !== null} onChange={() => onChange({ ...value, [key]: [] })} /> Only selected</label>
      {value[key] !== null && (
        <div className="mt-2 flex flex-wrap gap-3">{items.map((it) => (
          <label key={it.id} className="inline-flex items-center gap-1.5 text-sm"><input type="checkbox" checked={value[key]!.includes(it.id)}
            onChange={(e) => onChange({ ...value, [key]: e.target.checked ? [...value[key]!, it.id] : value[key]!.filter((x) => x !== it.id) })} />{it.name}</label>))}
        </div>
      )}
    </fieldset>
  );
  return <div className="grid gap-3 sm:grid-cols-2">{group("Branch access", refs.branches, "branchIds")}{group("Client access", refs.clients, "clientIds")}</div>;
}

function AccessModal({ member, refs, onClose, onSaved }: { member: Member; refs: OrgRefsData; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [scope, setScope] = useState<Scope>({ branchIds: member.scopeBranchIds ?? null, clientIds: member.scopeClientIds ?? null });
  const [title, setTitle] = useState(member.title ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={`Access for ${member.name || member.email}`} wide footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button loading={busy} onClick={async () => {
        setBusy(true);
        try { await api.setMemberAccess(member.userId, { scopeBranchIds: scope.branchIds, scopeClientIds: scope.clientIds, title: title.trim() || null }); toast("Access updated"); onSaved(); onClose(); }
        catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
      }}>Save</Button>
    </>}>
      <div className="space-y-4">
        <Field label="Job title" hint="e.g. Branch manager, Westlands"><Input maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <ScopePicker refs={refs} value={scope} onChange={setScope} />
        <p className="text-xs text-slate-500">Limited members only see codes, products, campaigns and analytics of the selected branches or clients, and can't see billing or team settings.</p>
      </div>
    </Modal>
  );
}
