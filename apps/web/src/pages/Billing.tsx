import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Plan } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Confirm, ErrorBox, Field, Input, Loading, Modal, PageHeader, Stat, useToast } from "../components/ui";
import { errorMessage, fmtDate, fmtDateTime, fmtMoney, fmtNum, limitText } from "../lib/util";

function features(p: Plan) {
  const l = p.limits;
  return [
    `${limitText(l.maxDynamicQr)} dynamic codes`,
    `${limitText(l.maxStaticQr)} static codes`,
    `${limitText(l.monthlyScans)} tracked scans / month`,
    l.bulkMaxRows > 0 ? `Bulk generation (${fmtNum(l.bulkMaxRows)} rows/job)` : "No bulk generation",
    l.customLogo ? "Logos in codes" : "No logos",
    `${limitText(l.teamMembers)} team member${l.teamMembers === 1 ? "" : "s"}`,
    l.apiAccess ? "API access" : "No API access",
    `${l.analyticsRetentionDays} days of analytics history`,
  ];
}

export default function Billing() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const sub = useQuery({ queryKey: ["subscription", s.org?.id], queryFn: () => api.subscription() });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api.plans() });
  const isOwner = s.can("billing:manage");
  const payments = useQuery({ queryKey: ["payments", s.org?.id], queryFn: () => api.payments(), enabled: isOwner });
  const [mpesaPlan, setMpesaPlan] = useState<Plan | null>(null);
  const [cancel, setCancel] = useState(false);

  // Returning from Stripe Checkout: the webhook activates the plan; poll briefly until it shows.
  const status = params.get("status");
  useEffect(() => {
    if (status !== "success") { if (status === "cancelled") toast("Checkout cancelled"); return; }
    toast("Payment received. Activating your plan…");
    let n = 0;
    const t = setInterval(async () => {
      n++;
      await qc.invalidateQueries({ queryKey: ["subscription"] });
      await qc.invalidateQueries({ queryKey: ["payments"] });
      if (n > 10) clearInterval(t);
    }, 2000);
    setParams({}, { replace: true });
    s.reload();
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const stripe = useMutation({ mutationFn: (planId: string) => api.checkoutStripe(planId), onSuccess: (r) => { window.location.href = r.url; }, onError: (e) => toast(errorMessage(e), "error") });
  const portal = useMutation({ mutationFn: () => api.billingPortal(), onSuccess: (r) => { window.location.href = r.url; }, onError: (e) => toast(errorMessage(e), "error") });
  const doCancel = useMutation({ mutationFn: () => api.cancelSubscription(), onSuccess: () => { setCancel(false); toast("Your plan will end at the close of the current period"); qc.invalidateQueries({ queryKey: ["subscription"] }); }, onError: (e) => toast(errorMessage(e), "error") });

  if (sub.isLoading || plans.isLoading) return <Loading />;
  if (sub.error) return <ErrorBox error={sub.error} />;
  const cur = sub.data!;
  const providers = cur.providers;
  const paid = cur.plan.id !== "free";

  return (
    <>
      <PageHeader title="Billing & plan" subtitle={isOwner ? undefined : "Only workspace owners can change the plan."} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Current plan" value={cur.plan.name} sub={paid ? `${cur.subscription.status}${cur.subscription.currentPeriodEnd ? ` · ${cur.subscription.cancelAtPeriodEnd ? "ends" : "renews"} ${fmtDate(cur.subscription.currentPeriodEnd)}` : ""}` : "Free forever"} />
        <Stat label="Dynamic codes" value={`${fmtNum(cur.usage.dynamicQr)} / ${limitText(cur.plan.limits.maxDynamicQr)}`} />
        <Stat label="Scans this month" value={`${fmtNum(cur.usage.scansThisMonth)} / ${limitText(cur.plan.limits.monthlyScans)}`} />
        <Stat label="Team members" value={`${fmtNum(cur.usage.members)} / ${limitText(cur.plan.limits.teamMembers)}`} />
      </div>
      {cur.subscription.status === "past_due" && <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Your payment is overdue. Renew to keep your paid features.</div>}
      {isOwner && paid && (
        <div className="mt-4 flex flex-wrap gap-2">
          {cur.subscription.provider === "stripe" && providers.stripe && <Button variant="secondary" loading={portal.isPending} onClick={() => portal.mutate()}>Manage card & invoices</Button>}
          {!cur.subscription.cancelAtPeriodEnd && <Button variant="ghost" onClick={() => setCancel(true)}>Cancel plan</Button>}
        </div>
      )}

      <h2 className="mb-3 mt-8 text-lg font-semibold">Plans</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {plans.data!.items.map((p) => {
          const current = p.id === cur.plan.id;
          return (
            <div key={p.id} className={`flex flex-col rounded-xl border bg-white p-5 shadow-sm ${current ? "border-blue-600 ring-1 ring-blue-600" : "border-slate-200"}`}>
              <div className="flex items-center justify-between"><h3 className="text-lg font-bold">{p.name}</h3>{current && <Badge tone="blue">Current</Badge>}</div>
              <p className="mt-1 text-sm text-slate-500">{p.description}</p>
              <div className="mt-4"><span className="text-3xl font-bold">{p.priceUsdCents ? fmtMoney(p.priceUsdCents, "usd") : "Free"}</span>{p.priceUsdCents > 0 && <span className="text-slate-500"> /month</span>}</div>
              {p.priceKes > 0 && <div className="text-sm text-slate-500">or KES {fmtNum(p.priceKes)} / 30 days via M-Pesa</div>}
              <ul className="mt-4 flex-1 space-y-1.5 text-sm">{features(p).map((f) => <li key={f}>✓ {f}</li>)}</ul>
              {isOwner && p.priceUsdCents > 0 && (
                <div className="mt-5 space-y-2">
                  {providers.stripe && !(current && cur.subscription.provider === "stripe") && <Button className="w-full" loading={stripe.isPending && stripe.variables === p.id} onClick={() => stripe.mutate(p.id)}>Pay by card</Button>}
                  {providers.mpesa && <Button variant="secondary" className="w-full" onClick={() => setMpesaPlan(p)}>{current ? "Renew with M-Pesa" : "Pay with M-Pesa"}</Button>}
                  {!providers.stripe && !providers.mpesa && <p className="text-center text-xs text-slate-500">Online payments are not configured yet. Contact support to upgrade.</p>}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {isOwner && (
        <Card title="Payment history" className="mt-8">
          {payments.isLoading ? <Loading /> : !payments.data?.items.length ? <p className="text-sm text-slate-500">No payments yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">Date</th><th>Plan</th><th>Method</th><th>Amount</th><th>Status</th><th>Reference</th></tr></thead>
                <tbody>
                  {payments.data.items.map((p) => (
                    <tr key={p.id} className="border-b border-slate-100">
                      <td className="py-2">{fmtDateTime(p.createdAt)}</td><td className="capitalize">{p.planId}</td><td className="capitalize">{p.provider === "mpesa" ? "M-Pesa" : p.provider}</td>
                      <td>{fmtMoney(p.amount, p.currency)}</td>
                      <td><Badge tone={p.status === "succeeded" ? "green" : p.status === "failed" ? "red" : "amber"}>{p.status}</Badge></td>
                      <td className="font-mono text-xs">{p.providerRef}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      <MpesaModal plan={mpesaPlan} onClose={() => setMpesaPlan(null)} />
      <Confirm open={cancel} onClose={() => setCancel(false)} title="Cancel your plan?" confirmLabel="Cancel plan" danger loading={doCancel.isPending} onConfirm={() => doCancel.mutate()}
        message={<>Your {cur.plan.name} features stay active until {fmtDate(cur.subscription.currentPeriodEnd)}. After that the workspace moves to Free. Codes keep working; dynamic codes above the Free limit become read-only.</>} />
    </>
  );
}

function MpesaModal({ plan, onClose }: { plan: Plan | null; onClose: () => void }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [phone, setPhone] = useState("");
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const poll = useQuery({
    queryKey: ["payment", paymentId],
    queryFn: () => api.payment(paymentId!),
    enabled: !!paymentId,
    refetchInterval: (q) => (q.state.data && q.state.data.status !== "pending" ? false : 3000),
  });
  const st = poll.data?.status;
  useEffect(() => {
    if (st === "succeeded") { toast("Payment confirmed. Your plan is active."); qc.invalidateQueries({ queryKey: ["subscription"] }); qc.invalidateQueries({ queryKey: ["payments"] }); s.reload(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st]);
  const close = () => { setPaymentId(null); setMsg(null); onClose(); };
  return (
    <Modal open={!!plan} onClose={close} title={`Pay for ${plan?.name} with M-Pesa`}>
      {!paymentId ? (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try { const r = await api.checkoutMpesa(plan!.id, phone); setPaymentId(r.paymentId); setMsg(r.message); } catch (err) { toast(errorMessage(err), "error"); } finally { setBusy(false); }
        }}>
          <p className="text-sm text-slate-600">KES {fmtNum(plan?.priceKes ?? 0)} for 30 days. We'll send a payment request to your phone.</p>
          <Field label="Safaricom number"><Input type="tel" required placeholder="0712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Button type="submit" className="w-full" loading={busy}>Send payment request</Button>
        </form>
      ) : (
        <div className="space-y-3 text-center text-sm">
          {st === "succeeded" ? <p className="text-lg font-semibold text-green-700">✓ Payment received</p>
            : st === "failed" ? <p className="text-red-700">Payment was not completed{(poll.data as any)?.failureReason ? `: ${(poll.data as any).failureReason}` : ""}.</p>
            : <><Loading label="Waiting for you to confirm on your phone…" /><p className="text-slate-500">{msg}</p></>}
          <Button variant="secondary" onClick={close}>{st === "pending" || !st ? "Close (we'll keep checking)" : "Close"}</Button>
        </div>
      )}
    </Modal>
  );
}
