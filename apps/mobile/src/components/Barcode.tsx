import { useMemo, useState } from "react";
import { Alert, Text, View } from "react-native";
import { SvgXml } from "react-native-svg";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { renderBarcodeSvg, type BarcodeLookup, type Symbology } from "@qr/shared";
import { api, errorMessage } from "../lib/session";
import { Badge, Button, Card, Chip, Input, s } from "./ui";

/** A barcode drawn on the phone with the same encoder the API uses for downloads and labels. */
export function BarcodePreview({ symbology, value, height = 90 }: { symbology: Symbology; value: string; height?: number }) {
  const out = useMemo(() => { try { return renderBarcodeSvg(symbology, value, { moduleWidth: 2 }); } catch { return null; } }, [symbology, value]);
  if (!out) return <View style={[s.center, { height, backgroundColor: "#f1f5f9", borderRadius: 8 }]}><Text style={s.hint}>No preview</Text></View>;
  const width = (out.width / out.height) * height;
  return <View accessibilityLabel={`Barcode ${out.value}`} testID="barcode-preview" style={{ alignItems: "center" }}><SvgXml xml={out.svg} width={width} height={height} /></View>;
}

/** After scanning: show what the code is and let staff receive, issue or count a linked stock item. */
export function ScanStock({ code, canWrite }: { code: string; canWrite: boolean }) {
  const qc = useQueryClient();
  const look = useQuery({ queryKey: ["barcode-lookup", code], queryFn: () => api.lookupBarcode(code) });
  const [qty, setQty] = useState("1");
  const [item, setItem] = useState<BarcodeLookup["item"]>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const it = item ?? look.data?.item ?? null;
  const mv = useMutation({
    mutationFn: (kind: "in" | "out" | "count") => api.barcodeStock(it!.id, { kind, qty: Number(qty) }),
    onSuccess: (r) => { setMsg(r.message); setItem({ ...it!, quantity: r.item.quantity, low: r.item.low }); void qc.invalidateQueries({ queryKey: ["inventory", it!.qrId] }); },
    onError: (e) => Alert.alert("Could not save", errorMessage(e)),
  });
  if (look.isPending) return <Card><Text style={s.hint}>Looking it up…</Text></Card>;
  if (look.isError) return null;
  const d = look.data;
  if (!d.barcode && !it) return <Card><Text style={s.p}>{"This isn't one of your workspace's barcodes or stock items."}</Text></Card>;
  const n = Number(qty);
  return (
    <Card>
      {d.barcode && <Text style={s.p}>Your barcode{d.barcode.name ? `: ${d.barcode.name}` : ""}{d.barcode.extra ? ` · ${d.barcode.extra}` : ""}</Text>}
      {it ? (
        <View style={{ marginTop: 6 }}>
          <View style={[s.row, { justifyContent: "space-between" }]}>
            <Text style={[s.h2, { flex: 1, marginBottom: 0 }]}>{it.name}</Text>
            {it.kind === "stock" ? <Text testID="stock-qty" style={{ fontSize: 18, fontWeight: "700", color: it.low ? "#dc2626" : "#0f172a" }}>{it.quantity.toLocaleString()} {it.unit}</Text> : <Badge label="Asset" />}
          </View>
          <Text style={s.hint}>{it.qrName}{it.sku ? ` · ${it.sku}` : ""}{it.location ? ` · ${it.location}` : ""}{it.low ? " · Low stock" : ""}</Text>
          {it.kind === "stock" && canWrite && (
            <View style={[s.row, { marginTop: 10 }]}>
              <View style={{ width: 80, marginRight: 6 }}><Input value={qty} onChangeText={setQty} keyboardType="number-pad" accessibilityLabel="Quantity" /></View>
              <Chip label="Receive" onPress={() => n > 0 && mv.mutate("in")} />
              <Chip label="Issue" onPress={() => n > 0 && mv.mutate("out")} />
              <Chip label="Count" onPress={() => qty !== "" && n >= 0 && mv.mutate("count")} />
            </View>
          )}
          {msg && <Text style={[s.p, { color: "#15803d", fontWeight: "600", marginTop: 6 }]}>{msg}</Text>}
          <Button title="Open stock register" variant="secondary" onPress={() => router.push(`/code/${it.qrId}`)} style={{ marginTop: 8 }} />
        </View>
      ) : <Text style={s.hint}>Not linked to a stock item. Link it on the Barcodes page in the web app to update stock by scanning.</Text>}
    </Card>
  );
}
