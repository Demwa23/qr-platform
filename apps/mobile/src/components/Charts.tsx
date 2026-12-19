import { Text, View } from "react-native";
import type { ScanSummary } from "@qr/shared";
import { Card, colors, s } from "./ui";

/** Simple bar chart of daily scans (native views, no chart library needed). */
export function ScanBars({ series, height = 120 }: { series: ScanSummary["series"]; height?: number }) {
  if (!series.length) return <Text style={s.hint}>No scans in this period.</Text>;
  const max = Math.max(1, ...series.map((p) => p.scans));
  const total = series.reduce((a, p) => a + p.scans, 0);
  return (
    <View accessibilityLabel={`${total} scans over ${series.length} days`}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", height, gap: 1 }}>
        {series.map((p) => (
          <View key={p.date} style={{ flex: 1, height: Math.max(1, (p.scans / max) * height), backgroundColor: p.scans ? colors.primary : colors.border, borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />
        ))}
      </View>
      <View style={[s.row, { justifyContent: "space-between", marginTop: 4 }]}>
        <Text style={s.hint}>{series[0].date}</Text>
        <Text style={s.hint}>peak {max.toLocaleString()}/day</Text>
        <Text style={s.hint}>{series[series.length - 1].date}</Text>
      </View>
    </View>
  );
}

export function Breakdown({ title, items }: { title: string; items: { key: string; count: number }[] }) {
  if (!items.length) return null;
  const total = items.reduce((a, i) => a + i.count, 0) || 1;
  return (
    <Card>
      <Text style={s.h2}>{title}</Text>
      {items.slice(0, 8).map((i) => (
        <View key={i.key} style={{ marginBottom: 8 }}>
          <View style={[s.row, { justifyContent: "space-between" }]}>
            <Text style={s.p} numberOfLines={1}>{i.key || "Unknown"}</Text>
            <Text style={s.hint}>{i.count.toLocaleString()} · {Math.round((i.count / total) * 100)}%</Text>
          </View>
          <View style={{ height: 6, backgroundColor: colors.border, borderRadius: 3, marginTop: 3 }}>
            <View style={{ width: `${(i.count / total) * 100}%`, height: 6, backgroundColor: colors.primary, borderRadius: 3 }} />
          </View>
        </View>
      ))}
    </Card>
  );
}
