import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  formatKes, SHOP_PAYMENT_STATUS_LABELS, SHOP_PAYMENT_STATUSES,
  type PaymentAccount, type PaymentAccountInput, type ShopPayment, type ShopPaymentQuery, type ShopPaymentStatus,
} from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, Modal, PageHeader, Pagination, Select, Stat, useDialog, useToast } from "../components/ui";
import { UpgradePrompt } from "../components/Plans";
import { useOrg } from "../components/OrgRefs";
import { browserTz, errorMessage, fmtDateTime, fmtNum, limitText, saveBlob } from "../lib/util";

const TONE: Record<ShopPaymentStatus, "green" | "amber" | "red" | "slate"> = { succeeded: "green", pending: "amber", failed: "red", cancelled: "slate" };
export const StatusBadge = ({ status }: { status: ShopPaymentStatus }) => <Badge tone={TONE[status]}>{SHOP_PAYMENT_STATUS_LABELS[status]}</Badge>;

/** Payments taken by Pay codes, and the M-Pesa accounts they pay into. */
export default function Payments() {
  const s = useSession();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "accounts" ? "accounts" : "payments";
  if (!s.can("payments:read")) return <p className="text-slate-600">Your role can't view payments. Ask a workspace owner or admin for editor access.</p>;
  return (
    <>
      <PageHeader title="Payments" subtitle="Money customers paid through your Pay QR codes, straight to your own M-Pesa Till or Paybill."
        actions={s.can("qr:write") && <Link to="/codes/new?type=pay"><Button>+ New Pay code</Button></Link>} />
      <div className="mb-6 flex gap-1 border-b border-slate-200" role="tablist">
        {([["payments", "Payments"], ["accounts", "M-Pesa accounts"]] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setParams(id === "payments" ? {} : { tab: id })}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{label}</button>
        ))}
      </div>
      {tab === "payments" ? <PaymentList /> : <Accounts />}
    </>
  );
}

// ---------- payments ----------

function startOf(range: string): string | undefined {
  const d = new Date();
  if (range === "today") { d.setHours(0, 0, 0, 0); return d.toISOString(); }
  if (range === "7d") { d.setDate(d.getDate() - 7); return d.toISOString(); }
  if (range === "30d") { d.setDate(d.getDate() - 30); return d.toISOString(); }
  if (range === "month") { d.setDate(1); d.setHours(0, 0, 0, 0); return d.toISOString(); }
  return undefined;
}

export function PaymentSummary({ qrId }: { qrId?: string }) {
  const s = useSession();
  const sum = useQuery({ queryKey: ["shop-payments", s.org?.id, "summary", qrId], queryFn: () => api.shopPaymentSummary({ qrId, tz: browserTz() }), refetchInterval: 15_000 });
  if (!sum.data) return null;
  const d = sum.data;
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <Stat label="Paid today" value={formatKes(d.today.amount)} sub={`${fmtNum(d.today.count)} payment${d.today.count === 1 ? "" : "s"}`} />
      <Stat label="Paid this month" value={formatKes(d.month.amount)} sub={`${fmtNum(d.month.count)} payment${d.month.count === 1 ? "" : "s"}`} />
      <Stat label="Waiting for PIN" value={fmtNum(d.pending)} sub={d.failedToday ? `${d.failedToday} failed or cancelled today` : "None failed today"} />
      {!qrId && <Stat label="Payment requests" value={`${fmtNum(d.requestsThisMonth)} / ${limitText(d.requestsLimit)}`} sub="This month, on your plan" />}
    </div>
  );
}

export function PaymentTable({ items, showCode = true }: { items: ShopPayment[]; showCode?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b text-xs uppercase text-slate-500">
          <tr><th className="py-2 pr-3">Time</th><th className="pr-3">Amount</th><th className="pr-3">Status</th><th className="pr-3">M-Pesa receipt</th><th className="pr-3">Phone</th><th className="pr-3">Reference</th>{showCode && <th>Code</th>}</tr>
        </thead>
        <tbody>
          {items.map((p) => (
            <tr key={p.id} className="border-b border-slate-100 align-top">
              <td className="whitespace-nowrap py-2 pr-3">{fmtDateTime(p.createdAt)}</td>
              <td className="whitespace-nowrap pr-3 font-semibold tabular-nums">{formatKes(p.amount)}</td>
              <td className="pr-3"><StatusBadge status={p.status} />{p.status !== "succeeded" && p.status !== "pending" && p.resultDesc && <div className="mt-0.5 max-w-[220px] text-xs text-slate-500">{p.resultDesc}</div>}</td>
              <td className="pr-3 font-mono text-xs">{p.receipt ?? "—"}</td>
              <td className="whitespace-nowrap pr-3">{p.phone.replace(/^254/, "0")}</td>
              <td className="pr-3">{p.reference ?? "—"}</td>
              {showCode && <td>{p.qrId ? <Link className="text-blue-600" to={`/codes/${p.qrId}`}>{p.qrName}</Link> : <span className="text-slate-400">Deleted code</span>}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PaymentList() {
  const s = useSession();
  const toast = useToast();
  const org = useOrg();
  const [params] = useSearchParams();
  const [range, setRange] = useState("30d");
  const [status, setStatus] = useState<"" | ShopPaymentStatus>("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const qrId = params.get("qrId") ?? undefined;
  useEffect(() => setPage(1), [range, status, search, qrId]);
  // Computed once per range choice: a fresh timestamp on every render would change the query key and refetch forever.
  const from = useMemo(() => startOf(range), [range]);
  const q: ShopPaymentQuery = { from, status: status || undefined, search: search.trim() || undefined, qrId, page, pageSize: 50 };
  const list = useQuery({ queryKey: ["shop-payments", s.org?.id, q], queryFn: () => api.shopPayments(q), refetchInterval: 15_000 });
  const canExport = org.data?.plan.limits.paymentsExport;

  return (
    <div className="space-y-6">
      <PaymentSummary />
      <Card title={qrId ? "Payments for one code" : "All payments"} actions={
        canExport
          ? <Button variant="secondary" onClick={async () => { try { saveBlob(await api.shopPaymentsCsv({ ...q, page: undefined, pageSize: undefined }), `payments-${new Date().toISOString().slice(0, 10)}.csv`); } catch (e) { toast(errorMessage(e), "error"); } }}>Export CSV</Button>
          : null
      }>
        <div className="mb-4 flex flex-wrap gap-2">
          <Select aria-label="Period" className="w-auto" value={range} onChange={(e) => setRange(e.target.value)}>
            <option value="today">Today</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="month">This month</option><option value="all">All time</option>
          </Select>
          <Select aria-label="Status" className="w-auto" value={status} onChange={(e) => setStatus(e.target.value as any)}>
            <option value="">All statuses</option>
            {SHOP_PAYMENT_STATUSES.map((st) => <option key={st} value={st}>{SHOP_PAYMENT_STATUS_LABELS[st]}</option>)}
          </Select>
          <Input aria-label="Search payments" className="w-64" placeholder="Receipt, phone or reference" value={search} onChange={(e) => setSearch(e.target.value)} />
          {qrId && <Link to="/payments" className="self-center text-sm text-blue-600">Show all codes</Link>}
        </div>
        {!canExport && org.data && <div className="mb-4"><UpgradePrompt compact title="Export payments to CSV on the Starter plan or higher">Reconcile with your M-Pesa statement or accounting software.</UpgradePrompt></div>}
        {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={() => list.refetch()} /> : list.data!.items.length === 0 ? (
          <Empty title="No payments yet">When a customer pays through one of your Pay codes, it shows up here within seconds.</Empty>
        ) : (
          <>
            <p className="mb-2 text-sm text-slate-600">{fmtNum(list.data!.total)} payment{list.data!.total === 1 ? "" : "s"} · {formatKes(list.data!.paidAmount)} received</p>
            <PaymentTable items={list.data!.items} />
            <Pagination page={page} pageSize={50} total={list.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}

// ---------- M-Pesa accounts ----------

const EMPTY: PaymentAccountInput = { name: "", environment: "production", accountType: "till", businessShortCode: "", tillNumber: "", defaultReference: "", consumerKey: "", consumerSecret: "", passkey: "" };

function AccountModal({ open, onClose, account }: { open: boolean; onClose: () => void; account: PaymentAccount | null }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<PaymentAccountInput>(EMPTY);
  useEffect(() => {
    if (!open) return;
    setF(account ? { name: account.name, environment: account.environment, accountType: account.accountType, businessShortCode: account.businessShortCode, tillNumber: account.tillNumber ?? "", defaultReference: account.defaultReference, consumerKey: "", consumerSecret: "", passkey: "" } : EMPTY);
  }, [open, account]);
  const set = (k: keyof PaymentAccountInput, v: string) => setF({ ...f, [k]: v });
  const save = useMutation({
    mutationFn: async () => {
      const body: PaymentAccountInput = { ...f, tillNumber: f.accountType === "till" ? f.tillNumber || null : null };
      for (const k of ["consumerKey", "consumerSecret", "passkey"] as const) if (!body[k]) delete body[k];
      const saved = account ? await api.updatePaymentAccount(account.id, body) : await api.createPaymentAccount(body);
      return api.verifyPaymentAccount(saved.id);
    },
    onSuccess: (a) => {
      qc.invalidateQueries({ queryKey: ["payment-accounts", s.org?.id] });
      toast(a.lastError ? `Saved, but the connection test failed: ${a.lastError}` : "Saved and connected to M-Pesa", a.lastError ? "error" : "ok");
      onClose();
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const till = f.accountType === "till";
  const keysNeeded = !account;
  return (
    <Modal open={open} onClose={onClose} wide title={account ? `Edit ${account.name}` : "Connect an M-Pesa account"} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button loading={save.isPending} disabled={!f.name.trim() || !f.businessShortCode || (till && !f.tillNumber) || (keysNeeded && (!f.consumerKey || !f.consumerSecret || !f.passkey))} onClick={() => save.mutate()}>{account ? "Save and test" : "Connect and test"}</Button>
    </>}>
      <div className="space-y-4">
        <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
          Payments go straight from your customers to your own Till or Paybill. You need a Safaricom Daraja app with <b>Lipa na M-Pesa Online (STK push)</b> enabled for your shortcode. Get the keys and passkey at <a className="underline" href="https://developer.safaricom.co.ke" target="_blank" rel="noreferrer">developer.safaricom.co.ke</a>. We store them encrypted and never show them again.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><Input value={f.name} maxLength={80} placeholder="e.g. Westlands branch till" onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Type">
            <Select value={f.accountType} onChange={(e) => set("accountType", e.target.value)}>
              <option value="till">Till number (Buy Goods)</option><option value="paybill">Paybill</option>
            </Select>
          </Field>
          {till && <Field label="Till number" hint="The number customers pay into."><Input inputMode="numeric" value={f.tillNumber ?? ""} onChange={(e) => set("tillNumber", e.target.value.replace(/\D/g, ""))} /></Field>}
          <Field label={till ? "Store number (head office shortcode)" : "Paybill number"} hint={till ? "The shortcode your Daraja passkey belongs to. Often different from the till number." : undefined}>
            <Input inputMode="numeric" value={f.businessShortCode} onChange={(e) => set("businessShortCode", e.target.value.replace(/\D/g, ""))} />
          </Field>
          {!till && <Field label="Default account number (optional)" hint="Used when the customer doesn't enter a reference. Up to 12 characters."><Input value={f.defaultReference ?? ""} maxLength={12} onChange={(e) => set("defaultReference", e.target.value)} /></Field>}
          <Field label="Environment" hint="Use sandbox to try it with Safaricom's test numbers.">
            <Select value={f.environment} onChange={(e) => set("environment", e.target.value)}><option value="production">Live (real money)</option><option value="sandbox">Sandbox (testing)</option></Select>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Consumer key" hint={account?.consumerKeyHint ? `Saved key ends in ${account.consumerKeyHint}. Leave blank to keep it.` : undefined}><Input autoComplete="off" value={f.consumerKey ?? ""} onChange={(e) => set("consumerKey", e.target.value.trim())} /></Field>
          <Field label="Consumer secret" hint={account ? "Leave blank to keep it." : undefined}><Input type="password" autoComplete="new-password" value={f.consumerSecret ?? ""} onChange={(e) => set("consumerSecret", e.target.value.trim())} /></Field>
          <Field label="Passkey" hint={account ? "Leave blank to keep it." : undefined}><Input type="password" autoComplete="new-password" value={f.passkey ?? ""} onChange={(e) => set("passkey", e.target.value.trim())} /></Field>
        </div>
      </div>
    </Modal>
  );
}

function Accounts() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const dialog = useDialog();
  const org = useOrg();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<PaymentAccount | null>(null);
  const [open, setOpen] = useState(params.get("new") === "1");
  const accounts = useQuery({ queryKey: ["payment-accounts", s.org?.id], queryFn: () => api.paymentAccounts() });
  const manage = s.can("payments:manage");
  const max = org.data?.plan.limits.maxPaymentAccounts ?? 1;
  const atLimit = max >= 0 && (accounts.data?.items.length ?? 0) >= max;
  const verify = useMutation({
    mutationFn: (id: string) => api.verifyPaymentAccount(id),
    onSuccess: (a) => { qc.invalidateQueries({ queryKey: ["payment-accounts", s.org?.id] }); toast(a.lastError ? `Connection failed: ${a.lastError}` : "Connected to M-Pesa", a.lastError ? "error" : "ok"); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const close = () => { setOpen(false); setEditing(null); if (params.get("new")) setParams({ tab: "accounts" }); };

  if (accounts.isLoading) return <Loading />;
  if (accounts.error) return <ErrorBox error={accounts.error} />;
  const items = accounts.data!.items;
  return (
    <div className="space-y-4">
      {manage && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">{items.length} of {limitText(max)} M-Pesa account{max === 1 ? "" : "s"} on your plan.</p>
          <Button disabled={atLimit} onClick={() => { setEditing(null); setOpen(true); }}>+ Connect M-Pesa account</Button>
        </div>
      )}
      {manage && atLimit && <UpgradePrompt compact title="Add more Tills or Paybills on a higher plan">Business includes 5 M-Pesa accounts, for example one per branch.</UpgradePrompt>}
      {items.length === 0 ? (
        <Empty title="No M-Pesa account connected" action={manage ? <Button onClick={() => setOpen(true)}>Connect M-Pesa account</Button> : undefined}>
          Connect your shop's Till or Paybill, then create a Pay code. Customers scan it, enter their number and approve the M-Pesa prompt.
        </Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {items.map((a) => (
            <Card key={a.id} title={<span className="flex items-center gap-2">{a.name}{!a.isActive && <Badge>Paused</Badge>}{a.environment === "sandbox" && <Badge tone="amber">Sandbox</Badge>}</span>}>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <dt className="text-slate-500">{a.accountType === "till" ? "Till number" : "Paybill"}</dt><dd className="font-medium">{a.accountType === "till" ? a.tillNumber : a.businessShortCode}</dd>
                {a.accountType === "till" && <><dt className="text-slate-500">Store number</dt><dd>{a.businessShortCode}</dd></>}
                <dt className="text-slate-500">Pay codes</dt><dd>{a.codeCount ?? 0}</dd>
                <dt className="text-slate-500">Connection</dt>
                <dd>{a.lastError ? <span className="text-red-700">{a.lastError}</span> : a.lastVerifiedAt ? <span className="text-green-700">Working · checked {fmtDateTime(a.lastVerifiedAt)}</span> : <span className="text-slate-500">Not tested yet</span>}</dd>
              </dl>
              {manage && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="secondary" loading={verify.isPending && verify.variables === a.id} onClick={() => verify.mutate(a.id)}>Test connection</Button>
                  <Button variant="secondary" onClick={() => { setEditing(a); setOpen(true); }}>Edit</Button>
                  <Button variant="secondary" onClick={async () => {
                    try { await api.updatePaymentAccount(a.id, { isActive: !a.isActive }); qc.invalidateQueries({ queryKey: ["payment-accounts", s.org?.id] }); toast(a.isActive ? "Payments paused for this account" : "Payments resumed"); } catch (e) { toast(errorMessage(e), "error"); }
                  }}>{a.isActive ? "Pause" : "Resume"}</Button>
                  <Button variant="ghost" className="text-red-600" onClick={async () => {
                    if (!(await dialog.confirm({ title: `Remove ${a.name}?`, message: "Its saved Daraja keys are deleted. Past payments stay in your history.", confirmLabel: "Remove", danger: true }))) return;
                    try { await api.deletePaymentAccount(a.id); qc.invalidateQueries({ queryKey: ["payment-accounts", s.org?.id] }); toast("Account removed"); } catch (e) { toast(errorMessage(e), "error"); }
                  }}>Remove</Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <AccountModal open={open} onClose={close} account={editing} />
    </div>
  );
}
