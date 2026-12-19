import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, Text } from "react-native";
import { Button, ErrorBox, Field, Input, s } from "../components/ui";
import { errorMessage, useSession } from "../lib/session";

export default function Register() {
  const { register } = useSession();
  const [f, setF] = useState({ name: "", email: "", password: "", orgName: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  const submit = async () => {
    setError(null);
    if (!f.name.trim() || !f.email.trim()) return setError("Name and email are required");
    if (f.password.length < 10) return setError("Password must be at least 10 characters");
    setBusy(true);
    try {
      await register({ name: f.name.trim(), email: f.email.trim(), password: f.password, orgName: f.orgName.trim() || undefined });
      router.replace("/(tabs)");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
      <Text style={[s.hint, { marginBottom: 16, fontSize: 14 }]}>Start on the free plan. You can upgrade any time.</Text>
      {error && <ErrorBox message={error} />}
      <Field label="Your name"><Input value={f.name} onChangeText={set("name")} autoComplete="name" accessibilityLabel="Your name" /></Field>
      <Field label="Email"><Input value={f.email} onChangeText={set("email")} autoCapitalize="none" keyboardType="email-address" autoComplete="email" accessibilityLabel="Email" /></Field>
      <Field label="Password" hint="At least 10 characters"><Input value={f.password} onChangeText={set("password")} secureTextEntry autoComplete="new-password" accessibilityLabel="Password" /></Field>
      <Field label="Workspace name (optional)"><Input value={f.orgName} onChangeText={set("orgName")} accessibilityLabel="Workspace name" /></Field>
      <Button title="Create account" onPress={submit} loading={busy} />
    </ScrollView>
  );
}
