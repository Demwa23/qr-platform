import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Text, View } from "react-native";
import { cardNumber, type LoyaltyMember, type QrCode } from "@qr/shared";
import { api, errorMessage } from "../../lib/session";
import { Badge, Button, Card, Chip, ErrorBox, Field, Input, Loading, s, Stat } from "../ui";
import { ago, Toggle } from "./common";

type V = Record<string, any>;

export function LoyaltyFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  return (
    <View>
      <Field label="Shop or programme name" error={err("title")}><Input value={value.title ?? ""} maxLength={100} onChangeText={(t) => set("title", t)} accessibilityLabel="Programme name" autoCapitalize="words" /></Field>
      <Field label="Stamps for a reward" error={err("stampsRequired")}><Input value={String(value.stampsRequired ?? "")} keyboardType="number-pad" onChangeText={(t) => set("stampsRequired", t === "" ? "" : Number(t.replace(/\D/g, "")))} accessibilityLabel="Stamps for a reward" /></Field>
      <Field label="Reward" error={err("reward")}><Input value={value.reward ?? ""} maxLength={120} placeholder="A free coffee" onChangeText={(t) => set("reward", t)} accessibilityLabel="Reward" autoCapitalize="sentences" /></Field>
      <Field label="Description (optional)" error={err("description")}><Input value={value.description ?? ""} maxLength={300} onChangeText={(t) => set("description", t)} accessibilityLabel="Description" multiline /></Field>
      <Field label="Stamps per card per day"><View style={s.wrap}>{[1, 2, 3, 5].map((n) => <Chip key={n} label={String(n)} active={(value.maxStampsPerDay ?? 1) === n} onPress={() => set("maxStampsPerDay", n)} />)}</View></Field>
      <Toggle label="New customers can join" value={value.acceptingMembers !== false} onChange={(b) => set("acceptingMembers", b)} />
      <Text style={s.hint}>Set the staff PIN for counter stamping on the web dashboard.</Text>
    </View>
  );
}

function Row({ qr, m, need }: { qr: QrCode; m: LoyaltyMember; need: number }) {
  const qc = useQueryClient();
  const act = useMutation({
    mutationFn: (a: "stamp" | "redeem") => api.loyaltyAction(qr.id, m.id, a),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["loyalty", qr.id] }),
    onError: (x) => Alert.alert("Could not save", errorMessage(x)),
  });
  return (
    <Card>
      <View style={[s.row, { justifyContent: "space-between" }]}>
        <Text style={{ fontSize: 16, fontWeight: "700" }}>{m.name || "Member"} #{cardNumber(m.number)}</Text>
        {m.rewardReady ? <Badge label="Reward ready" tone="success" /> : null}
      </View>
      <Text style={s.hint}>{m.phone} · {m.stamps}/{need} stamps{m.lastVisitAt ? ` · ${ago(m.lastVisitAt)}` : ""}</Text>
      <Text style={{ fontSize: 18, letterSpacing: 2, marginVertical: 4 }}>{"●".repeat(Math.min(m.stamps, need))}<Text style={{ color: "#cbd5e1" }}>{"●".repeat(Math.max(0, need - m.stamps))}</Text></Text>
      <View style={s.wrap}>
        <Chip label="+ Stamp" onPress={() => act.mutate("stamp")} />
        {m.rewardReady ? <Chip label="Redeem reward" active onPress={() => act.mutate("redeem")} /> : null}
      </View>
    </Card>
  );
}

export function LoyaltyTab({ qr }: { qr: QrCode }) {
  const need = Number((qr.payload as V)?.stampsRequired ?? 10);
  const [search, setSearch] = useState("");
  const sum = useQuery({ queryKey: ["loyalty", qr.id, "summary"], queryFn: () => api.loyaltySummary(qr.id) });
  const q = useQuery({ queryKey: ["loyalty", qr.id, "list", search], queryFn: () => api.loyaltyMembers(qr.id, { search: search || undefined, pageSize: 50 }) });
  return (
    <>
      {sum.data && <View style={s.row}><Stat label="Members" value={sum.data.members} /><Stat label="Rewards ready" value={sum.data.rewardsReady} /></View>}
      <Input value={search} onChangeText={setSearch} placeholder="Search phone, name or card no." accessibilityLabel="Search members" />
      {q.isPending ? <Loading /> : q.isError ? <ErrorBox message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : q.data.items.length === 0
        ? <Card><Text style={s.p}>{search ? "No members match." : "No members yet."}</Text></Card> : q.data.items.map((m) => <Row key={m.id} qr={qr} m={m} need={need} />)}
      <Button title="Refresh" variant="secondary" onPress={() => { sum.refetch(); q.refetch(); }} />
    </>
  );
}
