import { Link, router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, ErrorBox, Field, Input, s } from "../components/ui";
import { errorMessage, useSession } from "../lib/session";

export default function Login() {
  const { login } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (!email.trim() || !password) return setError("Enter your email and password");
    setBusy(true);
    try {
      await login(email.trim(), password);
      router.replace("/(tabs)");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={[s.scroll, { flexGrow: 1, justifyContent: "center" }]} keyboardShouldPersistTaps="handled">
          <Text style={[s.h1, { fontSize: 28 }]}>QR Platform</Text>
          <Text style={[s.hint, { marginBottom: 24, fontSize: 15 }]}>Sign in to manage your QR codes</Text>
          {error && <ErrorBox message={error} />}
          <Field label="Email"><Input value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" accessibilityLabel="Email" /></Field>
          <Field label="Password"><Input value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" accessibilityLabel="Password" onSubmitEditing={submit} /></Field>
          <Button title="Sign in" onPress={submit} loading={busy} />
          <View style={[s.row, { justifyContent: "space-between", marginTop: 16 }]}>
            <Link href="/forgot" style={{ color: "#2563eb" }}>Forgot password?</Link>
            <Link href="/register" style={{ color: "#2563eb" }}>Create an account</Link>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
