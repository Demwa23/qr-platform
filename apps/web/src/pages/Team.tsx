import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Role } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Confirm, Field, Input, Loading, PageHeader, Select, useToast } from "../components/ui";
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
  const [removing, setRemoving] = useState<{ id: string; email: string } | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["members"] }); qc.invalidateQueries({ queryKey: ["invites"] }); qc.invalidateQueries({ queryKey: ["audit"] }); };
  const invite = useMutation({ mutationFn: () => api.invite(email.trim(), role), onSuccess: () => { toast(`Invitation sent to ${email}`); setEmail(""); refresh(); }, onError: (e) => toast(errorMessage(e), "error") });
  const setMemberRole = useMutation({ mutationFn: (v: { id: string; role: Role }) => api.setMemberRole(v.id, v.role), onSuccess: () => { toast("Role updated"); refresh(); }, onError: (e) => toast(errorMessage(e), "error") });
  const remove = useMutation({
    mutationFn: (id: string) => api.removeMember(id),
    onSuccess: async (_r, id) => { setRemoving(null); if (id === s.user?.id) { await s.reload(); } else { toast("Member removed"); refresh(); } },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  return (
    <>
      <PageHeader title="Team" subtitle="Owners manage billing; admins manage the team; editors create and edit codes; viewers can only look." />
      {manage && (
        <Card title="Invite someone" className="mb-6">
          <form className="grid gap-3 sm:grid-cols-[1fr_160px_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); invite.mutate(); }}>
            <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Role"><Select value={role} onChange={(e) => setRole(e.target.value as any)}>{s.org?.role === "owner" && <option value="admin">Admin</option>}<option value="editor">Editor</option><option value="viewer">Viewer</option></Select></Field>
            <Button type="submit" loading={invite.isPending}>Send invite</Button>
          </form>
        </Card>
      )}
      <Card title="Members">
        {members.isLoading ? <Loading /> : (
          <ul className="divide-y divide-slate-100">
            {members.data?.items.map((m) => (
              <li key={m.userId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div><div className="font-medium">{m.name || m.email} {m.userId === s.user?.id && <Badge>you</Badge>}</div><div className="text-sm text-slate-500">{m.email} · joined {fmtDate(m.joinedAt)}</div></div>
                <div className="flex items-center gap-2">
                  {manage && (m.role !== "owner" || s.org?.role === "owner") ? (
                    <Select aria-label={`Role for ${m.email}`} value={m.role} onChange={(e) => setMemberRole.mutate({ id: m.userId, role: e.target.value as Role })} className="w-auto">
                      {s.org?.role === "owner" && <option value="owner">Owner</option>}<option value="admin">Admin</option><option value="editor">Editor</option><option value="viewer">Viewer</option>
                    </Select>
                  ) : <Badge tone="blue">{m.role}</Badge>}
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
                <span>{i.email} · <Badge>{i.role}</Badge> · expires {fmtDate(i.expiresAt)}</span>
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
      <Confirm open={!!removing} onClose={() => setRemoving(null)} danger title={removing?.id === s.user?.id ? "Leave this workspace?" : `Remove ${removing?.email}?`} confirmLabel={removing?.id === s.user?.id ? "Leave" : "Remove"}
        loading={remove.isPending} message="They'll lose access to all codes and analytics in this workspace." onConfirm={() => removing && remove.mutate(removing.id)} />
    </>
  );
}
