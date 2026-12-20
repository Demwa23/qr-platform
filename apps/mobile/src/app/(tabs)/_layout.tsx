import { Redirect } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { Text, type ColorValue } from "react-native";
import { Loading } from "../../components/ui";
import { useSession } from "../../lib/session";
import { can } from "@qr/shared";

const glyph = (g: string) => {
  const TabGlyph = ({ color }: { color: ColorValue }) => <Text style={{ color, fontSize: 18 }}>{g}</Text>;
  TabGlyph.displayName = `TabGlyph(${g})`;
  return TabGlyph;
};

export default function TabsLayout() {
  const { status, org } = useSession();
  if (status === "loading") return <Loading />;
  if (status !== "signedIn") return <Redirect href="/login" />;
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: "#2563eb", headerTitleStyle: { color: "#0f172a" } }}>
      <Tabs.Screen name="index" options={{ title: "Dashboard", headerTitle: org?.name ?? "Dashboard", tabBarIcon: glyph("◧") }} />
      <Tabs.Screen name="codes" options={{ title: "Codes", tabBarIcon: glyph("▦") }} />
      <Tabs.Screen name="create" options={{ title: "Create", tabBarIcon: glyph("＋") }} />
      <Tabs.Screen name="payments" options={{ title: "Payments", tabBarIcon: glyph("₭"), href: org && can(org.role, "payments:read") ? undefined : null }} />
      <Tabs.Screen name="scan" options={{ title: "Scan", tabBarIcon: glyph("⌖") }} />
      <Tabs.Screen name="account" options={{ title: "Account", tabBarIcon: glyph("☺") }} />
    </Tabs>
  );
}
