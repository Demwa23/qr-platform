import { useState } from "react";
import { ScrollView, Text } from "react-native";
import { Button, Card, ErrorBox, Field, Input, s } from "../components/ui";
import { api, errorMessage } from "../lib/session";

/** Requests a reset email; the link in it opens the web app's reset page. */
export default function Forgot() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setError(null);
    setBusy(true);
    try { setDone((await api.forgotPassword(email.trim())).message); }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  };
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.scroll}>
      {done ? <Card><Text style={s.p}>{done}</Text></Card> : (
        <>
          {error && <ErrorBox message={error} />}
          <Field label="Email"><Input value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" accessibilityLabel="Email" /></Field>
          <Button title="Send reset link" onPress={submit} loading={busy} disabled={!email.trim()} />
        </>
      )}
    </ScrollView>
  );
}
