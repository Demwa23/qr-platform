import { useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Plan, PlanLimits } from "@qr/shared";
import { api, useSession } from "../../lib/session";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Modal, PageHeader, Pagination, Select, Stat, useDialog, useToast } from "../../components/ui";
import { BarList } from "../../components/Charts";
import { errorMessage, fmtDate, fmtDateTime, fmtMoney, fmtNum } from "../../lib/util";
import { Abuse, Health, Leads, Promotions, RefundModal, Refunds, Revenue, SettingsAdmin, Subscriptions, SupportDesk } from "./AdminCommercial";

const tabs = [["", "Overview"], ["revenue", "Revenue & growth"], ["users", "Users"], ["orgs", "Workspaces"], ["subscriptions", "Subscriptions"], ["plans", "Plans & limits"], ["payments", "Transactions"], ["refunds", "Refunds"], ["promotions", "Promotions"], ["codes", "QR codes"], ["abuse", "Abuse reports"], ["domains", "Blocked domains"], ["support", "Support"], ["leads", "Sales leads"], ["settings", "Settings"], ["health", "Health"], ["audit", "Audit log"], ["jobs", "Jobs"]] as const;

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
        <Route path="revenue" element={<Revenue />} />
        <Route path="subscriptions" element={<Subscriptions />} />
        <Route path="refunds" element={<Refunds />} />
        <Route path="promotions" element={<Promotions />} />
        <Route path="abuse" element={<Abuse />} />
        <Route path="support" element={<SupportDesk />} />
        <Route path="leads" element={<Leads />} />
        <Route path="settings" element={<SettingsAdmin />} />
        <Route path="health" element={<Health />} />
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
  const [planId, setPlanId] = useState("starter");
  const [days, setDays] = useState(30);
  const [note, setNote] = useState("");
  const [interval, setInterval_] = useState<"month" | "year">("month");
  const [amountKes, setAmountKes] = useState(0);
  const dialog = useDialog();
  const suspend = useMutation({
    mutationFn: (v: { suspended: boolean; reason?: string }) => api.admin.suspendOrg(id!, v.suspended, v.reason),
    onSuccess: (_r, v) => { toast(v.suspended ? "Workspace suspended" : "Suspension lifted"); qc.invalidateQueries({ queryKey: ["admin"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const grant = useMutation({
    mutationFn: () => api.admin.setSubscription(id!, planId, days, note || undefined, { interval, amountKes }),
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
            <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
              <Field label="Plan"><Select value={planId} onChange={(e) => setPlanId(e.target.value)}>{plans.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
              <Field label="Billing"><Select value={interval} onChange={(e) => { const v = e.target.value as "month" | "year"; setInterval_(v); setDays(v === "year" ? 365 : 30); }}><option value="month">Monthly</option><option value="year">Annual</option></Select></Field>
              <Field label="Days"><Input type="number" min={1} max={3650} value={days} onChange={(e) => setDays(Number(e.target.value))} /></Field>
              <Field label="Amount received (KES)" hint="0 for a free grant; >0 creates an invoice"><Input type="number" min={0} value={amountKes} onChange={(e) => setAmountKes(Number(e.target.value))} /></Field>
              <Field label="Note"><Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. bank transfer ref" /></Field>
              <Button loading={grant.isPending} onClick={() => grant.mutate()}>Apply</Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
            <div>{d.suspended ? <><Badge tone="red">suspended</Badge> <span className="text-slate-600">{d.suspendedReason}</span></> : <span className="text-slate-600">Workspace is active.</span>}</div>
            {d.suspended
              ? <Button variant="secondary" loading={suspend.isPending} onClick={() => suspend.mutate({ suspended: false })}>Lift suspension</Button>
              : <Button variant="danger" loading={suspend.isPending} onClick={async () => { const reason = await dialog.prompt({ title: "Suspend workspace", label: "Reason (sent to the owner)", initial: "Terms of service violation", confirmLabel: "Suspend", maxLength: 300 }); if (reason !== null) suspend.mutate({ suspended: true, reason }); }}>Suspend workspace</Button>}
          </div>
          {d.profile && (d.profile.legalName || d.profile.taxPin) && <p className="text-slate-600">{[d.profile.legalName, d.profile.email, d.profile.phone, d.profile.taxPin && `PIN ${d.profile.taxPin}`].filter(Boolean).join(" · ")}</p>}
          <div><h3 className="mb-1 font-semibold">Invoices</h3>
            {d.invoices?.length ? <ul>{d.invoices.map((i: any) => <li key={i.id}>{fmtDate(i.issuedAt)} · <span className="font-mono text-xs">{i.number}</span> · {fmtMoney(Number(i.total), i.currency)} · <Badge>{i.status}</Badge></li>)}</ul> : <p className="text-slate-500">None</p>}
          </div>
          <div><h3 className="mb-1 font-semibold">Recent payments</h3>
            {d.payments.length ? <ul>{d.payments.map((p: any) => <li key={p.id}>{fmtDateTime(p.createdAt)} · {p.provider} · {fmtMoney(p.amount, p.currency)} · <Badge tone={p.status === "succeeded" ? "green" : p.status === "failed" ? "red" : "amber"}>{p.status}</Badge></li>)}</ul> : <p className="text-slate-500">None</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}

const NUM_LIMITS: [keyof PlanLimits, string, string?][] = [
  ["maxDynamicQr", "Dynamic codes"], ["maxStaticQr", "Static codes"], ["monthlyScans", "Tracked scans / month"], ["teamMembers", "Team members"],
  ["maxProducts", "Product pages"], ["maxBranches", "Branches", "0 = off"], ["maxClients", "Agency clients", "0 = off"], ["bulkMaxRows", "Bulk rows per job", "0 = off"],
  ["analyticsRetentionDays", "Analytics history (days)"], ["apiRequestsPerMonth", "API requests / month"],
  ["pollQuestions", "Questions per poll"], ["pollResponsesPerMonth", "Poll responses / month"],
  ["maxPaymentAccounts", "M-Pesa accounts (Pay codes)", "0 = off"], ["paymentRequestsPerMonth", "Customer payments / month"],
  ["menuItems", "Dishes per menu"], ["menuOrdersPerMonth", "Menu orders / month"],
  ["queueTicketsPerMonth", "Queue tickets / month"],
  ["smsPerMonth", "SMS / month"],
  ["inventoryItems", "Stock items & assets"],
  ["barcodes", "Saved barcodes"],
  ["barcodeBulkRows", "Barcodes per import", "0 = off"],
  ["ticketsPerMonth", "Event tickets / month"],
  ["attendanceStaff", "Staff on attendance"],
  ["verifySerials", "Verification labels"],
  ["loyaltyMembers", "Loyalty members"],
  ["feedbackPerMonth", "Reviews & complaints / month"],
];
const BOOL_LIMITS: [keyof PlanLimits, string][] = [
  ["editableDestinations", "Edit dynamic destinations"], ["customLogo", "Logo in codes"], ["folders", "Folders"], ["campaigns", "Campaigns"], ["advancedAnalytics", "Advanced analytics"],
  ["reports", "PDF/CSV reports"], ["excelImport", "Excel import/export"], ["customBranding", "Custom landing-page branding"], ["removeBranding", "Remove QR Nexus branding"],
  ["whiteLabel", "White-label clients"], ["apiAccess", "API access"], ["prioritySupport", "Priority support"], ["pollExport", "Poll CSV export"], ["paymentsExport", "Payments CSV export"],
  ["solutionsExport", "Business tools CSV export"],
];

function PlanEditor({ plan }: { plan: Plan }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [p, setP] = useState(plan);
  const [open, setOpen] = useState(false);
  const setLimit = (k: keyof PlanLimits, v: unknown) => setP({ ...p, limits: { ...p.limits, [k]: v } });
  const save = useMutation({
    mutationFn: () => api.admin.updatePlan(p.id, {
      name: p.name, description: p.description, tagline: p.tagline, highlights: p.highlights.filter((h) => h.trim()), priceUsdCents: p.priceUsdCents, priceKes: p.priceKes,
      priceUsdCentsAnnual: p.priceUsdCentsAnnual, priceKesAnnual: p.priceKesAnnual, isActive: p.isActive, isPublic: p.isPublic, contactSales: p.contactSales, sortOrder: p.sortOrder, limits: p.limits,
    }),
    onSuccess: () => { toast(`${p.name} saved. New limits apply immediately to every workspace on this plan.`); qc.invalidateQueries({ queryKey: ["admin", "plans"] }); qc.invalidateQueries({ queryKey: ["plans"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const n = (k: keyof Plan, label: string, hint?: string) => <Field label={label} hint={hint}><Input type="number" min={0} value={p[k] as number} onChange={(e) => setP({ ...p, [k]: Number(e.target.value) })} /></Field>;
  return (
    <Card title={<span className="font-semibold">{plan.name} <code className="text-xs text-slate-400">{plan.id}</code> {!plan.isActive && <Badge>inactive</Badge>} {!plan.isPublic && <Badge>hidden</Badge>}</span>}
      actions={<><Button variant="ghost" onClick={() => setOpen((o) => !o)}>{open ? "Collapse" : "Edit"}</Button>{open && <Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}</>}>
      {!open ? <p className="text-sm text-slate-600">KES {fmtNum(plan.priceKes)}/month · KES {fmtNum(plan.priceKesAnnual)}/year · {plan.limits.maxDynamicQr < 0 ? "unlimited" : fmtNum(plan.limits.maxDynamicQr)} dynamic codes · {plan.limits.teamMembers < 0 ? "unlimited" : fmtNum(plan.limits.teamMembers)} members</p> : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Name"><Input value={p.name} maxLength={60} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
            <div className="lg:col-span-3"><Field label="Tagline"><Input value={p.tagline} maxLength={120} onChange={(e) => setP({ ...p, tagline: e.target.value })} /></Field></div>
            <div className="sm:col-span-2 lg:col-span-4"><Field label="Description"><Input value={p.description} maxLength={400} onChange={(e) => setP({ ...p, description: e.target.value })} /></Field></div>
            {n("priceKes", "KES / month")}{n("priceKesAnnual", "KES / year")}{n("priceUsdCents", "USD cents / month", "Card checkout")}{n("priceUsdCentsAnnual", "USD cents / year")}
            {n("sortOrder", "Display order")}
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={p.isActive} onChange={(e) => setP({ ...p, isActive: e.target.checked })} /> Available for purchase</label>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={p.isPublic} onChange={(e) => setP({ ...p, isPublic: e.target.checked })} /> Shown on pricing page</label>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={p.contactSales} onChange={(e) => setP({ ...p, contactSales: e.target.checked })} /> Show "Contact Sales"</label>
          </div>
          <Field label="Highlights on plan card" hint="One per line"><textarea className="w-full rounded-lg border border-slate-300 p-2 text-sm" rows={4} value={p.highlights.join("\n")} onChange={(e) => setP({ ...p, highlights: e.target.value.split("\n").slice(0, 12) })} /></Field>
          <div><h4 className="mb-2 text-sm font-semibold">Limits <span className="font-normal text-slate-500">(-1 = unlimited)</span></h4>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{NUM_LIMITS.map(([k, label, hint]) => <Field key={k} label={label} hint={hint}><Input type="number" min={-1} value={p.limits[k] as number} onChange={(e) => setLimit(k, Number(e.target.value))} /></Field>)}</div>
          </div>
          <div><h4 className="mb-2 text-sm font-semibold">Features</h4>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{BOOL_LIMITS.map(([k, label]) => <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!p.limits[k]} onChange={(e) => setLimit(k, e.target.checked)} /> {label}</label>)}</div>
            <div className="mt-3 flex gap-4 text-sm"><span className="font-medium">Download formats:</span>{(["png", "svg", "pdf"] as const).map((f) => <label key={f} className="flex items-center gap-1"><input type="checkbox" checked={p.limits.exportFormats.includes(f)} onChange={(e) => setLimit("exportFormats", e.target.checked ? [...p.limits.exportFormats, f] : p.limits.exportFormats.filter((x) => x !== f))} /> {f.toUpperCase()}</label>)}</div>
          </div>
        </div>
      )}
    </Card>
  );
}

function Plans() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin", "plans"], queryFn: () => api.admin.plans() });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ id: "", name: "", priceKes: 0 });
  const create = useMutation({
    mutationFn: () => api.admin.createPlan({ id: f.id, name: f.name, priceKes: f.priceKes, priceKesAnnual: f.priceKes * 10, isActive: false, isPublic: false }),
    onSuccess: () => { toast("Plan created (inactive and hidden). Set its limits, then make it available."); setOpen(false); qc.invalidateQueries({ queryKey: ["admin", "plans"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  if (q.isLoading) return <Loading />;
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between"><p className="text-sm text-slate-600">Limits are enforced by the API for every workspace on the plan. Changes apply immediately.</p><Button onClick={() => setOpen(true)}>+ New plan</Button></div>
      {q.data?.items.map((p) => <PlanEditor key={p.id + p.priceKes + p.priceKesAnnual + JSON.stringify(p.limits)} plan={p} />)}
      <Modal open={open} onClose={() => setOpen(false)} title="New plan" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={create.isPending} disabled={!/^[a-z][a-z0-9-]{1,39}$/.test(f.id) || !f.name.trim()} onClick={() => create.mutate()}>Create</Button></>}>
        <div className="space-y-3">
          <Field label="Plan id" hint="Lowercase letters, digits and dashes, e.g. business-plus. Can't be changed later."><Input value={f.id} onChange={(e) => setF({ ...f, id: e.target.value.toLowerCase() })} /></Field>
          <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="KES / month"><Input type="number" min={0} value={f.priceKes} onChange={(e) => setF({ ...f, priceKes: Number(e.target.value) })} /></Field>
        </div>
      </Modal>
    </div>
  );
}

function Payments() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ["admin", "payments", status, page], queryFn: () => api.admin.payments({ status: status || undefined, page }), placeholderData: keepPreviousData });
  const [refund, setRefund] = useState<any>(null);
  return (
    <Card>
      <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="mb-4 max-w-xs" aria-label="Status"><option value="">All statuses</option><option value="succeeded">Succeeded</option><option value="pending">Pending</option><option value="failed">Failed</option><option value="refunded">Refunded</option><option value="partially_refunded">Partially refunded</option><option value="canceled">Canceled</option></Select>
      {q.isLoading ? <Loading /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">Date</th><th>Workspace</th><th>Plan</th><th>Method</th><th>Amount</th><th>Status</th><th>Reference</th><th /></tr></thead>
            <tbody>
              {q.data?.items.map((p) => (
                <tr key={p.id} className="border-b border-slate-100">
                  <td className="py-2">{fmtDateTime(p.createdAt)}</td><td>{p.orgName}</td><td>{p.planId}</td><td>{p.provider}</td><td>{fmtMoney(p.amount, p.currency)}</td>
                  <td><Badge tone={p.status === "succeeded" ? "green" : p.status === "failed" ? "red" : "amber"}>{p.status}</Badge>{p.failureReason && <div className="text-xs text-red-600">{p.failureReason}</div>}</td>
                  <td className="font-mono text-xs">{p.providerRef}</td>
                  <td className="text-right">{["succeeded", "partially_refunded"].includes(p.status) && p.amount > 0 && <Button variant="ghost" onClick={() => setRefund(p)}>Refund</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.data && <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />}
      {refund && <RefundModal payment={refund} onClose={() => setRefund(null)} />}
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
