import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Text, View } from "react-native";
import { complaintRef, FEEDBACK_CONTACT_LABELS, FEEDBACK_CONTACT_MODES, FEEDBACK_STATUS_LABELS, FEEDBACK_STATUSES, type FeedbackEntry, type QrCode } from "@qr/shared";
import { api, errorMessage } from "../../lib/session";
import { Badge, Button, Card, Chip, ErrorBox, Field, Input, Loading, s, Stat } from "../ui";
import { ago, Toggle } from "./common";

type V = Record<string, any>;

export function ReviewFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  return (
    <View>
      <Field label="Business or branch name" error={showErrors ? errors.title : undefined}><Input value={value.title ?? ""} maxLength={100} onChangeText={(t) => set("title", t)} accessibilityLabel="Business name" autoCapitalize="words" /></Field>
      <Field label="Question"><Input value={value.question ?? ""} maxLength={150} onChangeText={(t) => set("question", t)} accessibilityLabel="Question" autoCapitalize="sentences" /></Field>
      <Field label="Topics (comma separated, optional)" error={showErrors ? errors.categories : undefined}>
        <Input value={(value.categories ?? []).join(", ")} onChangeText={(t) => set("categories", t.split(",").map((x) => x.trim()).filter(Boolean))} accessibilityLabel="Topics" />
      </Field>
      <Toggle label="Let customers report a problem" value={value.allowComplaints !== false} onChange={(b) => set("allowComplaints", b)} />
      <Field label="Contact details"><View style={s.wrap}>{FEEDBACK_CONTACT_MODES.map((m) => <Chip key={m} label={FEEDBACK_CONTACT_LABELS[m]} active={(value.askContact ?? "low_ratings") === m} onPress={() => set("askContact", m)} />)}</View></Field>
      <Field label="Public review link (optional)" error={showErrors ? errors.publicReviewUrl : undefined}><Input value={value.publicReviewUrl ?? ""} autoCapitalize="none" keyboardType="url" placeholder="https://g.page/r/…/review" onChangeText={(t) => set("publicReviewUrl", t)} accessibilityLabel="Public review link" /></Field>
      <Toggle label="Collecting feedback" value={value.acceptingFeedback !== false} onChange={(b) => set("acceptingFeedback", b)} />
    </View>
  );
}

function Row({ qr, e }: { qr: QrCode; e: FeedbackEntry }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (status: (typeof FEEDBACK_STATUSES)[number]) => api.updateFeedback(qr.id, e.id, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["feedback", qr.id] }),
    onError: (x) => Alert.alert("Could not save", errorMessage(x)),
  });
  return (
    <Card>
      <View style={[s.row, { justifyContent: "space-between" }]}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: e.kind === "complaint" ? "#b91c1c" : "#f59e0b" }}>{e.kind === "complaint" ? `Complaint ${complaintRef(e.reference)}` : "★".repeat(e.rating ?? 0)}</Text>
        <Badge label={FEEDBACK_STATUS_LABELS[e.status]} tone={e.status === "resolved" ? "success" : e.status === "in_progress" ? "warn" : "info"} />
      </View>
      <Text style={s.hint}>{ago(e.createdAt)}{e.category ? ` · ${e.category}` : ""}</Text>
      {e.comment ? <Text style={s.p}>{e.comment}</Text> : null}
      {e.name || e.phone || e.email ? <Text style={s.hint}>{[e.name, e.phone, e.email].filter(Boolean).join(" · ")}</Text> : null}
      <View style={[s.wrap, { marginTop: 6 }]}>{FEEDBACK_STATUSES.filter((x) => x !== e.status).map((x) => <Chip key={x} label={`Mark ${FEEDBACK_STATUS_LABELS[x].toLowerCase()}`} onPress={() => m.mutate(x)} />)}</View>
    </Card>
  );
}

export function ReviewsTab({ qr }: { qr: QrCode }) {
  const sum = useQuery({ queryKey: ["feedback", qr.id, "summary"], queryFn: () => api.feedbackSummary(qr.id), refetchInterval: 15_000 });
  const q = useQuery({ queryKey: ["feedback", qr.id, "list"], queryFn: () => api.feedback(qr.id, { pageSize: 50 }), refetchInterval: 15_000 });
  return (
    <>
      {sum.data && <View style={s.row}><Stat label="Average" value={sum.data.averageRating != null ? `${sum.data.averageRating.toFixed(1)} ★` : "—"} /><Stat label="Open complaints" value={sum.data.openComplaints} /></View>}
      {q.isPending ? <Loading /> : q.isError ? <ErrorBox message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : q.data.items.length === 0
        ? <Card><Text style={s.p}>No reviews yet.</Text></Card> : q.data.items.map((e) => <Row key={e.id} qr={qr} e={e} />)}
      <Button title="Refresh" variant="secondary" onPress={() => { sum.refetch(); q.refetch(); }} />
    </>
  );
}
