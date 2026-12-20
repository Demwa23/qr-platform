import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { formatSerial, normalizeSerial, VERIFY_RESULT_LABELS, type QrCode, type VerifyResult } from "@qr/shared";
import { api, errorMessage } from "../../lib/session";
import { Badge, Button, Card, Chip, ErrorBox, Field, Input, Loading, s, Stat } from "../ui";
import { ago, Toggle } from "./common";

type V = Record<string, any>;
const TONE: Record<VerifyResult, "success" | "warn" | "danger"> = { genuine: "success", warning: "warn", pin_wrong: "warn", void: "danger", unknown: "danger" };
const fmt = (x: string) => (x.length === 10 ? formatSerial(x) : x);

export function VerifyFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  return (
    <View>
      <Field label="Product name" error={err("title")}><Input value={value.title ?? ""} maxLength={100} onChangeText={(t) => set("title", t)} accessibilityLabel="Product name" autoCapitalize="words" /></Field>
      <Field label="Brand (optional)" error={err("brand")}><Input value={value.brand ?? ""} maxLength={80} onChangeText={(t) => set("brand", t)} accessibilityLabel="Brand" autoCapitalize="words" /></Field>
      <Field label="Description (optional)" error={err("description")}><Input value={value.description ?? ""} maxLength={400} multiline onChangeText={(t) => set("description", t)} accessibilityLabel="Description" /></Field>
      <Field label="Warn after this many phones"><View style={s.wrap}>{[1, 2, 3, 5, 10].map((n) => <Chip key={n} label={String(n)} active={(value.warnAfterDevices ?? 3) === n} onPress={() => set("warnAfterDevices", n)} />)}</View></Field>
      <Toggle label="Let buyers report suspected fakes" value={value.allowReports !== false} onChange={(b) => set("allowReports", b)} />
      <Field label="Support phone (optional)" error={err("supportPhone")}><Input value={value.supportPhone ?? ""} keyboardType="phone-pad" onChangeText={(t) => set("supportPhone", t)} accessibilityLabel="Support phone" /></Field>
      <Text style={s.hint}>Create and print label batches on the web dashboard.</Text>
    </View>
  );
}

export function VerifyTab({ qr }: { qr: QrCode }) {
  const [text, setText] = useState("");
  const [serial, setSerial] = useState<string | null>(null);
  const sum = useQuery({ queryKey: ["verify", qr.id, "summary"], queryFn: () => api.verifySummary(qr.id) });
  const checks = useQuery({ queryKey: ["verify", qr.id, "flagged"], queryFn: () => api.verifyChecks(qr.id, { result: "flagged", pageSize: 30 }) });
  const reports = useQuery({ queryKey: ["verify", qr.id, "reports"], queryFn: () => api.verifyReports(qr.id, { pageSize: 20 }) });
  const one = useQuery({ queryKey: ["verify", qr.id, "serial", serial], queryFn: () => api.verifySerial(qr.id, serial!), enabled: !!serial, retry: false });
  return (
    <>
      {sum.data && <View style={s.row}><Stat label="Labels" value={sum.data.serials} /><Stat label="Suspicious (30d)" value={sum.data.flagged30d} /><Stat label="Reports" value={sum.data.openReports} /></View>}
      <Card>
        <Field label="Look up a serial"><Input value={text} onChangeText={setText} autoCapitalize="characters" placeholder="XXXXX-XXXXX" accessibilityLabel="Serial" /></Field>
        <Button title="Look up" disabled={!normalizeSerial(text)} onPress={() => setSerial(normalizeSerial(text))} />
        {serial ? (one.isPending ? <Loading /> : one.isError ? <Text style={s.error}>{errorMessage(one.error)}</Text> : (
          <View style={{ marginTop: 8 }}>
            <Text style={s.p}>{formatSerial(one.data.serial.serial)} · {one.data.serial.batchLabel}{one.data.serial.voided ? " · cancelled" : ""}</Text>
            <Text style={s.hint}>{one.data.serial.checks} checks on {one.data.serial.devices} phones</Text>
            {one.data.checks.slice(0, 10).map((c) => <View key={c.id} style={[s.row, { justifyContent: "space-between" }]}><Text style={s.hint}>{ago(c.createdAt)}</Text><Badge label={VERIFY_RESULT_LABELS[c.result]} tone={TONE[c.result]} /></View>)}
          </View>
        )) : null}
      </Card>
      <Text style={s.h2}>Suspicious checks</Text>
      {checks.isPending ? <Loading /> : checks.isError ? <ErrorBox message={errorMessage(checks.error)} onRetry={() => checks.refetch()} /> : checks.data.items.length === 0
        ? <Card><Text style={s.p}>Nothing suspicious so far.</Text></Card>
        : checks.data.items.map((c) => <Card key={c.id}><View style={[s.row, { justifyContent: "space-between" }]}><Text style={s.p}>{fmt(c.serial)}</Text><Badge label={VERIFY_RESULT_LABELS[c.result]} tone={TONE[c.result]} /></View><Text style={s.hint}>{ago(c.createdAt)}{c.batchLabel ? ` · ${c.batchLabel}` : ""}</Text></Card>)}
      {reports.data && reports.data.items.length > 0 ? <>
        <Text style={s.h2}>Fake reports</Text>
        {reports.data.items.map((r) => <Card key={r.id}><Text style={s.p}>{r.place || "Unknown place"}{r.serial ? ` · ${fmt(r.serial)}` : ""}</Text>{r.comment ? <Text style={s.hint}>{r.comment}</Text> : null}<Text style={s.hint}>{ago(r.createdAt)} · {r.status}</Text></Card>)}
      </> : null}
      <Button title="Refresh" variant="secondary" onPress={() => { sum.refetch(); checks.refetch(); reports.refetch(); }} />
    </>
  );
}
