import { useMemo, type ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";
import { SvgXml } from "react-native-svg";
import { QrCapacityError, renderQrSvg, type QrStyleInput } from "@qr/shared";

export const colors = {
  bg: "#f8fafc", card: "#ffffff", border: "#e2e8f0", text: "#0f172a", muted: "#64748b",
  primary: "#2563eb", primaryText: "#ffffff", danger: "#dc2626", success: "#16a34a", warn: "#d97706",
};

export function Button({ title, onPress, variant = "primary", disabled, loading, style, testID }: {
  title: string; onPress: () => void; variant?: "primary" | "secondary" | "danger"; disabled?: boolean; loading?: boolean; style?: ViewStyle; testID?: string;
}) {
  const bg = variant === "primary" ? colors.primary : variant === "danger" ? colors.danger : colors.card;
  const fg = variant === "secondary" ? colors.text : colors.primaryText;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!(disabled || loading) }}
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 }, variant === "secondary" && s.btnSecondary, style]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={[s.btnText, { color: fg }]}>{title}</Text>}
    </Pressable>
  );
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={s.label}>{label}</Text>
      {children}
      {error ? <Text style={s.error}>{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Input(props: TextInputProps) {
  return <TextInput placeholderTextColor="#94a3b8" {...props} style={[s.input, props.multiline && { minHeight: 80, textAlignVertical: "top" }, props.style]} />;
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!active }} onPress={onPress} style={[s.chip, active && s.chipActive]}>
      <Text style={[s.chipText, active && { color: colors.primaryText }]}>{label}</Text>
    </Pressable>
  );
}

export function Badge({ label, tone = "neutral" }: { label: string; tone?: "neutral" | "success" | "warn" | "danger" | "info" }) {
  const c = { neutral: colors.muted, success: colors.success, warn: colors.warn, danger: colors.danger, info: colors.primary }[tone];
  return <View style={[s.badge, { borderColor: c }]}><Text style={{ color: c, fontSize: 11, fontWeight: "600" }}>{label}</Text></View>;
}

export function Loading() {
  return <View style={s.center}><ActivityIndicator size="large" color={colors.primary} /></View>;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={[s.card, { borderColor: "#fecaca", backgroundColor: "#fef2f2" }]}>
      <Text style={{ color: colors.danger }}>{message}</Text>
      {onRetry && <Button title="Try again" variant="secondary" onPress={onRetry} style={{ marginTop: 8 }} />}
    </View>
  );
}

export function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <View style={[s.card, { flex: 1, margin: 4 }]}>
      <Text style={s.hint}>{label}</Text>
      <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text }}>{typeof value === "number" ? value.toLocaleString() : value}</Text>
    </View>
  );
}

/** Renders a QR code on-device with the same renderer the API uses for downloads. */
export function QrPreview({ content, style, size = 220 }: { content: string; style?: QrStyleInput; size?: number }) {
  const out = useMemo(() => {
    if (!content) return { error: "Enter content to preview" };
    try { return { svg: renderQrSvg(content, style ?? {}, { size }).svg }; }
    catch (e) { return { error: e instanceof QrCapacityError ? "Too much content for a QR code" : "Cannot render preview" }; }
  }, [content, style, size]);
  if ("error" in out) return <View style={[s.center, { width: size, height: size, backgroundColor: "#f1f5f9", borderRadius: 8 }]}><Text style={s.hint}>{out.error}</Text></View>;
  return <View accessibilityLabel="QR code preview" testID="qr-preview"><SvgXml xml={out.svg} width={size} height={size} /></View>;
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { padding: 16, paddingBottom: 48 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 16 },
  h1: { fontSize: 24, fontWeight: "700", color: colors.text, marginBottom: 4 },
  h2: { fontSize: 17, fontWeight: "600", color: colors.text, marginBottom: 8 },
  p: { fontSize: 15, color: colors.text },
  label: { fontSize: 13, fontWeight: "600", color: colors.text, marginBottom: 4 },
  hint: { fontSize: 12, color: colors.muted, marginTop: 2 },
  error: { fontSize: 12, color: colors.danger, marginTop: 4 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, backgroundColor: "#fff", color: colors.text },
  btn: { borderRadius: 8, paddingVertical: 12, paddingHorizontal: 16, alignItems: "center", justifyContent: "center", minHeight: 44 },
  btnSecondary: { borderWidth: 1, borderColor: colors.border },
  btnText: { fontSize: 15, fontWeight: "600" },
  card: { backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: 14, marginBottom: 12 },
  chip: { borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, marginRight: 6, marginBottom: 6, backgroundColor: "#fff" },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 13, color: colors.text },
  badge: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, alignSelf: "flex-start" },
  row: { flexDirection: "row", alignItems: "center" },
  wrap: { flexDirection: "row", flexWrap: "wrap" },
});
