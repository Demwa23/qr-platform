import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { QR_TYPE_LABELS, summarizeContent } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Empty, ErrorBox, Loading, PageHeader, QrPreview, Stat } from "../components/ui";
import { ScanTrend } from "../components/Charts";
import { browserTz, fmtNum, limitText } from "../lib/util";

export default function Dashboard() {
  const s = useSession();
  const overview = useQuery({ queryKey: ["overview", s.org?.id, 30], queryFn: () => api.overview({ days: 30, tz: browserTz() }) });
  const org = useQuery({ queryKey: ["org", s.org?.id], queryFn: () => api.org() });
  const recent = useQuery({ queryKey: ["qr", s.org?.id, { recent: true }], queryFn: () => api.listQr({ pageSize: 6, sort: "created_desc" }) });

  if (overview.isLoading || org.isLoading) return <Loading />;
  if (overview.error) return <ErrorBox error={overview.error} onRetry={() => overview.refetch()} />;
  const o = overview.data!;
  const od = org.data!;
  const lim = od.plan.limits;

  return (
    <>
      <PageHeader title={`Welcome back${s.user?.name ? `, ${s.user.name.split(" ")[0]}` : ""}`} subtitle={`${od.name} · ${od.plan.name} plan`}
        actions={s.can("qr:write") && <Link to="/codes/new"><Button>+ Create QR code</Button></Link>} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Scans (30 days)" value={fmtNum(o.total)} sub={`${fmtNum(o.unique)} unique`} />
        <Stat label="Dynamic codes" value={fmtNum(o.codes.dynamic)} sub={`of ${limitText(lim.maxDynamicQr)} on your plan`} />
        <Stat label="Static codes" value={fmtNum(o.codes.static)} sub={`of ${limitText(lim.maxStaticQr)}`} />
        <Stat label="Scans this month" value={fmtNum(od.usage.scansThisMonth)} sub={`plan includes ${limitText(lim.monthlyScans)}`} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="Scans over the last 30 days" className="lg:col-span-2" actions={<Link className="text-sm text-blue-600" to="/analytics">Full analytics →</Link>}>
          <ScanTrend data={o.series} />
        </Card>
        <Card title="Top codes">
          {o.topCodes?.length ? (
            <ol className="space-y-2 text-sm">
              {o.topCodes.map((t, i) => (
                <li key={t.id} className="flex items-center justify-between gap-2">
                  <Link to={`/codes/${t.id}`} className="truncate text-blue-700 hover:underline">{i + 1}. {t.name}</Link>
                  <span className="tabular-nums text-slate-600">{fmtNum(t.scans)}</span>
                </li>
              ))}
            </ol>
          ) : <p className="text-sm text-slate-500">No scans yet.</p>}
        </Card>
      </div>
      <Card title="Recent codes" className="mt-6" actions={<Link className="text-sm text-blue-600" to="/codes">All codes →</Link>}>
        {recent.data?.items.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recent.data.items.map((q) => (
              <Link key={q.id} to={`/codes/${q.id}`} className="flex gap-3 rounded-lg border border-slate-200 p-3 hover:border-blue-300 hover:bg-blue-50/40">
                <QrPreview content={q.encodedContent} style={{ ...q.style, frame: { ...q.style.frame, style: "none" } }} size={72} />
                <div className="min-w-0">
                  <div className="truncate font-medium">{q.name}</div>
                  <div className="truncate text-xs text-slate-500">{summarizeContent(q.type, q.payload)}</div>
                  <div className="mt-1 flex gap-1"><Badge tone={q.kind === "dynamic" ? "violet" : "slate"}>{q.kind}</Badge><Badge>{QR_TYPE_LABELS[q.type]}</Badge></div>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <Empty title="No QR codes yet" action={s.can("qr:write") && <Link to="/codes/new"><Button>Create your first code</Button></Link>}>
            Dynamic codes let you change the destination after printing and track every scan.
          </Empty>
        )}
      </Card>
    </>
  );
}
