import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { OrgDetails } from "@qr/shared";
import { UpgradePrompt } from "../components/Plans";
import { usePageTitle } from "../lib/seo";
import { Link } from "react-router-dom";
import { QR_TYPE_LABELS, summarizeContent } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Empty, ErrorBox, Loading, PageHeader, QrPreview, Stat } from "../components/ui";
import { ScanTrend } from "../components/Charts";
import { browserTz, fmtNum, limitText } from "../lib/util";

export default function Dashboard() {
  const s = useSession();
  usePageTitle("Dashboard");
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
      <Onboarding org={od} codes={o.codes.dynamic + o.codes.static} scans={o.total} />
      <UsageWarning org={od} />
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

/** Getting-started checklist, worked out from real workspace data. Hidden once complete or dismissed. */
function Onboarding({ org, codes, scans }: { org: OrgDetails; codes: number; scans: number }) {
  const s = useSession();
  const qc = useQueryClient();
  const steps = [
    { done: codes > 0, label: "Create your first QR code", to: "/codes/new", cta: "Create" },
    { done: !!org.onboarding.downloaded || codes > 1, label: "Design and download it for printing", to: "/codes", cta: "Open codes" },
    { done: scans > 0, label: "Get your first scan (try it with your phone camera)", to: "/codes", cta: "View codes" },
    { done: !!org.profile.legalName || !!org.profile.phone, label: "Add your business details for invoices", to: "/settings", cta: "Settings" },
    { done: org.usage.members > 1, label: "Invite a teammate", to: "/team", cta: "Invite" },
    { done: org.plan.id !== "free" || !!org.onboarding.viewedPlans, label: "Compare plans for editable codes and analytics", to: "/pricing", cta: "See plans" },
  ];
  const left = steps.filter((x) => !x.done).length;
  if (!left || org.onboarding.dismissed) return null;
  const dismiss = async () => { try { await api.updateOrg({ onboarding: { dismissed: true } }); qc.invalidateQueries({ queryKey: ["org"] }); } catch { /* viewers can't change org settings */ } };
  return (
    <Card title={`Get started · ${steps.length - left} of ${steps.length} done`} className="mb-6" actions={s.can("org:update") && <button className="text-sm text-slate-500 hover:text-slate-800" onClick={dismiss}>Dismiss</button>}>
      <div className="mb-3 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-green-500" style={{ width: `${((steps.length - left) / steps.length) * 100}%` }} /></div>
      <ul className="grid gap-2 sm:grid-cols-2">{steps.map((x) => (
        <li key={x.label} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 p-2 text-sm">
          <span className={x.done ? "text-slate-400 line-through" : ""}><span className={x.done ? "text-green-600" : "text-slate-300"}>{x.done ? "✓" : "○"}</span> {x.label}</span>
          {!x.done && <Link to={x.to} className="whitespace-nowrap text-blue-600 hover:underline" onClick={() => { if (x.to === "/pricing" && s.can("org:update")) api.updateOrg({ onboarding: { viewedPlans: true } }).catch(() => {}); }}>{x.cta} →</Link>}
        </li>))}
      </ul>
    </Card>
  );
}

function UsageWarning({ org }: { org: OrgDetails }) {
  const l = org.plan.limits;
  const u = org.usage;
  const checks: [string, number, number][] = [["dynamic codes", u.dynamicQr, l.maxDynamicQr], ["static codes", u.staticQr, l.maxStaticQr], ["tracked scans this month", u.scansThisMonth, l.monthlyScans], ["product pages", u.products ?? 0, l.maxProducts]];
  const hit = checks.filter(([, used, max]) => max > 0 && used / max >= 0.8);
  if (!hit.length || org.plan.id === "enterprise") return null;
  const [name, used, max] = hit[0];
  return <div className="mb-6"><UpgradePrompt compact title={used >= max ? `You've used all ${fmtNum(max)} ${name} on your plan` : `You've used ${Math.round((used / max) * 100)}% of your ${name}`}>Upgrade for higher limits.</UpgradePrompt></div>;
}
