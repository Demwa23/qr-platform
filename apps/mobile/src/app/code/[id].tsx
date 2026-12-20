import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Share, Text, View } from "react-native";
import { can, normalizeStyle, QR_TYPE_LABELS, summarizeContent, validatePayload, type QrCode, type QrStatus, type QrStyle } from "@qr/shared";
import { Breakdown, ScanBars } from "../../components/Charts";
import { ContentForm, fromApiPayload, toApiPayload } from "../../components/ContentForm";
import { Studio } from "../../components/Studio";
import { PaymentRow, PaymentSummaryStats } from "../../components/Payments";
import { Badge, Button, Card, Chip, ErrorBox, Input, Loading, QrPreview, s, Stat } from "../../components/ui";
import { api, errorMessage, useSession } from "../../lib/session";
import { deviceTz, downloadAndShare, fmtDate, fmtDateTime, slug, statusTone } from "../../lib/util";

type Tab = "overview" | "payments" | "content" | "design" | "analytics" | "history";

export default function CodeDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useQuery({ queryKey: ["qr", id], queryFn: () => api.getQr(id) });
  const [tab, setTab] = useState<Tab>("overview");
  if (q.isPending) return <Loading />;
  if (q.isError) return <View style={s.scroll}><ErrorBox message={errorMessage(q.error)} onRetry={() => q.refetch()} /></View>;
  const qr = q.data;
  const tabs: [Tab, string][] = [["overview", "Overview"], ...(qr.type === "pay" ? ([["payments", "Payments"]] as [Tab, string][]) : []),
    ["content", qr.type === "pay" ? "Payment settings" : qr.kind === "dynamic" ? "Destination" : "Content"], ["design", "Design"],
    ...(qr.kind === "dynamic" ? ([["analytics", "Analytics"], ["history", "History"]] as [Tab, string][]) : [])];
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: qr.name }} />
      <ScrollView style={s.screen} contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
          {tabs.map(([k, l]) => <Chip key={k} label={l} active={tab === k} onPress={() => setTab(k)} />)}
        </ScrollView>
        {tab === "overview" && <Overview qr={qr} />}
        {tab === "payments" && <PaymentsTab qr={qr} />}
        {tab === "content" && <ContentTab key={qr.updatedAt} qr={qr} />}
        {tab === "design" && <DesignTab qr={qr} />}
        {tab === "analytics" && <AnalyticsTab qr={qr} />}
        {tab === "history" && <HistoryTab qr={qr} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function useEditable() {
  const { org } = useSession();
  return !!org && can(org.role, "qr:write");
}

function useSaveQr(qr: QrCode) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: Parameters<typeof api.updateQr>[1]) => api.updateQr(qr.id, b),
    onSuccess: (updated) => {
      qc.setQueryData(["qr", qr.id], updated);
      qc.invalidateQueries({ queryKey: ["qr", "list"] });
      qc.invalidateQueries({ queryKey: ["qr", qr.id, "history"] });
    },
    onError: (e) => Alert.alert("Could not save", errorMessage(e)),
  });
}

function Overview({ qr }: { qr: QrCode }) {
  const qc = useQueryClient();
  const editable = useEditable();
  const save = useSaveQr(qr);
  const [busy, setBusy] = useState<string | null>(null);
  const file = slug(qr.name);

  const download = async (fmt: "png" | "svg" | "pdf") => {
    setBusy(fmt);
    try { await downloadAndShare(`/qr/${qr.id}/download?format=${fmt}&size=1024`, `${file}.${fmt}`, fmt); }
    catch (e) { Alert.alert("Download failed", errorMessage(e)); }
    finally { setBusy(null); }
  };

  const setStatus = (status: QrStatus) => save.mutate({ status });

  const duplicate = async () => {
    try {
      const c = await api.duplicateQr(qr.id);
      qc.invalidateQueries({ queryKey: ["qr", "list"] });
      router.replace(`/code/${c.id}`);
    } catch (e) { Alert.alert("Could not duplicate", errorMessage(e)); }
  };

  const remove = () => Alert.alert("Delete this code?",
    qr.kind === "dynamic" ? "Printed copies will stop working and scan history is deleted. Archive it instead if you might need it again." : "Printed static codes keep working because their content is encoded directly.",
    [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: async () => {
      try {
        await api.deleteQr(qr.id);
        qc.removeQueries({ queryKey: ["qr", qr.id] });
        qc.invalidateQueries({ queryKey: ["qr", "list"] });
        router.back();
      } catch (e) { Alert.alert("Could not delete", errorMessage(e)); }
    } }]);

  return (
    <>
      <Card style={{ alignItems: "center" }}>
        <QrPreview content={qr.encodedContent} style={qr.style} size={240} />
        <View style={[s.row, { gap: 6, marginTop: 10 }]}>
          <Badge label={qr.kind} tone="info" /><Badge label={qr.status} tone={statusTone(qr.status)} /><Badge label={QR_TYPE_LABELS[qr.type]} />
        </View>
      </Card>
      <Card>
        <Text style={s.label}>{qr.kind === "dynamic" ? "Destination" : "Content"}</Text>
        <Text style={s.p} selectable>{summarizeContent(qr.type, qr.payload)}</Text>
        {qr.shortUrl && (
          <>
            <Text style={[s.label, { marginTop: 10 }]}>Short link</Text>
            <Text style={[s.p, { color: "#2563eb" }]} selectable>{qr.shortUrl}</Text>
            <View style={[s.row, { gap: 8, marginTop: 6 }]}>
              <Button title="Copy" variant="secondary" style={{ flex: 1 }} onPress={async () => { await Clipboard.setStringAsync(qr.shortUrl!); Alert.alert("Link copied"); }} />
              <Button title="Share" variant="secondary" style={{ flex: 1 }} onPress={() => Share.share({ message: qr.shortUrl!, url: qr.shortUrl! })} />
            </View>
          </>
        )}
        <Text style={[s.hint, { marginTop: 10 }]}>Created {fmtDate(qr.createdAt)}{qr.expiresAt ? ` · expires ${fmtDate(qr.expiresAt)}` : ""}</Text>
        {qr.tags.length > 0 && <Text style={s.hint}>Tags: {qr.tags.join(", ")}</Text>}
      </Card>
      {qr.kind === "dynamic" && <View style={s.row}><Stat label="Total scans" value={qr.scanCount} /></View>}
      <Card>
        <Text style={s.h2}>Download & share</Text>
        <View style={[s.row, { gap: 8 }]}>
          {(["png", "svg", "pdf"] as const).map((f) => <Button key={f} title={f.toUpperCase()} variant="secondary" loading={busy === f} onPress={() => download(f)} style={{ flex: 1 }} />)}
        </View>
      </Card>
      {editable && (
        <Card>
          <Text style={s.h2}>Manage</Text>
          {qr.kind === "dynamic" && (
            <View style={[s.row, { gap: 8, marginBottom: 8 }]}>
              {qr.status !== "active" && <Button title="Activate" variant="secondary" style={{ flex: 1 }} loading={save.isPending} onPress={() => setStatus("active")} />}
              {qr.status === "active" && <Button title="Pause" variant="secondary" style={{ flex: 1 }} loading={save.isPending} onPress={() => setStatus("paused")} />}
              {qr.status !== "archived" && <Button title="Archive" variant="secondary" style={{ flex: 1 }} loading={save.isPending} onPress={() => setStatus("archived")} />}
            </View>
          )}
          <Button title="Duplicate" variant="secondary" onPress={duplicate} style={{ marginBottom: 8 }} />
          <Button title="Delete" variant="danger" onPress={remove} />
        </Card>
      )}
    </>
  );
}

function ContentTab({ qr }: { qr: QrCode }) {
  const editable = useEditable();
  const save = useSaveQr(qr);
  const [name, setName] = useState(qr.name);
  const [value, setValue] = useState<Record<string, any>>(() => fromApiPayload(qr.type, qr.payload));
  const [show, setShow] = useState(false);
  const payload = useMemo(() => toApiPayload(qr.type, value), [qr.type, value]);
  const errors = useMemo(() => validatePayload(qr.type, payload), [qr.type, payload]);

  const submit = () => {
    setShow(true);
    if (Object.keys(errors).length || !name.trim()) return;
    save.mutate({ name: name.trim(), payload }, { onSuccess: () => Alert.alert(qr.kind === "dynamic" ? "Destination updated" : "Saved", qr.kind === "dynamic" ? "Scans now go to the new destination. The printed code stays the same." : undefined) });
  };

  if (!editable) return <Card><Text style={s.p}>{summarizeContent(qr.type, qr.payload)}</Text><Text style={s.hint}>Viewers cannot edit codes.</Text></Card>;
  return (
    <>
      {qr.kind === "static" && <Card style={{ backgroundColor: "#fffbeb", borderColor: "#fde68a" }}><Text style={{ color: "#92400e" }}>Static codes encode their content directly. Changing it creates a different image, so codes you already printed keep the old content.</Text></Card>}
      <Card>
        <Text style={s.label}>Name</Text>
        <Input value={name} onChangeText={setName} accessibilityLabel="Code name" style={{ marginBottom: 12 }} />
        <ContentForm type={qr.type} value={value} onChange={setValue} errors={errors} showErrors={show} />
        <Button title={qr.kind === "dynamic" ? "Update destination" : "Save content"} onPress={submit} loading={save.isPending} />
      </Card>
    </>
  );
}

function DesignTab({ qr }: { qr: QrCode }) {
  const editable = useEditable();
  const save = useSaveQr(qr);
  const sub = useQuery({ queryKey: ["subscription"], queryFn: () => api.subscription() });
  const qc = useQueryClient();
  const [style, setStyle] = useState<QrStyle>(() => normalizeStyle(qr.style));
  const [tpl, setTpl] = useState("");
  const dirty = JSON.stringify(style) !== JSON.stringify(normalizeStyle(qr.style));
  return (
    <>
      <View style={{ alignItems: "center", marginBottom: 12 }}><QrPreview content={qr.encodedContent} style={style} size={220} /></View>
      {editable ? (
        <>
          <Studio style={style} onChange={setStyle} logoAllowed={!!sub.data?.plan.limits.customLogo} />
          <Button title="Save design" onPress={() => save.mutate({ style }, { onSuccess: () => Alert.alert("Design saved") })} loading={save.isPending} disabled={!dirty} style={{ marginBottom: 12 }} />
          <Card>
            <Text style={s.h2}>Save as template</Text>
            <Input value={tpl} onChangeText={setTpl} placeholder="Template name" accessibilityLabel="Template name" style={{ marginBottom: 8 }} />
            <Button title="Save template" variant="secondary" disabled={!tpl.trim()} onPress={async () => {
              try { await api.saveTemplate(tpl.trim(), style); setTpl(""); qc.invalidateQueries({ queryKey: ["templates"] }); Alert.alert("Template saved"); }
              catch (e) { Alert.alert("Could not save template", errorMessage(e)); }
            }} />
          </Card>
        </>
      ) : <Text style={s.hint}>Viewers cannot change the design.</Text>}
    </>
  );
}

function PaymentsTab({ qr }: { qr: QrCode }) {
  const q = useQuery({ queryKey: ["shop-payments", "code", qr.id], queryFn: () => api.shopPayments({ qrId: qr.id, pageSize: 30 }), refetchInterval: 10_000 });
  return (
    <>
      <PaymentSummaryStats qrId={qr.id} />
      {q.isPending ? <Loading /> : q.isError ? <ErrorBox message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : q.data.items.length === 0
        ? <Card><Text style={s.p}>No payments yet. Scan the code with your phone to try it.</Text></Card>
        : q.data.items.map((p) => <PaymentRow key={p.id} p={p} showCode={false} />)}
    </>
  );
}

function AnalyticsTab({ qr }: { qr: QrCode }) {
  const [days, setDays] = useState(30);
  const a = useQuery({ queryKey: ["qr", qr.id, "analytics", days], queryFn: () => api.qrAnalytics(qr.id, { days, tz: deviceTz() }) });
  const [busy, setBusy] = useState(false);
  return (
    <>
      <View style={s.wrap}>{[7, 30, 90, 365].map((n) => <Chip key={n} label={`${n}d`} active={days === n} onPress={() => setDays(n)} />)}</View>
      {a.isPending ? <Loading /> : a.isError ? <ErrorBox message={errorMessage(a.error)} onRetry={() => a.refetch()} /> : (
        <>
          <View style={s.row}><Stat label="Scans" value={a.data.total} /><Stat label="Unique" value={a.data.unique} /></View>
          <Card style={{ marginTop: 8 }}><Text style={s.h2}>Scans per day</Text><ScanBars series={a.data.series} /></Card>
          <Breakdown title="Countries" items={a.data.byCountry} />
          <Breakdown title="Cities" items={a.data.byCity} />
          <Breakdown title="Devices" items={a.data.byDevice} />
          <Breakdown title="Operating systems" items={a.data.byOs} />
          <Breakdown title="Browsers" items={a.data.byBrowser} />
          <Button title="Export scans (CSV)" variant="secondary" loading={busy} onPress={async () => {
            setBusy(true);
            try { await downloadAndShare(`/qr/${qr.id}/scans.csv?days=${days}`, `${slug(qr.name)}-scans.csv`, "csv"); }
            catch (e) { Alert.alert("Export failed", errorMessage(e)); }
            finally { setBusy(false); }
          }} />
        </>
      )}
    </>
  );
}

function HistoryTab({ qr }: { qr: QrCode }) {
  const h = useQuery({ queryKey: ["qr", qr.id, "history"], queryFn: () => api.qrHistory(qr.id) });
  if (h.isPending) return <Loading />;
  if (h.isError) return <ErrorBox message={errorMessage(h.error)} onRetry={() => h.refetch()} />;
  if (!h.data.items.length) return <Card><Text style={s.hint}>No destination changes yet.</Text></Card>;
  return (
    <>
      {h.data.items.map((e) => (
        <Card key={e.id}>
          <Text style={s.hint}>{fmtDateTime(e.changedAt)}{e.changedBy ? ` · ${e.changedBy}` : ""}</Text>
          <Text style={[s.p, { color: "#94a3b8", textDecorationLine: "line-through" }]}>{summarizeContent(qr.type, e.oldPayload)}</Text>
          <Text style={s.p}>{summarizeContent(qr.type, e.newPayload)}</Text>
        </Card>
      ))}
    </>
  );
}
