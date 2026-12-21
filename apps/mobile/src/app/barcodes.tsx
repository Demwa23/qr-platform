import { useState } from "react";
import { Alert, FlatList, Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { can, checkBarcode, customLayoutInput, GS1_KENYA_PREFIX, resolveCustomLayout, SYMBOLOGIES, SYMBOLOGY_INFO, type Barcode, type CustomLayoutInput, type Symbology } from "@qr/shared";
import { BarcodePreview } from "../components/Barcode";
import { Button, Card, Chip, ErrorBox, Field, Input, Loading, s } from "../components/ui";
import { api, errorMessage, useSession } from "../lib/session";
import { downloadAndShare, limitText, slug } from "../lib/util";
import { postAndShare, symbologyName } from "../lib/barcodes";

function NewBarcode({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [sym, setSym] = useState<Symbology>("code128");
  const [value, setValue] = useState("");
  const [name, setName] = useState("");
  const [extra, setExtra] = useState("");
  const info = SYMBOLOGY_INFO[sym];
  const check = value.trim() ? checkBarcode(sym, value) : null;
  const m = useMutation({
    mutationFn: () => api.createBarcode({ symbology: sym, value, name, extra }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["barcodes"] }); setValue(""); setName(""); setExtra(""); onDone(); },
    onError: (e) => Alert.alert("Could not save", errorMessage(e)),
  });
  return (
    <Card>
      <Text style={s.h2}>New barcode</Text>
      <View style={s.wrap}>{SYMBOLOGIES.map((x) => <Chip key={x} label={SYMBOLOGY_INFO[x].name} active={sym === x} onPress={() => setSym(x)} />)}</View>
      <Text style={[s.hint, { marginBottom: 8 }]}>{info.use}</Text>
      {info.gtin && <Text style={[s.hint, { color: "#92400e", marginBottom: 8 }]}>Retail numbers come from GS1 Kenya (company prefix {GS1_KENYA_PREFIX}…). Leave off the last digit and we add the check digit.</Text>}
      <Field label={info.gtin ? "Number" : "Value"} error={check && !check.ok ? check.error : undefined} hint={info.accepts}>
        <Input value={value} onChangeText={setValue} placeholder={info.example} keyboardType={info.gtin ? "number-pad" : "default"} autoCapitalize="characters" accessibilityLabel="Barcode value" />
      </Field>
      {check?.ok && <BarcodePreview symbology={sym} value={check.value} />}
      <Field label="Name on the label (optional)"><Input value={name} onChangeText={setName} maxLength={100} accessibilityLabel="Name" /></Field>
      <Field label="Extra line, e.g. price (optional)"><Input value={extra} onChangeText={setExtra} maxLength={60} accessibilityLabel="Extra line" /></Field>
      <Button title="Save barcode" loading={m.isPending} disabled={!check?.ok} onPress={() => m.mutate()} />
    </Card>
  );
}

function Row({ b }: { b: Barcode }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const share = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); } catch (e) { Alert.alert("Could not share", errorMessage(e)); } finally { setBusy(null); }
  };
  const file = slug(`${b.name ? `${b.name}-` : ""}${b.value}`);
  return (
    <Card>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityLabel={`Barcode ${b.value}`}>
        <BarcodePreview symbology={b.symbology} value={b.value} height={56} />
        <Text style={[s.p, { fontWeight: "600", marginTop: 4 }]}>{b.name ?? b.value}</Text>
        <Text style={s.hint}>{symbologyName(b.symbology)} · {b.value}{b.extra ? ` · ${b.extra}` : ""}{b.item ? ` · 🔗 ${b.item.name}${b.item.kind === "stock" ? ` (${b.item.quantity} ${b.item.unit})` : ""}` : ""}</Text>
      </Pressable>
      {open && (
        <View style={[s.wrap, { marginTop: 8 }]}>
          <Chip label={busy === "png" ? "…" : "Share PNG"} onPress={() => share("png", () => downloadAndShare(`/barcodes/${b.id}/image.png`, `${file}.png`, "png"))} />
          <Chip label={busy === "svg" ? "…" : "Share SVG"} onPress={() => share("svg", () => downloadAndShare(`/barcodes/${b.id}/image.svg`, `${file}.svg`, "svg"))} />
          <Chip label={printing ? "Hide label sizes" : "Print labels…"} active={printing} onPress={() => setPrinting(!printing)} />
        </View>
      )}
      {open && printing && <PrintLabels b={b} file={file} />}
    </Card>
  );
}

const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(",", ".")));

function checkRoll(spec: CustomLayoutInput): { layout: { pageW: number; pageH: number } } | { error: string } {
  if (!Number.isFinite(spec.labelW) || !Number.isFinite(spec.labelH)) return { error: "Enter the label width and height in mm." };
  const p = customLayoutInput.safeParse(spec);
  if (!p.success) {
    const f = String(p.error.issues[0]?.path[0] ?? "");
    const names: Record<string, string> = { labelW: "Width must be 10 to 300 mm.", labelH: "Height must be 5 to 300 mm.", cols: "Labels across must be 1 to 12.", gapX: "Gap must be 0 to 50 mm." };
    return { error: names[f] ?? "Check the label size." };
  }
  return resolveCustomLayout(p.data);
}

/** Pick a label size for this barcode: the workspace's saved sizes (made in the web app), the common presets, or a custom roll typed here. */
function PrintLabels({ b, file }: { b: Barcode; file: string }) {
  const layouts = useQuery({ queryKey: ["barcodes", "layouts"], queryFn: () => api.labelLayouts(), staleTime: 60_000 });
  const [copies, setCopies] = useState("1");
  const [custom, setCustom] = useState(false);
  const [w, setW] = useState("50");
  const [h, setH] = useState("25");
  const [across, setAcross] = useState("1");
  const [gap, setGap] = useState("2");
  const [busy, setBusy] = useState<string | null>(null);
  const n = Math.max(1, Math.min(480, Math.floor(num(copies)) || 1));
  const spec: CustomLayoutInput = { kind: "roll", labelW: num(w), labelH: num(h), cols: Math.floor(num(across)) || 1, rows: 1, marginTop: 0, marginLeft: 0, gapX: num(gap) || 0, gapY: 0 };
  const resolved = custom ? checkRoll(spec) : null;
  const print = async (key: string, body: Record<string, unknown>, name: string) => {
    setBusy(key);
    try { await postAndShare("/barcodes/labels.pdf", { ids: [b.id], copies: n, ...body }, `${file}-${name}.pdf`, "application/pdf"); }
    catch (e) { Alert.alert("Could not make labels", errorMessage(e)); }
    finally { setBusy(null); }
  };
  const presets = (layouts.data?.layouts ?? []).filter((l) => ["roll-50x25", "roll-40x30", "roll-58x40", "a4-21", "a4-65"].includes(l.id));
  return (
    <View style={{ marginTop: 8 }}>
      <Field label="Copies"><Input value={copies} onChangeText={setCopies} keyboardType="number-pad" accessibilityLabel="Copies" /></Field>
      {layouts.isPending && <Loading />}
      {layouts.isError && <ErrorBox message={errorMessage(layouts.error)} onRetry={() => layouts.refetch()} />}
      {!!layouts.data?.saved.length && <Text style={s.label}>Your sizes</Text>}
      <View style={s.wrap}>
        {layouts.data?.saved.map((l) => <Chip key={l.id} label={busy === l.id ? "…" : l.name} onPress={() => print(l.id, { layout: l.id }, `${l.labelW}x${l.labelH}mm`)} />)}
      </View>
      {!!presets.length && <Text style={s.label}>Common sizes</Text>}
      <View style={s.wrap}>
        {presets.map((l) => <Chip key={l.id} label={busy === l.id ? "…" : l.name} onPress={() => print(l.id, { layout: l.id }, l.id)} />)}
        <Chip label="Custom roll size…" active={custom} onPress={() => setCustom(!custom)} />
      </View>
      {custom && (
        <View>
          <Text style={[s.hint, { marginBottom: 8 }]}>Measure one label, not the backing paper. More shapes (sheets, margins) and saving sizes for the team are in the web app.</Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}><Field label="Width (mm)"><Input value={w} onChangeText={setW} keyboardType="decimal-pad" accessibilityLabel="Label width" /></Field></View>
            <View style={{ flex: 1 }}><Field label="Height (mm)"><Input value={h} onChangeText={setH} keyboardType="decimal-pad" accessibilityLabel="Label height" /></Field></View>
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}><Field label="Labels across"><Input value={across} onChangeText={setAcross} keyboardType="number-pad" accessibilityLabel="Labels across" /></Field></View>
            <View style={{ flex: 1 }}><Field label="Gap across (mm)"><Input value={gap} onChangeText={setGap} keyboardType="decimal-pad" accessibilityLabel="Gap across" /></Field></View>
          </View>
          {resolved && "error" in resolved && <Text style={[s.hint, { color: "#b91c1c", marginBottom: 8 }]}>{resolved.error}</Text>}
          {resolved && "layout" in resolved && <Text style={[s.hint, { marginBottom: 8 }]}>Set the printer paper to {resolved.layout.pageW} × {resolved.layout.pageH} mm.</Text>}
          <Button title="Share label PDF" loading={busy === "custom"} disabled={!resolved || !("layout" in resolved)} onPress={() => print("custom", { layout: "custom", custom: spec }, `${spec.labelW}x${spec.labelH}mm`)} />
        </View>
      )}
    </View>
  );
}

/** Barcodes for papers, packing sheets, shelves and products: create, preview, share and print labels from the phone. */
export default function Barcodes() {
  const { org } = useSession();
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const sum = useQuery({ queryKey: ["barcodes", "summary"], queryFn: () => api.barcodeSummary() });
  const q = useQuery({ queryKey: ["barcodes", "list", search], queryFn: () => api.barcodes({ search: search || undefined, pageSize: 100 }) });
  const writer = !!org && can(org.role, "qr:write");
  return (
    <FlatList
      style={s.screen}
      contentContainerStyle={s.scroll}
      keyboardShouldPersistTaps="handled"
      data={q.data?.items ?? []}
      keyExtractor={(b) => b.id}
      renderItem={({ item }) => <Row b={item} />}
      ListHeaderComponent={
        <View>
          {sum.data && <Text style={[s.hint, { marginBottom: 8 }]}>{sum.data.total.toLocaleString()} of {limitText(sum.data.limit)} barcodes · {sum.data.linked} linked to stock</Text>}
          {writer && (adding ? <NewBarcode onDone={() => setAdding(false)} /> : <Button title="New barcode" onPress={() => setAdding(true)} style={{ marginBottom: 12 }} />)}
          <Input value={search} onChangeText={setSearch} placeholder="Search value, name or batch" accessibilityLabel="Search barcodes" style={{ marginBottom: 12 }} />
          {q.isPending && <Loading />}
          {q.isError && <ErrorBox message={errorMessage(q.error)} onRetry={() => q.refetch()} />}
        </View>
      }
      ListEmptyComponent={q.isSuccess ? <Text style={[s.hint, { textAlign: "center", marginTop: 24 }]}>{search ? "No barcodes match." : "No barcodes yet. Bulk import from Excel is in the web app."}</Text> : undefined}
    />
  );
}
