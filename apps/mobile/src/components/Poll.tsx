import { Pressable, Switch, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { POLL_KIND_LABELS, POLL_MAX_OPTIONS, POLL_QUESTION_KINDS, emptyQuestion, pct, type PollQuestionKind, type PollQuestionResult } from "@qr/shared";
import { api } from "../lib/session";
import { Button, Chip, colors, Field, Input, s } from "./ui";

type V = Record<string, any>;
type Q = { id: string; kind: PollQuestionKind; label: string; options: string[]; required: boolean; ratingMax: number };

/** Question builder for poll / feedback codes (same payload and validation as the web app and API). */
export function PollFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const sub = useQuery({ queryKey: ["subscription"], queryFn: () => api.subscription() });
  const max = sub.data?.plan.limits.pollQuestions ?? 50;
  const questions: Q[] = value.questions ?? [];
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const setQ = (i: number, p: Partial<Q>) => set("questions", questions.map((q, j) => (j === i ? { ...q, ...p } : q)));
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const toggle = (k: string, label: string, hint: string, on: boolean) => (
    <Pressable key={k} style={[s.row, { justifyContent: "space-between", marginBottom: 10, gap: 12 }]} onPress={() => set(k, !on)}>
      <View style={{ flex: 1 }}><Text style={s.p}>{label}</Text><Text style={s.hint}>{hint}</Text></View>
      <Switch value={on} onValueChange={(b) => set(k, b)} accessibilityLabel={label} />
    </Pressable>
  );
  return (
    <View>
      <Field label="Poll title" error={err("title")}><Input value={value.title ?? ""} maxLength={150} onChangeText={(t) => set("title", t)} placeholder="Monday team meeting" accessibilityLabel="Poll title" autoCapitalize="sentences" /></Field>
      <Field label="Intro (optional)"><Input value={value.description ?? ""} multiline maxLength={1000} onChangeText={(t) => set("description", t)} accessibilityLabel="Poll intro" autoCapitalize="sentences" /></Field>
      <Text style={[s.hint, { marginBottom: 8 }]}>{questions.length}{max >= 0 ? ` of ${max}` : ""} questions on your plan</Text>
      {questions.map((q, i) => {
        const choice = q.kind === "single" || q.kind === "multiple";
        const p = `questions.${i}`;
        return (
          <View key={q.id} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 10, marginBottom: 10 }}>
            <Field label={`Question ${i + 1}`} error={err(`${p}.label`)}>
              <Input value={q.label} maxLength={300} onChangeText={(t) => setQ(i, { label: t })} accessibilityLabel={`Question ${i + 1}`} autoCapitalize="sentences" />
            </Field>
            <View style={s.wrap}>
              {POLL_QUESTION_KINDS.map((k) => (
                <Chip key={k} label={POLL_KIND_LABELS[k]} active={q.kind === k} onPress={() => {
                  const c = k === "single" || k === "multiple";
                  setQ(i, { kind: k, options: c ? (q.options.length >= 2 ? q.options : ["", ""]) : [] });
                }} />
              ))}
            </View>
            {choice && (
              <View style={{ marginTop: 6 }}>
                {q.options.map((o, oi) => (
                  <View key={oi} style={[s.row, { gap: 6, marginBottom: 6 }]}>
                    <Input style={{ flex: 1 }} value={o} maxLength={120} placeholder={`Option ${oi + 1}`} onChangeText={(t) => setQ(i, { options: q.options.map((x, k) => (k === oi ? t : x)) })} accessibilityLabel={`Question ${i + 1} option ${oi + 1}`} autoCapitalize="sentences" />
                    <Button title="✕" variant="secondary" disabled={q.options.length <= 2} onPress={() => setQ(i, { options: q.options.filter((_, k) => k !== oi) })} />
                  </View>
                ))}
                {err(`${p}.options`) ? <Text style={s.error}>{err(`${p}.options`)}</Text> : null}
                {q.options.length < POLL_MAX_OPTIONS && <Button title="+ Add option" variant="secondary" onPress={() => setQ(i, { options: [...q.options, ""] })} />}
              </View>
            )}
            {q.kind === "rating" && (
              <Field label="Scale">
                <View style={s.wrap}>{[3, 5, 7, 10].map((n) => <Chip key={n} label={`1 to ${n}`} active={(q.ratingMax ?? 5) === n} onPress={() => setQ(i, { ratingMax: n })} />)}</View>
              </Field>
            )}
            <View style={[s.row, { justifyContent: "space-between", marginTop: 8 }]}>
              <Pressable style={[s.row, { gap: 6 }]} onPress={() => setQ(i, { required: q.required === false })}>
                <Switch value={q.required !== false} onValueChange={(b) => setQ(i, { required: b })} accessibilityLabel={`Question ${i + 1} required`} />
                <Text style={s.p}>Required</Text>
              </Pressable>
              <Button title="Remove" variant="secondary" disabled={questions.length <= 1} onPress={() => set("questions", questions.filter((_, j) => j !== i))} />
            </View>
          </View>
        );
      })}
      {showErrors && errors.questions && !Object.keys(errors).some((k) => k.startsWith("questions.")) ? <Text style={s.error}>{errors.questions}</Text> : null}
      <Button title="+ Add question" variant="secondary" disabled={max >= 0 && questions.length >= max} onPress={() => set("questions", [...questions, emptyQuestion("single")])} style={{ marginBottom: 12 }} />
      {toggle("acceptingResponses", "Accepting responses", "Turn off to close the poll.", value.acceptingResponses !== false)}
      {toggle("oneResponsePerDevice", "One answer per phone", "Turn off for a shared tablet or kiosk.", value.oneResponsePerDevice !== false)}
      {toggle("showResultsToParticipants", "Show results to participants", "Choice and rating totals only. Text answers stay private.", !!value.showResultsToParticipants)}
      <Field label="Thank-you message (optional)"><Input value={value.thankYouMessage ?? ""} maxLength={300} onChangeText={(t) => set("thankYouMessage", t)} accessibilityLabel="Thank-you message" autoCapitalize="sentences" /></Field>
    </View>
  );
}

/** Results for one question as horizontal bars (choices, rating values) or a list (text). */
export function QuestionResult({ q }: { q: PollQuestionResult }) {
  return (
    <View>
      <Text style={s.h2}>{q.label}</Text>
      <Text style={[s.hint, { marginTop: -4, marginBottom: 8 }]}>{q.answered} answer{q.answered === 1 ? "" : "s"}{q.kind === "rating" && q.average != null ? ` · average ${q.average.toFixed(1)} / ${q.options.length}` : ""}</Text>
      {q.kind === "text" ? (
        q.texts.length ? q.texts.slice(0, 30).map((t, i) => <Text key={`${t.at}-${i}`} style={[s.p, { backgroundColor: colors.bg, borderRadius: 8, padding: 8, marginBottom: 6 }]} selectable>{t.text}</Text>)
          : <Text style={s.hint}>No text answers yet.</Text>
      ) : q.options.map((o) => (
        <View key={o.label} style={{ marginBottom: 8 }}>
          <View style={[s.row, { justifyContent: "space-between" }]}><Text style={[s.p, { flex: 1 }]}>{o.label}</Text><Text style={[s.p, { fontWeight: "600" }]}>{pct(o.count, q.answered)}% ({o.count})</Text></View>
          <View style={{ height: 8, backgroundColor: "#e2e8f0", borderRadius: 99, overflow: "hidden", marginTop: 4 }}>
            <View style={{ height: 8, width: `${pct(o.count, q.answered)}%`, backgroundColor: colors.primary, borderRadius: 99 }} />
          </View>
        </View>
      ))}
    </View>
  );
}
