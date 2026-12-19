import { useEffect, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../../lib/session";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Modal, Pagination, Select, Stat, Textarea, useDialog, useToast } from "../../components/ui";
import { BarList } from "../../components/Charts";
import { TICKET_TONE } from "../Support";
import { errorMessage, fmtDate, fmtDateTime, fmtMoney, fmtNum } from "../../lib/util";

const kes = (n: number) => fmtMoney(Number(n), "KES");
const toNum = (v: unknown) => Number(v ?? 0);

export function Revenue() {
  const r = useQuery({ queryKey: ["admin", "revenue"], queryFn: () => api.admin.revenue() });
  const v = useQuery({ queryKey: ["admin", "volume"], queryFn: () => api.admin.volume() });
  if (r.isLoading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const d = r.data;
  const months = [...new Set<string>(d.byMonth.map((x: any) => x.month))].sort();
  const revRows = months.map((m) => {
    const rows = d.byMonth.filter((x: any) => x.month === m);
    const kesRow = rows.find((x: any) => x.currency.toUpperCase() === "KES");
    const usdRow = rows.find((x: any) => x.currency.toLowerCase() === "usd");
    return { month: m, kes: kesRow ? toNum(kesRow.gross) - toNum(kesRow.refunded) : 0, usd: usdRow ? (toNum(usdRow.gross) - toNum(usdRow.refunded)) / 100 : 0 };
  });
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="MRR (self-serve)" value={kes(d.mrrKes)} sub={`ARR ${kes(d.arrKes)}`} />
        <Stat label="Paid subscriptions" value={fmtNum(d.subscriptions.active)} sub={`${fmtNum(d.subscriptions.annual)} annual`} />
        <Stat label="Past due" value={fmtNum(d.subscriptions.past_due)} sub={`${fmtNum(d.subscriptions.canceling)} cancelling`} />
        <Stat label="Moved to Free (30 days)" value={fmtNum(d.subscriptions.ended30d)} />
      </div>
      <Card title="Net revenue by month (after refunds)">
        <div style={{ height: 280 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={revRows} margin={{ left: 0, right: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis yAxisId="k" tick={{ fontSize: 11 }} /><YAxis yAxisId="u" orientation="right" tick={{ fontSize: 11 }} /><Tooltip /><Legend />
              <Bar yAxisId="k" dataKey="kes" name="KES (M-Pesa)" fill="#16a34a" radius={[3, 3, 0, 0]} />
              <Bar yAxisId="u" dataKey="usd" name="USD (card)" fill="#2563eb" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Revenue by plan (12 months)"><ul className="space-y-1 text-sm">{d.byPlan.map((x: any) => <li key={x.planId + x.currency} className="flex justify-between"><span className="capitalize">{x.planId}</span><span>{fmtMoney(toNum(x.net), x.currency)} · {fmtNum(x.payments)} payments</span></li>)}</ul></Card>
        <Card title="Revenue by method (12 months)"><ul className="space-y-1 text-sm">{d.byProvider.map((x: any) => <li key={x.provider + x.currency} className="flex justify-between"><span>{x.provider === "mpesa" ? "M-Pesa" : x.provider}</span><span>{fmtMoney(toNum(x.net), x.currency)} · {fmtNum(x.payments)} payments</span></li>)}</ul></Card>
      </div>
      <Card title="Growth by month">
        <div style={{ height: 280 }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={d.growth} margin={{ left: -10, right: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} allowDecimals={false} /><Tooltip /><Legend />
              <Line dataKey="signups" name="Sign-ups" stroke="#2563eb" /><Line dataKey="orgs" name="Workspaces" stroke="#7c3aed" /><Line dataKey="paying_orgs" name="Paying workspaces" stroke="#16a34a" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Card>
      {v.data && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Codes generated and scans, last 30 days" className="lg:col-span-2">
            <div style={{ height: 260 }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={v.data.days} margin={{ left: -10, right: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} tickFormatter={(x: string) => x.slice(5)} /><YAxis tick={{ fontSize: 11 }} allowDecimals={false} /><Tooltip /><Legend />
                  <Line dataKey="scans" name="Scans" stroke="#2563eb" dot={false} /><Line dataKey="generated" name="Codes created" stroke="#16a34a" dot={false} /><Line dataKey="bot_hits" name="Bot hits (filtered)" stroke="#94a3b8" dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card title="Busiest workspaces (30 days)"><BarList rows={v.data.topOrgs.map((o: any) => ({ name: o.name, value: o.scans }))} height={260} /></Card>
        </div>
      )}
    </div>
  );
}

export function Subscriptions() {
  const [status, setStatus] = useState("");
  const [planId, setPlanId] = useState("");
  const [page, setPage] = useState(1);
  const plans = useQuery({ queryKey: ["admin", "plans"], queryFn: () => api.admin.plans() });
  const q = useQuery({ queryKey: ["admin", "subs", status, planId, page], queryFn: () => api.admin.subscriptions({ status: status || undefined, planId: planId || undefined, page }), placeholderData: keepPreviousData });
  return (
    <Card>
      <div className="mb-4 flex flex-wrap gap-2">
        <Select className="w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Status"><option value="">All statuses</option>{["active", "past_due", "trialing", "canceled", "expired"].map((x) => <option key={x}>{x}</option>)}</Select>
        <Select className="w-auto" value={planId} onChange={(e) => { setPlanId(e.target.value); setPage(1); }} aria-label="Plan"><option value="">All plans</option>{plans.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
      </div>
      {q.isLoading ? <Loading /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">Workspace</th><th>Plan</th><th>Status</th><th>Billing</th><th>Period ends</th><th>Flags</th></tr></thead>
            <tbody>{q.data?.items.map((x: any) => (
              <tr key={x.orgId} className="border-b border-slate-100">
                <td className="py-2">{x.orgName}</td><td className="capitalize">{x.planId}</td>
                <td><Badge tone={x.status === "active" ? "green" : x.status === "past_due" ? "amber" : "slate"}>{x.status}</Badge></td>
                <td>{x.interval === "year" ? "Annual" : "Monthly"} · {x.provider ?? "—"}</td><td>{fmtDate(x.currentPeriodEnd)}</td>
                <td className="space-x-1">{x.cancelAtPeriodEnd && <Badge tone="amber">cancelling</Badge>}{x.pendingPlanId && <Badge tone="blue">→ {x.pendingPlanId}</Badge>}{x.autoRenew && <Badge>auto-renew</Badge>}</td>
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
      {q.data && <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />}
    </Card>
  );
}

export function Promotions() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin", "promos"], queryFn: () => api.admin.promotions() });
  const plans = useQuery({ queryKey: ["admin", "plans"], queryFn: () => api.admin.plans() });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ code: "", description: "", kind: "percent", value: 10, planIds: [] as string[], intervals: [] as string[], maxRedemptions: "", validUntil: "", firstPaymentOnly: true });
  const create = useMutation({
    mutationFn: () => api.admin.createPromotion({
      code: f.code, description: f.description, percentOff: f.kind === "percent" ? f.value : null, amountOffKes: f.kind === "amount" ? f.value : null,
      planIds: f.planIds.length ? f.planIds : null, intervals: f.intervals.length ? f.intervals : null, maxRedemptions: f.maxRedemptions ? Number(f.maxRedemptions) : null,
      validUntil: f.validUntil ? new Date(f.validUntil + "T23:59:59").toISOString() : null, firstPaymentOnly: f.firstPaymentOnly,
    }),
    onSuccess: () => { toast("Promotion created"); setOpen(false); qc.invalidateQueries({ queryKey: ["admin", "promos"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const toggle = useMutation({ mutationFn: (p: any) => api.admin.updatePromotion(p.id, { isActive: !p.isActive }), onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "promos"] }), onError: (e) => toast(errorMessage(e), "error") });
  const tog = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  return (
    <Card title="Promotion codes" actions={<Button onClick={() => setOpen(true)}>+ New code</Button>}>
      {q.isLoading ? <Loading /> : !q.data?.items.length ? <p className="text-sm text-slate-500">No promotions yet.</p> : (
        <table className="w-full text-left text-sm">
          <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">Code</th><th>Discount</th><th>Applies to</th><th>Used</th><th>Valid until</th><th>Status</th><th /></tr></thead>
          <tbody>{q.data.items.map((p: any) => (
            <tr key={p.id} className="border-b border-slate-100">
              <td className="py-2 font-mono">{p.code}<div className="font-sans text-xs text-slate-500">{p.description}</div></td>
              <td>{p.percentOff ? `${p.percentOff}%` : kes(p.amountOffKes)}{p.firstPaymentOnly ? " · first payment" : ""}</td>
              <td>{p.planIds?.join(", ") ?? "All plans"} · {p.intervals?.join("/") ?? "any period"}</td>
              <td>{fmtNum(p.redemptions)}{p.maxRedemptions ? ` / ${fmtNum(p.maxRedemptions)}` : ""}</td>
              <td>{p.validUntil ? fmtDate(p.validUntil) : "—"}</td>
              <td><Badge tone={p.isActive ? "green" : "slate"}>{p.isActive ? "active" : "off"}</Badge></td>
              <td className="text-right"><Button variant="ghost" onClick={() => toggle.mutate(p)}>{p.isActive ? "Deactivate" : "Activate"}</Button></td>
            </tr>))}
          </tbody>
        </table>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="New promotion code" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={create.isPending} disabled={!f.code.trim() || f.value <= 0} onClick={() => create.mutate()}>Create</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Code"><Input value={f.code} maxLength={30} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} placeholder="LAUNCH20" /></Field>
          <Field label="Description"><Input value={f.description} maxLength={200} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <Field label="Discount type"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="percent">Percent off</option><option value="amount">KES off</option></Select></Field>
          <Field label={f.kind === "percent" ? "Percent" : "KES"}><Input type="number" min={1} max={f.kind === "percent" ? 100 : undefined} value={f.value} onChange={(e) => setF({ ...f, value: Number(e.target.value) })} /></Field>
          <fieldset className="sm:col-span-2"><legend className="mb-1 text-sm font-medium">Plans (none = all)</legend><div className="flex flex-wrap gap-3">{plans.data?.items.filter((p) => p.priceKes > 0).map((p) => <label key={p.id} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={f.planIds.includes(p.id)} onChange={() => setF({ ...f, planIds: tog(f.planIds, p.id) })} />{p.name}</label>)}</div></fieldset>
          <fieldset><legend className="mb-1 text-sm font-medium">Billing period (none = both)</legend>{["month", "year"].map((x) => <label key={x} className="mr-3 inline-flex items-center gap-1 text-sm"><input type="checkbox" checked={f.intervals.includes(x)} onChange={() => setF({ ...f, intervals: tog(f.intervals, x) })} />{x === "month" ? "Monthly" : "Annual"}</label>)}</fieldset>
          <Field label="Max redemptions"><Input type="number" min={1} value={f.maxRedemptions} onChange={(e) => setF({ ...f, maxRedemptions: e.target.value })} placeholder="Unlimited" /></Field>
          <Field label="Valid until"><Input type="date" value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} /></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={f.firstPaymentOnly} onChange={(e) => setF({ ...f, firstPaymentOnly: e.target.checked })} /> First payment only</label>
        </div>
      </Modal>
    </Card>
  );
}

export function RefundModal({ payment, onClose }: { payment: any; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const refundable = toNum(payment?.amount) - toNum(payment?.refundedAmount);
  const [amount, setAmount] = useState(refundable);
  const [reason, setReason] = useState("");
  const [recordOnly, setRecordOnly] = useState(payment?.provider === "mpesa");
  const [providerRef, setProviderRef] = useState("");
  useEffect(() => { setAmount(refundable); setRecordOnly(payment?.provider === "mpesa"); }, [payment?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const m = useMutation({
    mutationFn: () => api.admin.refund(payment.id, { amount, reason, recordOnly, providerRef: providerRef || undefined }),
    onSuccess: () => { toast("Refund recorded"); qc.invalidateQueries({ queryKey: ["admin"] }); onClose(); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  if (!payment) return null;
  const usd = payment.currency.toLowerCase() === "usd";
  return (
    <Modal open onClose={onClose} title={`Refund ${payment.reference ?? payment.providerRef}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" loading={m.isPending} disabled={amount < 1 || amount > refundable || reason.trim().length < 3} onClick={() => m.mutate()}>Refund {fmtMoney(amount, payment.currency)}</Button></>}>
      <div className="space-y-4 text-sm">
        <p>{payment.orgName} paid {fmtMoney(toNum(payment.amount), payment.currency)} by {payment.provider === "mpesa" ? "M-Pesa" : "card"}. Refundable: {fmtMoney(refundable, payment.currency)}.</p>
        <Field label={`Amount (${usd ? "cents" : "KES"})`}><Input type="number" min={1} max={refundable} value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></Field>
        <Field label="Reason"><Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></Field>
        {payment.provider === "stripe" ? (
          <label className="flex items-center gap-2"><input type="checkbox" checked={recordOnly} onChange={(e) => setRecordOnly(e.target.checked)} /> Already refunded in the Stripe dashboard (record only)</label>
        ) : (
          <>
            <p className="rounded bg-amber-50 p-2 text-amber-900">M-Pesa refunds are sent from the M-Pesa business portal (reversal or B2C). Send the money first, then record it here with the M-Pesa transaction ID.</p>
            <Field label="M-Pesa transaction ID of the refund"><Input value={providerRef} maxLength={60} onChange={(e) => setProviderRef(e.target.value.toUpperCase())} /></Field>
          </>
        )}
        <p className="text-xs text-slate-500">A full refund of the latest payment ends the paid period and moves the workspace to Free.</p>
      </div>
    </Modal>
  );
}

export function Refunds() {
  const q = useQuery({ queryKey: ["admin", "refunds"], queryFn: () => api.admin.refunds() });
  return (
    <Card title="Refunds" actions={<span className="text-xs text-slate-500">Issue refunds from the Payments tab</span>}>
      {q.isLoading ? <Loading /> : !q.data?.items.length ? <p className="text-sm text-slate-500">No refunds yet.</p> : (
        <table className="w-full text-left text-sm">
          <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">Date</th><th>Workspace</th><th>Payment</th><th>Amount</th><th>Reason</th><th>Status</th><th>By</th></tr></thead>
          <tbody>{q.data.items.map((r: any) => (
            <tr key={r.id} className="border-b border-slate-100"><td className="py-2">{fmtDateTime(r.createdAt)}</td><td>{r.orgName}</td><td className="font-mono text-xs">{r.reference}</td><td>{fmtMoney(toNum(r.amount), r.currency)}</td><td>{r.reason}</td><td><Badge tone={r.status === "succeeded" ? "green" : r.status === "failed" ? "red" : "amber"}>{r.status}</Badge></td><td className="text-xs">{r.createdBy}</td></tr>))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export function Abuse() {
  const qc = useQueryClient();
  const toast = useToast();
  const dialog = useDialog();
  const [status, setStatus] = useState("open");
  const q = useQuery({ queryKey: ["admin", "abuse", status], queryFn: () => api.admin.abuseReports(status || undefined) });
  const handle = useMutation({ mutationFn: (v: { id: string; b: Parameters<typeof api.admin.handleAbuse>[1] }) => api.admin.handleAbuse(v.id, v.b), onSuccess: () => { toast("Report updated"); qc.invalidateQueries({ queryKey: ["admin", "abuse"] }); }, onError: (e) => toast(errorMessage(e), "error") });
  const resolve = async (id: string, statusTo: "actioned" | "dismissed", extra: { blockQr?: boolean; unblockQr?: boolean } = {}) => {
    const resolution = await dialog.prompt({ title: statusTo === "actioned" ? "Take action" : "Dismiss report", label: "Note (internal)", confirmLabel: "Save", maxLength: 500, initial: statusTo === "actioned" ? "Code blocked for policy violation" : "No violation found" });
    if (resolution !== null) handle.mutate({ id, b: { status: statusTo, resolution, ...extra } });
  };
  return (
    <Card title="Abuse reports" actions={<Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="open">Open</option><option value="reviewing">Reviewing</option><option value="actioned">Actioned</option><option value="dismissed">Dismissed</option><option value="">All</option></Select>}>
      {q.isLoading ? <Loading /> : !q.data?.items.length ? <p className="text-sm text-slate-500">No reports.</p> : (
        <ul className="divide-y">{q.data.items.map((a: any) => (
          <li key={a.id} className="space-y-1 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-2"><Badge tone="red">{a.category}</Badge><b>{a.qrName ?? a.shortCode}</b><span className="text-slate-500">· {a.orgName ?? "unknown workspace"} · {fmtDateTime(a.createdAt)}</span>{a.reportsForCode > 1 && <Badge tone="amber">{a.reportsForCode} reports</Badge>}{a.qrBlocked && <Badge tone="red">blocked</Badge>}<Badge>{a.status}</Badge></div>
            {a.qrPayload && <div className="truncate font-mono text-xs text-slate-600">{a.qrType}: {a.qrPayload.url ?? JSON.stringify(a.qrPayload).slice(0, 200)}</div>}
            {a.details && <p className="text-slate-700">{a.details}</p>}
            {a.resolution && <p className="text-xs text-slate-500">Resolution: {a.resolution}</p>}
            {(a.status === "open" || a.status === "reviewing") && (
              <div className="flex flex-wrap gap-2 pt-1">
                {a.status === "open" && <Button variant="secondary" onClick={() => handle.mutate({ id: a.id, b: { status: "reviewing" } })}>Start review</Button>}
                {a.qrId && !a.qrBlocked && <Button variant="danger" onClick={() => resolve(a.id, "actioned", { blockQr: true })}>Block code</Button>}
                <Button variant="secondary" onClick={() => resolve(a.id, "actioned")}>Mark actioned</Button>
                <Button variant="ghost" onClick={() => resolve(a.id, "dismissed", a.qrBlocked ? { unblockQr: true } : {})}>Dismiss{a.qrBlocked ? " & unblock" : ""}</Button>
              </div>
            )}
          </li>))}
        </ul>
      )}
    </Card>
  );
}

export function SupportDesk() {
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState("open");
  const [sel, setSel] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["admin", "tickets", status], queryFn: () => api.admin.tickets(status || undefined) });
  const t = useQuery({ queryKey: ["ticket", sel], queryFn: () => api.ticket(sel!), enabled: !!sel });
  const [reply, setReply] = useState("");
  const [next, setNext] = useState("pending");
  const send = useMutation({ mutationFn: () => api.admin.replyTicket(sel!, reply, next), onSuccess: () => { setReply(""); toast("Reply sent"); t.refetch(); qc.invalidateQueries({ queryKey: ["admin", "tickets"] }); }, onError: (e) => toast(errorMessage(e), "error") });
  return (
    <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
      <Card title="Tickets" actions={<Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="open">Open</option><option value="pending">Waiting on customer</option><option value="resolved">Resolved</option><option value="closed">Closed</option><option value="">All</option></Select>}>
        {q.isLoading ? <Loading /> : !q.data?.items.length ? <p className="text-sm text-slate-500">No tickets.</p> : (
          <ul className="max-h-[70vh] divide-y overflow-auto">{q.data.items.map((x) => (
            <li key={x.id}><button onClick={() => setSel(x.id)} className={`w-full py-2 text-left text-sm ${sel === x.id ? "bg-blue-50" : ""}`}>
              <div className="flex items-center gap-1"><b>#{x.number}</b>{x.priority === "high" && <Badge tone="violet">priority</Badge>}<Badge tone={TICKET_TONE[x.status]}>{x.status}</Badge></div>
              <div className="truncate">{x.subject}</div><div className="truncate text-xs text-slate-500">{x.orgName ?? "—"} · {x.email} · {fmtDateTime(x.updatedAt)}</div>
            </button></li>))}
          </ul>
        )}
      </Card>
      <Card title={t.data ? `#${t.data.number} ${t.data.subject}` : "Select a ticket"}>
        {!sel ? <p className="text-sm text-slate-500">Choose a ticket on the left.</p> : t.isLoading ? <Loading /> : t.data && (
          <div className="space-y-3">
            {t.data.messages?.map((m) => <div key={m.id} className={`rounded-lg border p-3 text-sm ${m.isStaff ? "border-blue-200 bg-blue-50" : "border-slate-200"}`}><div className="mb-1 text-xs text-slate-500">{m.isStaff ? "Support" : m.authorName ?? "Customer"} · {fmtDateTime(m.createdAt)}</div><div className="whitespace-pre-wrap">{m.body}</div></div>)}
            <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
              <Textarea required rows={4} maxLength={10000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply to the customer (emailed to them)…" aria-label="Reply" />
              <div className="flex gap-2"><Select className="w-auto" value={next} onChange={(e) => setNext(e.target.value)} aria-label="Status after reply"><option value="pending">Waiting on customer</option><option value="open">Keep open</option><option value="resolved">Resolved</option><option value="closed">Closed</option></Select><Button type="submit" loading={send.isPending}>Send</Button></div>
            </form>
          </div>
        )}
      </Card>
    </div>
  );
}

export function Leads() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin", "leads"], queryFn: () => api.admin.leads() });
  const upd = useMutation({ mutationFn: (v: { id: string; status: string }) => api.admin.updateLead(v.id, v.status), onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "leads"] }), onError: (e) => toast(errorMessage(e), "error") });
  return (
    <Card title="Sales enquiries">
      {q.isLoading ? <Loading /> : !q.data?.items.length ? <p className="text-sm text-slate-500">No enquiries yet.</p> : (
        <ul className="divide-y">{q.data.items.map((l: any) => (
          <li key={l.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
            <div className="min-w-0 flex-1"><b>{l.name}</b> {l.company && <span>· {l.company}</span>} <span className="text-slate-500">· <a className="text-blue-600" href={`mailto:${l.email}`}>{l.email}</a>{l.phone && ` · ${l.phone}`} · {fmtDateTime(l.createdAt)}</span>{l.planInterest && <Badge tone="violet">{l.planInterest}</Badge>}<p className="mt-1 whitespace-pre-wrap text-slate-700">{l.message}</p></div>
            <Select className="w-auto" value={l.status} onChange={(e) => upd.mutate({ id: l.id, status: e.target.value })} aria-label="Lead status">{["new", "contacted", "qualified", "won", "lost"].map((x) => <option key={x}>{x}</option>)}</Select>
          </li>))}
        </ul>
      )}
    </Card>
  );
}

export function SettingsAdmin() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin", "settings"], queryFn: () => api.admin.settings() });
  const [v, setV] = useState<Record<string, any> | null>(null);
  useEffect(() => { if (q.data) setV(structuredClone(q.data)); }, [q.data]);
  const save = useMutation({ mutationFn: (key: string) => api.admin.saveSetting(key, v![key]), onSuccess: (_r, key) => { toast(`${key} settings saved`); qc.invalidateQueries({ queryKey: ["admin", "settings"] }); qc.invalidateQueries({ queryKey: ["site"] }); }, onError: (e) => toast(errorMessage(e), "error") });
  if (q.isLoading || !v) return <Loading />;
  const set = (key: string, k: string, val: unknown) => setV({ ...v, [key]: { ...v[key], [k]: val } });
  const saveBtn = (key: string) => <Button loading={save.isPending && save.variables === key} onClick={() => save.mutate(key)}>Save</Button>;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Brand & contact details" actions={saveBtn("brand")}>
        <div className="grid gap-3 sm:grid-cols-2">
          {[["name", "Product name"], ["supportEmail", "Support email"], ["salesEmail", "Sales email"], ["supportPhone", "Support phone"], ["taxPin", "KRA PIN (on invoices)"], ["address", "Address (on invoices)"]].map(([k, l]) => <Field key={k} label={l}><Input value={v.brand[k] ?? ""} onChange={(e) => set("brand", k, e.target.value)} /></Field>)}
        </div>
      </Card>
      <Card title="Announcement banner" actions={saveBtn("announcement")}>
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!v.announcement.enabled} onChange={(e) => set("announcement", "enabled", e.target.checked)} /> Show on the website and dashboard</label>
          <Field label="Text"><Input maxLength={300} value={v.announcement.text} onChange={(e) => set("announcement", "text", e.target.value)} /></Field>
          <Field label="Style"><Select value={v.announcement.tone} onChange={(e) => set("announcement", "tone", e.target.value)}><option value="info">Info</option><option value="warning">Warning</option><option value="success">Success</option></Select></Field>
        </div>
      </Card>
      <Card title="Billing rules" actions={saveBtn("billing")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Grace period (days)" hint="Paid features after a missed renewal"><Input type="number" min={0} max={60} value={v.billing.graceDays} onChange={(e) => set("billing", "graceDays", Number(e.target.value))} /></Field>
          <Field label="Renewal reminders (days before)" hint="Comma separated, e.g. 7,3,1"><Input value={(v.billing.renewalReminderDays ?? []).join(",")} onChange={(e) => set("billing", "renewalReminderDays", e.target.value.split(",").map((x) => Number(x.trim())).filter((n) => n > 0))} /></Field>
          <Field label="VAT included in prices (%)" hint="Shown on invoices. 0 if not VAT registered"><Input type="number" min={0} max={50} step="0.1" value={v.billing.vatRatePercent ?? 0} onChange={(e) => set("billing", "vatRatePercent", Number(e.target.value))} /></Field>
        </div>
      </Card>
      <Card title="Sign-ups & abuse" actions={<><Button variant="secondary" onClick={() => save.mutate("signup")}>Save sign-ups</Button>{saveBtn("abuse")}</>}>
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!v.signup.enabled} onChange={(e) => set("signup", "enabled", e.target.checked)} /> Allow new sign-ups</label>
          <Field label="Auto-suspend a code after this many open abuse reports" hint="0 turns auto-suspension off"><Input type="number" min={0} max={100} value={v.abuse.autoSuspendReports} onChange={(e) => set("abuse", "autoSuspendReports", Number(e.target.value))} /></Field>
        </div>
      </Card>
    </div>
  );
}

export function Health() {
  const q = useQuery({ queryKey: ["admin", "health"], queryFn: () => api.admin.health(), refetchInterval: 30_000 });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const h = q.data;
  const on = (b: boolean) => <Badge tone={b ? "green" : "amber"}>{b ? "configured" : "not configured"}</Badge>;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Status" value={<span className={h.status === "ok" ? "text-green-700" : "text-amber-600"}>{h.status}</span>} sub={`DB ${h.dbLatencyMs} ms`} />
        <Stat label="Jobs pending / running" value={`${fmtNum(h.pending_jobs)} / ${fmtNum(h.running_jobs)}`} sub={h.oldest_pending_seconds ? `oldest ${fmtNum(h.oldest_pending_seconds)} s` : undefined} />
        <Stat label="Failed jobs" value={fmtNum(h.failed_jobs)} />
        <Stat label="Emails queued / failed" value={`${fmtNum(h.email_queued)} / ${fmtNum(h.email_errors)}`} />
        <Stat label="Unprocessed webhooks" value={fmtNum(h.unprocessed_webhooks)} />
        <Stat label="Stale pending payments" value={fmtNum(h.stale_pending_payments)} />
        <Stat label="Database size" value={`${(toNum(h.db_bytes) / 1e6).toFixed(1)} MB`} />
        <Stat label="API process" value={`${fmtNum(h.process.rssMb)} MB`} sub={`up ${Math.round(h.process.uptimeSeconds / 3600)} h · ${h.process.node}`} />
      </div>
      <Card title="Integrations">
        <ul className="grid gap-2 text-sm sm:grid-cols-2">
          <li>Stripe card payments {on(h.providers.stripe)}</li>
          <li>M-Pesa Daraja {on(h.providers.mpesa)} <span className="text-slate-500">({h.providers.mpesaEnv})</span></li>
          <li>Email (SMTP) {on(h.providers.smtp)}</li>
          <li>GeoIP database {on(h.providers.geoip)}</li>
          <li>Redis (shared rate limits) {on(h.providers.redis)}</li>
          <li>File storage <Badge>{h.providers.storage}</Badge></li>
        </ul>
      </Card>
    </div>
  );
}
