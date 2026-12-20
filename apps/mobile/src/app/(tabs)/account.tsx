import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { Button, Card, Chip, ErrorBox, Field, Input, s } from "../../components/ui";
import { adoptTokens, API_BASE, api, errorMessage, useSession } from "../../lib/session";
import { limitText } from "../../lib/util";

export default function Account() {
  const { user, orgs, org, switchOrg, logout, reload } = useSession();
  const sub = useQuery({ queryKey: ["subscription"], queryFn: () => api.subscription() });
  const [name, setName] = useState(user?.name ?? "");
  const [pw, setPw] = useState({ current: "", next: "" });
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try { await fn(); Alert.alert(ok); } catch (e) { Alert.alert("Could not save", errorMessage(e)); } finally { setBusy(null); }
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
      <Card>
        <Text style={s.h2}>{user?.name}</Text>
        <Text style={s.hint}>{user?.email}</Text>
        {user && !user.emailVerified && (
          <View style={{ marginTop: 8 }}>
            <Text style={{ color: "#92400e" }}>Your email is not verified yet.</Text>
            <Button title="Resend verification email" variant="secondary" loading={busy === "verify"} style={{ marginTop: 6 }}
              onPress={() => run("verify", () => api.resendVerification(), "Verification email sent")} />
          </View>
        )}
      </Card>

      <Card>
        <Text style={s.h2}>Workspace</Text>
        <View style={s.wrap}>{orgs.map((o) => <Chip key={o.id} label={`${o.name} · ${o.role}`} active={o.id === org?.id} onPress={() => switchOrg(o.id)} />)}</View>
        {sub.isError && <ErrorBox message={errorMessage(sub.error)} onRetry={() => sub.refetch()} />}
        {sub.data && (
          <View style={{ marginTop: 8 }}>
            <Text style={s.p}>Plan: <Text style={{ fontWeight: "700" }}>{sub.data.plan.name}</Text>{sub.data.subscription.cancelAtPeriodEnd ? " (cancels at period end)" : ""}</Text>
            <Text style={s.hint}>Dynamic codes: {sub.data.usage.dynamicQr} / {limitText(sub.data.plan.limits.maxDynamicQr)}</Text>
            <Text style={s.hint}>Static codes: {sub.data.usage.staticQr} / {limitText(sub.data.plan.limits.maxStaticQr)}</Text>
            <Text style={s.hint}>Scans this month: {sub.data.usage.scansThisMonth.toLocaleString()} / {limitText(sub.data.plan.limits.monthlyScans)}</Text>
            <Text style={s.hint}>Members: {sub.data.usage.members} / {limitText(sub.data.plan.limits.teamMembers)}</Text>
          </View>
        )}
        <Button title="Plan & billing" variant="secondary" onPress={() => router.push("/billing")} style={{ marginTop: 10 }} />
        <Button title="Barcodes" variant="secondary" onPress={() => router.push("/barcodes")} style={{ marginTop: 8 }} />
      </Card>

      <Card>
        <Text style={s.h2}>Profile</Text>
        <Field label="Name"><Input value={name} onChangeText={setName} accessibilityLabel="Name" /></Field>
        <Button title="Save name" variant="secondary" loading={busy === "name"} disabled={!name.trim() || name === user?.name}
          onPress={() => run("name", async () => { await api.updateMe(name.trim()); await reload(); }, "Name updated")} />
      </Card>

      <Card>
        <Text style={s.h2}>Change password</Text>
        <Field label="Current password"><Input value={pw.current} onChangeText={(current) => setPw({ ...pw, current })} secureTextEntry accessibilityLabel="Current password" /></Field>
        <Field label="New password" hint="At least 10 characters with letters and numbers"><Input value={pw.next} onChangeText={(next) => setPw({ ...pw, next })} secureTextEntry accessibilityLabel="New password" /></Field>
        <Button title="Change password" variant="secondary" loading={busy === "pw"} disabled={!pw.current || pw.next.length < 10}
          onPress={() => run("pw", async () => { await adoptTokens(await api.changePassword(pw.current, pw.next)); setPw({ current: "", next: "" }); }, "Password changed. Your other devices were signed out.")} />
      </Card>

      <Text style={[s.hint, { marginBottom: 8 }]}>Team, API keys, bulk generation and admin tools are in the web app at {API_BASE}.</Text>
      <Button title="Sign out" variant="danger" onPress={async () => { await logout(); router.replace("/login"); }} />
    </ScrollView>
  );
}
