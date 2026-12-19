import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useRef, useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import type { Plan } from "@qr/shared";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, s } from "../components/ui";
import { api, errorMessage, useSession } from "../lib/session";
import { fmtDate, fmtMoney, limitText } from "../lib/util";

/** Plans, Stripe checkout (in an in-app browser), M-Pesa STK push with status polling, cancel, history. */
export default function Billing() {
  const qc = useQueryClient();
  const { org } = useSession();
  const canManage = org?.role === "owner" || org?.role === "admin";
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api.plans() });
  const sub = useQuery({ queryKey: ["subscription"], queryFn: () => api.subscription() });
  const payments = useQuery({ queryKey: ["payments"], queryFn: () => api.payments(), enabled: canManage });
  const [mpesaPlan, setMpesaPlan] = useState<Plan | null>(null);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<{ id: string; message: string } | null>(null);
  const polls = useRef(0);

  const refreshAll = () => Promise.all(["subscription", "payments", "overview"].map((k) => qc.invalidateQueries({ queryKey: [k] })));

  // Poll the M-Pesa payment until the callback (or STK query) settles it; give up after ~2 minutes.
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
          if (p.status === "succeeded") Alert.alert("Payment received", "Your plan is now active.");
          else if (p.status === "failed") Alert.alert("Payment failed", p.failureReason ?? "The M-Pesa payment did not complete.");
          else Alert.alert("Still waiting", "We have not heard back from M-Pesa yet. Check payment history in a few minutes.");
        }
      } catch { /* transient; keep polling */ }
    }, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.id]);

  if (plans.isPending || sub.isPending) return <Loading />;
  if (plans.isError || sub.isError) return <View style={s.scroll}><ErrorBox message={errorMessage(plans.error ?? sub.error)} onRetry={() => { plans.refetch(); sub.refetch(); }} /></View>;
  const providers = plans.data.providers;
  const current = sub.data;

  const stripe = async (p: Plan) => {
    setBusy(`stripe:${p.id}`);
    try {
      const r = await api.checkoutStripe(p.id);
      await WebBrowser.openBrowserAsync(r.url);
      await refreshAll();
    } catch (e) { Alert.alert("Checkout failed", errorMessage(e)); }
    finally { setBusy(null); }
  };

  const mpesa = async () => {
    if (!mpesaPlan) return;
    setBusy("mpesa");
    try {
      const r = await api.checkoutMpesa(mpesaPlan.id, phone.trim());
      setPending({ id: r.paymentId, message: r.message });
      setMpesaPlan(null);
    } catch (e) { Alert.alert("M-Pesa request failed", errorMessage(e)); }
    finally { setBusy(null); }
  };

  const cancel = () => Alert.alert("Cancel subscription?", "You keep your plan until the end of the paid period, then move to Free.", [
    { text: "Keep plan", style: "cancel" },
    { text: "Cancel subscription", style: "destructive", onPress: async () => {
      try { await api.cancelSubscription(); await refreshAll(); } catch (e) { Alert.alert("Could not cancel", errorMessage(e)); }
    } },
  ]);

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
      <Card>
        <Text style={s.p}>Current plan: <Text style={{ fontWeight: "700" }}>{current.plan.name}</Text></Text>
        {current.subscription.currentPeriodEnd && (
          <Text style={s.hint}>{current.subscription.cancelAtPeriodEnd ? "Ends" : "Renews"} {fmtDate(current.subscription.currentPeriodEnd)} · via {current.subscription.provider}</Text>
        )}
        {current.subscription.status === "past_due" && <Text style={s.error}>Your last payment failed. Update payment to keep your plan.</Text>}
        {canManage && current.plan.id !== "free" && !current.subscription.cancelAtPeriodEnd && (
          <Button title="Cancel subscription" variant="secondary" onPress={cancel} style={{ marginTop: 8 }} />
        )}
      </Card>
      {pending && <Card style={{ backgroundColor: "#eff6ff", borderColor: "#bfdbfe" }}><Text style={s.p}>{pending.message}</Text><Loading /></Card>}
      {!canManage && <Text style={[s.hint, { marginBottom: 8 }]}>Only workspace owners and admins can change the plan.</Text>}
      {plans.data.items.map((p) => {
        const isCurrent = p.id === current.plan.id;
        return (
          <Card key={p.id} style={isCurrent ? { borderColor: "#2563eb", borderWidth: 2 } : undefined}>
            <View style={[s.row, { justifyContent: "space-between" }]}>
              <Text style={s.h2}>{p.name}</Text>
              {isCurrent && <Badge label="Current" tone="info" />}
            </View>
            <Text style={s.p}>{p.priceUsdCents ? `${fmtMoney(p.priceUsdCents, "usd")} or KES ${p.priceKes.toLocaleString()} / month` : "Free"}</Text>
            <Text style={[s.hint, { marginBottom: 6 }]}>{p.description}</Text>
            <Text style={s.hint}>• {limitText(p.limits.maxDynamicQr)} dynamic codes · {limitText(p.limits.monthlyScans)} scans/month</Text>
            <Text style={s.hint}>• {limitText(p.limits.teamMembers)} members · {p.limits.analyticsRetentionDays < 0 ? "unlimited" : `${p.limits.analyticsRetentionDays}-day`} analytics</Text>
            <Text style={s.hint}>• {p.limits.bulkMaxRows ? `Bulk up to ${limitText(p.limits.bulkMaxRows)} rows` : "No bulk"}{p.limits.customLogo ? " · logos" : ""}{p.limits.apiAccess ? " · API" : ""}</Text>
            {canManage && !isCurrent && p.priceUsdCents > 0 && (
              <View style={[s.row, { gap: 8, marginTop: 10 }]}>
                {providers.stripe && <Button title="Pay by card" onPress={() => stripe(p)} loading={busy === `stripe:${p.id}`} style={{ flex: 1 }} />}
                {providers.mpesa && <Button title="Pay with M-Pesa" variant="secondary" onPress={() => setMpesaPlan(p)} style={{ flex: 1 }} />}
              </View>
            )}
            {canManage && !isCurrent && p.priceUsdCents > 0 && !providers.stripe && !providers.mpesa && <Text style={s.error}>Payments are not configured on this server yet.</Text>}
            {mpesaPlan?.id === p.id && (
              <View style={{ marginTop: 10 }}>
                <Field label="M-Pesa phone number" hint="You will get a prompt on this phone to enter your PIN"><Input value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="07XX XXX XXX" accessibilityLabel="M-Pesa phone number" /></Field>
                <View style={[s.row, { gap: 8 }]}>
                  <Button title="Back" variant="secondary" onPress={() => setMpesaPlan(null)} style={{ flex: 1 }} />
                  <Button title={`Pay KES ${p.priceKes.toLocaleString()}`} onPress={mpesa} loading={busy === "mpesa"} disabled={phone.replace(/\D/g, "").length < 9} style={{ flex: 2 }} />
                </View>
              </View>
            )}
          </Card>
        );
      })}
      {canManage && (
        <Card>
          <Text style={s.h2}>Payment history</Text>
          {payments.isError && <ErrorBox message={errorMessage(payments.error)} />}
          {payments.data?.items.length === 0 && <Text style={s.hint}>No payments yet.</Text>}
          {payments.data?.items.map((p) => (
            <View key={p.id} style={[s.row, { justifyContent: "space-between", paddingVertical: 6 }]}>
              <Text style={s.p}>{fmtDate(p.createdAt)} · {p.provider}</Text>
              <View style={[s.row, { gap: 6 }]}>
                <Text style={s.p}>{fmtMoney(p.amount, p.currency)}</Text>
                <Badge label={p.status} tone={p.status === "succeeded" ? "success" : p.status === "failed" ? "danger" : "warn"} />
              </View>
            </View>
          ))}
        </Card>
      )}
    </ScrollView>
  );
}
