import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Text, View } from "react-native";
import { formatKes, ticketRef, type CheckInResult, type QrCode } from "@qr/shared";
import { api, errorMessage } from "../../lib/session";
import { Button, Card, ErrorBox, Field, Input, Loading, s, Stat } from "../ui";
import { AccountChips, newId, Toggle } from "./common";

type V = Record<string, any>;
type TT = { id: string; name: string; price: number; quantity: number; maxPerOrder?: number; onSale?: boolean; description?: string };

export function TicketFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const types: TT[] = value.ticketTypes ?? [];
  const setType = (i: number, p: Partial<TT>) => set("ticketTypes", types.map((t, j) => (j === i ? { ...t, ...p } : t)));
  const n = (t: string) => (t === "" ? ("" as unknown as number) : Number(t.replace(/\D/g, "")));
  return (
    <View>
      <Field label="Event name" error={err("title")}><Input value={value.title ?? ""} maxLength={120} onChangeText={(t) => set("title", t)} accessibilityLabel="Event name" autoCapitalize="words" /></Field>
      <Field label="Venue" error={err("venue")}><Input value={value.venue ?? ""} maxLength={150} onChangeText={(t) => set("venue", t)} accessibilityLabel="Venue" /></Field>
      <Field label="Starts (EAT, YYYY-MM-DDTHH:MM)" error={err("startsAt")}><Input value={value.startsAt ?? ""} placeholder="2027-01-30T19:00" autoCapitalize="none" onChangeText={(t) => set("startsAt", t)} accessibilityLabel="Starts at" /></Field>
      {err("ticketTypes") ? <Text style={s.error}>{err("ticketTypes")}</Text> : null}
      {types.map((t, i) => (
        <Card key={t.id}>
          <Field label="Ticket type" error={err(`ticketTypes.${i}.name`)}><Input value={t.name} onChangeText={(x) => setType(i, { name: x })} accessibilityLabel="Ticket type name" /></Field>
          <View style={s.row}>
            <View style={{ flex: 1 }}><Field label="Price (KSh, 0 = free)" error={err(`ticketTypes.${i}.price`)}><Input value={String(t.price ?? "")} keyboardType="number-pad" onChangeText={(x) => setType(i, { price: n(x) })} accessibilityLabel="Price" /></Field></View>
            <View style={{ flex: 1 }}><Field label="Available" error={err(`ticketTypes.${i}.quantity`)}><Input value={String(t.quantity ?? "")} keyboardType="number-pad" onChangeText={(x) => setType(i, { quantity: n(x) })} accessibilityLabel="Available" /></Field></View>
          </View>
          {types.length > 1 ? <Button title="Remove" variant="secondary" onPress={() => set("ticketTypes", types.filter((_, j) => j !== i))} /> : null}
        </Card>
      ))}
      <Button title="+ Ticket type" variant="secondary" onPress={() => set("ticketTypes", [...types, { id: newId(), name: "", description: "", price: 0, quantity: 100, maxPerOrder: 10, onSale: true }])} />
      {types.some((t) => Number(t.price) > 0) ? <AccountChips value={value} onChange={(id) => set("accountId", id)} error={err("accountId")} /> : null}
      <Toggle label="Tickets on sale" value={value.acceptingOrders !== false} onChange={(b) => set("acceptingOrders", b)} />
    </View>
  );
}

/** Camera gate: every scanned ticket is checked in (once) and the result shown big. */
function Scanner({ qr, onClose }: { qr: QrCode; onClose: () => void }) {
  const [perm, requestPerm] = useCameraPermissions();
  const [result, setResult] = useState<CheckInResult | null>(null);
  const last = useRef<{ code: string; at: number } | null>(null);
  const busy = useRef(false);
  const onScan = async (data: string) => {
    if (busy.current || (last.current?.code === data && Date.now() - last.current.at < 4000)) return;
    busy.current = true;
    last.current = { code: data, at: Date.now() };
    try { setResult(await api.checkInTicket(qr.id, data)); } catch (e) { setResult({ ok: false, reason: "unknown", message: errorMessage(e) }); } finally { busy.current = false; }
  };
  if (!perm) return null;
  if (!perm.granted) return <Card><Text style={s.p}>Camera access is needed to scan tickets.</Text><Button title="Allow camera" onPress={requestPerm} /></Card>;
  const bg = !result ? "#f1f5f9" : result.ok ? "#16a34a" : result.reason === "already" ? "#f59e0b" : "#dc2626";
  return (
    <View>
      <CameraView style={{ height: 320, borderRadius: 16, overflow: "hidden" }} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={(e) => void onScan(e.data)} />
      <View style={{ backgroundColor: bg, borderRadius: 16, padding: 16, marginVertical: 12 }} accessibilityLiveRegion="assertive">
        <Text style={{ fontSize: 22, fontWeight: "800", color: result ? "#fff" : "#334155", textAlign: "center" }}>{result ? `${result.ok ? "✔" : result.reason === "already" ? "⚠" : "✖"} ${result.message}` : "Point the camera at a ticket"}</Text>
        {result?.ticket ? <Text style={{ color: "#fff", textAlign: "center", marginTop: 4 }}>{ticketRef(result.ticket.number)} · {result.ticket.typeName} · {result.ticket.holderName}</Text> : null}
      </View>
      <Button title="Done scanning" variant="secondary" onPress={onClose} />
    </View>
  );
}

export function TicketsTab({ qr }: { qr: QrCode }) {
  const [scan, setScan] = useState(false);
  const [search, setSearch] = useState("");
  const sum = useQuery({ queryKey: ["tickets", qr.id, "summary"], queryFn: () => api.ticketSummary(qr.id), refetchInterval: scan ? 10_000 : false });
  const list = useQuery({ queryKey: ["tickets", qr.id, "list", search], queryFn: () => api.eventTickets(qr.id, { search: search || undefined, pageSize: 50 }), enabled: !scan });
  return (
    <>
      {sum.data && <View style={s.row}><Stat label="Sold" value={sum.data.sold} /><Stat label="Checked in" value={sum.data.checkedIn} /><Stat label="Revenue" value={formatKes(sum.data.revenue)} /></View>}
      {scan ? <Scanner qr={qr} onClose={() => { setScan(false); sum.refetch(); list.refetch(); }} /> : <>
        <Button title="Scan tickets at the gate" onPress={() => setScan(true)} />
        <View style={{ height: 12 }} />
        <Input value={search} onChangeText={setSearch} placeholder="Search name, phone or ticket no." accessibilityLabel="Search tickets" />
        {list.isPending ? <Loading /> : list.isError ? <ErrorBox message={errorMessage(list.error)} onRetry={() => list.refetch()} /> : list.data.items.length === 0
          ? <Card><Text style={s.p}>No tickets yet.</Text></Card>
          : list.data.items.map((t) => <Card key={t.id}><Text style={s.p}>{t.holderName} · {ticketRef(t.number)} · {t.typeName}</Text><Text style={s.hint}>{t.status === "void" ? "Cancelled" : t.checkedInAt ? "Checked in" : "Not in yet"} · {t.phone}</Text></Card>)}
      </>}
    </>
  );
}
