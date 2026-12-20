import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Text, View } from "react-native";
import { ASSET_STATUS_LABELS, ASSET_STATUSES, type InventoryItem, type MovementInput, type QrCode } from "@qr/shared";
import { api, errorMessage } from "../../lib/session";
import { Badge, Button, Card, Chip, ErrorBox, Field, Input, Loading, s, Stat } from "../ui";
import { Toggle } from "./common";

type V = Record<string, any>;

export function InventoryFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  return (
    <View>
      <Field label="Store, warehouse or site" error={err("title")}><Input value={value.title ?? ""} maxLength={100} onChangeText={(t) => set("title", t)} accessibilityLabel="Store name" autoCapitalize="words" /></Field>
      <Field label="Locations (comma separated, optional)"><Input value={(value.locations ?? []).join(", ")} onChangeText={(t) => set("locations", t.split(",").map((x) => x.trim()).filter(Boolean))} accessibilityLabel="Locations" /></Field>
      <Field label="Line on every label (optional)" error={err("contactLine")}><Input value={value.contactLine ?? ""} maxLength={150} onChangeText={(t) => set("contactLine", t)} accessibilityLabel="Label line" /></Field>
      <Toggle label="Show item details to anyone who scans" value={!!value.publicDetails} onChange={(b) => set("publicDetails", b)} />
      <Toggle label="Alert me when stock is low" value={value.lowStockAlerts !== false} onChange={(b) => set("lowStockAlerts", b)} />
    </View>
  );
}

function Row({ qr, it }: { qr: QrCode; it: InventoryItem }) {
  const qc = useQueryClient();
  const [qty, setQty] = useState("");
  const mv = useMutation({
    mutationFn: (m: MovementInput) => api.inventoryMove(qr.id, it.id, m),
    onSuccess: (r) => { setQty(""); Alert.alert("Saved", r.message); qc.invalidateQueries({ queryKey: ["inventory", qr.id] }); },
    onError: (e) => Alert.alert("Could not save", errorMessage(e)),
  });
  const n = Number(qty);
  return (
    <Card>
      <View style={[s.row, { justifyContent: "space-between" }]}>
        <Text style={{ fontSize: 16, fontWeight: "600", flex: 1 }}>{it.name}</Text>
        {it.kind === "stock" ? <Text style={{ fontWeight: "700", color: it.low ? "#dc2626" : "#0f172a" }}>{it.quantity} {it.unit}</Text> : <Badge label={ASSET_STATUS_LABELS[it.status!]} tone={it.status === "lost" ? "danger" : it.status === "repair" ? "warn" : "neutral"} />}
      </View>
      <Text style={s.hint}>{[it.sku, it.serialNo, it.location, it.assignedTo].filter(Boolean).join(" · ") || it.tag}</Text>
      {it.kind === "stock" ? (
        <View style={[s.row, { marginTop: 6 }]}>
          <View style={{ flex: 1 }}><Input value={qty} onChangeText={setQty} keyboardType="number-pad" placeholder="Qty" accessibilityLabel={`Quantity for ${it.name}`} /></View>
          <Chip label="Receive" onPress={() => n > 0 && mv.mutate({ kind: "in", qty: n })} />
          <Chip label="Issue" onPress={() => n > 0 && mv.mutate({ kind: "out", qty: n })} />
          <Chip label="Count" onPress={() => qty !== "" && mv.mutate({ kind: "count", qty: n })} />
        </View>
      ) : (
        <View style={[s.wrap, { marginTop: 6 }]}>{ASSET_STATUSES.filter((x) => x !== it.status).map((x) => <Chip key={x} label={ASSET_STATUS_LABELS[x]} onPress={() => mv.mutate({ kind: "status", status: x })} />)}</View>
      )}
    </Card>
  );
}

export function InventoryTab({ qr }: { qr: QrCode }) {
  const [search, setSearch] = useState("");
  const [low, setLow] = useState(false);
  const sum = useQuery({ queryKey: ["inventory", qr.id, "summary"], queryFn: () => api.inventorySummary(qr.id) });
  const q = useQuery({ queryKey: ["inventory", qr.id, "items", search, low], queryFn: () => api.inventoryItems(qr.id, { search: search || undefined, low: low || undefined, pageSize: 100 }) });
  return (
    <>
      {sum.data && <View style={s.row}><Stat label="Items" value={sum.data.items} /><Stat label="Low stock" value={sum.data.lowStock} /><Stat label="Today" value={sum.data.movementsToday} /></View>}
      <Input value={search} onChangeText={setSearch} placeholder="Search name, SKU, serial, person" accessibilityLabel="Search items" />
      <View style={[s.wrap, { marginVertical: 6 }]}><Chip label="Low stock only" active={low} onPress={() => setLow(!low)} /></View>
      {q.isPending ? <Loading /> : q.isError ? <ErrorBox message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : q.data.items.length === 0
        ? <Card><Text style={s.p}>{search || low ? "No items match." : "No items yet. Add them on the web dashboard and print labels."}</Text></Card>
        : q.data.items.map((it) => <Row key={it.id} qr={qr} it={it} />)}
      <Button title="Refresh" variant="secondary" onPress={() => { sum.refetch(); q.refetch(); }} />
    </>
  );
}
