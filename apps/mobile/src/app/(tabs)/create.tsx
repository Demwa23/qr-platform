import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { DEFAULT_PAYLOADS, DEFAULT_STYLE, DYNAMIC_ONLY_TYPES, encodeContent, QR_TYPE_LABELS, QR_TYPES, validatePayload, type QrKind, type QrStyle, type QrType } from "@qr/shared";
import { ContentForm, toApiPayload } from "../../components/ContentForm";
import { Studio } from "../../components/Studio";
import { Button, Card, Chip, ErrorBox, Field, Input, QrPreview, s } from "../../components/ui";
import { api, errorMessage } from "../../lib/session";
import { isPlanLimit } from "../../lib/util";

export default function Create() {
  const qc = useQueryClient();
  const sub = useQuery({ queryKey: ["subscription"], queryFn: () => api.subscription() });
  const [step, setStep] = useState<1 | 2>(1);
  const [type, setType] = useState<QrType>("url");
  const [kind, setKind] = useState<QrKind>("dynamic");
  const [name, setName] = useState("");
  const [payload, setPayload] = useState<Record<string, any>>({ ...DEFAULT_PAYLOADS.url });
  const [style, setStyle] = useState<QrStyle>(DEFAULT_STYLE);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apiPayload = useMemo(() => toApiPayload(type, payload), [type, payload]);
  const errors = useMemo(() => validatePayload(type, apiPayload), [type, apiPayload]);
  const valid = Object.keys(errors).length === 0;
  // Static codes encode the content; dynamic ones encode a short link, previewed with a placeholder of the same length.
  const previewContent = useMemo(() => {
    if (kind === "dynamic") return "https://qr.example/r/XXXXXXXX";
    if (!valid) return "";
    try { return encodeContent(type, apiPayload); } catch { return ""; }
  }, [kind, valid, type, apiPayload]);

  const pickType = (t: QrType) => { setType(t); setPayload({ ...DEFAULT_PAYLOADS[t] }); setShowErrors(false); if (DYNAMIC_ONLY_TYPES.includes(t)) setKind("dynamic"); };
  const reset = () => { setStep(1); setName(""); pickType("url"); setStyle(DEFAULT_STYLE); setError(null); };

  const next = () => {
    setShowErrors(true);
    if (!name.trim()) return setError("Give the code a name");
    if (!valid) return setError("Fix the highlighted fields");
    setError(null);
    setStep(2);
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const code = await api.createQr({ name: name.trim(), type, kind, payload: apiPayload, style });
      await qc.invalidateQueries({ queryKey: ["qr"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
      reset();
      router.push(`/code/${code.id}`);
    } catch (e) {
      if (isPlanLimit(e)) {
        Alert.alert("Plan limit reached", errorMessage(e), [{ text: "Not now" }, { text: "See plans", onPress: () => router.push("/billing") }]);
      } else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const limits = sub.data?.plan.limits;
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <ScrollView style={s.screen} contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <Text style={s.hint}>Step {step} of 2 · {step === 1 ? "Content" : "Design"}</Text>
        <View style={{ alignItems: "center", marginVertical: 12 }}>
          <QrPreview content={previewContent} style={style} size={200} />
        </View>
        {error && <ErrorBox message={error} />}
        {step === 1 ? (
          <>
            <Card>
              <Field label="Kind">
                <View style={s.wrap}>
                  <Chip label={type === "url" ? "Tracked link" : "Dynamic (editable, tracked)"} active={kind === "dynamic"} onPress={() => setKind("dynamic")} />
                  {!DYNAMIC_ONLY_TYPES.includes(type) && <Chip label={type === "url" ? "Direct link" : "Static"} active={kind === "static"} onPress={() => setKind("static")} />}
                </View>
              </Field>
              {type === "url" && (
                <Text style={s.hint}>
                  {kind === "dynamic"
                    ? "Scans open your website instantly through a short link, so you can count scans and change the website after printing."
                    : "Direct link: the code holds your website address itself, with nothing in between. Scans aren't tracked and the link can't be changed after printing."}
                </Text>
              )}
              {limits && sub.data && kind === "dynamic" && limits.maxDynamicQr >= 0 && (
                <Text style={s.hint}>{sub.data.usage.dynamicQr} of {limits.maxDynamicQr} dynamic codes used on your plan</Text>
              )}
              <Field label="Type">
                <View style={s.wrap}>{QR_TYPES.map((t) => <Chip key={t} label={QR_TYPE_LABELS[t]} active={type === t} onPress={() => pickType(t)} />)}</View>
              </Field>
              <Field label="Name" error={showErrors && !name.trim() ? "Required" : undefined}>
                <Input value={name} onChangeText={setName} placeholder="e.g. Table menu" maxLength={200} accessibilityLabel="Code name" />
              </Field>
            </Card>
            <Card>
              <ContentForm type={type} value={payload} onChange={setPayload} errors={errors} showErrors={showErrors} />
            </Card>
            <Button title="Next: design" onPress={next} />
          </>
        ) : (
          <>
            <Studio style={style} onChange={setStyle} logoAllowed={!!limits?.customLogo} />
            <View style={[s.row, { gap: 8 }]}>
              <Button title="Back" variant="secondary" onPress={() => setStep(1)} style={{ flex: 1 }} />
              <Button title="Create code" onPress={create} loading={busy} style={{ flex: 2 }} testID="create-submit" />
            </View>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
