import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { Button, Field, Select, useToast } from "../components/ui";
import { useOrg } from "../components/OrgRefs";
import { api, useSession } from "../lib/session";
import { errorMessage, saveBlob } from "../lib/util";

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
