import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, useDialog, useToast } from "../components/ui";
import { errorMessage, fmtDate, fmtDateTime } from "../lib/util";

export default function ApiKeys() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const dialog = useDialog();
  const sub = useQuery({ queryKey: ["subscription", s.org?.id], queryFn: () => api.subscription() });
  const keys = useQuery({ queryKey: ["apikeys", s.org?.id], queryFn: () => api.apiKeys() });
  const [name, setName] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("editor");
  const [secret, setSecret] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.createApiKey(name.trim(), role),
    onSuccess: (k) => { setSecret(k.key); setName(""); qc.invalidateQueries({ queryKey: ["apikeys"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  if (sub.isLoading) return <Loading />;
  const allowed = sub.data?.plan.limits.apiAccess;
  const base = `${window.location.origin}/api/v1`;
  return (
    <>
      <PageHeader title="API keys" subtitle="Create and manage QR codes from your own systems." />
      {!allowed ? (
        <Empty title="API access is part of the Business plan" action={<Link to="/billing"><Button>Upgrade</Button></Link>}>Automate code creation, destination updates and analytics exports.</Empty>
      ) : (
        <>
          <Card title="New key" className="mb-6">
            <form className="grid gap-3 sm:grid-cols-[1fr_160px_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
              <Field label="Name"><Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Website CMS" maxLength={60} /></Field>
              <Field label="Access"><Select value={role} onChange={(e) => setRole(e.target.value as any)}><option value="editor">Read & write</option><option value="viewer">Read only</option></Select></Field>
              <Button type="submit" loading={create.isPending}>Create key</Button>
            </form>
          </Card>
          <Card title="Active keys">
            {keys.isLoading ? <Loading /> : !keys.data?.items.length ? <p className="text-sm text-slate-500">No keys yet.</p> : (
              <ul className="divide-y divide-slate-100">
                {keys.data.items.map((k) => (
                  <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                    <div><b>{k.name}</b> <Badge>{k.role === "editor" ? "read & write" : "read only"}</Badge><div className="text-slate-500"><code>{k.prefix}…</code> · created {fmtDate(k.createdAt)} · last used {k.lastUsedAt ? fmtDateTime(k.lastUsedAt) : "never"}</div></div>
                    <Button variant="ghost" onClick={async () => { if (!(await dialog.confirm({ title: "Revoke API key", message: `Revoke "${k.name}"? Integrations using it will stop working.`, confirmLabel: "Revoke", danger: true }))) return; try { await api.revokeApiKey(k.id); qc.invalidateQueries({ queryKey: ["apikeys"] }); toast("Key revoked"); } catch (e) { toast(errorMessage(e), "error"); } }}>Revoke</Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Quick start" className="mt-6">
            <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 text-xs text-slate-100">{`curl -X POST ${base}/qr \\
  -H "Authorization: Bearer qrk_..." \\
  -H "Content-Type: application/json" \\
  -d '{"name":"Spring poster","type":"url","kind":"dynamic","payload":{"url":"https://example.com"}}'

# change where it points
curl -X PATCH ${base}/qr/<id> -H "Authorization: Bearer qrk_..." \\
  -H "Content-Type: application/json" -d '{"payload":{"url":"https://example.com/new"}}'

# download artwork / analytics
curl -o code.svg "${base}/qr/<id>/download?format=svg" -H "Authorization: Bearer qrk_..."
curl "${base}/qr/<id>/analytics?days=30" -H "Authorization: Bearer qrk_..."`}</pre>
          </Card>
        </>
      )}
      <Modal open={!!secret} onClose={() => setSecret(null)} title="Copy your new API key" footer={<Button onClick={() => setSecret(null)}>Done</Button>}>
        <p className="mb-3 text-sm text-slate-600">This is the only time the full key is shown. Store it somewhere safe.</p>
        <div className="flex gap-2"><Input readOnly value={secret ?? ""} className="font-mono" onFocus={(e) => e.target.select()} /><Button variant="secondary" onClick={() => { navigator.clipboard.writeText(secret!); toast("Copied"); }}>Copy</Button></div>
      </Modal>
    </>
  );
}
