import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useRef, useState } from "react";
import { Alert, Linking, Pressable, ScrollView, Switch, Text, View } from "react-native";
import type { BillingInterval, Plan, Quote } from "@qr/shared";
import { Badge, Button, Card, Chip, ErrorBox, Field, Input, Loading, s } from "../components/ui";
import { api, errorMessage, useSession } from "../lib/session";
import { downloadAndShare, fmtDate, fmtMoney, limitText } from "../lib/util";

const kes = (n: number) => `KSh ${n.toLocaleString()}`;
const price = (p: Plan, i: BillingInterval) => (p.priceKes <= 0 ? "Free" : i === "year" && p.priceKesAnnual > 0 ? `${kes(p.priceKesAnnual)} / year` : `${kes(p.priceKes)}${p.contactSales ? "+" : ""} / month`);

/**
 * Plans (monthly/annual), price quotes with promo codes and upgrade credit, M-Pesa STK push with status polling,
 * card checkout in an in-app browser, scheduled downgrades, cancel/resume, auto-renew, invoices (PDF) and history.
 * A plan only activates when the server has verified the payment with the provider.
 */
export default function Billing() {
  const qc = useQueryClient();
  const { org } = useSession();
  const canManage = org?.role === "owner";
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api.plans() });
  const sub = useQuery({ queryKey: ["subscription"], queryFn: () => api.subscription() });
  const payments = useQuery({ queryKey: ["payments"], queryFn: () => api.payments(), enabled: canManage });
  const invoices = useQuery({ queryKey: ["invoices"], queryFn: () => api.invoices(), enabled: canManage });
  const [intervalPick, setInterval_] = useState<BillingInterval | null>(null);
  const interval: BillingInterval = intervalPick ?? sub.data?.subscription.interval ?? "month";
  const [chosen, setChosen] = useState<Plan | null>(null);
  const [promo, setPromo] = useState("");
  const [applied, setApplied] = useState("");
  const [phone, setPhone] = useState("");
  const [autoRenew, setAutoRenew] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<{ id: string; message: string } | null>(null);
  const polls = useRef(0);

  const refreshAll = () => Promise.all(["subscription", "payments", "invoices", "overview", "org"].map((k) => qc.invalidateQueries({ queryKey: [k] })));

  // Price for the chosen plan (KES for M-Pesa), including promotions and credit for unused time.
  const quoteQ = useQuery({
    queryKey: ["quote", chosen?.id, interval, applied], queryFn: () => api.quote(chosen!.id, interval, applied || undefined, "KES"), enabled: !!chosen, retry: false,
  });
  const quote: Quote | null = chosen ? quoteQ.data ?? null : null;
  const quoteErr = chosen && quoteQ.isError ? errorMessage(quoteQ.error) : null;

  // Poll the M-Pesa payment until the verified callback (or STK query) settles it; give up after ~2 minutes.
  useEffect(() => {
    if (!pending) return;
    polls.current = 0;
    const t = setInterval(async () => {
      polls.current += 1;
      try {
        const p = await api.payment(pending.id);
        if (p.status !== "pending" || polls.current > 40) {
          clearInterval(t);
          setPending(null);
          await refreshAll();
          if (p.status === "succeeded") Alert.alert("Payment confirmed", "Safaricom confirmed your payment. Your plan is active.");
          else if (p.status === "failed" || p.status === "canceled") Alert.alert("Payment not completed", p.failureReason ?? "The M-Pesa payment did not complete.");
          else Alert.alert("Still waiting", "We haven't heard back from M-Pesa yet. Check payment history in a few minutes.");
        }
      } catch { /* transient; keep polling */ }
    }, 3000);
    return () => clearInterval(t);
  }, [pending?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (plans.isPending || sub.isPending) return <Loading />;
  if (plans.isError || sub.isError) return <View style={s.scroll}><ErrorBox message={errorMessage(plans.error ?? sub.error)} onRetry={() => { plans.refetch(); sub.refetch(); }} /></View>;
  const providers = plans.data.providers;
  const current = sub.data;
  const cs = current.subscription;
  const paid = current.plan.id !== "free";
  const list = plans.data.items;
  const curIdx = list.findIndex((p) => p.id === current.plan.id);
  const choose = (p: Plan) => { setChosen(p); setPromo(""); setApplied(""); };

  const payMpesa = async () => {
    if (!chosen) return;
    setBusy("mpesa");
    try {
      const r = await api.checkoutMpesa(chosen.id, phone.trim(), interval, applied || undefined, autoRenew);
      setChosen(null);
      if (r.status === "succeeded") { await refreshAll(); Alert.alert("Plan active", `${chosen.name} is now active.`); }
      else if (r.status === "scheduled") { await refreshAll(); Alert.alert("Change scheduled", `Your plan changes on ${fmtDate(r.effectiveAt)}.`); }
      else if (r.paymentId) setPending({ id: r.paymentId, message: r.message ?? "Check your phone and enter your M-Pesa PIN." });
    } catch (e) { Alert.alert("M-Pesa request failed", errorMessage(e)); }
    finally { setBusy(null); }
  };

  const payCard = async () => {
    if (!chosen) return;
    setBusy("card");
    try {
      const r = await api.checkoutStripe(chosen.id, interval, applied || undefined);
      setChosen(null);
      if (r.url) await WebBrowser.openBrowserAsync(r.url);
      await refreshAll();
    } catch (e) { Alert.alert("Checkout failed", errorMessage(e)); }
    finally { setBusy(null); }
  };

  const downgrade = (p: Plan) => Alert.alert(`Move to ${p.name}?`, `You keep ${current.plan.name} until ${fmtDate(cs.currentPeriodEnd)}, then move to ${p.name}. Nothing is deleted.`, [
    { text: "Not now", style: "cancel" },
    { text: "Schedule change", onPress: async () => { try { const r = await api.scheduleChange(p.id, interval); await refreshAll(); Alert.alert("Change scheduled", `Effective ${fmtDate(r.effectiveAt)}.`); } catch (e) { Alert.alert("Could not schedule", errorMessage(e)); } } },
  ]);

  const cancel = () => Alert.alert("Cancel subscription?", "You keep your plan until the end of the paid period, then move to Free.", [
    { text: "Keep plan", style: "cancel" },
    { text: "Cancel subscription", style: "destructive", onPress: async () => { try { await api.cancelSubscription(); await refreshAll(); } catch (e) { Alert.alert("Could not cancel", errorMessage(e)); } } },
  ]);

  const resume = async () => { try { await api.resumeSubscription(); await refreshAll(); } catch (e) { Alert.alert("Could not resume", errorMessage(e)); } };
  const toggleAutoRenew = async (on: boolean) => {
    try { await api.setAutoRenew(on, on ? (cs.renewalPhone ?? (phone.trim() || undefined)) : undefined); await refreshAll(); }
    catch (e) { Alert.alert("Could not update auto-renew", errorMessage(e)); }
  };

  const action = (p: Plan, idx: number) => {
    if (!canManage) return null;
    const same = p.id === current.plan.id;
    if (p.priceKes <= 0) return paid ? <Button title="Move to Free at period end" variant="secondary" onPress={() => downgrade(p)} style={{ marginTop: 10 }} /> : null;
    if (paid && idx < curIdx) return <Button title="Downgrade at period end" variant="secondary" onPress={() => downgrade(p)} style={{ marginTop: 10 }} />;
    const label = same ? (cs.interval === interval ? "Renew now" : "Switch to annual") : `Upgrade to ${p.name}`;
    return (
      <View style={{ marginTop: 10, gap: 8 }}>
        <Button title={label} onPress={() => choose(p)} />
        {p.contactSales && <Button title="Contact Sales" variant="secondary" onPress={() => api.site().then((site) => Linking.openURL(`mailto:${site.brand.salesEmail}?subject=${encodeURIComponent(`${p.name} plan`)}`)).catch((e) => Alert.alert("Error", errorMessage(e)))} />}
      </View>
    );
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
      <Card>
        <View style={[s.row, { justifyContent: "space-between" }]}><Text style={s.h2}>{current.plan.name}</Text><Badge label={cs.status.replace("_", " ")} tone={cs.status === "active" ? "success" : cs.status === "past_due" ? "warn" : "neutral"} /></View>
        {paid && cs.currentPeriodEnd && <Text style={s.hint}>{cs.interval === "year" ? "Annual" : "Monthly"} · {cs.cancelAtPeriodEnd ? "ends" : "renews"} {fmtDate(cs.currentPeriodEnd)}{cs.provider ? ` · ${cs.provider === "mpesa" ? "M-Pesa" : cs.provider === "stripe" ? "card" : "invoice"}` : ""}</Text>}
        {cs.graceEndsAt && <Text style={s.error}>Payment overdue. Paid features stay on until {fmtDate(cs.graceEndsAt)}.</Text>}
        {cs.pendingPlanId && <Text style={s.hint}>Moving to {cs.pendingPlanName ?? cs.pendingPlanId} on {fmtDate(cs.currentPeriodEnd)}.</Text>}
        <Text style={[s.hint, { marginTop: 6 }]}>{current.usage.dynamicQr} / {limitText(current.plan.limits.maxDynamicQr)} dynamic codes · {current.usage.scansThisMonth.toLocaleString()} / {limitText(current.plan.limits.monthlyScans)} scans this month</Text>
        {canManage && paid && cs.provider === "mpesa" && (
          <Pressable style={[s.row, { justifyContent: "space-between", marginTop: 8 }]} onPress={() => toggleAutoRenew(!cs.autoRenew)}>
            <Text style={s.p}>M-Pesa renewal prompt</Text><Switch value={!!cs.autoRenew} onValueChange={toggleAutoRenew} accessibilityLabel="Auto-renew" />
          </Pressable>
        )}
        {canManage && paid && (cs.cancelAtPeriodEnd || cs.pendingPlanId) && <Button title={`Keep ${current.plan.name}`} onPress={resume} style={{ marginTop: 8 }} />}
        {canManage && paid && !cs.cancelAtPeriodEnd && <Button title="Cancel subscription" variant="secondary" onPress={cancel} style={{ marginTop: 8 }} />}
      </Card>
      {pending && <Card style={{ backgroundColor: "#eff6ff", borderColor: "#bfdbfe" }}><Text style={s.p}>{pending.message}</Text><Text style={s.hint}>Your plan activates once Safaricom confirms the payment to our server.</Text><Loading /></Card>}
      {!canManage && <Text style={[s.hint, { marginBottom: 8 }]}>Only the workspace owner can change the plan.</Text>}
      <View style={[s.wrap, { marginBottom: 8 }]}>
        <Chip label="Monthly" active={interval === "month"} onPress={() => setInterval_("month")} />
        <Chip label="Annual · 2 months free" active={interval === "year"} onPress={() => setInterval_("year")} />
      </View>
      {list.map((p, idx) => {
        const isCurrent = p.id === current.plan.id;
        return (
          <Card key={p.id} style={isCurrent ? { borderColor: "#2563eb", borderWidth: 2 } : undefined}>
            <View style={[s.row, { justifyContent: "space-between" }]}><Text style={s.h2}>{p.name}</Text>{isCurrent && <Badge label="Current" tone="info" />}</View>
            <Text style={[s.p, { fontWeight: "700" }]}>{price(p, interval)}</Text>
            <Text style={[s.hint, { marginBottom: 6 }]}>{p.tagline || p.description}</Text>
            {(p.highlights.length ? p.highlights : [`${limitText(p.limits.maxDynamicQr)} dynamic codes`]).map((h) => <Text key={h} style={s.hint}>✓ {h}</Text>)}
            {action(p, idx)}
            {chosen?.id === p.id && (
              <View style={{ marginTop: 12, borderTopWidth: 1, borderColor: "#e2e8f0", paddingTop: 12 }}>
                <View style={[s.row, { gap: 8 }]}>
                  <View style={{ flex: 1 }}><Input value={promo} onChangeText={(t) => setPromo(t.toUpperCase())} placeholder="Promo code" autoCapitalize="characters" accessibilityLabel="Promo code" /></View>
                  <Button title="Apply" variant="secondary" onPress={() => setApplied(promo.trim())} disabled={!promo.trim()} />
                </View>
                {quoteErr && <Text style={s.error}>{quoteErr}</Text>}
                {quote && (
                  <View style={{ marginVertical: 8 }}>
                    <Text style={s.p}>Price: {kes(quote.listAmount)}</Text>
                    {quote.discountAmount > 0 && <Text style={[s.p, { color: "#15803d" }]}>Promotion {quote.promotion?.code}: −{kes(quote.discountAmount)}</Text>}
                    {quote.creditAmount > 0 && <Text style={[s.p, { color: "#15803d" }]}>Credit for unused time: −{kes(quote.creditAmount)}</Text>}
                    <Text style={[s.p, { fontWeight: "700" }]}>Due today: {kes(quote.amount)}</Text>
                    <Text style={s.hint}>Paid through {fmtDate(quote.periodEnd)}</Text>
                  </View>
                )}
                {!providers.mpesa && !providers.stripe && <Text style={s.error}>Payments are not configured on this server yet.</Text>}
                {providers.mpesa && (
                  <>
                    <Field label="M-Pesa phone number" hint="You'll get a prompt on this phone to enter your PIN"><Input value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="07XX XXX XXX" accessibilityLabel="M-Pesa phone number" /></Field>
                    <Pressable style={[s.row, { justifyContent: "space-between", marginBottom: 8 }]} onPress={() => setAutoRenew(!autoRenew)}>
                      <Text style={s.p}>Send me a renewal prompt</Text><Switch value={autoRenew} onValueChange={setAutoRenew} accessibilityLabel="Renewal prompt" />
                    </Pressable>
                    <Button title={quote ? (quote.amount === 0 ? "Activate" : `Pay ${kes(quote.amount)} with M-Pesa`) : "Pay with M-Pesa"} onPress={payMpesa} loading={busy === "mpesa"} disabled={!quote || (quote.amount > 0 && phone.replace(/\D/g, "").length < 9)} />
                  </>
                )}
                {providers.stripe && <Button title="Pay by card" variant="secondary" onPress={payCard} loading={busy === "card"} disabled={!quote} style={{ marginTop: 8 }} />}
                <Button title="Back" variant="secondary" onPress={() => setChosen(null)} style={{ marginTop: 8 }} />
              </View>
            )}
          </Card>
        );
      })}
      {canManage && (
        <Card>
          <Text style={s.h2}>Invoices & receipts</Text>
          {invoices.isError && <ErrorBox message={errorMessage(invoices.error)} />}
          {invoices.data?.items.length === 0 && <Text style={s.hint}>No invoices yet.</Text>}
          {invoices.data?.items.map((i) => (
            <Pressable key={i.id} onPress={() => downloadAndShare(`/billing/invoices/${i.id}/pdf`, `${i.number}.pdf`, "pdf").catch((e) => Alert.alert("Download failed", errorMessage(e)))} style={[s.row, { justifyContent: "space-between", paddingVertical: 8 }]} accessibilityRole="button" accessibilityLabel={`Download invoice ${i.number}`}>
              <Text style={s.p}>{fmtDate(i.issuedAt)} · {i.number}</Text>
              <Text style={[s.p, { color: "#2563eb" }]}>{fmtMoney(i.total, i.currency)} · PDF</Text>
            </Pressable>
          ))}
        </Card>
      )}
      {canManage && (
        <Card>
          <Text style={s.h2}>Payment history</Text>
          {payments.isError && <ErrorBox message={errorMessage(payments.error)} />}
          {payments.data?.items.length === 0 && <Text style={s.hint}>No payments yet.</Text>}
          {payments.data?.items.map((p) => (
            <View key={p.id} style={[s.row, { justifyContent: "space-between", paddingVertical: 6 }]}>
              <Text style={s.p}>{fmtDate(p.createdAt)} · {p.provider === "mpesa" ? "M-Pesa" : p.provider}</Text>
              <View style={[s.row, { gap: 6 }]}>
                <Text style={s.p}>{fmtMoney(p.amount, p.currency)}</Text>
                <Badge label={p.status.replace("_", " ")} tone={p.status === "succeeded" ? "success" : p.status === "failed" || p.status === "canceled" ? "danger" : "warn"} />
              </View>
            </View>
          ))}
        </Card>
      )}
    </ScrollView>
  );
}
