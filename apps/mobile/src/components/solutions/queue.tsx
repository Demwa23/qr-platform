import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Text, View } from "react-native";
import type { QrCode, QueueTicket } from "@qr/shared";
import { api, errorMessage } from "../../lib/session";
import { Badge, Button, Card, Chip, ErrorBox, Field, Input, Loading, s, Stat } from "../ui";
import { Toggle } from "./common";

type V = Record<string, any>;
const eatTime = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 3 * 3600_000).toISOString().slice(11, 16) : "–");

export function QueueFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const [counters, setCounters] = useState(((value.counters as string[]) ?? []).join(", "));
  return (
    <View>
      <Field label="Place or service" error={err("title")}><Input value={value.title ?? ""} maxLength={100} onChangeText={(t) => set("title", t)} accessibilityLabel="Place or service" autoCapitalize="words" /></Field>
      <Field label="Note for customers (optional)" error={err("description")}><Input value={value.description ?? ""} maxLength={300} onChangeText={(t) => set("description", t)} accessibilityLabel="Note for customers" /></Field>
      <Field label="Number prefix (up to 2 letters)" error={err("prefix")}><Input value={value.prefix ?? "A"} maxLength={2} autoCapitalize="characters" onChangeText={(t) => set("prefix", t.toUpperCase().replace(/[^A-Z]/g, ""))} accessibilityLabel="Number prefix" /></Field>
      <Field label="Counters or desks (comma separated)" error={err("counters")}>
        <Input value={counters} placeholder="Counter 1, Counter 2" onChangeText={(t) => { setCounters(t); set("counters", t.split(",").map((x) => x.trim()).filter(Boolean)); }} accessibilityLabel="Counters" />
      </Field>
      <Toggle label="Ask for the customer's name" value={value.askName !== false} onChange={(b) => set("askName", b)} />
      <Toggle label="Text customers when their turn is near" value={!!value.smsEnabled} onChange={(b) => set("smsEnabled", b)} />
      {value.smsEnabled && <Field label="Text when this many are ahead"><View style={s.wrap}>{[0, 1, 2, 3, 5].map((n) => <Chip key={n} label={String(n)} active={(value.notifyAhead ?? 2) === n} onPress={() => set("notifyAhead", n)} />)}</View></Field>}
      <Toggle label="Giving out numbers" value={value.acceptingTickets !== false} onChange={(b) => set("acceptingTickets", b)} />
    </View>
  );
}

const line = (t: QueueTicket) => `${t.name ?? "No name"}${t.phone ? " · 📱" : ""} · ${t.status === "called" ? `${t.counter ?? "Counter"} at ${eatTime(t.calledAt)}` : `joined ${eatTime(t.createdAt)}`}`;

export function QueueTab({ qr }: { qr: QrCode }) {
  const qc = useQueryClient();
  const counters: string[] = (qr.payload as V).counters ?? [];
  const [counter, setCounter] = useState(counters[0] ?? "");
  const today = useQuery({ queryKey: ["queue", qr.id, "today"], queryFn: () => api.queueToday(qr.id), refetchInterval: 5000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ["queue", qr.id] });
  const onError = (e: unknown) => Alert.alert("Could not do that", errorMessage(e));
  const next = useMutation({
    mutationFn: () => api.queueNext(qr.id, counter || null),
    onSuccess: (r) => { if (!r.ticket) Alert.alert("Nobody is waiting"); refresh(); },
    onError,
  });
  const act = useMutation({
    mutationFn: (v: { t: QueueTicket; action: "call" | "recall" | "served" | "no_show" | "cancel" }) => api.queueAction(qr.id, v.t.id, v.action, counter || null),
    onSuccess: refresh, onError,
  });
  const walk = useMutation({ mutationFn: () => api.queueWalkIn(qr.id), onSuccess: (r) => { Alert.alert("Number added", r.ticket.label); refresh(); }, onError });
  const d = today.data;
  if (today.isPending) return <Loading />;
  if (today.isError) return <ErrorBox message={errorMessage(today.error)} onRetry={() => today.refetch()} />;
  const mine = d!.called.filter((t) => !counter || t.counter === counter);
  return (
    <>
      <View style={s.row}><Stat label="Waiting" value={d!.waiting.length} /><Stat label="Served" value={d!.served} /><Stat label="Avg wait" value={d!.avgWaitMinutes == null ? "–" : `${d!.avgWaitMinutes}m`} /></View>
      {counters.length > 0 && <Field label="I'm at"><View style={s.wrap}>{counters.map((c) => <Chip key={c} label={c} active={counter === c} onPress={() => setCounter(c)} />)}</View></Field>}
      <Button title="Call next" onPress={() => next.mutate()} loading={next.isPending} disabled={d!.waiting.length === 0} />
      {mine.map((t) => (
        <Card key={t.id}>
          <View style={[s.row, { justifyContent: "space-between" }]}><Text style={{ fontSize: 22, fontWeight: "800" }}>{t.label}</Text><Badge label="Called" tone="success" /></View>
          <Text style={s.hint}>{line(t)}{t.recalls ? ` · recalled ${t.recalls}×` : ""}</Text>
          <View style={s.wrap}>
            <Chip label="Call again" onPress={() => act.mutate({ t, action: "recall" })} />
            <Chip label="Done" onPress={() => act.mutate({ t, action: "served" })} />
            <Chip label="Didn't come" onPress={() => act.mutate({ t, action: "no_show" })} />
          </View>
        </Card>
      ))}
      <Text style={s.h2}>Waiting ({d!.waiting.length})</Text>
      {d!.waiting.length === 0 ? <Text style={s.hint}>Nobody is waiting.</Text> : d!.waiting.map((t) => (
        <Card key={t.id}>
          <View style={[s.row, { justifyContent: "space-between" }]}><Text style={{ fontSize: 18, fontWeight: "700" }}>{t.label}</Text>
            <View style={s.wrap}><Chip label="Call now" onPress={() => act.mutate({ t, action: "call" })} /><Chip label="Remove" onPress={() => act.mutate({ t, action: "cancel" })} /></View></View>
          <Text style={s.hint}>{line(t)}</Text>
        </Card>
      ))}
      <Button title="Give a walk-in a number" variant="secondary" onPress={() => walk.mutate()} loading={walk.isPending} />
      <Text style={s.hint}>
        {!d!.sms.enabled ? "Texts are off for this queue." : !d!.sms.configured ? "SMS isn't switched on for the platform yet." : d!.sms.limit === 0 ? "Your plan doesn't include SMS." : `${d!.sms.sentThisMonth} texts sent this month${d!.sms.limit > 0 ? ` of ${d!.sms.limit}` : ""}.`}
      </Text>
    </>
  );
}
