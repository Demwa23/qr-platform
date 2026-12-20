import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { STAFF_PIN_RE } from "@qr/shared";
import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { Badge, Button, Card, Field, Input, Select, useToast } from "../components/ui";
import { useOrg } from "../components/OrgRefs";
import { api, useSession } from "../lib/session";
import { errorMessage, fmtDateTime, saveBlob } from "../lib/util";

/** The workspace's M-Pesa accounts (Till or Paybill) that receive money for menus and tickets. */
export function AccountSelect({ value, onChange, error, label = "M-Pesa account that receives payments" }: { value: string | null | undefined; onChange: (id: string | null) => void; error?: string; label?: string }) {
  const s = useSession();
  const accounts = useQuery({ queryKey: ["payment-accounts", s.org?.id], queryFn: () => api.paymentAccounts(), enabled: s.can("payments:read") });
  const items = accounts.data?.items ?? [];
  return (
    <div className="space-y-2">
      <Field label={label} error={error} hint={<>Money goes straight to this Till or Paybill. {s.can("payments:manage") && <Link className="text-blue-600" to="/payments?tab=accounts">Manage M-Pesa accounts</Link>}</>}>
        <Select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} aria-label="M-Pesa account">
          <option value="">Choose an account…</option>
          {items.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.accountType === "till" ? `Till ${a.tillNumber}` : `Paybill ${a.businessShortCode}`}{a.environment === "sandbox" ? " (sandbox)" : ""}{a.isActive ? "" : " · paused"}</option>)}
        </Select>
      </Field>
      {accounts.data && items.length === 0 && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          Connect your M-Pesa Till or Paybill first. {s.can("payments:manage") ? <Link className="font-medium underline" to="/payments?tab=accounts&new=1">Connect M-Pesa</Link> : "Ask a workspace owner or admin to connect it."}
        </p>
      )}
    </div>
  );
}

export function Check({ checked, onChange, title, children }: { checked: boolean; onChange: (v: boolean) => void; title: string; children?: ReactNode }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><b>{title}</b>{children && <><br /><span className="text-slate-600">{children}</span></>}</span>
    </label>
  );
}

/** "Download CSV" gated by the plan's business-tools export flag. */
export function ExportButton({ label = "Download CSV", file, fetcher }: { label?: string; file: string; fetcher: () => Promise<Blob> }) {
  const org = useOrg();
  const toast = useToast();
  if (org.data && !org.data.plan.limits.solutionsExport)
    return <Link to="/billing" title="CSV export needs the Starter plan or higher"><Button variant="ghost" className="w-full text-slate-400">🔒 {label}</Button></Link>;
  return <Button variant="secondary" className="w-full" onClick={async () => { try { saveBlob(await fetcher(), file); } catch (e) { toast(errorMessage(e), "error"); } }}>{label}</Button>;
}

/** "120 of 2,000 this month" for a usage limit (-1 = unlimited). */
export const quotaText = (used: number, limit: number | undefined) => (limit == null ? "" : limit < 0 ? `${used.toLocaleString()} this month` : `${used.toLocaleString()} of ${limit.toLocaleString()} this month`);

export const newId = () => Math.random().toString(36).slice(2, 10).padEnd(6, "0");

/** Set, change or remove the staff PIN that counter staff type on the scan page (owners and admins only). */
export function StaffPinCard({ qrId, purpose }: { qrId: string; purpose: string }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [pin, setPin] = useState("");
  const info = useQuery({ queryKey: ["staff-pin", s.org?.id, qrId], queryFn: () => api.staffPin(qrId) });
  const save = useMutation({
    mutationFn: (p: string | null) => api.setStaffPin(qrId, p),
    onSuccess: (r) => { qc.setQueryData(["staff-pin", s.org?.id, qrId], r); setPin(""); toast(r.set ? "Staff PIN saved" : "Staff PIN removed"); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const canSet = s.can("qr:delete");
  return (
    <Card title="Staff PIN">
      <p className="text-sm text-slate-600">{purpose}</p>
      <p className="mt-2 text-sm">{info.data ? (info.data.set ? <><Badge tone="green">Set</Badge> <span className="text-slate-500">changed {fmtDateTime(info.data.updatedAt!)}</span></> : <Badge tone="amber">Not set</Badge>) : "…"}</p>
      {canSet ? (
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate(pin); }}>
          <Input aria-label="New staff PIN" inputMode="numeric" pattern="\d{4,8}" title="4 to 8 digits" placeholder="4–8 digits" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} />
          <Button type="submit" disabled={!STAFF_PIN_RE.test(pin)} loading={save.isPending && save.variables !== null}>{info.data?.set ? "Change" : "Set PIN"}</Button>
          {info.data?.set && <Button type="button" variant="ghost" loading={save.isPending && save.variables === null} onClick={() => save.mutate(null)}>Remove</Button>}
        </form>
      ) : <p className="mt-2 text-xs text-slate-500">Only owners and admins can change it.</p>}
    </Card>
  );
}
