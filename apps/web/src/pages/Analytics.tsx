import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ScanSummary } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Button, Card, ErrorBox, Loading, PageHeader, Select, Stat, useToast } from "../components/ui";
import { BarList, Breakdown, ScanTrend } from "../components/Charts";
import { useOrg, useOrgRefs } from "../components/OrgRefs";
import { UpgradePrompt } from "../components/Plans";
import { browserTz, errorMessage, fmtNum, saveBlob } from "../lib/util";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function Columns({ rows, x, height = 200 }: { rows: { label: string; scans: number }[]; x: string; height?: number }) {
  return (
    <div style={{ height }} role="img" aria-label={`Scans by ${x}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ left: -20, right: 4 }}>
          <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={0} tickLine={false} axisLine={false} />
          <YAxis allowDecimals={false} tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
          <Tooltip />
          <Bar dataKey="scans" name="Scans" fill="#2563eb" radius={[3, 3, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function AdvancedPanels({ s }: { s: ScanSummary }) {
  if (s.locked) return (
    <UpgradePrompt title="See where, when and on what your codes are scanned">Business and Enterprise plans add country, region and city, device, operating system and browser, referrers, scans by hour and weekday, bot filtering reports and downloadable PDF reports.</UpgradePrompt>
  );
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Scans by hour of day"><Columns x="hour" rows={(s.byHour ?? []).map((h) => ({ label: String(h.hour).padStart(2, "0"), scans: h.scans }))} /></Card>
        <Card title="Scans by day of week"><Columns x="weekday" rows={(s.byWeekday ?? []).map((d) => ({ label: WEEKDAYS[d.day], scans: d.scans }))} /></Card>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Breakdown title="Countries" rows={s.byCountry} />
        <Breakdown title="Regions" rows={s.byRegion ?? []} />
        <Breakdown title="Cities" rows={s.byCity} />
        <Breakdown title="Devices" rows={s.byDevice} />
        <Breakdown title="Operating systems" rows={s.byOs} />
        <Breakdown title="Browsers" rows={s.byBrowser} />
        <Breakdown title="Referrers" rows={s.byReferrer ?? []} />
      </div>
      {!!s.botHits && <p className="text-xs text-slate-500">{fmtNum(s.botHits)} automated visits (link previews, crawlers) were filtered out of these numbers.</p>}
    </div>
  );
}

export default function Analytics() {
  const s = useSession();
  const toast = useToast();
  const org = useOrg();
  const refs = useOrgRefs();
  const [params, setParams] = useSearchParams();
  const [days, setDays] = useState(30);
  const filter = { campaignId: params.get("campaignId") || undefined, branchId: params.get("branchId") || undefined, clientId: params.get("clientId") || undefined, productId: params.get("productId") || undefined };
  const setF = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };
  const q = useQuery({ queryKey: ["overview", s.org?.id, days, filter], queryFn: () => api.overview({ days, tz: browserTz(), ...filter }) });
  const l = org.data?.plan.limits;
  const perfBy = refs.branches.length ? "branch" : refs.campaigns.length ? "campaign" : refs.clients.length ? "client" : "product";
  const [by, setBy] = useState<"branch" | "campaign" | "product" | "client" | null>(null);
  const perfKey = by ?? perfBy;
  const perf = useQuery({ queryKey: ["performance", s.org?.id, perfKey, days], queryFn: () => api.performance(perfKey, { days }), enabled: !!l?.advancedAnalytics });
  const dl = async (fn: () => Promise<Blob>, name: string) => { try { saveBlob(await fn(), name); } catch (e) { toast(errorMessage(e), "error"); } };
  const retention = q.data?.retentionDays;

  return (
    <>
      <PageHeader title="Analytics" subtitle="Scans across every dynamic code in this workspace. Times are in your local time zone."
        actions={<>
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-auto" aria-label="Period">{[7, 30, 90, 180, 365].map((d) => <option key={d} value={d} disabled={retention != null && retention >= 0 && d > retention}>Last {d} days</option>)}</Select>
          <Button variant="secondary" onClick={() => dl(() => api.scansCsv(undefined, { days }), "scans.csv")}>Raw scans CSV</Button>
          {l?.reports && <Button variant="secondary" onClick={() => dl(() => api.report("pdf", { days, tz: browserTz(), ...filter }), "qr-nexus-report.pdf")}>PDF report</Button>}
          {l?.reports && <Button variant="secondary" onClick={() => dl(() => api.report("csv", { days, tz: browserTz(), ...filter }), "qr-nexus-report.csv")}>CSV report</Button>}
        </>} />
      {(refs.campaigns.length > 0 || refs.branches.length > 0 || refs.clients.length > 0) && (
        <div className="mb-4 flex flex-wrap gap-2">
          {refs.campaigns.length > 0 && <Select className="w-auto" aria-label="Campaign" value={filter.campaignId ?? ""} onChange={(e) => setF("campaignId", e.target.value)}><option value="">All campaigns</option>{refs.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
          {refs.branches.length > 0 && <Select className="w-auto" aria-label="Branch" value={filter.branchId ?? ""} onChange={(e) => setF("branchId", e.target.value)}>{!s.scope?.branchIds && <option value="">All branches</option>}{s.scope?.branchIds && <option value="">My branches</option>}{refs.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}
          {refs.clients.length > 0 && <Select className="w-auto" aria-label="Client" value={filter.clientId ?? ""} onChange={(e) => setF("clientId", e.target.value)}><option value="">All clients</option>{refs.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
        </div>
      )}
      {retention != null && retention >= 0 && <p className="mb-4 text-xs text-slate-500">Your plan keeps {fmtNum(retention)} days of scan history. <Link to="/billing" className="text-blue-600">Upgrade for longer history</Link>.</p>}
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Scans" value={fmtNum(q.data!.total)} />
            <Stat label="Unique visitors" value={fmtNum(q.data!.unique)} />
            <Stat label="Avg per day" value={fmtNum(Math.round(q.data!.total / Math.max(q.data!.series.length, 1)))} />
            <Stat label="Active codes" value={fmtNum(q.data!.codes.active)} sub={`${fmtNum(q.data!.codes.dynamic)} dynamic · ${fmtNum(q.data!.codes.static)} static`} />
          </div>
          <Card title="Scans over time"><ScanTrend data={q.data!.series} height={300} /></Card>
          <div className="grid gap-4 lg:grid-cols-2">
            {!!q.data!.topCodes?.length && (
              <Card title="Top codes">
                <BarList rows={q.data!.topCodes.map((t) => ({ name: t.name, value: t.scans }))} />
                <div className="mt-2 flex flex-wrap gap-3 text-xs">{q.data!.topCodes.map((t) => <Link key={t.id} to={`/codes/${t.id}`} className="text-blue-600">{t.name} →</Link>)}</div>
              </Card>
            )}
            {q.data!.locked ? <Breakdown title="Devices" rows={q.data!.byDevice} /> : l?.advancedAnalytics && (
              <Card title="Performance" actions={<Select className="w-auto" value={perfKey} onChange={(e) => setBy(e.target.value as typeof perfKey)} aria-label="Group by"><option value="branch">By branch</option><option value="campaign">By campaign</option><option value="product">By product</option><option value="client">By client</option></Select>}>
                {perf.isLoading ? <Loading /> : perf.error ? <ErrorBox error={perf.error} /> : !perf.data?.items.length ? <p className="text-sm text-slate-500">Nothing to compare yet.</p> : (
                  <table className="w-full text-sm"><thead className="border-b text-left text-xs uppercase text-slate-500"><tr><th className="py-1">Name</th><th className="text-right">Codes</th><th className="text-right">Scans</th><th className="text-right">Unique</th></tr></thead>
                    <tbody>{perf.data.items.map((r) => <tr key={r.id} className="border-b border-slate-100"><td className="py-1.5">{r.name}</td><td className="text-right">{fmtNum(r.codes)}</td><td className="text-right">{fmtNum(r.scans)}</td><td className="text-right">{fmtNum(r.unique)}</td></tr>)}</tbody></table>
                )}
              </Card>
            )}
          </div>
          <AdvancedPanels s={q.data!} />
          <p className="text-xs text-slate-500">Privacy: QR Nexus stores an approximate location from the network, the device type and browser, and a one-way hash used to count unique visitors. We don't store full IP addresses, in line with the Kenya Data Protection Act, 2019.</p>
        </div>
      )}
    </>
  );
}
