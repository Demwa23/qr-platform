import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Text, View } from "react-native";
import { fmtMinutes, type QrCode } from "@qr/shared";
import { api, errorMessage } from "../../lib/session";
import { Badge, Button, Card, Chip, ErrorBox, Field, Input, Loading, s, Stat } from "../ui";
import { Toggle } from "./common";

type V = Record<string, any>;
const eatTime = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 3 * 3600_000).toISOString().slice(11, 16) : "–");

export function AttendanceFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  return (
    <View>
      <Field label="Workplace or branch" error={err("title")}><Input value={value.title ?? ""} maxLength={100} onChangeText={(t) => set("title", t)} accessibilityLabel="Workplace" autoCapitalize="words" /></Field>
      <Field label="Work starts at (EAT, 24h)" error={err("workdayStart")}><Input value={value.workdayStart ?? "08:00"} maxLength={5} placeholder="08:00" onChangeText={(t) => set("workdayStart", t)} accessibilityLabel="Work starts at" /></Field>
      <Field label="Late after (minutes)"><View style={s.wrap}>{[0, 5, 15, 30].map((n) => <Chip key={n} label={String(n)} active={(value.graceMinutes ?? 15) === n} onPress={() => set("graceMinutes", n)} />)}</View></Field>
      <Toggle label="Only clock in at the entrance screen" value={!!value.requireKiosk} onChange={(b) => set("requireKiosk", b)} />
      <Toggle label="Ask for the PIN on every clock-in" value={!!value.pinEveryTime} onChange={(b) => set("pinEveryTime", b)} />
      <Toggle label="Clocking in is open" value={value.acceptingClockIns !== false} onChange={(b) => set("acceptingClockIns", b)} />
    </View>
  );
}

export function AttendanceTab({ qr }: { qr: QrCode }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: "", staffNo: "" });
  const today = useQuery({ queryKey: ["attendance", qr.id, "today"], queryFn: () => api.attendanceToday(qr.id) });
  const staff = useQuery({ queryKey: ["attendance", qr.id, "staff"], queryFn: () => api.attendanceStaff(qr.id) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["attendance", qr.id] });
  const add = useMutation({
    mutationFn: () => api.addAttendanceStaff(qr.id, f),
    onSuccess: (r) => { Alert.alert("Staff added", `${r.staff.name}'s PIN is ${r.pin}. Give it to them now; it won't be shown again.`); setF({ name: "", staffNo: "" }); refresh(); },
    onError: (e) => Alert.alert("Could not add", errorMessage(e)),
  });
  const upd = useMutation({
    mutationFn: (v: { id: string; b: { unlinkPhone?: boolean; newPin?: boolean } }) => api.updateAttendanceStaff(qr.id, v.id, v.b),
    onSuccess: (r) => { if (r.pin) Alert.alert("New PIN", `${r.staff.name}'s new PIN is ${r.pin}.`); refresh(); },
    onError: (e) => Alert.alert("Could not save", errorMessage(e)),
  });
  const d = today.data;
  return (
    <>
      {d && <View style={s.row}><Stat label="In today" value={d.present} /><Stat label="Late" value={d.late} /><Stat label="Not in" value={d.absent} /></View>}
      <Text style={s.h2}>Today</Text>
      {today.isPending ? <Loading /> : today.isError ? <ErrorBox message={errorMessage(today.error)} onRetry={() => today.refetch()} /> : d!.staff.map((r) => (
        <Card key={r.id}>
          <View style={[s.row, { justifyContent: "space-between" }]}>
            <Text style={{ fontSize: 16, fontWeight: "600" }}>{r.name}</Text>
            <Badge label={r.status === "in" ? "In" : r.status === "out" ? "Left" : "Not in"} tone={r.status === "in" ? "success" : r.status === "absent" ? "warn" : "neutral"} />
          </View>
          <Text style={s.hint}>In {eatTime(r.firstIn)} · Out {eatTime(r.lastOut)} · {fmtMinutes(r.minutes)}{r.late ? " · late" : ""}</Text>
        </Card>
      ))}
      <Text style={s.h2}>Staff</Text>
      {staff.data?.items.filter((m) => m.active).map((m) => (
        <Card key={m.id}>
          <Text style={s.p}>{m.name} · {m.staffNo}{m.phoneLinked ? "" : " · phone not linked"}</Text>
          <View style={s.wrap}>
            {m.phoneLinked ? <Chip label="Reset phone" onPress={() => upd.mutate({ id: m.id, b: { unlinkPhone: true } })} /> : null}
            <Chip label="New PIN" onPress={() => upd.mutate({ id: m.id, b: { newPin: true } })} />
          </View>
        </Card>
      ))}
      <Card>
        <Field label="Add staff"><Input value={f.name} placeholder="Name" onChangeText={(t) => setF({ ...f, name: t })} accessibilityLabel="Name" autoCapitalize="words" /></Field>
        <Input value={f.staffNo} placeholder="Staff number" autoCapitalize="characters" onChangeText={(t) => setF({ ...f, staffNo: t })} accessibilityLabel="Staff number" />
        <Button title="Add" disabled={!f.name || !f.staffNo} loading={add.isPending} onPress={() => add.mutate()} />
      </Card>
      <Button title="Refresh" variant="secondary" onPress={refresh} />
    </>
  );
}
