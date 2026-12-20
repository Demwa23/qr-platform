import { Pressable, Switch, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "../../lib/session";
import { Chip, Field, s } from "../ui";

type V = Record<string, any>;
export const newId = () => Math.random().toString(36).slice(2, 10).padEnd(6, "0");

export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable style={[s.row, { justifyContent: "space-between", marginBottom: 12 }]} onPress={() => onChange(!value)}>
      <Text style={[s.p, { flex: 1, paddingRight: 8 }]}>{label}</Text>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
    </Pressable>
  );
}

/** Pick one of the workspace's M-Pesa accounts (connected on the web dashboard). */
export function AccountChips({ value, onChange, error }: { value: V; onChange: (id: string) => void; error?: string }) {
  const accounts = useQuery({ queryKey: ["payment-accounts"], queryFn: () => api.paymentAccounts() });
  const items = accounts.data?.items ?? [];
  return (
    <Field label="M-Pesa account that receives payments" error={error}>
      {accounts.isPending ? <Text style={s.hint}>Loading accounts…</Text> : accounts.isError ? <Text style={s.error}>{errorMessage(accounts.error)}</Text> : items.length === 0
        ? <Text style={s.hint}>Connect your Till or Paybill on the web dashboard first (Payments → M-Pesa accounts).</Text>
        : <View style={s.wrap}>{items.map((a) => <Chip key={a.id} label={`${a.name} · ${a.accountType === "till" ? `Till ${a.tillNumber}` : `Paybill ${a.businessShortCode}`}`} active={value.accountId === a.id} onPress={() => onChange(a.id)} />)}</View>}
    </Field>
  );
}

export const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};
