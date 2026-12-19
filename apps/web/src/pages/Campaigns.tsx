import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Campaign } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Confirm, Empty, ErrorBox, Field, Input, Loading, Modal, PageHeader, Select, Stat, Textarea, useToast } from "../components/ui";
import { Breakdown, ScanTrend } from "../components/Charts";
import { useOrg, useOrgRefs } from "../components/OrgRefs";
import { UpgradePrompt } from "../components/Plans";
import { browserTz, errorMessage, fmtDate, fmtNum, saveBlob } from "../lib/util";

const TONE = { draft: "slate", active: "green", paused: "amber", completed: "blue", archived: "slate" } as const;
const COLORS = ["#2563eb", "#0d9488", "#db2777", "#ea580c", "#7c3aed", "#65a30d"];
const toLocal = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "");
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : null);

function windowText(c: Campaign) {
  if (!c.startsAt && !c.endsAt) return "No end date";
  return `${c.startsAt ? fmtDate(c.startsAt) : "Now"} – ${c.endsAt ? fmtDate(c.endsAt) : "open"}`;
}

export function CampaignList() {
  const s = useSession();
  const org = useOrg();
  const [days, setDays] = useState(30);
  const [status, setStatus] = useState("");
  const [edit, setEdit] = useState<Campaign | "new" | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [compare, setCompare] = useState(false);
  const enabled = org.data?.plan.limits.campaigns;
  const list = useQuery({ queryKey: ["campaigns", s.org?.id, status, days], queryFn: () => api.campaigns({ status: status || undefined, days }), enabled: !!enabled });
  if (org.isLoading) return <Loading />;
  if (!enabled) return (
    <>
      <PageHeader title="Campaigns" />
      <UpgradePrompt title="Campaigns are part of the Business plan">Group codes by campaign, set start and end dates, track goals and compare results side by side.</UpgradePrompt>
    </>
  );
  const canEdit = s.can("qr:write");
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 6 ? p : [...p, id]));
  return (
    <>
      <PageHeader title="Campaigns" subtitle="Group QR codes by promotion, measure each one and compare results."
        actions={<>
          {picked.length >= 2 && <Button variant="secondary" onClick={() => setCompare(true)}>Compare {picked.length}</Button>}
          {canEdit && <Button onClick={() => setEdit("new")}>+ New campaign</Button>}
        </>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All (not archived)</option>{Object.keys(TONE).map((k) => <option key={k} value={k}>{k}</option>)}</Select>
        <Select className="w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">{[7, 30, 90, 365].map((d) => <option key={d} value={d}>Scans: last {d} days</option>)}</Select>
      </div>
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data!.items.length ? (
        <Empty title="No campaigns yet" action={canEdit ? <Button onClick={() => setEdit("new")}>Create a campaign</Button> : undefined}>Create one, then file codes under it when you create or edit them, or in bulk from the codes list.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="p-3"><span className="sr-only">Compare</span></th><th>Campaign</th><th>Status</th><th>Dates</th><th className="text-right">Codes</th><th className="text-right">Scans</th><th className="text-right">Unique</th><th>Goal</th><th /></tr></thead>
            <tbody>{list.data!.items.map((c) => (
              <tr key={c.id} className="border-b border-slate-100">
                <td className="p-3"><input type="checkbox" aria-label={`Compare ${c.name}`} checked={picked.includes(c.id)} onChange={() => toggle(c.id)} /></td>
                <td><Link to={`/campaigns/${c.id}`} className="font-medium text-blue-700 hover:underline">{c.name}</Link></td>
                <td><Badge tone={TONE[c.status]}>{c.status}</Badge></td>
                <td className="text-slate-600">{windowText(c)}</td>
                <td className="text-right tabular-nums">{fmtNum(c.qrCount ?? 0)}</td>
                <td className="text-right tabular-nums">{fmtNum(c.scans ?? 0)}</td>
                <td className="text-right tabular-nums">{fmtNum(c.uniqueScans ?? 0)}</td>
                <td className="min-w-28">{c.goalScans ? <div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-green-500" style={{ width: `${Math.min(100, ((c.scans ?? 0) / c.goalScans) * 100)}%` }} /></div> : <span className="text-slate-400">—</span>}</td>
                <td className="pr-3 text-right">{canEdit && <Button variant="ghost" onClick={() => setEdit(c)}>Edit</Button>}</td>
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
      {edit && <CampaignModal campaign={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {compare && <CompareModal ids={picked} days={days} onClose={() => setCompare(false)} />}
    </>
  );
}

function CampaignModal({ campaign, onClose }: { campaign: Campaign | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const refs = useOrgRefs();
  const s = useSession();
  const [f, setF] = useState({
    name: campaign?.name ?? "", description: campaign?.description ?? "", status: campaign?.status ?? "active",
    startsAt: toLocal(campaign?.startsAt ?? null), endsAt: toLocal(campaign?.endsAt ?? null), stopScansAfterEnd: campaign?.stopScansAfterEnd ?? false,
    branchId: campaign?.branchId ?? (s.scope?.branchIds?.[0] ?? ""), clientId: campaign?.clientId ?? (s.scope?.clientIds?.[0] ?? ""),
    budgetKes: campaign?.budgetKes?.toString() ?? "", goalScans: campaign?.goalScans?.toString() ?? "",
  });
  const [del, setDel] = useState(false);
  const body = () => ({
    name: f.name.trim(), description: f.description, status: f.status as Campaign["status"], startsAt: fromLocal(f.startsAt), endsAt: fromLocal(f.endsAt), stopScansAfterEnd: f.stopScansAfterEnd,
    branchId: f.branchId || null, clientId: f.clientId || null, budgetKes: f.budgetKes ? Number(f.budgetKes) : null, goalScans: f.goalScans ? Number(f.goalScans) : null,
  });
  const done = (msg: string) => { toast(msg); qc.invalidateQueries({ queryKey: ["campaigns"] }); onClose(); };
  const save = useMutation({ mutationFn: () => (campaign ? api.updateCampaign(campaign.id, body()) : api.createCampaign(body())), onSuccess: () => done(campaign ? "Campaign saved" : "Campaign created"), onError: (e) => toast(errorMessage(e), "error") });
  const remove = useMutation({ mutationFn: () => api.deleteCampaign(campaign!.id), onSuccess: () => done("Campaign deleted"), onError: (e) => toast(errorMessage(e), "error") });
  const set = (k: keyof typeof f, v: string | boolean) => setF((c) => ({ ...c, [k]: v }));
  return (
    <Modal open onClose={onClose} title={campaign ? "Edit campaign" : "New campaign"} wide footer={<>
      {campaign && <Button variant="ghost" className="mr-auto text-red-600" onClick={() => setDel(true)}>Delete</Button>}
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button loading={save.isPending} disabled={!f.name.trim()} onClick={() => save.mutate()}>{campaign ? "Save" : "Create"}</Button>
    </>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Name"><Input autoFocus maxLength={120} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. December in-store promo" /></Field></div>
        <div className="sm:col-span-2"><Field label="Description"><Textarea rows={2} maxLength={2000} value={f.description} onChange={(e) => set("description", e.target.value)} /></Field></div>
        <Field label="Starts"><Input type="datetime-local" value={f.startsAt} onChange={(e) => set("startsAt", e.target.value)} /></Field>
        <Field label="Ends"><Input type="datetime-local" value={f.endsAt} onChange={(e) => set("endsAt", e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.stopScansAfterEnd} onChange={(e) => set("stopScansAfterEnd", e.target.checked)} /> Show an "offer ended" page for this campaign's codes outside its dates</label>
        <Field label="Status"><Select value={f.status} onChange={(e) => set("status", e.target.value)}>{Object.keys(TONE).map((k) => <option key={k} value={k}>{k}</option>)}</Select></Field>
        <Field label="Scan goal"><Input type="number" min={0} value={f.goalScans} onChange={(e) => set("goalScans", e.target.value)} placeholder="Optional" /></Field>
        <Field label="Budget (KSh)" hint="Used to show the cost per scan"><Input type="number" min={0} value={f.budgetKes} onChange={(e) => set("budgetKes", e.target.value)} placeholder="Optional" /></Field>
        {refs.branches.length > 0 && <Field label="Branch"><Select value={f.branchId} onChange={(e) => set("branchId", e.target.value)}>{!s.scope?.branchIds && <option value="">Whole organisation</option>}{refs.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>}
        {refs.clients.length > 0 && <Field label="Client"><Select value={f.clientId} onChange={(e) => set("clientId", e.target.value)}>{!s.scope?.clientIds && <option value="">None</option>}{refs.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>}
      </div>
      <Confirm open={del} onClose={() => setDel(false)} danger title="Delete this campaign?" confirmLabel="Delete" loading={remove.isPending} onConfirm={() => remove.mutate()} message="Its codes stay and keep working; they're just no longer grouped under it." />
    </Modal>
  );
}

function CompareModal({ ids, days, onClose }: { ids: string[]; days: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ["campaign-compare", ids, days], queryFn: () => api.compareCampaigns(ids, { days }) });
  const items = q.data?.items ?? [];
  const dates = items[0]?.series.map((d) => d.date) ?? [];
  const rows = dates.map((date, i) => Object.fromEntries([["date", new Date(date + "T00:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })], ...items.map((c) => [c.id, c.series[i]?.scans ?? 0])]));
  return (
    <Modal open onClose={onClose} title={`Compare campaigns · last ${days} days`} wide>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
        <div className="space-y-4">
          <div style={{ height: 260 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ left: -16, right: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={24} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} /><Tooltip /><Legend />
                {items.map((c, i) => <Line key={c.id} dataKey={c.id} name={c.name} stroke={COLORS[i % COLORS.length]} dot={false} strokeWidth={2} />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <table className="w-full text-sm">
            <thead className="border-b text-left text-xs uppercase text-slate-500"><tr><th className="py-2">Campaign</th><th className="text-right">Codes</th><th className="text-right">Scans</th><th className="text-right">Unique</th><th className="text-right">Scans per code</th></tr></thead>
            <tbody>{items.map((c, i) => (
              <tr key={c.id} className="border-b border-slate-100"><td className="py-2"><span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />{c.name}</td>
                <td className="text-right">{fmtNum(c.qrCount ?? 0)}</td><td className="text-right">{fmtNum(c.scans ?? 0)}</td><td className="text-right">{fmtNum(c.uniqueScans ?? 0)}</td><td className="text-right">{c.scansPerCode.toFixed(1)}</td></tr>))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

export function CampaignDetail() {
  const { id } = useParams();
  const s = useSession();
  const toast = useToast();
  const org = useOrg();
  const [days, setDays] = useState(30);
  const r = useQuery({ queryKey: ["campaign-report", id, days], queryFn: () => api.campaignReport(id!, { days }) });
  const reports = org.data?.plan.limits.reports;
  const dl = async (format: "pdf" | "csv") => { try { saveBlob(await api.report(format, { days, campaignId: id, tz: browserTz() }), `campaign-report.${format}`); } catch (e) { toast(errorMessage(e), "error"); } };
  if (r.isLoading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const { campaign: c, totals, series, topCodes, byDevice, byCountry } = r.data!;
  return (
    <>
      <PageHeader title={c.name} subtitle={<><Link to="/campaigns" className="text-blue-600 hover:underline">← Campaigns</Link> · <Badge tone={TONE[c.status]}>{c.status}</Badge> · {windowText(c)}</>}
        actions={<>
          <Select className="w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">{[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</Select>
          {reports ? <><Button variant="secondary" onClick={() => dl("pdf")}>PDF report</Button><Button variant="secondary" onClick={() => dl("csv")}>CSV</Button></> : null}
          {s.can("qr:write") && <Link to={`/codes/new?campaignId=${c.id}`}><Button>+ Add a code</Button></Link>}
        </>} />
      {c.description && <p className="mb-4 text-sm text-slate-600">{c.description}</p>}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Codes" value={fmtNum(totals.qrCount)} />
        <Stat label="Scans" value={fmtNum(totals.scans)} />
        <Stat label="Unique visitors" value={fmtNum(totals.unique_scans)} />
        <Stat label="Goal progress" value={totals.goalProgress == null ? "—" : `${Math.round(totals.goalProgress * 100)}%`} sub={c.goalScans ? `of ${fmtNum(c.goalScans)} scans` : "No goal set"} />
        <Stat label="Cost per scan" value={totals.costPerScanKes == null ? "—" : `KSh ${totals.costPerScanKes.toFixed(2)}`} sub={c.budgetKes ? `Budget KSh ${fmtNum(c.budgetKes)}` : "No budget set"} />
      </div>
      <Card title="Scans over time" className="mt-6"><ScanTrend data={series} /></Card>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        <Card title="Top codes">
          {!topCodes.length ? <p className="text-sm text-slate-500">No codes in this campaign yet. <Link className="text-blue-600" to={`/codes?campaignId=${c.id}`}>Manage codes</Link></p> : (
            <ul className="space-y-2 text-sm">{topCodes.map((t) => <li key={t.id} className="flex justify-between"><Link className="truncate text-blue-700 hover:underline" to={`/codes/${t.id}`}>{t.name}</Link><span className="tabular-nums">{fmtNum(t.scans)}</span></li>)}</ul>
          )}
        </Card>
        <Breakdown title="Devices" rows={byDevice} />
        <Breakdown title="Countries" rows={byCountry} />
      </div>
      <div className="mt-4 text-sm"><Link className="text-blue-600 hover:underline" to={`/codes?campaignId=${c.id}`}>See all codes in this campaign →</Link></div>
    </>
  );
}
