import { useQuery } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import { Alert, Pressable, Switch, Text, View } from "react-native";
import { LOGO_DATA_URL, normalizeStyle, STYLE_PRESETS, styleWarnings, type QrStyle } from "@qr/shared";
import { api } from "../lib/session";
import { Button, Card, Chip, Field, Input, s } from "./ui";

const SWATCHES = ["#000000", "#0f172a", "#1d4ed8", "#0b3d91", "#14532d", "#9a3412", "#7c3aed", "#db2777", "#ffffff"];
const HEX = /^#[0-9a-fA-F]{6}$/;

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <Field label={label} error={HEX.test(text) ? undefined : "Use a colour like #1d4ed8"}>
      <View style={s.row}>
        <View style={{ width: 36, height: 36, borderRadius: 6, backgroundColor: HEX.test(text) ? text : value, borderWidth: 1, borderColor: "#cbd5e1", marginRight: 8 }} />
        <Input style={{ flex: 1 }} value={text} autoCapitalize="none" maxLength={7} accessibilityLabel={label}
          onChangeText={(t) => { setText(t); if (HEX.test(t)) onChange(t.toLowerCase()); }} />
      </View>
      <View style={[s.wrap, { marginTop: 6 }]}>
        {SWATCHES.map((c) => (
          <Pressable key={c} accessibilityLabel={`${label} ${c}`} onPress={() => { setText(c); onChange(c); }}
            style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: c, marginRight: 6, marginBottom: 6, borderWidth: c === value ? 3 : 1, borderColor: c === value ? "#2563eb" : "#cbd5e1" }} />
        ))}
      </View>
    </Field>
  );
}

function Options<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <Field label={label}>
      <View style={s.wrap}>{options.map(([k, l]) => <Chip key={k} label={l} active={value === k} onPress={() => onChange(k)} />)}</View>
    </Field>
  );
}

/** Customisation studio: presets, saved templates, colours, gradient, shapes, logo, frame, error correction. */
export function Studio({ style, onChange, logoAllowed }: { style: QrStyle; onChange: (s: QrStyle) => void; logoAllowed: boolean }) {
  const templates = useQuery({ queryKey: ["templates"], queryFn: () => api.templates() });
  const set = (patch: Partial<QrStyle>) => onChange(normalizeStyle({ ...style, ...patch }));
  const warnings = styleWarnings(style);
  // Re-mount colour inputs when a preset/template replaces the whole style.
  const [rev, setRev] = useState(0);
  const apply = (input: unknown) => { onChange(normalizeStyle(input)); setRev((r) => r + 1); };

  const pickLogo = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.4, base64: true });
    if (r.canceled || !r.assets[0]?.base64) return;
    const a = r.assets[0];
    const mime = a.mimeType && /^image\/(png|jpeg|webp)$/.test(a.mimeType) ? a.mimeType : "image/jpeg";
    const dataUrl = `data:${mime};base64,${a.base64}`;
    if (dataUrl.length > 400_000) return Alert.alert("Logo too large", "Pick a smaller image or crop it tighter.");
    if (!LOGO_DATA_URL.test(dataUrl)) return Alert.alert("Unsupported image", "Use a PNG, JPEG or WEBP image.");
    set({ logo: { dataUrl, sizeRatio: 0.22, excavate: true } });
  };

  return (
    <View key={rev}>
      <Card>
        <Text style={s.h2}>Presets</Text>
        <View style={s.wrap}>{STYLE_PRESETS.map((p) => <Chip key={p.name} label={p.name} onPress={() => apply(p.style)} />)}</View>
        {!!templates.data?.items.length && (
          <>
            <Text style={[s.label, { marginTop: 8 }]}>Your templates</Text>
            <View style={s.wrap}>{templates.data.items.map((t) => <Chip key={t.id} label={t.name} onPress={() => apply(t.style)} />)}</View>
          </>
        )}
      </Card>
      <Card>
        <Text style={s.h2}>Colours</Text>
        <ColorField label="Foreground" value={style.fgColor} onChange={(fgColor) => set({ fgColor })} />
        <ColorField label="Background" value={style.bgColor} onChange={(bgColor) => set({ bgColor })} />
        <Options label="Gradient" value={style.gradient.type} options={[["none", "None"], ["linear", "Linear"], ["radial", "Radial"]] as const}
          onChange={(type) => set({ gradient: { ...style.gradient, type } })} />
        {style.gradient.type !== "none" && <ColorField label="Gradient end colour" value={style.gradient.color2} onChange={(color2) => set({ gradient: { ...style.gradient, color2 } })} />}
        <View style={[s.row, { justifyContent: "space-between" }]}>
          <Text style={s.p}>Custom eye colour</Text>
          <Switch value={!!style.eyeColor} onValueChange={(b) => set({ eyeColor: b ? style.fgColor : null })} accessibilityLabel="Custom eye colour" />
        </View>
        {style.eyeColor && <ColorField label="Eye colour" value={style.eyeColor} onChange={(eyeColor) => set({ eyeColor })} />}
      </Card>
      <Card>
        <Text style={s.h2}>Shapes</Text>
        <Options label="Dots" value={style.dotStyle} options={[["square", "Square"], ["rounded", "Rounded"], ["extra-rounded", "Extra rounded"], ["dots", "Dots"], ["classy", "Classy"]] as const} onChange={(dotStyle) => set({ dotStyle })} />
        <Options label="Eye frame" value={style.eyeFrameStyle} options={[["square", "Square"], ["rounded", "Rounded"], ["circle", "Circle"]] as const} onChange={(eyeFrameStyle) => set({ eyeFrameStyle })} />
        <Options label="Eye ball" value={style.eyeBallStyle} options={[["square", "Square"], ["rounded", "Rounded"], ["circle", "Circle"]] as const} onChange={(eyeBallStyle) => set({ eyeBallStyle })} />
      </Card>
      <Card>
        <Text style={s.h2}>Logo</Text>
        {!logoAllowed ? <Text style={s.hint}>Logos are available on the Pro and Business plans.</Text> : (
          <View style={[s.row, { gap: 8 }]}>
            <Button title={style.logo ? "Replace logo" : "Add logo"} variant="secondary" onPress={pickLogo} style={{ flex: 1 }} />
            {style.logo && <Button title="Remove" variant="secondary" onPress={() => set({ logo: null })} style={{ flex: 1 }} />}
          </View>
        )}
        {style.logo && <Text style={s.hint}>Error correction is raised to H automatically so the code stays scannable.</Text>}
      </Card>
      <Card>
        <Text style={s.h2}>Frame</Text>
        <Options label="Style" value={style.frame.style} options={[["none", "None"], ["banner", "Banner"], ["box", "Box"], ["bubble", "Bubble"]] as const} onChange={(st) => set({ frame: { ...style.frame, style: st } })} />
        {style.frame.style !== "none" && (
          <>
            <Field label="Caption"><Input value={style.frame.text} maxLength={40} onChangeText={(text) => set({ frame: { ...style.frame, text } })} accessibilityLabel="Frame caption" /></Field>
            <ColorField label="Frame colour" value={style.frame.color} onChange={(color) => set({ frame: { ...style.frame, color } })} />
          </>
        )}
      </Card>
      <Card>
        <Text style={s.h2}>Advanced</Text>
        <Options label="Error correction" value={style.errorCorrection} options={[["L", "Low"], ["M", "Medium"], ["Q", "Quartile"], ["H", "High"]] as const} onChange={(errorCorrection) => set({ errorCorrection })} />
        <Options label="Quiet zone" value={String(style.margin) as "2"} options={[["1", "1"], ["2", "2"], ["4", "4"], ["6", "6"]] as const} onChange={(m) => set({ margin: Number(m) })} />
      </Card>
      {warnings.length > 0 && (
        <Card style={{ backgroundColor: "#fffbeb", borderColor: "#fde68a" }}>
          {warnings.map((w) => <Text key={w} style={{ color: "#92400e", marginBottom: 2 }}>⚠ {w}</Text>)}
        </Card>
      )}
    </View>
  );
}
