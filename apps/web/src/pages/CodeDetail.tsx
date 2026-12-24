import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PAGE_TEMPLATES, QR_TYPE_LABELS, normalizeStyle, type PageTemplate, type QrCode, type QrStyleInput } from "@qr/shared";
import { PageTemplatePicker, hasScanPage } from "../components/PageTemplates";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Confirm, ErrorBox, Field, Input, Loading, PageHeader, QrPreview, Select, Stat, useToast } from "../components/ui";
import { ContentForm, validatePayload } from "../components/ContentForm";
import { Studio } from "../components/Studio";
import { ScanTrend } from "../components/Charts";
import { AdvancedPanels } from "./Analytics";
import { OrgRefFields, useOrg, useOrgRefs } from "../components/OrgRefs";
import { UpgradePrompt } from "../components/Plans";
import { PaymentSummary, PaymentTable } from "./Payments";
import { browserTz, errorMessage, fmtDateTime, fmtNum, saveBlob, slug } from "../lib/util";
import { PollSummary } from "../components/PollResults";
import { SOLUTIONS, isSolution } from "../features";

type Tab = "responses" | "work" | "overview" | "design" | "analytics" | "history";

export default function CodeDetail() {
  const { id = "" } = useParams();
  const s = useSession();
  const q = useQuery({ queryKey: ["qr", s.org?.id, id], queryFn: () => api.getQr(id) });
  const [picked, setTab] = useState<Tab | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  const qr = q.data!;
  const isPoll = qr.type === "poll";
  const sol = SOLUTIONS[qr.type];
  const tab: Tab = picked ?? (isPoll ? "responses" : sol ? "work" : "overview");
  const tabs: [Tab, string][] = [...(isPoll ? ([["responses", "Responses"]] as [Tab, string][]) : []), ...(sol ? ([["work", sol.tab]] as [Tab, string][]) : []),
    ["overview", isPoll ? "Questions & settings" : sol ? sol.settings : "Overview"], ["design", "Design"], ...(qr.kind === "dynamic" ? ([["analytics", "Analytics"], ["history", "Change history"]] as [Tab, string][]) : [])];
  return (
    <>
      <Header qr={qr} />
      <div className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
        {tabs.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${tab === k ? "border-blue-600 text-blue-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{l}</button>
        ))}
      </div>
      {tab === "responses" && <PollResponses qr={qr} />}
      {tab === "work" && sol && <sol.Tab qr={qr} />}
      {tab === "overview" && <Overview qr={qr} />}
      {tab === "design" && <Design qr={qr} />}
      {tab === "analytics" && <CodeAnalytics qr={qr} />}
      {tab === "history" && <History qr={qr} />}
    </>
  );
}

function Header({ qr }: { qr: QrCode }) {
  const s = useSession();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [del, setDel] = useState(false);
  const dup = useMutation({
    mutationFn: () => api.duplicateQr(qr.id),
    onSuccess: (c) => { qc.invalidateQueries({ queryKey: ["qr"] }); toast("Duplicated"); nav(`/codes/${c.id}`); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteQr(qr.id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["qr"] }); toast("Deleted"); nav("/codes"); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const blocked = (qr as any).blocked;
  return (
    <>
      <PageHeader
        title={qr.name}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge tone={qr.kind === "dynamic" ? "violet" : "slate"}>{qr.type === "url" ? (qr.kind === "dynamic" ? "tracked link" : "direct link") : qr.kind}</Badge><Badge>{QR_TYPE_LABELS[qr.type]}</Badge>
          <Badge tone={blocked ? "red" : qr.status === "active" ? "green" : "amber"}>{blocked ? "blocked" : qr.status}</Badge> <span>Created {fmtDateTime(qr.createdAt)}</span></span>}
        actions={<>
          <Link to="/codes"><Button variant="ghost">← All codes</Button></Link>
          {s.can("qr:write") && <Button variant="secondary" loading={dup.isPending} onClick={() => dup.mutate()}>Duplicate</Button>}
          {s.can("qr:delete") && <Button variant="danger" onClick={() => setDel(true)}>Delete</Button>}
        </>}
      />
      {blocked && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">This code was blocked by the platform: {(qr as any).blockedReason}. It no longer redirects.</div>}
      <Confirm open={del} onClose={() => setDel(false)} danger title="Delete this QR code?" confirmLabel="Delete" loading={remove.isPending} onConfirm={() => remove.mutate()}
        message={qr.kind === "dynamic" ? "Printed copies of this dynamic code will stop working and its scan history will be deleted. Archive it instead if you might need it again." : "This removes it from your workspace. Printed static codes keep working because their content is encoded directly."} />
    </>
  );
}

function Downloads({ qr }: { qr: QrCode }) {
  const toast = useToast();
  const [size, setSize] = useState(1024);
  const [busy, setBusy] = useState<string | null>(null);
  const org = useOrg();
  const allowed = (org.data?.plan.limits.exportFormats ?? ["png"]) as string[];
  const dl = async (format: "png" | "svg" | "pdf") => {
    setBusy(format);
    try { saveBlob(await api.downloadQr(qr.id, format, size), `${slug(qr.name)}.${format}`); } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  };
  return (
    <div className="space-y-3">
      <Field label="PNG size"><Select value={size} onChange={(e) => setSize(Number(e.target.value))}>{[512, 1024, 2048, 4096].map((n) => <option key={n} value={n}>{n} × {n} px</option>)}</Select></Field>
      <div className="grid grid-cols-3 gap-2">
        {(["png", "svg", "pdf"] as const).map((f) => allowed.includes(f)
          ? <Button key={f} variant={f === "png" ? "primary" : "secondary"} loading={busy === f} onClick={() => dl(f)}>{f.toUpperCase()}</Button>
          : <Link key={f} to="/billing" title={`${f.toUpperCase()} downloads need a higher plan`}><Button variant="ghost" className="w-full text-slate-400">🔒 {f.toUpperCase()}</Button></Link>)}
      </div>
      <p className="text-xs text-slate-500">SVG and PDF are best for print. Test-scan before printing in volume.</p>
    </div>
  );
}

function Overview({ qr }: { qr: QrCode }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const editable = s.can("qr:write");
  const [payload, setPayload] = useState<Record<string, any>>(qr.payload);
  const [meta, setMeta] = useState({ name: qr.name, status: qr.status, folderId: qr.folderId ?? "", tags: qr.tags.join(", "), expiresAt: qr.expiresAt ? qr.expiresAt.slice(0, 10) : "" });
  useEffect(() => { setPayload(qr.payload); setMeta({ name: qr.name, status: qr.status, folderId: qr.folderId ?? "", tags: qr.tags.join(", "), expiresAt: qr.expiresAt ? qr.expiresAt.slice(0, 10) : "" }); }, [qr]);
  const org = useOrg();
  const refs = useOrgRefs();
  const lim = org.data?.plan.limits;
  const folders = useQuery({ queryKey: ["folders", s.org?.id], queryFn: () => api.folders(), enabled: !!lim?.folders });
  const toRefs = (x: QrCode) => ({ campaignId: x.campaignId ?? "", branchId: x.branchId ?? "", clientId: x.clientId ?? "", category: x.category ?? "" });
  const [orgRefs, setOrgRefs] = useState(toRefs(qr));
  useEffect(() => setOrgRefs(toRefs(qr)), [qr]);
  // Poll questions are content, not a destination: every plan can edit them. A Pay code's amount and wording are too;
  // only moving it to another M-Pesa account is gated (by the API).
  const lockedDestination = qr.kind === "dynamic" && qr.type !== "poll" && qr.type !== "pay" && qr.type !== "business" && !isSolution(qr.type) && lim && !lim.editableDestinations;
  const sol = SOLUTIONS[qr.type];
  const isPoll = qr.type === "poll";
  const errors = useMemo(() => validatePayload(qr.type, payload), [qr.type, payload]);
  const contentChanged = JSON.stringify(payload) !== JSON.stringify(qr.payload);
  const save = useMutation({
    mutationFn: (b: Parameters<typeof api.updateQr>[1]) => api.updateQr(qr.id, b),
    onSuccess: (n) => { qc.setQueryData(["qr", s.org?.id, qr.id], n); qc.invalidateQueries({ queryKey: ["qr", s.org?.id, qr.id, "history"] }); qc.invalidateQueries({ queryKey: ["qr", s.org?.id] }); toast("Saved"); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const copy = async (t: string) => { await navigator.clipboard.writeText(t); toast("Copied"); };

  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div className="space-y-6">
        <Card><QrPreview content={qr.encodedContent} style={qr.style} size={280} className="mx-auto" /></Card>
        <Card title="Download"><Downloads qr={qr} /></Card>
      </div>
      <div className="space-y-6">
        {qr.kind === "dynamic" && (
          <div className="grid grid-cols-2 gap-4">
            <Stat label="Total scans" value={fmtNum(qr.scanCount)} />
            <Card title="Short link">
              <div className="flex items-center gap-2"><code className="truncate text-sm">{qr.shortUrl}</code><Button variant="ghost" onClick={() => copy(qr.shortUrl!)}>Copy</Button></div>
            </Card>
          </div>
        )}
        {qr.type === "pay" && s.can("payments:read") && <PayCodePayments qrId={qr.id} />}
        <Card title={isPoll ? "Questions" : sol ? sol.settings : qr.type === "pay" ? "Payment settings" : qr.type === "business" ? "Business page" : qr.kind === "dynamic" ? "Destination" : "Content"} actions={editable && contentChanged && (
          <Button loading={save.isPending} disabled={Object.keys(errors).length > 0} onClick={() => save.mutate({ payload })}>{isPoll ? "Save poll" : sol ? sol.save : qr.type === "pay" ? "Save payment settings" : qr.type === "business" ? "Save page" : qr.kind === "dynamic" ? "Update destination" : "Save content"}</Button>
        )}>
          {qr.kind === "static" && editable && <p className="mb-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Static codes encode their content directly. Changing it creates a different image, so codes you already printed will keep the old content.</p>}
          {qr.kind === "dynamic" && <p className="mb-3 text-xs text-slate-500">{isPoll ? "Changes show on the answer page immediately. Results stay attached to each question; answers to options you remove are no longer counted." : sol ? "Changes show on the scan page immediately, with no reprinting." : "Changes apply to every printed copy immediately. Previous destinations are kept in the change history."}</p>}
          {qr.type === "business" && lim && !lim.editableDestinations && <p className="mb-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">On your plan you can change the page's wording, hours, images, colours and facilities at any time. Changing its links (button, website, map link, social channels) needs the Starter plan or higher.</p>}
          {lockedDestination && <div className="mb-3"><UpgradePrompt compact title="Changing a dynamic code's destination needs the Starter plan or higher">Your code keeps working and tracking scans. Upgrade to point it somewhere new without reprinting.</UpgradePrompt></div>}
          <fieldset disabled={!editable || !!lockedDestination}><ContentForm type={qr.type} value={payload} onChange={setPayload} errors={errors} showErrors={contentChanged} /></fieldset>
        </Card>
        {qr.kind === "dynamic" && hasScanPage(qr.type) && <ScanPageDesign qr={qr} editable={editable} />}
        <Card title="Settings" actions={editable && (
          <Button loading={save.isPending} onClick={() => save.mutate({
            name: meta.name, status: meta.status, folderId: meta.folderId || null,
            tags: meta.tags.split(",").map((t) => t.trim()).filter(Boolean),
            expiresAt: meta.expiresAt ? new Date(meta.expiresAt + "T23:59:59").toISOString() : null,
            campaignId: orgRefs.campaignId || null, branchId: orgRefs.branchId || null, clientId: orgRefs.clientId || null, category: orgRefs.category.trim() || null,
            ...(lim?.folders ? {} : { folderId: undefined }),
          })}>Save settings</Button>
        )}>
          <fieldset disabled={!editable} className="grid gap-4 sm:grid-cols-2">
            <Field label="Name"><Input value={meta.name} maxLength={120} onChange={(e) => setMeta({ ...meta, name: e.target.value })} /></Field>
            <Field label="Status" hint={qr.kind === "dynamic" ? "Paused and archived codes stop redirecting." : undefined}>
              <Select value={meta.status} onChange={(e) => setMeta({ ...meta, status: e.target.value as any })}><option value="active">Active</option><option value="paused">Paused</option><option value="archived">Archived</option></Select>
            </Field>
            {lim?.folders && <Field label="Folder"><Select value={meta.folderId} onChange={(e) => setMeta({ ...meta, folderId: e.target.value })}><option value="">No folder</option>{folders.data?.items.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>}
            <Field label="Tags" hint="Comma separated"><Input value={meta.tags} onChange={(e) => setMeta({ ...meta, tags: e.target.value })} /></Field>
            {qr.kind === "dynamic" && <Field label="Expires on (optional)" hint="After this date the code shows an 'expired' page."><Input type="date" value={meta.expiresAt} onChange={(e) => setMeta({ ...meta, expiresAt: e.target.value })} /></Field>}
            <OrgRefFields refs={refs} value={orgRefs} onChange={setOrgRefs} />
          </fieldset>
        </Card>
      </div>
    </div>
  );
}

function ScanPageDesign({ qr, editable }: { qr: QrCode; editable: boolean }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const org = useOrg();
  const [t, setT] = useState<PageTemplate | null>(qr.pageTemplate ?? null);
  useEffect(() => setT(qr.pageTemplate ?? null), [qr]);
  const save = useMutation({
    mutationFn: () => api.updateQr(qr.id, { pageTemplate: t }),
    onSuccess: (n) => { qc.setQueryData(["qr", s.org?.id, qr.id], n); toast("Scan page design saved"); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const orgT = org.data?.pageTemplate ?? "classic";
  const color = org.data?.plan.limits.customBranding && org.data.branding.primaryColor ? org.data.branding.primaryColor : "#1d4ed8";
  return (
    <Card title="Scan page design" actions={editable && <Button loading={save.isPending} disabled={t === (qr.pageTemplate ?? null)} onClick={() => save.mutate()}>Save design</Button>}>
      <p className="mb-3 text-xs text-slate-500">The look of the page people see after scanning. Changes apply immediately, with no reprinting. {qr.shortUrl && <a className="text-blue-600" href={qr.shortUrl} target="_blank" rel="noopener">Open the page</a>}</p>
      <PageTemplatePicker value={t} onChange={setT} color={color} disabled={!editable} defaultLabel={`Uses your workspace design (${PAGE_TEMPLATES.find((x) => x.id === orgT)?.label ?? "Classic"}), set in Settings`} />
    </Card>
  );
}

function Design({ qr }: { qr: QrCode }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [style, setStyle] = useState<QrStyleInput>(qr.style);
  const changed = JSON.stringify(normalizeStyle(style)) !== JSON.stringify(qr.style);
  const save = useMutation({
    mutationFn: () => api.updateQr(qr.id, { style }),
    onSuccess: (n) => { qc.setQueryData(["qr", s.org?.id, qr.id], n); toast("Design saved"); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  return (
    <>
      {s.can("qr:write") && (
        <div className="mb-4 flex justify-end gap-2">
          <Button variant="secondary" disabled={!changed} onClick={() => setStyle(qr.style)}>Discard changes</Button>
          <Button disabled={!changed} loading={save.isPending} onClick={() => save.mutate()}>Save design</Button>
        </div>
      )}
      <Studio content={qr.encodedContent} value={style} onChange={setStyle} name={qr.name} exportable />
    </>
  );
}

function CodeAnalytics({ qr }: { qr: QrCode }) {
  const s = useSession();
  const toast = useToast();
  const [days, setDays] = useState(30);
  const a = useQuery({ queryKey: ["qr", s.org?.id, qr.id, "analytics", days], queryFn: () => api.qrAnalytics(qr.id, { days, tz: browserTz() }) });
  const org = useOrg();
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-auto" aria-label="Period">
          {[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}
        </Select>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={async () => { try { saveBlob(await api.scansCsv(qr.id, { days }), `${slug(qr.name)}-scans.csv`); } catch (e) { toast(errorMessage(e), "error"); } }}>Export CSV</Button>
          {org.data?.plan.limits.reports && <Button variant="secondary" onClick={async () => { try { saveBlob(await api.report("pdf", { qrId: qr.id, days, tz: browserTz() }), `${slug(qr.name)}-report.pdf`); } catch (e) { toast(errorMessage(e), "error"); } }}>PDF report</Button>}
        </div>
      </div>
      {a.isLoading ? <Loading /> : a.error ? <ErrorBox error={a.error} /> : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Scans" value={fmtNum(a.data!.total)} />
            <Stat label="Unique visitors" value={fmtNum(a.data!.unique)} />
            <Stat label="Top country" value={a.data!.locked ? "🔒" : a.data!.byCountry[0]?.key ?? "—"} />
            <Stat label="Top device" value={a.data!.byDevice[0]?.key ?? "—"} />
          </div>
          <Card title="Scans over time"><ScanTrend data={a.data!.series} /></Card>
          <AdvancedPanels s={a.data!} />
        </>
      )}
    </div>
  );
}

function History({ qr }: { qr: QrCode }) {
  const s = useSession();
  const h = useQuery({ queryKey: ["qr", s.org?.id, qr.id, "history"], queryFn: () => api.qrHistory(qr.id) });
  if (h.isLoading) return <Loading />;
  const describe = (p: any) => (p ? (p.url ?? (Array.isArray(p.questions) ? `${p.title} (${p.questions.length} questions${p.acceptingResponses === false ? ", closed" : ""})` : JSON.stringify(p))) : "—");
  return (
    <Card title="Destination changes">
      <ol className="relative space-y-4 border-l border-slate-200 pl-5">
        {h.data?.items.map((e) => (
          <li key={e.id} className="text-sm">
            <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full bg-blue-500" />
            <div className="text-slate-500">{fmtDateTime(e.changedAt)} · {e.changedBy ?? "API"}</div>
            {e.oldPayload ? <div className="mt-1 break-all"><span className="text-slate-400 line-through">{describe(e.oldPayload)}</span> → <b>{describe(e.newPayload)}</b></div> : <div className="mt-1 break-all">Created with <b>{describe(e.newPayload)}</b></div>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

function PollResponses({ qr }: { qr: QrCode }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const org = useOrg();
  const [clear, setClear] = useState(false);
  const r = useQuery({ queryKey: ["qr", s.org?.id, qr.id, "poll"], queryFn: () => api.pollResults(qr.id), refetchInterval: 5000 });
  const payload = qr.payload as any;
  const open = payload.acceptingResponses !== false;
  const toggle = useMutation({
    mutationFn: () => api.updateQr(qr.id, { payload: { ...payload, acceptingResponses: !open } }),
    onSuccess: (n) => { qc.setQueryData(["qr", s.org?.id, qr.id], n); toast(open ? "Poll closed" : "Poll reopened"); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const wipe = useMutation({
    mutationFn: () => api.clearPollResponses(qr.id),
    onSuccess: (d) => { setClear(false); qc.invalidateQueries({ queryKey: ["qr", s.org?.id, qr.id, "poll"] }); toast(`Cleared ${fmtNum(d.deleted)} responses`); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const canExport = !!org.data?.plan.limits.pollExport;
  const lim = org.data?.plan.limits.pollResponsesPerMonth;
  const used = org.data?.usage.pollResponsesThisMonth ?? 0;
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div className="space-y-6">
        <Card>
          <QrPreview content={qr.encodedContent} style={qr.style} size={280} className="mx-auto" />
          <p className="mt-3 text-center text-sm text-slate-600">Participants scan this and answer on their phone. No app or sign-in needed.</p>
        </Card>
        <div className="grid grid-cols-2 gap-4">
          <Stat label="Responses" value={fmtNum(r.data?.total ?? 0)} sub={r.data?.lastResponseAt ? `Last ${fmtDateTime(r.data.lastResponseAt)}` : undefined} />
          <Stat label="Status" value={open ? "Open" : "Closed"} sub={lim != null && lim >= 0 ? `${fmtNum(used)} of ${fmtNum(lim)} this month` : undefined} />
        </div>
        <Card title="Present and share">
          <div className="space-y-2">
            <Link to={`/codes/${qr.id}/present`} target="_blank" rel="noopener"><Button className="w-full">Present live results ↗</Button></Link>
            {s.can("qr:write") && <Button variant="secondary" className="w-full" loading={toggle.isPending} onClick={() => toggle.mutate()}>{open ? "Close poll" : "Reopen poll"}</Button>}
            {canExport
              ? <Button variant="secondary" className="w-full" onClick={async () => { try { saveBlob(await api.pollResponsesCsv(qr.id), `${slug(qr.name)}-responses.csv`); } catch (e) { toast(errorMessage(e), "error"); } }}>Download CSV</Button>
              : <Link to="/billing" title="CSV export needs the Starter plan or higher"><Button variant="ghost" className="w-full text-slate-400">🔒 Download CSV</Button></Link>}
            {s.can("qr:delete") && <Button variant="ghost" className="w-full text-red-600" disabled={!r.data?.total} onClick={() => setClear(true)}>Clear all responses</Button>}
          </div>
          <p className="mt-3 text-xs text-slate-500">Open the live view on the projector. It updates every few seconds.</p>
        </Card>
      </div>
      <div>
        {r.isLoading ? <Loading /> : r.error ? <ErrorBox error={r.error} onRetry={() => r.refetch()} /> : r.data!.total === 0
          ? <Card><p className="py-8 text-center text-slate-600">No responses yet. Show the QR code to your participants, or open the short link on your phone to try it: <code className="text-sm">{qr.shortUrl}</code></p></Card>
          : <PollSummary results={r.data!} />}
      </div>
      <Confirm open={clear} onClose={() => setClear(false)} danger title="Clear all responses?" confirmLabel="Clear responses" loading={wipe.isPending} onConfirm={() => wipe.mutate()}
        message="Every answer to this poll is deleted for good. Download the CSV first if you need a copy. The QR code and questions stay, and everyone can answer again, so you can reuse it at your next meeting." />
    </div>
  );
}

/** Latest payments taken by a Pay code, refreshed while the page is open. */
function PayCodePayments({ qrId }: { qrId: string }) {
  const s = useSession();
  const list = useQuery({ queryKey: ["shop-payments", s.org?.id, { qrId, recent: true }], queryFn: () => api.shopPayments({ qrId, pageSize: 10 }), refetchInterval: 10_000 });
  return (
    <Card title="Payments" actions={<Link className="text-sm text-blue-600" to={`/payments?qrId=${qrId}`}>See all</Link>}>
      <div className="space-y-4">
        <PaymentSummary qrId={qrId} />
        {list.data && (list.data.items.length ? <PaymentTable items={list.data.items} showCode={false} /> : <p className="text-sm text-slate-500">No payments yet. Scan the code with your phone to try it.</p>)}
      </div>
    </Card>
  );
}
