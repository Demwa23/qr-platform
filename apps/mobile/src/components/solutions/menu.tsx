import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Text, View } from "react-native";
import { formatKes, MENU_ORDERING_LABELS, MENU_ORDERING_MODES, MENU_PAYMENT_LABELS, MENU_PAYMENT_MODES, ORDER_NEXT, ORDER_PAYMENT_LABELS, ORDER_STATUS_LABELS, type MenuOrder, type OrderStatus, type QrCode } from "@qr/shared";
import { api, errorMessage } from "../../lib/session";
import { Badge, Button, Card, Chip, ErrorBox, Field, Input, Loading, s, Stat } from "../ui";
import { AccountChips, ago, newId, Toggle } from "./common";

type V = Record<string, any>;
type Item = { id: string; name: string; description?: string; price: number | string; available?: boolean };
type Section = { id: string; name: string; items: Item[] };

/** Menu builder: same fields and validation as the web editor and the API. */
export function MenuFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const sections: Section[] = value.sections ?? [];
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const setSection = (i: number, p: Partial<Section>) => set("sections", sections.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const setItem = (si: number, ii: number, p: Partial<Item>) => setSection(si, { items: sections[si].items.map((x, j) => (j === ii ? { ...x, ...p } : x)) });
  return (
    <View>
      <Field label="Restaurant or menu name" error={err("title")}><Input value={value.title ?? ""} maxLength={100} onChangeText={(t) => set("title", t)} accessibilityLabel="Restaurant name" autoCapitalize="words" /></Field>
      {sections.map((sec, si) => (
        <View key={sec.id} style={{ borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 10, padding: 10, marginBottom: 10 }}>
          <Field label={`Section ${si + 1}`} error={err(`sections.${si}.name`)}><Input value={sec.name} maxLength={60} onChangeText={(t) => setSection(si, { name: t })} accessibilityLabel={`Section ${si + 1} name`} autoCapitalize="words" /></Field>
          {sec.items.map((it, ii) => (
            <View key={it.id} style={[s.row, { gap: 6, marginBottom: 6 }]}>
              <Input style={{ flex: 2 }} value={it.name} placeholder="Dish" onChangeText={(t) => setItem(si, ii, { name: t })} accessibilityLabel="Dish name" autoCapitalize="sentences" />
              <Input style={{ flex: 1 }} value={String(it.price ?? "")} placeholder="KSh" keyboardType="number-pad" onChangeText={(t) => setItem(si, ii, { price: t === "" ? "" : Number(t.replace(/\D/g, "")) })} accessibilityLabel="Price" />
              <Chip label={it.available === false ? "Sold out" : "On"} active={it.available !== false} onPress={() => setItem(si, ii, { available: it.available === false })} />
              {sec.items.length > 1 && <Chip label="✕" onPress={() => setSection(si, { items: sec.items.filter((_, j) => j !== ii) })} />}
            </View>
          ))}
          {showErrors && Object.entries(errors).find(([k]) => k.startsWith(`sections.${si}.items`)) ? <Text style={s.error}>{Object.entries(errors).find(([k]) => k.startsWith(`sections.${si}.items`))![1]}</Text> : null}
          <View style={[s.row, { gap: 8 }]}>
            <Button title="+ Dish" variant="secondary" style={{ flex: 1 }} onPress={() => setSection(si, { items: [...sec.items, { id: newId(), name: "", description: "", price: 0, available: true }] })} />
            {sections.length > 1 && <Button title="Remove section" variant="secondary" style={{ flex: 1 }} onPress={() => set("sections", sections.filter((_, j) => j !== si))} />}
          </View>
        </View>
      ))}
      <Button title="+ Add section" variant="secondary" onPress={() => set("sections", [...sections, { id: newId(), name: "", items: [{ id: newId(), name: "", description: "", price: 0, available: true }] }])} style={{ marginBottom: 12 }} />
      <Field label="Ordering"><View style={s.wrap}>{MENU_ORDERING_MODES.map((m) => <Chip key={m} label={MENU_ORDERING_LABELS[m]} active={(value.ordering ?? "table") === m} onPress={() => set("ordering", m)} />)}</View></Field>
      {value.ordering === "table" && (
        <Field label="Tables (comma separated, optional)">
          <Input value={(value.tables ?? []).join(", ")} onChangeText={(t) => set("tables", t.split(",").map((x) => x.trim()).filter(Boolean))} accessibilityLabel="Tables" />
        </Field>
      )}
      {value.ordering !== "off" && (
        <>
          <Field label="Payment"><View style={s.wrap}>{MENU_PAYMENT_MODES.map((m) => <Chip key={m} label={MENU_PAYMENT_LABELS[m]} active={(value.payment ?? "none") === m} onPress={() => set("payment", m)} />)}</View></Field>
          {value.payment !== "none" && <AccountChips value={value} onChange={(id) => set("accountId", id)} error={err("accountId")} />}
          <Toggle label="Taking orders" value={value.acceptingOrders !== false} onChange={(b) => set("acceptingOrders", b)} />
        </>
      )}
    </View>
  );
}

const NEXT_LABEL: Partial<Record<OrderStatus, string>> = { preparing: "Start preparing", ready: "Mark ready", served: "Served" };

function OrderRow({ qr, o }: { qr: QrCode; o: MenuOrder }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (b: { status?: OrderStatus; paidCash?: true }) => api.updateMenuOrder(qr.id, o.id, b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["menu-orders", qr.id] }),
    onError: (e) => Alert.alert("Could not update the order", errorMessage(e)),
  });
  const next = ORDER_NEXT[o.status].filter((x) => x !== "cancelled" && x !== "accepted");
  return (
    <Card>
      <View style={[s.row, { justifyContent: "space-between" }]}>
        <Text style={{ fontSize: 20, fontWeight: "800", color: "#0f172a" }}>#{o.number}{o.tableLabel ? ` · Table ${o.tableLabel}` : ""}</Text>
        <Badge label={ORDER_STATUS_LABELS[o.status]} tone={o.status === "ready" ? "success" : o.status === "new" ? "info" : "warn"} />
      </View>
      <Text style={s.hint}>{ago(o.createdAt)}{o.customerName ? ` · ${o.customerName}` : ""} · {formatKes(o.total)} · {ORDER_PAYMENT_LABELS[o.paymentStatus]}</Text>
      {o.items.map((l) => <Text key={l.id} style={s.p}>{l.qty} × {l.name}</Text>)}
      {o.notes ? <Text style={[s.p, { color: "#92400e" }]}>“{o.notes}”</Text> : null}
      <View style={[s.row, { gap: 6, marginTop: 8, flexWrap: "wrap" }]}>
        {next.map((n) => <Button key={n} title={NEXT_LABEL[n] ?? ORDER_STATUS_LABELS[n]} style={{ flex: 1 }} loading={m.isPending} onPress={() => m.mutate({ status: n })} />)}
        {o.paymentStatus !== "paid" && <Button title="Paid cash" variant="secondary" onPress={() => m.mutate({ paidCash: true })} />}
        <Button title="Cancel" variant="secondary" onPress={() => Alert.alert(`Cancel order #${o.number}?`, undefined, [{ text: "Keep" }, { text: "Cancel order", style: "destructive", onPress: () => m.mutate({ status: "cancelled" }) }])} />
      </View>
    </Card>
  );
}

/** Live kitchen list for a menu code: open orders, oldest first. */
export function MenuOrdersTab({ qr }: { qr: QrCode }) {
  const sum = useQuery({ queryKey: ["menu-orders", qr.id, "summary"], queryFn: () => api.menuOrderSummary(qr.id), refetchInterval: 10_000 });
  const q = useQuery({ queryKey: ["menu-orders", qr.id, "open"], queryFn: () => api.menuOrders(qr.id, { open: true, pageSize: 100 }), refetchInterval: 5000 });
  return (
    <>
      {sum.data && <View style={s.row}><Stat label="Orders today" value={sum.data.today.orders} /><Stat label="Sales today" value={formatKes(sum.data.today.revenue)} /></View>}
      {q.isPending ? <Loading /> : q.isError ? <ErrorBox message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : q.data.items.length === 0
        ? <Card><Text style={s.p}>No open orders. New orders appear here within a few seconds.</Text></Card>
        : q.data.items.map((o) => <OrderRow key={o.id} qr={qr} o={o} />)}
    </>
  );
}
