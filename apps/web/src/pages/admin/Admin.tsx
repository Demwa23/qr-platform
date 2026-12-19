import { useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Plan, PlanLimits } from "@qr/shared";
import { api, useSession } from "../../lib/session";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Modal, PageHeader, Pagination, Select, Stat, useDialog, useToast } from "../../components/ui";
import { BarList } from "../../components/Charts";
import { errorMessage, fmtDate, fmtDateTime, fmtMoney, fmtNum } from "../../lib/util";

const tabs = [["", "Overview"], ["users", "Users"], ["orgs", "Workspaces"], ["plans", "Plans"], ["payments", "Payments"], ["codes", "QR codes"], ["domains", "Blocked domains"], ["audit", "Audit log"], ["jobs", "Jobs"]] as const;

export default function Admin() {
  return (
    <>
      <PageHeader title="Platform administration" subtitle="Every action here is recorded in the audit log." />
      <div className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map(([to, l]) => (
          <NavLink key={to} to={`/admin${to ? `/${to}` : ""}`} end className={({ isActive }) => `whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${isActive ? "border-blue-600 text-blue-700" : "border-transparent text-slate-600"}`}>{l}</NavLink>
        ))}
      </div>
      <Routes>
        <Route index element={<Overview />} />
        <Route path="users" element={<Users />} />
        <Route path="orgs" element={<Orgs />} />
        <Route path="plans" element={<Plans />} />
        <Route path="payments" element={<Payments />} />
        <Route path="codes" element={<Codes />} />
        <Route path="domains" element={<Domains />} />
        <Route path="audit" element={<Audit />} />
        <Route path="jobs" element={<Jobs />} />
      </Routes>
    </>
  );
}

function useSearchPage() {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  return { search, page, setPage, setSearch: (v: string) => { setSearch(v); setPage(1); } };
}

function Overview() {
  const q = useQuery({ queryKey: ["admin", "stats"], queryFn: () => api.admin.stats() });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Users" value={fmtNum(d.users)} sub={`+${fmtNum(d.new_users_30d)} in 30 days`} />
        <Stat label="Workspaces" value={fmtNum(d.orgs)} sub={`${fmtNum(d.paying_orgs)} paying`} />
        <Stat label="QR codes" value={fmtNum(d.qr_codes)} sub={`${fmtNum(d.dynamic_codes)} dynamic`} />
        <Stat label="Scans (30 days)" value={fmtNum(d.scans_30d)} sub={`${fmtNum(d.scans_24h)} in 24h`} />
        <Stat label="Card revenue (30d)" value={fmtMoney(d.revenue_usd_cents_30d, "usd")} />
        <Stat label="M-Pesa revenue (30d)" value={fmtMoney(d.revenue_kes_30d, "KES")} />
        <Stat label="Pending jobs" value={fmtNum(d.pending_jobs)} />
        <Stat label="Failed jobs" value={fmtNum(d.failed_jobs)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Sign-ups, last 30 days"><BarList rows={d.signups.slice(-10).map((x: any) => ({ name: x.date.slice(5), value: x.count }))} height={280} /></Card>
        <Card title="Plan mix"><BarList rows={d.planMix.map((x: any) => ({ name: x.planId, value: x.count }))} /></Card>
      </div>
    </div>
  );
}

function Users() {
  const sp = useSearchPage();
  const me = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const dialog = useDialog();
  const q = useQuery({ queryKey: ["admin", "users", sp.search, sp.page], queryFn: () => api.admin.users({ search: sp.search, page: sp.page }), placeholderData: keepPreviousData });
  const upd = useMutation({ mutationFn: (v: { id: string; b: { disabled?: boolean; isPlatformAdmin?: boolean } }) => api.admin.updateUser(v.id, v.b), onSuccess: () => { toast("User updated"); qc.invalidateQueries({ queryKey: ["admin", "users"] }); }, onError: (e) => toast(errorMessage(e), "error") });
  return (
    <Card>
      <Input placeholder="Search email or name…" value={sp.search} onChange={(e) => sp.setSearch(e.target.value)} className="mb-4 max-w-sm" />
      {q.isLoading ? <Loading /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">User</th><th>Workspaces</th><th>Joined</th><th>Last login</th><th>Status</th><th /></tr></thead>
            <tbody>
              {q.data?.items.map((u) => (
                <tr key={u.id} className="border-b border-slate-100">
                  <td className="py-2"><div className="font-medium">{u.email}</div><div className="text-xs text-slate-500">{u.name}</div></td>
                  <td>{u.orgCount}</td><td>{fmtDate(u.createdAt)}</td><td>{fmtDateTime(u.lastLoginAt)}</td>
                  <td className="space-x-1">{u.disabledAt ? <Badge tone="red">disabled</Badge> : <Badge tone="green">active</Badge>}{u.isPlatformAdmin && <Badge tone="violet">admin</Badge>}{!u.emailVerified && <Badge tone="amber">unverified</Badge>}</td>
                  <td className="whitespace-nowrap py-2 text-right">
                    {u.id !== me.user?.id && <>
                      <Button variant="ghost" onClick={() => upd.mutate({ id: u.id, b: { disabled: !u.disabledAt } })}>{u.disabledAt ? "Enable" : "Disable"}</Button>
                      <Button variant="ghost" onClick={async () => (await dialog.confirm({ title: u.isPlatformAdmin ? "Revoke admin" : "Make admin", message: u.isPlatformAdmin ? `Remove admin rights from ${u.email}?` : `Make ${u.email} a platform admin? They will see every workspace.`, danger: !u.isPlatformAdmin, confirmLabel: u.isPlatformAdmin ? "Revoke" : "Make admin" })) && upd.mutate({ id: u.id, b: { isPlatformAdmin: !u.isPlatformAdmin } })}>{u.isPlatformAdmin ? "Revoke admin" : "Make admin"}</Button>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.data && <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={sp.setPage} />}
    </Card>
  );
}

function Orgs() {
  const sp = useSearchPage();
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["admin", "orgs", sp.search, sp.page], queryFn: () => api.admin.orgs({ search: sp.search, page: sp.page }), placeholderData: keepPreviousData });
  return (
    <Card>
      <Input placeholder="Search workspaces…" value={sp.search} onChange={(e) => sp.setSearch(e.target.value)} className="mb-4 max-w-sm" />
      {q.isLoading ? <Loading /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">Workspace</th><th>Owner</th><th>Plan</th><th>Members</th><th>Codes</th><th>Created</th><th /></tr></thead>
            <tbody>
              {q.data?.items.map((o) => (
                <tr key={o.id} className="border-b border-slate-100">
                  <td className="py-2 font-medium">{o.name}</td><td>{o.ownerEmail}</td>
                  <td><Badge tone={o.planId === "free" ? "slate" : "blue"}>{o.planId}</Badge> {o.status && o.status !== "active" && <Badge tone="amber">{o.status}</Badge>}</td>
                  <td>{o.members}</td><td>{o.qrCount}</td><td>{fmtDate(o.createdAt)}</td>
                  <td className="text-right"><Button variant="ghost" onClick={() => setOpen(o.id)}>Manage</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.data && <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={sp.setPage} />}
      <OrgModal id={open} onClose={() => setOpen(null)} />
    </Card>
  );
}

function OrgModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin", "org", id], queryFn: () => api.admin.org(id!), enabled: !!id });
  const plans = useQuery({ queryKey: ["admin", "plans"], queryFn: () => api.admin.plans() });
  const [planId, setPlanId] = useState("pro");
  const [days, setDays] = useState(30);
  const [note, setNote] = useState("");
  const grant = useMutation({
    mutationFn: () => api.admin.setSubscription(id!, planId, days, note || undefined),
    onSuccess: () => { toast("Subscription updated"); qc.invalidateQueries({ queryKey: ["admin"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const d = q.data;
  return (
    <Modal open={!!id} onClose={onClose} title={d?.name ?? "Workspace"} wide>
      {q.isLoading || !d ? <Loading /> : (
        <div className="space-y-5 text-sm">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Plan" value={d.plan.name} sub={d.subscription.currentPeriodEnd ? `until ${fmtDate(d.subscription.currentPeriodEnd)}` : undefined} />
            <Stat label="Dynamic" value={d.usage.dynamicQr} /><Stat label="Static" value={d.usage.staticQr} /><Stat label="Scans/month" value={fmtNum(d.usage.scansThisMonth)} />
          </div>
          <div><h3 className="mb-1 font-semibold">Members</h3><ul>{d.members.map((m: any) => <li key={m.id}>{m.email} · <Badge>{m.role}</Badge></li>)}</ul></div>
          <div className="rounded-lg border border-slate-200 p-3">
            <h3 className="mb-2 font-semibold">Grant or change plan</h3>
            <div className="grid gap-3 sm:grid-cols-[1fr_120px_1fr_auto] sm:items-end">
              <Field label="Plan"><Select value={planId} onChange={(e) => setPlanId(e.target.value)}>{plans.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
              <Field label="Days"><Input type="number" min={1} max={3650} value={days} onChange={(e) => setDays(Number(e.target.value))} /></Field>
              <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. bank transfer ref" /></Field>
              <Button loading={grant.isPending} onClick={() => grant.mutate()}>Apply</Button>
            </div>
          </div>
          <div><h3 className="mb-1 font-semibold">Recent payments</h3>
            {d.payments.length ? <ul>{d.payments.map((p: any) => <li key={p.id}>{fmtDateTime(p.createdAt)} · {p.provider} · {fmtMoney(p.amount, p.currency)} · <Badge tone={p.status === "succeeded" ? "green" : p.status === "failed" ? "red" : "amber"}>{p.status}</Badge></li>)}</ul> : <p className="text-slate-500">None</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}

function PlanEditor({ plan }: { plan: Plan }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [p, setP] = useState(plan);
  const setLimit = (k: keyof PlanLimits, v: number | boolean) => setP({ ...p, limits: { ...p.limits, [k]: v } });
  const save = useMutation({
    mutationFn: () => api.admin.updatePlan(p.id, { name: p.name, description: p.description, priceUsdCents: p.priceUsdCents, priceKes: p.priceKes, isActive: p.isActive, limits: p.limits }),
    onSuccess: () => { toast(`${p.name} saved`); qc.invalidateQueries({ queryKey: ["admin", "plans"] }); qc.invalidateQueries({ queryKey: ["plans"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const num = (k: keyof PlanLimits, label: string) => (
    <Field label={label} hint="-1 = unlimited"><Input type="number" value={p.limits[k] as number} onChange={(e) => setLimit(k, Number(e.target.value))} /></Field>
  );
  return (
    <Card title={<span className="font-semibold">{plan.name} <code className="text-xs text-slate-400">{plan.id}</code></span>} actions={<Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Name"><Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
        <Field label="Price (USD cents / month)"><Input type="number" min={0} value={p.priceUsdCents} onChange={(e) => setP({ ...p, priceUsdCents: Number(e.target.value) })} /></Field>
        <Field label="Price (KES / 30 days)"><Input type="number" min={0} value={p.priceKes} onChange={(e) => setP({ ...p, priceKes: Number(e.target.value) })} /></Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={p.isActive} onChange={(e) => setP({ ...p, isActive: e.target.checked })} /> Available for purchase</label>
        <div className="sm:col-span-2 lg:col-span-4"><Field label="Description"><Input value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></Field></div>
        {num("maxDynamicQr", "Dynamic codes")}{num("maxStaticQr", "Static codes")}{num("monthlyScans", "Scans / month")}{num("teamMembers", "Team members")}
        <Field label="Bulk rows per job" hint="0 = disabled"><Input type="number" min={0} value={p.limits.bulkMaxRows} onChange={(e) => setLimit("bulkMaxRows", Number(e.target.value))} /></Field>
        <Field label="Analytics retention (days)"><Input type="number" min={1} value={p.limits.analyticsRetentionDays} onChange={(e) => setLimit("analyticsRetentionDays", Number(e.target.value))} /></Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={p.limits.apiAccess} onChange={(e) => setLimit("apiAccess", e.target.checked)} /> API access</label>
        <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={p.limits.customLogo} onChange={(e) => setLimit("customLogo", e.target.checked)} /> Logos</label>
      </div>
    </Card>
  );
}

function Plans() {
  const q = useQuery({ queryKey: ["admin", "plans"], queryFn: () => api.admin.plans() });
  if (q.isLoading) return <Loading />;
  return <div className="space-y-6">{q.data?.items.map((p) => <PlanEditor key={p.id + p.priceKes + p.priceUsdCents} plan={p} />)}</div>;
}

function Payments() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ["admin", "payments", status, page], queryFn: () => api.admin.payments({ status: status || undefined, page }), placeholderData: keepPreviousData });
  return (
    <Card>
      <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="mb-4 max-w-xs" aria-label="Status"><option value="">All statuses</option><option value="succeeded">Succeeded</option><option value="pending">Pending</option><option value="failed">Failed</option></Select>
      {q.isLoading ? <Loading /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">Date</th><th>Workspace</th><th>Plan</th><th>Method</th><th>Amount</th><th>Status</th><th>Reference</th></tr></thead>
            <tbody>
              {q.data?.items.map((p) => (
                <tr key={p.id} className="border-b border-slate-100">
                  <td className="py-2">{fmtDateTime(p.createdAt)}</td><td>{p.orgName}</td><td>{p.planId}</td><td>{p.provider}</td><td>{fmtMoney(p.amount, p.currency)}</td>
                  <td><Badge tone={p.status === "succeeded" ? "green" : p.status === "failed" ? "red" : "amber"}>{p.status}</Badge>{p.failureReason && <div className="text-xs text-red-600">{p.failureReason}</div>}</td>
                  <td className="font-mono text-xs">{p.providerRef}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.data && <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />}
    </Card>
  );
}

function Codes() {
  const sp = useSearchPage();
  const qc = useQueryClient();
  const toast = useToast();
  const dialog = useDialog();
  const q = useQuery({ queryKey: ["admin", "qr", sp.search, sp.page], queryFn: () => api.admin.qr({ search: sp.search, page: sp.page }), placeholderData: keepPreviousData });
  const block = useMutation({
    mutationFn: (v: { id: string; blocked: boolean; reason?: string }) => api.admin.blockQr(v.id, v.blocked, v.reason),
    onSuccess: () => { toast("Updated"); qc.invalidateQueries({ queryKey: ["admin", "qr"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  return (
    <Card>
      <Input placeholder="Search name, destination or short code…" value={sp.search} onChange={(e) => sp.setSearch(e.target.value)} className="mb-4 max-w-md" />
      {q.isLoading ? <Loading /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">Code</th><th>Workspace</th><th>Destination</th><th>Scans</th><th>Status</th><th /></tr></thead>
            <tbody>
              {q.data?.items.map((c) => (
                <tr key={c.id} className="border-b border-slate-100">
                  <td className="py-2"><div className="font-medium">{c.name}</div><div className="text-xs text-slate-500">{c.kind} · {c.shortCode ?? "static"}</div></td>
                  <td>{c.orgName}</td><td className="max-w-xs truncate">{c.payload?.url ?? c.type}</td><td>{fmtNum(c.scanCount)}</td>
                  <td>{c.blocked ? <Badge tone="red">blocked</Badge> : <Badge tone={c.status === "active" ? "green" : "amber"}>{c.status}</Badge>}</td>
                  <td className="text-right">{c.blocked
                    ? <Button variant="ghost" onClick={() => block.mutate({ id: c.id, blocked: false })}>Unblock</Button>
                    : <Button variant="ghost" onClick={async () => { const reason = await dialog.prompt({ title: "Block QR code", label: "Reason (shown to the owner)", initial: "Violates the acceptable use policy", confirmLabel: "Block", maxLength: 500 }); if (reason !== null) block.mutate({ id: c.id, blocked: true, reason }); }}>Block</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.data && <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={sp.setPage} />}
    </Card>
  );
}

function Domains() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin", "domains"], queryFn: () => api.admin.blockedDomains() });
  const [domain, setDomain] = useState("");
  const [reason, setReason] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "domains"] });
  return (
    <Card title="Blocked destination domains">
      <p className="mb-4 text-sm text-slate-600">New codes can't point at these domains or their subdomains, and existing URL codes pointing there are blocked immediately.</p>
      <form className="mb-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={async (e) => { e.preventDefault(); try { await api.admin.blockDomain(domain, reason || undefined); setDomain(""); setReason(""); refresh(); toast("Domain blocked"); } catch (err) { toast(errorMessage(err), "error"); } }}>
        <Input placeholder="phishing-site.com" value={domain} onChange={(e) => setDomain(e.target.value)} required />
        <Input placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        <Button type="submit">Block</Button>
      </form>
      {q.isLoading ? <Loading /> : (
        <ul className="divide-y divide-slate-100 text-sm">
          {q.data?.items.map((d) => <li key={d.domain} className="flex items-center justify-between py-2"><span><b>{d.domain}</b> <span className="text-slate-500">{d.reason}</span></span><Button variant="ghost" onClick={async () => { await api.admin.unblockDomain(d.domain); refresh(); }}>Unblock</Button></li>)}
          {!q.data?.items.length && <li className="py-3 text-slate-500">No blocked domains.</li>}
        </ul>
      )}
    </Card>
  );
}

function Audit() {
  const [action, setAction] = useState("");
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ["admin", "audit", action, page], queryFn: () => api.admin.auditLogs({ action: action || undefined, page }), placeholderData: keepPreviousData });
  return (
    <Card>
      <Input placeholder="Filter by action prefix, e.g. admin. or billing." value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} className="mb-4 max-w-sm" />
      {q.isLoading ? <Loading /> : (
        <ul className="divide-y divide-slate-100 text-sm">
          {q.data?.items.map((l) => (
            <li key={l.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span><code className="text-xs">{l.action}</code> {l.actorEmail && <span className="text-slate-500">by {l.actorEmail}</span>} {l.orgName && <span className="text-slate-500">in {l.orgName}</span>}</span>
              <span className="text-slate-400">{fmtDateTime(l.createdAt)}{l.ip ? ` · ${l.ip}` : ""}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex gap-2"><Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button><Button variant="secondary" disabled={(q.data?.items.length ?? 0) < 25} onClick={() => setPage(page + 1)}>Older</Button></div>
    </Card>
  );
}

function Jobs() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin", "jobs"], queryFn: () => api.admin.jobs(), refetchInterval: 5000 });
  return (
    <Card title="Background jobs (pending, running and failed)">
      {q.isLoading ? <Loading /> : !q.data?.items.length ? <p className="text-sm text-slate-500">The queue is empty.</p> : (
        <ul className="divide-y divide-slate-100 text-sm">
          {q.data.items.map((j) => (
            <li key={j.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>#{j.id} <code>{j.type}</code> <Badge tone={j.status === "failed" ? "red" : "amber"}>{j.status}</Badge> attempts {j.attempts}{j.lastError && <div className="text-xs text-red-600">{j.lastError}</div>}</span>
              {j.status === "failed" && <Button variant="ghost" onClick={async () => { try { await api.admin.retryJob(j.id); qc.invalidateQueries({ queryKey: ["admin", "jobs"] }); toast("Retrying"); } catch (e) { toast(errorMessage(e), "error"); } }}>Retry</Button>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
