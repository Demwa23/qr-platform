import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ScanSummary } from "@qr/shared";
import { Card, Empty } from "./ui";
import { fmtNum } from "../lib/util";

const BLUE = "#2563eb";
const TEAL = "#0d9488";

export function ScanTrend({ data, height = 260 }: { data: ScanSummary["series"]; height?: number }) {
  const rows = data.map((d) => ({ ...d, label: new Date(d.date + "T00:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" }) }));
  return (
    <div style={{ height }} role="img" aria-label="Scans over time">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
          <defs>
            <linearGradient id="g1" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={BLUE} stopOpacity={0.25} /><stop offset="100%" stopColor={BLUE} stopOpacity={0} /></linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} />
          <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 }} />
          <Area type="monotone" dataKey="scans" name="Scans" stroke={BLUE} strokeWidth={2} fill="url(#g1)" />
          <Area type="monotone" dataKey="unique" name="Unique" stroke={TEAL} strokeWidth={2} fill="transparent" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Breakdown({ title, rows }: { title: string; rows: { key: string; count: number }[] }) {
  const total = rows.reduce((s, r) => s + r.count, 0);
  return (
    <Card title={title}>
      {rows.length === 0 ? <p className="text-sm text-slate-500">No data yet</p> : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.key} className="text-sm">
              <div className="flex justify-between"><span className="truncate">{r.key}</span><span className="tabular-nums text-slate-600">{fmtNum(r.count)}</span></div>
              <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-blue-500" style={{ width: `${(r.count / Math.max(total, 1)) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function BarList({ rows, height = 220 }: { rows: { name: string; value: number }[]; height?: number }) {
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 16 }}>
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
          <Tooltip />
          <Bar dataKey="value" fill={BLUE} radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function AnalyticsPanels({ s }: { s: ScanSummary }) {
  if (s.total === 0) return <Empty title="No scans in this period">Scans of your dynamic codes will show up here as soon as someone scans them.</Empty>;
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <Breakdown title="Countries" rows={s.byCountry} />
      <Breakdown title="Cities" rows={s.byCity} />
      <Breakdown title="Devices" rows={s.byDevice} />
      <Breakdown title="Operating systems" rows={s.byOs} />
      <Breakdown title="Browsers" rows={s.byBrowser} />
    </div>
  );
}
