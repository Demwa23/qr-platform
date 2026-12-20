import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_SCOPES, type ApiKey, type ApiScope } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Field, Input, Loading, Modal, PageHeader, Select, Stat, useDialog, useToast } from "../components/ui";
import { useOrg } from "../components/OrgRefs";
import { UpgradePrompt } from "../components/Plans";
import { BarList } from "../components/Charts";
import { errorMessage, fmtDate, fmtDateTime, fmtNum, limitText } from "../lib/util";

const SCOPE_TEXT: Record<ApiScope, string> = {
  "qr:read": "Read QR codes", "qr:write": "Create and edit QR codes", "analytics:read": "Read analytics and reports",
  "products:read": "Read products", "products:write": "Create and edit products", "campaigns:read": "Read campaigns",
  "campaigns:write": "Create and edit campaigns", "bulk:write": "Run bulk generation jobs", "payments:read": "Read shop payments (Pay codes)",
};
const READ: ApiScope[] = API_SCOPES.filter((x) => x.endsWith(":read"));

export default function ApiKeys() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const dialog = useDialog();
  const org = useOrg();
  const allowed = org.data?.plan.limits.apiAccess;
  const keys = useQuery({ queryKey: ["apikeys", s.org?.id], queryFn: () => api.apiKeys(), enabled: !!allowed });
  const usage = useQuery({ queryKey: ["apiusage", s.org?.id], queryFn: () => api.apiUsage(), enabled: !!allowed });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ApiKey | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  if (org.isLoading) return <Loading />;
  const base = `${window.location.origin}/api/v1`;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["apikeys"] }); qc.invalidateQueries({ queryKey: ["apiusage"] }); };
  return (
    <>
      <PageHeader title="API keys" subtitle="Connect your own systems to QR Nexus. Keys are secret: use them only on your servers, never in a website or app that customers download."
        actions={allowed && <Button onClick={() => setCreating(true)}>+ New key</Button>} />
      {!allowed ? (
        <UpgradePrompt title="API access is part of the Enterprise plan">Create codes from your systems, update destinations, pull analytics and run bulk jobs with scoped, rate-limited keys.</UpgradePrompt>
      ) : (
        <>
          {usage.data && (
            <div className="mb-6 grid gap-4 lg:grid-cols-3">
              <Stat label="Requests this month" value={fmtNum(usage.data.monthRequests)} sub={`of ${limitText(usage.data.monthlyQuota)} included`} />
              <Card title="Last 30 days" className="lg:col-span-2">
                {usage.data.byKey.length ? <BarList rows={usage.data.byKey.map((k) => ({ name: k.name, value: k.requests }))} height={Math.max(120, usage.data.byKey.length * 32)} /> : <p className="text-sm text-slate-500">No API requests yet.</p>}
              </Card>
            </div>
          )}
          <Card title="Keys">
            {keys.isLoading ? <Loading /> : !keys.data?.items.length ? <p className="text-sm text-slate-500">No keys yet. Create one to get started.</p> : (
              <ul className="divide-y divide-slate-100">
                {keys.data.items.map((k) => {
                  const expired = k.expiresAt && new Date(k.expiresAt) < new Date();
                  return (
                    <li key={k.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2"><b>{k.name}</b>{expired && <Badge tone="red">expired</Badge>}</div>
                        <div className="text-slate-500"><code>{k.prefix}…</code> · {fmtNum(k.rateLimitPerMinute)}/min · {fmtNum(k.requestCount)} requests · last used {k.lastUsedAt ? fmtDateTime(k.lastUsedAt) : "never"} · {k.expiresAt ? `expires ${fmtDate(k.expiresAt)}` : "no expiry"}</div>
                        <div className="mt-1 flex flex-wrap gap-1">{k.scopes.map((x) => <Badge key={x} tone="blue">{x}</Badge>)}</div>
                      </div>
                      <div className="flex gap-1">
                        <Button variant="ghost" onClick={() => setEditing(k)}>Edit</Button>
                        <Button variant="ghost" className="text-red-600" onClick={async () => { if (!(await dialog.confirm({ title: "Revoke API key", message: `Revoke "${k.name}"? Integrations using it stop working immediately.`, confirmLabel: "Revoke", danger: true }))) return; try { await api.revokeApiKey(k.id); refresh(); toast("Key revoked"); } catch (e) { toast(errorMessage(e), "error"); } }}>Revoke</Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <Card title="API reference" className="mt-6">
            <p className="mb-3 text-sm text-slate-600">Send the key as a bearer token. Every response is JSON; errors carry <code>error</code> and <code>message</code>. Requests over a key's per-minute limit get HTTP 429; requests over the monthly quota get HTTP 402.</p>
            <table className="mb-4 w-full text-left text-sm">
              <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-1">Method & path</th><th>Scope</th><th>What it does</th></tr></thead>
              <tbody className="[&_td]:py-1 [&_code]:text-xs">
                {[["GET /qr", "qr:read", "List codes (search, type, campaignId, branchId, page)"], ["POST /qr", "qr:write", "Create a code"], ["GET /qr/:id", "qr:read", "Get one code"], ["PATCH /qr/:id", "qr:write", "Change destination, name, status or expiry"],
                  ["GET /qr/:id/download?format=png|svg|pdf", "qr:read", "Download artwork"], ["GET /qr/:id/analytics?days=30", "analytics:read", "Scan statistics"], ["GET /analytics/report?format=pdf|csv", "analytics:read", "Workspace report"],
                  ["GET/POST/PATCH /products", "products:*", "Product pages"], ["GET/POST/PATCH /campaigns", "campaigns:*", "Campaigns"], ["POST /bulk", "bulk:write", "Start a bulk job (rows JSON)"], ["GET /bulk/:id", "bulk:write", "Bulk job progress"]].map(([a, b, c]) => (
                  <tr key={a} className="border-b border-slate-100"><td><code>{a}</code></td><td><code>{b}</code></td><td>{c}</td></tr>))}
              </tbody>
            </table>
            <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 text-xs text-slate-100">{`curl -X POST ${base}/qr \\
  -H "Authorization: Bearer qrk_..." -H "Content-Type: application/json" \\
  -d '{"name":"Shelf talker","type":"url","kind":"dynamic","payload":{"url":"https://example.co.ke"}}'

curl -X PATCH ${base}/qr/<id> -H "Authorization: Bearer qrk_..." \\
  -H "Content-Type: application/json" -d '{"payload":{"url":"https://example.co.ke/new"}}'

curl "${base}/qr/<id>/analytics?days=30" -H "Authorization: Bearer qrk_..."`}</pre>
          </Card>
        </>
      )}
      {creating && <KeyModal onClose={() => setCreating(false)} onCreated={(k) => { setSecret(k); refresh(); }} />}
      {editing && <KeyModal existing={editing} onClose={() => setEditing(null)} onCreated={() => refresh()} />}
      <Modal open={!!secret} onClose={() => setSecret(null)} title="Copy your new API key" footer={<Button onClick={() => setSecret(null)}>Done</Button>}>
        <p className="mb-3 text-sm text-slate-600">This is the only time the full key is shown. Store it in your server's secret settings. Never put it in browser or mobile app code.</p>
        <div className="flex gap-2"><Input readOnly value={secret ?? ""} className="font-mono" onFocus={(e) => e.target.select()} /><Button variant="secondary" onClick={() => { navigator.clipboard.writeText(secret!); toast("Copied"); }}>Copy</Button></div>
      </Modal>
    </>
  );
}

function KeyModal({ existing, onClose, onCreated }: { existing?: ApiKey; onClose: () => void; onCreated: (secret: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState(existing?.name ?? "");
  const [role, setRole] = useState<"editor" | "viewer">(existing?.role === "viewer" ? "viewer" : "editor");
  const [scopes, setScopes] = useState<ApiScope[]>(existing?.scopes ?? ["qr:read", "qr:write", "analytics:read"]);
  const [rate, setRate] = useState(existing?.rateLimitPerMinute ?? 120);
  const [expires, setExpires] = useState("");
  const allowedScopes = role === "viewer" ? READ : API_SCOPES;
  const save = useMutation({
    mutationFn: async () => {
      const sc = scopes.filter((x) => allowedScopes.includes(x));
      if (existing) { await api.updateApiKey(existing.id, { name: name.trim(), scopes: sc, rateLimitPerMinute: rate }); return null; }
      return (await api.createApiKey(name.trim(), role, { scopes: sc, rateLimitPerMinute: rate, expiresAt: expires ? new Date(expires + "T23:59:59").toISOString() : null })).key;
    },
    onSuccess: (key) => { if (key) onCreated(key); else { toast("Key updated"); onCreated(""); } onClose(); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  return (
    <Modal open onClose={onClose} title={existing ? `Edit ${existing.name}` : "New API key"} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button loading={save.isPending} disabled={!name.trim() || !scopes.some((x) => allowedScopes.includes(x))} onClick={() => save.mutate()}>{existing ? "Save" : "Create key"}</Button>
    </>}>
      <div className="space-y-4">
        <Field label="Name"><Input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Website CMS" maxLength={60} /></Field>
        {!existing && <Field label="Access level"><Select value={role} onChange={(e) => setRole(e.target.value as "editor" | "viewer")}><option value="editor">Read & write</option><option value="viewer">Read only</option></Select></Field>}
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Permissions</legend>
          <div className="grid gap-2 sm:grid-cols-2">{allowedScopes.map((x) => (
            <label key={x} className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={scopes.includes(x)} onChange={(e) => setScopes(e.target.checked ? [...scopes, x] : scopes.filter((y) => y !== x))} /><span><code className="text-xs">{x}</code><br /><span className="text-slate-500">{SCOPE_TEXT[x]}</span></span></label>))}
          </div>
        </fieldset>
        <Field label="Requests per minute"><Input type="number" min={1} max={1000} value={rate} onChange={(e) => setRate(Number(e.target.value))} /></Field>
        {!existing && <Field label="Expires" hint="Optional. Leave empty for a key that doesn't expire."><Input type="date" min={new Date().toISOString().slice(0, 10)} value={expires} onChange={(e) => setExpires(e.target.value)} /></Field>}
      </div>
    </Modal>
  );
}
