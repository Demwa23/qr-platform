import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BillingInterval, Plan, Quote } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Confirm, ErrorBox, Field, Input, Loading, Modal, PageHeader, useToast } from "../components/ui";
import { IntervalToggle, kes, PlanCards, PlanComparison } from "../components/Plans";
import { errorMessage, fmtDate, fmtDateTime, fmtMoney, fmtNum, limitText, saveBlob } from "../lib/util";

type Checkout = { plan: Plan; interval: BillingInterval };

function UsageBar({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = limit < 0 ? 0 : limit === 0 ? 100 : Math.min(100, Math.round((used / limit) * 100));
  const tone = limit >= 0 && pct >= 100 ? "bg-red-500" : pct >= 80 ? "bg-amber-500" : "bg-blue-600";
  return (
    <div>
      <div className="flex justify-between text-sm"><span className="text-slate-600">{label}</span><span className="font-medium">{fmtNum(used)} / {limitText(limit)}</span></div>
      <div className="mt-1 h-2 rounded-full bg-slate-100"><div className={`h-2 rounded-full ${tone}`} style={{ width: `${limit < 0 ? 4 : pct}%` }} /></div>
    </div>
  );
}

const STATUS_TONE: Record<string, "green" | "amber" | "red" | "slate" | "blue"> = { active: "green", trialing: "blue", past_due: "amber", canceled: "slate", expired: "red", none: "slate" };

export default function Billing() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const sub = useQuery({ queryKey: ["subscription", s.org?.id], queryFn: () => api.subscription() });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api.plans() });
  const isOwner = s.can("billing:manage");
  const payments = useQuery({ queryKey: ["payments", s.org?.id], queryFn: () => api.payments(), enabled: isOwner });
  const invoices = useQuery({ queryKey: ["invoices", s.org?.id], queryFn: () => api.invoices(), enabled: isOwner });
  const [interval, setInterval_] = useState<BillingInterval>("month");
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [cancel, setCancel] = useState(false);
  const [downgrade, setDowngrade] = useState<Plan | null>(null);
  const [renewPhone, setRenewPhone] = useState<string | null>(null);

  const refresh = () => { ["subscription", "payments", "invoices"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); s.reload(); };

  // Returning from Stripe Checkout: only the verified webhook activates the plan, so poll until it shows.
  const status = params.get("status");
  useEffect(() => {
    if (status !== "success") { if (status === "cancelled") toast("Checkout cancelled"); return; }
    toast("Payment received. Confirming with the card processor…");
    let n = 0;
    const t = setInterval(() => { n++; refresh(); if (n > 10) clearInterval(t); }, 2000);
    setParams({}, { replace: true });
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => { const i = sub.data?.subscription.interval; if (i) setInterval_(i); }, [sub.data?.subscription.interval]);

  const portal = useMutation({ mutationFn: () => api.billingPortal(), onSuccess: (r) => { window.location.href = r.url; }, onError: (e) => toast(errorMessage(e), "error") });
  const doCancel = useMutation({ mutationFn: () => api.cancelSubscription(), onSuccess: () => { setCancel(false); toast("Your plan will end at the close of the current period"); refresh(); }, onError: (e) => toast(errorMessage(e), "error") });
  const resume = useMutation({ mutationFn: () => api.resumeSubscription(), onSuccess: () => { toast("Your plan will continue"); refresh(); }, onError: (e) => toast(errorMessage(e), "error") });
  const change = useMutation({ mutationFn: (p: Plan) => api.scheduleChange(p.id, interval), onSuccess: (r) => { setDowngrade(null); toast(`Change scheduled for ${fmtDate(r.effectiveAt)}`); refresh(); }, onError: (e) => toast(errorMessage(e), "error") });
  const autoRenew = useMutation({ mutationFn: (v: { enabled: boolean; phone?: string }) => api.setAutoRenew(v.enabled, v.phone), onSuccess: (_r, v) => { setRenewPhone(null); toast(v.enabled ? "Auto-renewal is on" : "Auto-renewal is off"); refresh(); }, onError: (e) => toast(errorMessage(e), "error") });
  const pdf = useMutation({ mutationFn: async (inv: { id: string; number: string }) => saveBlob(await api.invoicePdf(inv.id), `${inv.number}.pdf`), onError: (e) => toast(errorMessage(e), "error") });

  if (sub.isLoading || plans.isLoading) return <Loading />;
  if (sub.error) return <ErrorBox error={sub.error} onRetry={() => sub.refetch()} />;
  if (plans.error) return <ErrorBox error={plans.error} onRetry={() => plans.refetch()} />;
  const cur = sub.data!;
  const sb = cur.subscription;
  const providers = cur.providers;
  const paid = cur.plan.id !== "free";
  const list = plans.data!.items;
  const curIdx = list.findIndex((p) => p.id === cur.plan.id);
  const l = cur.plan.limits;
  const u = cur.usage;

  const action = (p: Plan) => {
    if (!isOwner) return null;
    const idx = list.findIndex((x) => x.id === p.id);
    const same = p.id === cur.plan.id;
    if (p.priceKes <= 0) {
      if (!paid) return <Button variant="secondary" className="w-full" disabled>Your current plan</Button>;
      return <Button variant="ghost" className="w-full" onClick={() => setDowngrade(p)}>Move to Free</Button>;
    }
    if (p.contactSales && !same) return (
      <div className="space-y-2">
        <Button className="w-full" onClick={() => setCheckout({ plan: p, interval })}>Upgrade to {p.name}</Button>
        <a href="/contact?topic=sales" className="block text-center text-sm text-blue-600 hover:underline">Contact Sales for custom pricing</a>
      </div>
    );
    if (same && sb.interval === interval) return <Button variant="secondary" className="w-full" onClick={() => setCheckout({ plan: p, interval })}>Renew now</Button>;
    if (paid && idx < curIdx) return <Button variant="ghost" className="w-full" onClick={() => setDowngrade(p)}>Downgrade at period end</Button>;
    return <Button className="w-full" onClick={() => setCheckout({ plan: p, interval })}>{same ? "Switch to annual" : `Upgrade to ${p.name}`}</Button>;
  };

  return (
    <>
      <PageHeader title="Billing & subscription" subtitle={isOwner ? "Manage your plan, payment method, invoices and receipts." : "Only workspace owners can change the plan."} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Current plan" className="lg:col-span-1">
          <div className="flex items-center gap-2"><span className="text-2xl font-bold">{cur.plan.name}</span><Badge tone={STATUS_TONE[sb.status] ?? "slate"}>{sb.status.replace("_", " ")}</Badge></div>
          {paid ? (
            <dl className="mt-3 space-y-1 text-sm text-slate-600">
              <div>Billed {sb.interval === "year" ? "annually" : "monthly"}{sb.provider ? ` via ${sb.provider === "mpesa" ? "M-Pesa" : sb.provider === "stripe" ? "card" : "manual invoice"}` : ""}</div>
              <div>{sb.cancelAtPeriodEnd ? "Ends" : "Renews"} on <b>{fmtDate(sb.currentPeriodEnd)}</b></div>
              {sb.graceEndsAt && <div className="text-amber-700">Grace period until {fmtDate(sb.graceEndsAt)}</div>}
              {sb.provider === "mpesa" && <div>Auto-renew: <b>{sb.autoRenew ? `on (${sb.renewalPhone ?? "phone on file"})` : "off"}</b></div>}
            </dl>
          ) : <p className="mt-2 text-sm text-slate-600">Free forever. Upgrade any time for editable codes, logos, analytics and more.</p>}
          {sb.pendingPlanId && <div className="mt-3 rounded-lg bg-blue-50 p-2 text-sm text-blue-900">Moving to <b>{sb.pendingPlanName ?? sb.pendingPlanId}</b> on {fmtDate(sb.currentPeriodEnd)}.</div>}
          {isOwner && paid && (
            <div className="mt-4 flex flex-wrap gap-2">
              {(sb.cancelAtPeriodEnd || sb.pendingPlanId) && <Button loading={resume.isPending} onClick={() => resume.mutate()}>Keep {cur.plan.name}</Button>}
              {sb.provider === "stripe" && providers.stripe && <Button variant="secondary" loading={portal.isPending} onClick={() => portal.mutate()}>Manage card</Button>}
              {sb.provider === "mpesa" && (sb.autoRenew
                ? <Button variant="secondary" loading={autoRenew.isPending} onClick={() => autoRenew.mutate({ enabled: false })}>Turn off auto-renew</Button>
                : <Button variant="secondary" onClick={() => setRenewPhone(sb.renewalPhone ?? "")}>Turn on auto-renew</Button>)}
              {!sb.cancelAtPeriodEnd && <Button variant="ghost" onClick={() => setCancel(true)}>Cancel plan</Button>}
            </div>
          )}
        </Card>
        <Card title="Usage this month" className="lg:col-span-2">
          <div className="grid gap-4 sm:grid-cols-2">
            <UsageBar label="Dynamic codes" used={u.dynamicQr} limit={l.maxDynamicQr} />
            <UsageBar label="Static codes" used={u.staticQr} limit={l.maxStaticQr} />
            <UsageBar label="Tracked scans" used={u.scansThisMonth} limit={l.monthlyScans} />
            <UsageBar label="Team members" used={u.members} limit={l.teamMembers} />
            <UsageBar label="Product pages" used={u.products ?? 0} limit={l.maxProducts} />
            <UsageBar label="Poll responses" used={u.pollResponsesThisMonth ?? 0} limit={l.pollResponsesPerMonth} />
            <UsageBar label="Menu orders" used={u.menuOrdersThisMonth ?? 0} limit={l.menuOrdersPerMonth} />
            <UsageBar label="Queue tickets" used={u.queueTicketsThisMonth ?? 0} limit={l.queueTicketsPerMonth} />
            <UsageBar label="SMS sent" used={u.smsThisMonth ?? 0} limit={l.smsPerMonth} />
            <UsageBar label="Stock items and assets" used={u.inventoryItems ?? 0} limit={l.inventoryItems} />
            <UsageBar label="Saved barcodes" used={u.barcodes ?? 0} limit={l.barcodes} />
            <UsageBar label="Event tickets" used={u.ticketsThisMonth ?? 0} limit={l.ticketsPerMonth} />
            <UsageBar label="Staff on attendance" used={u.attendanceStaff ?? 0} limit={l.attendanceStaff} />
            <UsageBar label="Product verification labels" used={u.verifySerials ?? 0} limit={l.verifySerials} />
            <UsageBar label="Loyalty members" used={u.loyaltyMembers ?? 0} limit={l.loyaltyMembers} />
            <UsageBar label="Reviews and complaints" used={u.feedbackThisMonth ?? 0} limit={l.feedbackPerMonth} />
            {l.maxBranches !== 0 && <UsageBar label="Branches" used={u.branches ?? 0} limit={l.maxBranches} />}
            {l.maxClients !== 0 && <UsageBar label="Client accounts" used={u.clients ?? 0} limit={l.maxClients} />}
            {l.apiAccess && <UsageBar label="API requests" used={u.apiRequestsThisMonth ?? 0} limit={l.apiRequestsPerMonth} />}
          </div>
        </Card>
      </div>

      {sb.status === "past_due" && <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Your renewal payment hasn't come through{sb.graceEndsAt ? `. Paid features stay on until ${fmtDate(sb.graceEndsAt)}` : ""}. Renew below to keep them.</div>}

      <div className="mb-4 mt-10 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Plans</h2>
        <IntervalToggle value={interval} onChange={setInterval_} />
      </div>
      {!providers.stripe && !providers.mpesa && isOwner && <p className="mb-3 rounded-lg bg-slate-100 p-3 text-sm text-slate-600">Online payments are not configured on this server yet. Contact support to upgrade.</p>}
      <PlanCards plans={list} interval={interval} currentId={cur.plan.id} action={action} />
      <div className="mt-6"><PlanComparison plans={list} /></div>

      {isOwner && (
        <>
          <Card title="Invoices & receipts" className="mt-8">
            {invoices.isLoading ? <Loading /> : !invoices.data?.items.length ? <p className="text-sm text-slate-500">No invoices yet. A receipt is issued for every confirmed payment.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">Invoice</th><th>Date</th><th>Plan</th><th>Period</th><th>Total</th><th>Status</th><th /></tr></thead>
                  <tbody>{invoices.data.items.map((i) => (
                    <tr key={i.id} className="border-b border-slate-100">
                      <td className="py-2 font-mono text-xs">{i.number}</td><td>{fmtDate(i.issuedAt)}</td>
                      <td className="capitalize">{i.planId} · {i.interval === "year" ? "annual" : "monthly"}</td>
                      <td>{fmtDate(i.periodStart)} – {fmtDate(i.periodEnd)}</td>
                      <td>{fmtMoney(i.total, i.currency)}{i.refunded > 0 && <span className="text-xs text-slate-500"> ({fmtMoney(i.refunded, i.currency)} refunded)</span>}</td>
                      <td><Badge tone={i.status === "paid" ? "green" : "amber"}>{i.status.replace("_", " ")}</Badge></td>
                      <td className="text-right"><Button variant="ghost" loading={pdf.isPending && pdf.variables?.id === i.id} onClick={() => pdf.mutate(i)}>Download PDF</Button></td>
                    </tr>))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card title="Payment history" className="mt-6">
            {payments.isLoading ? <Loading /> : !payments.data?.items.length ? <p className="text-sm text-slate-500">No payments yet.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">Date</th><th>Plan</th><th>Method</th><th>Amount</th><th>Status</th><th>Reference</th></tr></thead>
                  <tbody>{payments.data.items.map((p) => (
                    <tr key={p.id} className="border-b border-slate-100">
                      <td className="py-2">{fmtDateTime(p.createdAt)}</td><td className="capitalize">{p.planId}{p.interval === "year" ? " (annual)" : ""}</td>
                      <td>{p.provider === "mpesa" ? "M-Pesa" : p.provider === "stripe" ? "Card" : "Manual"}</td>
                      <td>{fmtMoney(p.amount, p.currency)}{(p.discountAmount ?? 0) + (p.creditAmount ?? 0) > 0 && <span className="text-xs text-slate-500"> after {fmtMoney((p.discountAmount ?? 0) + (p.creditAmount ?? 0), p.currency)} off</span>}</td>
                      <td><Badge tone={p.status === "succeeded" ? "green" : p.status === "failed" || p.status === "canceled" ? "red" : p.status === "pending" ? "amber" : "slate"}>{p.status.replace("_", " ")}</Badge>{p.failureReason && <div className="text-xs text-red-600">{p.failureReason}</div>}</td>
                      <td className="font-mono text-xs">{p.providerRef || p.reference}</td>
                    </tr>))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      <CheckoutModal checkout={checkout} providers={providers} onClose={() => setCheckout(null)} onDone={refresh} />
      <Confirm open={cancel} onClose={() => setCancel(false)} title="Cancel your plan?" confirmLabel="Cancel plan" danger loading={doCancel.isPending} onConfirm={() => doCancel.mutate()}
        message={<>Your {cur.plan.name} features stay active until {fmtDate(sb.currentPeriodEnd)}. After that the workspace moves to Free. Codes keep working; dynamic codes above the Free limit become read-only.</>} />
      <Confirm open={!!downgrade} onClose={() => setDowngrade(null)} title={`Move to ${downgrade?.name}?`} confirmLabel="Schedule change" loading={change.isPending} onConfirm={() => change.mutate(downgrade!)}
        message={<>You keep {cur.plan.name} until {fmtDate(sb.currentPeriodEnd)}. Then the workspace moves to {downgrade?.name} and its limits apply. Nothing is deleted.</>} />
      <Modal open={renewPhone !== null} onClose={() => setRenewPhone(null)} title="Turn on M-Pesa auto-renewal">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); autoRenew.mutate({ enabled: true, phone: renewPhone || undefined }); }}>
          <p className="text-sm text-slate-600">A few days before {fmtDate(sb.currentPeriodEnd)} we'll send an M-Pesa payment request to this number. Nothing is charged until you enter your PIN.</p>
          <Field label="Safaricom number"><Input type="tel" required value={renewPhone ?? ""} onChange={(e) => setRenewPhone(e.target.value)} placeholder="0712 345 678" /></Field>
          <Button type="submit" className="w-full" loading={autoRenew.isPending}>Turn on auto-renew</Button>
        </form>
      </Modal>
    </>
  );
}

function QuoteLines({ q }: { q: Quote }) {
  const m = (n: number) => fmtMoney(n, q.currency);
  return (
    <dl className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
      <div className="flex justify-between"><dt>{q.interval === "year" ? "Annual" : "Monthly"} price</dt><dd>{m(q.listAmount)}</dd></div>
      {q.discountAmount > 0 && <div className="flex justify-between text-green-700"><dt>Promotion {q.promotion?.code}</dt><dd>−{m(q.discountAmount)}</dd></div>}
      {q.creditAmount > 0 && <div className="flex justify-between text-green-700"><dt>Credit for unused time</dt><dd>−{m(q.creditAmount)}</dd></div>}
      <div className="flex justify-between border-t pt-1 font-semibold"><dt>Due today</dt><dd>{m(q.amount)}</dd></div>
      <div className="text-xs text-slate-500">{q.kind === "renewal" ? "Extends" : "Paid through"} {fmtDate(q.periodEnd)}</div>
    </dl>
  );
}

function CheckoutModal({ checkout, providers, onClose, onDone }: { checkout: Checkout | null; providers: { stripe: boolean; mpesa: boolean }; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [method, setMethod] = useState<"mpesa" | "stripe">("mpesa");
  const [promo, setPromo] = useState("");
  const [applied, setApplied] = useState("");
  const [phone, setPhone] = useState("");
  const [auto, setAuto] = useState(true);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = !!checkout;
  useEffect(() => { if (open) { setMethod(providers.mpesa ? "mpesa" : "stripe"); setPromo(""); setApplied(""); setPaymentId(null); setMsg(null); } }, [open, providers.mpesa]);
  const currency = method === "stripe" ? "usd" : "KES";
  const q = useQuery({
    queryKey: ["quote", checkout?.plan.id, checkout?.interval, applied, currency],
    queryFn: () => api.quote(checkout!.plan.id, checkout!.interval, applied || undefined, currency),
    enabled: open && !paymentId, retry: false,
  });
  const poll = useQuery({
    queryKey: ["payment", paymentId], queryFn: () => api.payment(paymentId!), enabled: !!paymentId,
    refetchInterval: (x) => (x.state.data && x.state.data.status !== "pending" ? false : 3000),
  });
  const st = poll.data?.status;
  useEffect(() => { if (st === "succeeded") { toast("Payment confirmed. Your plan is active."); onDone(); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [st]);
  if (!checkout) return null;
  const { plan, interval } = checkout;
  const none = !providers.mpesa && !providers.stripe;

  const pay = async () => {
    setBusy(true);
    try {
      const r = method === "stripe" ? await api.checkoutStripe(plan.id, interval, applied || undefined) : await api.checkoutMpesa(plan.id, phone, interval, applied || undefined, auto);
      if (r.url) { window.location.href = r.url; return; }
      if (r.status === "succeeded") { toast(`${plan.name} is active`); onDone(); onClose(); return; }
      if (r.status === "scheduled") { toast(`Change scheduled for ${fmtDate(r.effectiveAt)}`); onDone(); onClose(); return; }
      setPaymentId(r.paymentId ?? null); setMsg(r.message ?? null);
    } catch (err) { toast(errorMessage(err), "error"); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={`${plan.name} · ${interval === "year" ? "annual" : "monthly"}`}>
      {paymentId ? (
        <div className="space-y-3 text-center text-sm">
          {st === "succeeded" ? <p className="text-lg font-semibold text-green-700">✓ Payment confirmed by M-Pesa</p>
            : st === "failed" || st === "canceled" ? <p className="text-red-700">Payment was not completed{poll.data?.failureReason ? `: ${poll.data.failureReason}` : ""}.</p>
            : <><Loading label="Check your phone and enter your M-Pesa PIN…" /><p className="text-slate-500">{msg}</p><p className="text-xs text-slate-400">Your plan activates only after Safaricom confirms the payment to our server.</p></>}
          <Button variant="secondary" onClick={onClose}>{st === "pending" || !st ? "Close (we'll keep checking)" : "Close"}</Button>
        </div>
      ) : none ? <p className="text-sm text-slate-600">Online payments are not configured yet. Please <a className="text-blue-600 underline" href="/contact?topic=sales">contact us</a> to upgrade.</p> : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); pay(); }}>
          {providers.mpesa && providers.stripe && (
            <div className="grid grid-cols-2 gap-2">
              {(["mpesa", "stripe"] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMethod(m)} className={`rounded-lg border p-3 text-sm font-medium ${method === m ? "border-blue-600 bg-blue-50 text-blue-800" : "border-slate-200"}`}>{m === "mpesa" ? "M-Pesa" : "Card"}</button>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <Input placeholder="Promo code" value={promo} onChange={(e) => setPromo(e.target.value.toUpperCase())} />
            <Button type="button" variant="secondary" disabled={!promo.trim() || promo === applied} onClick={() => setApplied(promo.trim())}>Apply</Button>
          </div>
          {q.isLoading ? <Loading label="Calculating price…" /> : q.error ? <p className="text-sm text-red-600">{errorMessage(q.error)}{applied && <button type="button" className="ml-2 underline" onClick={() => { setApplied(""); setPromo(""); }}>Remove code</button>}</p> : q.data && <QuoteLines q={q.data} />}
          {method === "mpesa" && (
            <>
              <Field label="Safaricom number" hint="You'll get an M-Pesa prompt on this phone."><Input type="tel" required placeholder="0712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Send me a renewal prompt before the period ends</label>
            </>
          )}
          {method === "stripe" && <p className="text-xs text-slate-500">You'll be taken to a secure Stripe page. Card plans renew automatically and can be cancelled any time.</p>}
          <Button type="submit" className="w-full" loading={busy} disabled={!q.data}>
            {q.data?.amount === 0 ? "Activate" : method === "mpesa" ? `Pay ${q.data ? kes(q.data.amount) : ""} with M-Pesa` : "Continue to card payment"}
          </Button>
        </form>
      )}
    </Modal>
  );
}
