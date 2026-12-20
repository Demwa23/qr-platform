import { useState } from "react";
import { Alert, FlatList, Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { can, checkBarcode, GS1_KENYA_PREFIX, SYMBOLOGIES, SYMBOLOGY_INFO, type Barcode, type Symbology } from "@qr/shared";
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
          <Chip label={busy === "roll" ? "…" : "Label 50×25 mm"} onPress={() => share("roll", () => postAndShare("/barcodes/labels.pdf", { ids: [b.id], layout: "roll-50x25" }, `${file}-label.pdf`, "application/pdf"))} />
          <Chip label={busy === "a4" ? "…" : "A4 sheet (21)"} onPress={() => share("a4", () => postAndShare("/barcodes/labels.pdf", { ids: [b.id], layout: "a4-21", copies: 21 }, `${file}-sheet.pdf`, "application/pdf"))} />
        </View>
      )}
    </Card>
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
