import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { Card, Chip, ErrorBox, Loading, s, Stat } from "../../components/ui";
import { ScanBars, Breakdown } from "../../components/Charts";
import { api, errorMessage } from "../../lib/session";
import { deviceTz } from "../../lib/util";

export default function Dashboard() {
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ["overview", days], queryFn: () => api.overview({ days, tz: deviceTz() }) });
  if (q.isPending) return <Loading />;
  if (q.isError) return <View style={s.scroll}><ErrorBox message={errorMessage(q.error)} onRetry={() => q.refetch()} /></View>;
  const d = q.data;
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }} />}>
      <View style={[s.wrap, { marginBottom: 8 }]}>
        {[7, 30, 90].map((n) => <Chip key={n} label={`${n} days`} active={days === n} onPress={() => setDays(n)} />)}
      </View>
      <View style={s.row}><Stat label="Total scans" value={d.total} /><Stat label="Unique visitors" value={d.unique} /></View>
      <View style={s.row}><Stat label="Dynamic codes" value={d.codes.dynamic} /><Stat label="Active codes" value={d.codes.active} /></View>
      <Card style={{ marginTop: 8 }}>
        <Text style={s.h2}>Scans per day</Text>
        <ScanBars series={d.series} />
      </Card>
      {d.topCodes && d.topCodes.length > 0 && (
        <Card>
          <Text style={s.h2}>Top codes</Text>
          {d.topCodes.map((c) => (
            <Pressable key={c.id} onPress={() => router.push(`/code/${c.id}`)} style={[s.row, { justifyContent: "space-between", paddingVertical: 8 }]}>
              <Text style={[s.p, { color: "#2563eb", flex: 1 }]} numberOfLines={1}>{c.name}</Text>
              <Text style={s.p}>{c.scans.toLocaleString()}</Text>
            </Pressable>
          ))}
        </Card>
      )}
      <Breakdown title="Countries" items={d.byCountry} />
      <Breakdown title="Devices" items={d.byDevice} />
      <Breakdown title="Operating systems" items={d.byOs} />
    </ScrollView>
  );
}
