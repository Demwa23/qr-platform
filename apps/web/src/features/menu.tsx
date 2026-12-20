import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  formatKes, MENU_ORDERING_LABELS, MENU_ORDERING_MODES, MENU_PAYMENT_LABELS, MENU_PAYMENT_MODES, menuItemCount, ORDER_NEXT, ORDER_PAYMENT_LABELS, ORDER_STATUS_LABELS,
  type MenuOrder, type OrderStatus, type QrCode,
} from "@qr/shared";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Pagination, QrPreview, Select, Stat, Textarea, useToast } from "../components/ui";
import { useOrg } from "../components/OrgRefs";
import { api, useSession } from "../lib/session";
import { errorMessage, fmtDateTime, saveBlob, slug } from "../lib/util";
import { AccountSelect, Check, ExportButton, newId, quotaText } from "./common";

type V = Record<string, any>;
type Item = { id: string; name: string; description: string; price: number; available: boolean };
type Section = { id: string; name: string; items: Item[] };

/** Menu builder: sections of dishes with prices, plus how guests order and pay. */
export function MenuBuilder({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const org = useOrg();
  const max = org.data?.plan.limits.menuItems ?? -1;
  const sections: Section[] = value.sections ?? [];
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const setSection = (i: number, patch: Partial<Section>) => set("sections", sections.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const setItem = (si: number, ii: number, patch: Partial<Item>) => setSection(si, { items: sections[si].items.map((it, j) => (j === ii ? { ...it, ...patch } : it)) });
  const count = menuItemCount(value);
  const atLimit = max >= 0 && count >= max;
  const [tablesText, setTablesText] = useState<string>((value.tables ?? []).join(", "));
  useEffect(() => setTablesText((value.tables ?? []).join(", ")), [JSON.stringify(value.tables)]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-5">
      <Field label="Restaurant or menu name" error={err("title")}><Input value={value.title ?? ""} maxLength={100} placeholder="e.g. Mama Oliech Restaurant" onChange={(e) => set("title", e.target.value)} /></Field>
      <Field label="Short intro (optional)"><Textarea rows={2} maxLength={300} value={value.description ?? ""} onChange={(e) => set("description", e.target.value)} /></Field>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-slate-700">Menu</div>
          <div className="text-xs text-slate-500">{count} dish{count === 1 ? "" : "es"}{max >= 0 ? ` of ${max}` : ""} on your plan</div>
        </div>
        {sections.map((sec, si) => (
          <div key={sec.id} className="space-y-3 rounded-lg border border-slate-200 p-3" data-testid="menu-section">
            <div className="flex gap-2">
              <Field label={`Section ${si + 1}`} error={err(`sections.${si}.name`)}><Input value={sec.name} maxLength={60} placeholder="e.g. Mains, Drinks" onChange={(e) => setSection(si, { name: e.target.value })} /></Field>
              <div className="flex items-end gap-1 pb-0.5">
                <Button variant="ghost" aria-label="Move section up" disabled={si === 0} onClick={() => { const n = [...sections]; [n[si - 1], n[si]] = [n[si], n[si - 1]]; set("sections", n); }}>↑</Button>
                <Button variant="ghost" aria-label={`Remove section ${si + 1}`} disabled={sections.length <= 1} onClick={() => set("sections", sections.filter((_, j) => j !== si))}>✕</Button>
              </div>
            </div>
            {sec.items.map((it, ii) => (
              <div key={it.id} className="grid gap-2 rounded-md bg-slate-50 p-2 sm:grid-cols-[1fr_120px_auto]" data-testid="menu-item">
                <div className="space-y-2">
                  <Input aria-label="Dish name" value={it.name} maxLength={80} placeholder="Dish name" onChange={(e) => setItem(si, ii, { name: e.target.value })} />
                  <Input aria-label="Dish description" value={it.description ?? ""} maxLength={200} placeholder="Description (optional)" onChange={(e) => setItem(si, ii, { description: e.target.value })} />
                  {showErrors && (errors[`sections.${si}.items.${ii}.name`] || errors[`sections.${si}.items.${ii}.price`]) && <p className="text-xs text-red-600">{errors[`sections.${si}.items.${ii}.name`] ?? errors[`sections.${si}.items.${ii}.price`]}</p>}
                </div>
                <Input aria-label="Price in KSh" inputMode="numeric" value={it.price ?? ""} placeholder="KSh" onChange={(e) => setItem(si, ii, { price: e.target.value === "" ? ("" as any) : Number(e.target.value.replace(/[^\d]/g, "")) })} />
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={it.available !== false} onChange={(e) => setItem(si, ii, { available: e.target.checked })} /> Available</label>
                  <Button variant="ghost" aria-label="Remove dish" disabled={sec.items.length <= 1} onClick={() => setSection(si, { items: sec.items.filter((_, j) => j !== ii) })}>✕</Button>
                </div>
              </div>
            ))}
            <Button variant="secondary" disabled={atLimit} onClick={() => setSection(si, { items: [...sec.items, { id: newId(), name: "", description: "", price: 0, available: true }] })}>+ Add dish</Button>
          </div>
        ))}
        {showErrors && errors.sections && !Object.keys(errors).some((k) => k.startsWith("sections.")) && <p className="text-xs text-red-600">{errors.sections}</p>}
        <Button variant="secondary" onClick={() => set("sections", [...sections, { id: newId(), name: "", items: [{ id: newId(), name: "", description: "", price: 0, available: true }] }])}>+ Add section</Button>
        {atLimit && <p className="text-xs text-slate-500">Your plan allows {max} dishes per menu. Upgrade for more.</p>}
      </div>

      <Field label="Ordering">
        <Select value={value.ordering ?? "table"} onChange={(e) => set("ordering", e.target.value)}>
          {MENU_ORDERING_MODES.map((m) => <option key={m} value={m}>{MENU_ORDERING_LABELS[m]}</option>)}
        </Select>
      </Field>
      {value.ordering === "table" && (
        <Field label="Tables (optional)" hint="Comma separated, e.g. 1, 2, 3, Patio. Guests pick from this list; leave empty to let them type it. Printed table cards pre-fill it.">
          <Input value={tablesText} onChange={(e) => setTablesText(e.target.value)} onBlur={() => set("tables", tablesText.split(",").map((t) => t.trim()).filter(Boolean))} />
        </Field>
      )}
      {value.ordering !== "off" && (
        <>
          <Field label="Payment">
            <Select value={value.payment ?? "none"} onChange={(e) => set("payment", e.target.value)}>
              {MENU_PAYMENT_MODES.map((m) => <option key={m} value={m}>{MENU_PAYMENT_LABELS[m]}</option>)}
            </Select>
          </Field>
          {value.payment !== "none" && <AccountSelect value={value.accountId} onChange={(id) => set("accountId", id)} error={err("accountId")} />}
          <Check checked={value.acceptingOrders !== false} onChange={(v) => set("acceptingOrders", v)} title="Taking orders">Untick when the kitchen is closed. Guests still see the menu.</Check>
        </>
      )}
      <Field label="Small print (optional)"><Input value={value.footnote ?? ""} maxLength={200} placeholder="Prices include VAT" onChange={(e) => set("footnote", e.target.value)} /></Field>
      {value.ordering !== "off" && <Field label="Message when an order is served (optional)"><Input value={value.thankYouMessage ?? ""} maxLength={300} placeholder="Asante! Karibu tena." onChange={(e) => set("thankYouMessage", e.target.value)} /></Field>}
    </div>
  );
}

const TONE: Record<OrderStatus, "blue" | "amber" | "violet" | "green" | "slate" | "red"> = { new: "blue", accepted: "violet", preparing: "amber", ready: "green", served: "slate", cancelled: "red" };
const NEXT_LABEL: Partial<Record<OrderStatus, string>> = { accepted: "Accept", preparing: "Start preparing", ready: "Mark ready", served: "Served" };

function OrderCard({ qr, o, editable, big }: { qr: QrCode; o: MenuOrder; editable: boolean; big?: boolean }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation({
    mutationFn: (b: { status?: OrderStatus; paidCash?: true }) => api.updateMenuOrder(qr.id, o.id, b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["menu-orders", s.org?.id, qr.id] }),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const age = Math.max(0, Math.round((Date.now() - new Date(o.createdAt).getTime()) / 60000));
  const next = ORDER_NEXT[o.status].filter((x) => x !== "cancelled" && x !== "accepted");
  const awaitingPay = (qr.payload as any).payment === "required" && o.paymentStatus !== "paid";
  return (
    <div className={`rounded-lg border bg-white p-3 shadow-sm ${big ? "text-base" : "text-sm"} ${awaitingPay ? "border-amber-300" : "border-slate-200"}`} data-testid="order-card">
      <div className="flex items-start justify-between gap-2">
        <div><div className={`${big ? "text-2xl" : "text-lg"} font-bold`}>#{o.number}</div><div className="text-slate-600">{o.tableLabel ? `Table ${o.tableLabel}` : o.customerName ?? "Pickup"}{o.tableLabel && o.customerName ? ` · ${o.customerName}` : ""}</div></div>
        <div className="text-right"><Badge tone={TONE[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Badge><div className="mt-1 text-xs text-slate-500">{age} min ago</div></div>
      </div>
      <ul className="my-2 space-y-0.5">{o.items.map((l) => <li key={l.id}><b>{l.qty}×</b> {l.name}</li>)}</ul>
      {o.notes && <p className="mb-2 rounded bg-amber-50 p-1.5 text-amber-900">“{o.notes}”</p>}
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold">{formatKes(o.total)}</span>
        <Badge tone={o.paymentStatus === "paid" ? "green" : o.paymentStatus === "failed" ? "red" : o.paymentStatus === "pending" ? "amber" : "slate"}>{ORDER_PAYMENT_LABELS[o.paymentStatus]}{o.paymentStatus === "paid" && o.paymentMethod === "cash" ? " (cash)" : ""}</Badge>
      </div>
      {awaitingPay && <p className="mt-1 text-xs text-amber-800">Waiting for M-Pesa payment before cooking.</p>}
      {editable && o.status !== "served" && o.status !== "cancelled" && (
        <div className="mt-2 flex flex-wrap gap-1">
          {next.map((n) => <Button key={n} className="flex-1" loading={m.isPending && m.variables?.status === n} onClick={() => m.mutate({ status: n })}>{NEXT_LABEL[n] ?? ORDER_STATUS_LABELS[n]}</Button>)}
          {o.paymentStatus !== "paid" && <Button variant="secondary" onClick={() => m.mutate({ paidCash: true })}>Paid cash</Button>}
          <Button variant="ghost" className="text-red-600" onClick={() => { if (window.confirm(`Cancel order #${o.number}?`)) m.mutate({ status: "cancelled" }); }}>Cancel</Button>
        </div>
      )}
    </div>
  );
}

/** New orders make a short beep so the kitchen notices without watching the screen. */
function useNewOrderBeep(ids: string[] | undefined) {
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!ids) return;
    if (seen.current && ids.some((id) => !seen.current!.has(id))) {
      try {
        const ctx = new AudioContext();
        const o = ctx.createOscillator();
        o.frequency.value = 880;
        o.connect(ctx.destination);
        o.start();
        o.stop(ctx.currentTime + 0.25);
      } catch { /* audio blocked until the page is clicked */ }
    }
    seen.current = new Set(ids);
  }, [ids?.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function KitchenBoard({ qr, big }: { qr: QrCode; big?: boolean }) {
  const s = useSession();
  const open = useQuery({ queryKey: ["menu-orders", s.org?.id, qr.id, "open"], queryFn: () => api.menuOrders(qr.id, { open: true, pageSize: 200 }), refetchInterval: 5000 });
  useNewOrderBeep(open.data?.items.map((o) => o.id));
  if (open.isLoading) return <Loading />;
  if (open.error) return <ErrorBox error={open.error} onRetry={() => open.refetch()} />;
  const items = open.data!.items;
  const cols: [string, OrderStatus[]][] = [["New", ["new", "accepted"]], ["Preparing", ["preparing"]], ["Ready", ["ready"]]];
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {cols.map(([label, sts]) => {
        const list = items.filter((o) => sts.includes(o.status));
        return (
          <div key={label} className="rounded-xl bg-slate-100 p-3">
            <div className="mb-2 flex items-center justify-between font-semibold text-slate-700"><span>{label}</span><Badge>{list.length}</Badge></div>
            <div className="space-y-2">{list.length ? list.map((o) => <OrderCard key={o.id} qr={qr} o={o} editable={s.can("qr:write")} big={big} />) : <p className="py-6 text-center text-sm text-slate-500">No orders</p>}</div>
          </div>
        );
      })}
    </div>
  );
}

/** The Orders tab of a menu code: today's numbers, the kitchen board and the order history. */
export function MenuOrdersTab({ qr }: { qr: QrCode }) {
  const s = useSession();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const sum = useQuery({ queryKey: ["menu-orders", s.org?.id, qr.id, "summary"], queryFn: () => api.menuOrderSummary(qr.id), refetchInterval: 10_000 });
  const hist = useQuery({ queryKey: ["menu-orders", s.org?.id, qr.id, "history", page], queryFn: () => api.menuOrders(qr.id, { page, pageSize: 20 }) });
  const p = qr.payload as any;
  if (p.ordering === "off") return <Card><p className="py-6 text-center text-slate-600">This menu is view-only. Turn on table or pickup ordering under Menu & settings to take orders.</p></Card>;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Orders today" value={sum.data?.today.orders ?? "…"} sub={sum.data ? quotaText(sum.data.ordersThisMonth, sum.data.ordersLimit) : undefined} />
        <Stat label="Sales today" value={sum.data ? formatKes(sum.data.today.revenue) : "…"} />
        <Stat label="Paid today" value={sum.data ? formatKes(sum.data.today.paid) : "…"} />
        <Stat label="Open orders" value={sum.data?.today.open ?? "…"} sub={p.acceptingOrders === false ? "Ordering is paused" : undefined} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Link to={`/codes/${qr.id}/kitchen`} target="_blank" rel="noopener"><Button>Open kitchen screen ↗</Button></Link>
        <Button variant="secondary" onClick={async () => { try { saveBlob(await api.menuTableCards(qr.id), `${slug(qr.name)}-table-cards.pdf`); } catch (e) { toast(errorMessage(e), "error"); } }}>Print table cards (PDF)</Button>
        <div className="w-48"><ExportButton label="Download orders CSV" file={`${slug(qr.name)}-orders.csv`} fetcher={() => api.menuOrdersCsv(qr.id)} /></div>
      </div>
      <KitchenBoard qr={qr} />
      <Card title="Order history">
        {hist.isLoading ? <Loading /> : hist.data && hist.data.items.length ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-slate-500"><tr><th className="py-2">Order</th><th>Time</th><th>Table / name</th><th>Items</th><th className="text-right">Total</th><th>Status</th><th>Payment</th></tr></thead>
                <tbody>{hist.data.items.map((o) => (
                  <tr key={o.id} className="border-t border-slate-100">
                    <td className="py-2 font-semibold">#{o.number}</td><td className="whitespace-nowrap">{fmtDateTime(o.createdAt)}</td>
                    <td>{[o.tableLabel && `Table ${o.tableLabel}`, o.customerName].filter(Boolean).join(" · ") || "—"}</td>
                    <td className="max-w-xs truncate">{o.items.map((l) => `${l.qty}× ${l.name}`).join(", ")}</td>
                    <td className="text-right">{formatKes(o.total)}</td><td><Badge tone={TONE[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Badge></td>
                    <td>{ORDER_PAYMENT_LABELS[o.paymentStatus]}{o.receipt ? ` · ${o.receipt}` : ""}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={20} total={hist.data.total} onPage={setPage} />
          </>
        ) : <p className="py-6 text-center text-slate-600">No orders yet. Scan the code with your phone to place a test order: <code>{qr.shortUrl}</code></p>}
      </Card>
    </div>
  );
}

/** Full-screen kitchen display: big order cards, refreshed every few seconds, with a beep for each new order. */
export default function KitchenScreen() {
  const { id = "" } = useParams();
  const s = useSession();
  const q = useQuery({ queryKey: ["qr", s.org?.id, id], queryFn: () => api.getQr(id) });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const qr = q.data!;
  return (
    <div className="min-h-screen bg-slate-200 p-4">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold text-slate-800">{(qr.payload as any).title ?? qr.name} · Kitchen</h1>
        <div className="flex items-center gap-3"><QrPreview content={qr.encodedContent} style={qr.style} size={56} /><Link to={`/codes/${qr.id}`} className="text-sm text-blue-700">Back</Link></div>
      </div>
      <KitchenBoard qr={qr} big />
    </div>
  );
}
