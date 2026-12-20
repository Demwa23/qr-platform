import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { formatKes, MPESA_MAX_AMOUNT } from "@qr/shared";
import { Field, Input, Select, Textarea } from "./ui";
import { api, useSession } from "../lib/session";

/** Settings for a Pay code: which M-Pesa account receives the money, and how the amount is set. */
export function PayForm({ value, onChange, errors, showErrors }: { value: Record<string, any>; onChange: (v: Record<string, any>) => void; errors: Record<string, string>; showErrors: boolean }) {
  const s = useSession();
  const accounts = useQuery({ queryKey: ["payment-accounts", s.org?.id], queryFn: () => api.paymentAccounts(), enabled: s.can("payments:read") });
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const num = (v: string) => (v === "" ? null : Number(v.replace(/[^\d]/g, "")));
  const items = accounts.data?.items ?? [];
  const chosen = items.find((a) => a.id === value.accountId);

  return (
    <div className="space-y-4">
      <Field label="M-Pesa account that receives payments" error={err("accountId")}
        hint={<>Money goes straight to this Till or Paybill. {s.can("payments:manage") && <Link className="text-blue-600" to="/payments?tab=accounts">Manage M-Pesa accounts</Link>}</>}>
        <Select value={value.accountId ?? ""} onChange={(e) => set("accountId", e.target.value)} aria-label="M-Pesa account">
          <option value="">Choose an account…</option>
          {items.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.accountType === "till" ? `Till ${a.tillNumber}` : `Paybill ${a.businessShortCode}`}{a.environment === "sandbox" ? " (sandbox)" : ""}{a.isActive ? "" : " · paused"}</option>)}
        </Select>
      </Field>
      {accounts.data && items.length === 0 && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          Connect your shop's M-Pesa Till or Paybill first. {s.can("payments:manage") ? <Link className="font-medium underline" to="/payments?tab=accounts&new=1">Connect M-Pesa</Link> : "Ask a workspace owner or admin to connect it."}
        </p>
      )}
      {chosen && !chosen.hasCredentials && <p className="text-sm text-red-700">This account is missing its Daraja keys, so payments will fail until they're added.</p>}
      {chosen?.environment === "sandbox" && <p className="text-sm text-amber-800">This account uses the Safaricom sandbox: test prompts only, no real money moves.</p>}

      <Field label="Shop or payment name" error={err("title")} hint="Shown in large type on the payment page.">
        <Input value={value.title ?? ""} maxLength={100} placeholder="e.g. Mama Mboga Supermarket" onChange={(e) => set("title", e.target.value)} />
      </Field>
      <Field label="Short note (optional)" error={err("description")}>
        <Textarea rows={2} maxLength={300} value={value.description ?? ""} placeholder="e.g. Pay at till 2. Show the confirmation to the cashier." onChange={(e) => set("description", e.target.value)} />
      </Field>

      <Field label="Amount">
        <div className="grid gap-2 sm:grid-cols-2">
          {([["open", "Customer enters the amount", "Best for a counter or supermarket till"], ["fixed", "Fixed amount", "Best for one item, a ticket or a service fee"]] as const).map(([mode, label, hint]) => (
            <label key={mode} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${value.amountMode === mode ? "border-blue-600 bg-blue-50" : "border-slate-200"}`}>
              <input type="radio" name="amountMode" className="mt-1" checked={value.amountMode === mode} onChange={() => set("amountMode", mode)} />
              <span className="text-sm"><b>{label}</b><br /><span className="text-slate-600">{hint}</span></span>
            </label>
          ))}
        </div>
      </Field>
      {value.amountMode === "fixed" ? (
        <Field label="Amount (KSh)" error={err("amount")} hint={value.amount ? `Customers pay ${formatKes(value.amount)}` : undefined}>
          <Input inputMode="numeric" value={value.amount ?? ""} placeholder="e.g. 500" onChange={(e) => set("amount", num(e.target.value))} />
        </Field>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Minimum (KSh)" error={err("minAmount")}><Input inputMode="numeric" value={value.minAmount ?? ""} onChange={(e) => set("minAmount", num(e.target.value) ?? 1)} /></Field>
          <Field label="Maximum (KSh)" error={err("maxAmount")} hint={`M-Pesa's limit is ${formatKes(MPESA_MAX_AMOUNT)} per payment`}><Input inputMode="numeric" value={value.maxAmount ?? ""} onChange={(e) => set("maxAmount", num(e.target.value) ?? MPESA_MAX_AMOUNT)} /></Field>
        </div>
      )}

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={!!value.askReference} onChange={(e) => set("askReference", e.target.checked)} />
        <span><b>Ask for a reference</b><br /><span className="text-slate-600">An order, table or invoice number. On a Paybill it's sent as the account number.</span></span>
      </label>
      {value.askReference && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Reference label" error={err("referenceLabel")}><Input value={value.referenceLabel ?? ""} maxLength={40} placeholder="Order number" onChange={(e) => set("referenceLabel", e.target.value)} /></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={!!value.referenceRequired} onChange={(e) => set("referenceRequired", e.target.checked)} /> Required</label>
        </div>
      )}
      <Field label="Thank-you message (optional)" error={err("thankYouMessage")}>
        <Input value={value.thankYouMessage ?? ""} maxLength={300} placeholder="Asante! Please show this screen to the cashier." onChange={(e) => set("thankYouMessage", e.target.value)} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={value.acceptingPayments !== false} onChange={(e) => set("acceptingPayments", e.target.checked)} /> Taking payments (untick to pause this code without reprinting it)
      </label>
    </div>
  );
}
