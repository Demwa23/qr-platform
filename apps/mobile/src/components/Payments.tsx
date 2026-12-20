import { useQuery } from "@tanstack/react-query";
import { Pressable, Switch, Text, View } from "react-native";
import { formatKes, MPESA_MAX_AMOUNT, SHOP_PAYMENT_STATUS_LABELS, type ShopPayment, type ShopPaymentStatus } from "@qr/shared";
import { api, errorMessage } from "../lib/session";
import { deviceTz, fmtDateTime } from "../lib/util";
import { Badge, Chip, Field, Input, s, Stat } from "./ui";

type V = Record<string, any>;

const TONE: Record<ShopPaymentStatus, "success" | "warn" | "danger" | "neutral"> = { succeeded: "success", pending: "warn", failed: "danger", cancelled: "neutral" };

/** Pay code settings: same fields and validation as the web editor and the API. */
export function PayFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const accounts = useQuery({ queryKey: ["payment-accounts"], queryFn: () => api.paymentAccounts() });
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const digits = (t: string) => (t === "" ? null : Number(t.replace(/\D/g, "")));
  const toggle = (k: string, label: string) => (
    <Pressable style={[s.row, { justifyContent: "space-between", marginBottom: 12 }]} onPress={() => set(k, !value[k])}>
      <Text style={[s.p, { flex: 1, paddingRight: 8 }]}>{label}</Text>
      <Switch value={!!value[k]} onValueChange={(b) => set(k, b)} accessibilityLabel={label} />
    </Pressable>
  );
  const items = accounts.data?.items ?? [];
  return (
    <View>
      <Field label="M-Pesa account that receives payments" error={err("accountId")}>
        {accounts.isPending ? <Text style={s.hint}>Loading accounts…</Text> : accounts.isError ? <Text style={s.error}>{errorMessage(accounts.error)}</Text> : items.length === 0 ? (
          <Text style={s.hint}>Connect your Till or Paybill on the web dashboard first (Payments → M-Pesa accounts). Your Daraja keys are entered there.</Text>
        ) : (
          <View style={s.wrap}>
            {items.map((a) => <Chip key={a.id} label={`${a.name} · ${a.accountType === "till" ? `Till ${a.tillNumber}` : `Paybill ${a.businessShortCode}`}`} active={value.accountId === a.id} onPress={() => set("accountId", a.id)} />)}
          </View>
        )}
      </Field>
      <Field label="Shop or payment name" error={err("title")}>
        <Input value={value.title ?? ""} maxLength={100} placeholder="e.g. Mama Mboga Supermarket" onChangeText={(t) => set("title", t)} accessibilityLabel="Shop or payment name" autoCapitalize="words" />
      </Field>
      <Field label="Short note (optional)">
        <Input value={value.description ?? ""} maxLength={300} multiline onChangeText={(t) => set("description", t)} accessibilityLabel="Short note" autoCapitalize="sentences" />
      </Field>
      <Field label="Amount">
        <View style={s.wrap}>
          <Chip label="Customer enters it" active={value.amountMode !== "fixed"} onPress={() => set("amountMode", "open")} />
          <Chip label="Fixed amount" active={value.amountMode === "fixed"} onPress={() => set("amountMode", "fixed")} />
        </View>
      </Field>
      {value.amountMode === "fixed" ? (
        <Field label="Amount (KSh)" error={err("amount")}>
          <Input value={value.amount == null ? "" : String(value.amount)} keyboardType="number-pad" onChangeText={(t) => set("amount", digits(t))} accessibilityLabel="Amount in shillings" />
        </Field>
      ) : (
        <View style={s.row}>
          <View style={{ flex: 1, marginRight: 6 }}>
            <Field label="Minimum (KSh)" error={err("minAmount")}><Input value={String(value.minAmount ?? 1)} keyboardType="number-pad" onChangeText={(t) => set("minAmount", digits(t) ?? 1)} accessibilityLabel="Minimum amount" /></Field>
          </View>
          <View style={{ flex: 1, marginLeft: 6 }}>
            <Field label="Maximum (KSh)" error={err("maxAmount")}><Input value={String(value.maxAmount ?? MPESA_MAX_AMOUNT)} keyboardType="number-pad" onChangeText={(t) => set("maxAmount", digits(t) ?? MPESA_MAX_AMOUNT)} accessibilityLabel="Maximum amount" /></Field>
          </View>
        </View>
      )}
      {toggle("askReference", "Ask for a reference (order, table or invoice number)")}
      {value.askReference && (
        <>
          <Field label="Reference label"><Input value={value.referenceLabel ?? ""} maxLength={40} onChangeText={(t) => set("referenceLabel", t)} accessibilityLabel="Reference label" /></Field>
          {toggle("referenceRequired", "Reference is required")}
        </>
      )}
      <Field label="Thank-you message (optional)">
        <Input value={value.thankYouMessage ?? ""} maxLength={300} onChangeText={(t) => set("thankYouMessage", t)} accessibilityLabel="Thank-you message" autoCapitalize="sentences" />
      </Field>
      <Pressable style={[s.row, { justifyContent: "space-between", marginBottom: 12 }]} onPress={() => set("acceptingPayments", value.acceptingPayments === false)}>
        <Text style={s.p}>Taking payments</Text>
        <Switch value={value.acceptingPayments !== false} onValueChange={(b) => set("acceptingPayments", b)} accessibilityLabel="Taking payments" />
      </Pressable>
    </View>
  );
}

export function PaymentSummaryStats({ qrId }: { qrId?: string }) {
  const q = useQuery({ queryKey: ["shop-payments", "summary", qrId ?? "all"], queryFn: () => api.shopPaymentSummary({ qrId, tz: deviceTz() }), refetchInterval: 15_000 });
  if (!q.data) return null;
  const d = q.data;
  return (
    <View>
      <View style={s.row}>
        <Stat label="Paid today" value={formatKes(d.today.amount)} />
        <Stat label="This month" value={formatKes(d.month.amount)} />
      </View>
      <Text style={[s.hint, { marginHorizontal: 4, marginBottom: 8 }]}>
        {d.today.count} payment{d.today.count === 1 ? "" : "s"} today · {d.pending} waiting for PIN{!qrId && d.requestsLimit >= 0 ? ` · ${d.requestsThisMonth} of ${d.requestsLimit} requests this month` : ""}
      </Text>
    </View>
  );
}

export function PaymentRow({ p, showCode = true }: { p: ShopPayment; showCode?: boolean }) {
  return (
    <View style={[s.card, { marginBottom: 8 }]} accessibilityLabel={`${formatKes(p.amount)}, ${SHOP_PAYMENT_STATUS_LABELS[p.status]}`}>
      <View style={[s.row, { justifyContent: "space-between" }]}>
        <Text style={{ fontSize: 18, fontWeight: "700", color: "#0f172a" }}>{formatKes(p.amount)}</Text>
        <Badge label={SHOP_PAYMENT_STATUS_LABELS[p.status]} tone={TONE[p.status]} />
      </View>
      <Text style={s.hint}>{fmtDateTime(p.createdAt)} · {p.phone.replace(/^254/, "0")}{p.reference ? ` · Ref ${p.reference}` : ""}</Text>
      {p.receipt ? <Text style={[s.p, { fontFamily: "monospace", marginTop: 4 }]}>{p.receipt}</Text> : null}
      {p.status !== "succeeded" && p.status !== "pending" && p.resultDesc ? <Text style={s.hint}>{p.resultDesc}</Text> : null}
      {showCode && p.qrName ? <Text style={s.hint}>{p.qrName}</Text> : null}
    </View>
  );
}
