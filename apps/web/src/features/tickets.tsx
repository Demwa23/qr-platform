import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatKes, TICKET_MAX_TYPES, ticketRef, type CheckInResult, type QrCode, type TicketOrderStatus } from "@qr/shared";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Pagination, QrPreview, Select, Stat, Textarea, useToast } from "../components/ui";
import { api, useSession } from "../lib/session";
import { errorMessage, fmtDateTime, slug } from "../lib/util";
import { AccountSelect, Check, ExportButton, newId, quotaText, StaffPinCard } from "./common";

type V = Record<string, any>;
type TT = { id: string; name: string; description?: string; price: number; quantity: number; maxPerOrder?: number; onSale?: boolean };

export function TicketForm({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const types: TT[] = value.ticketTypes ?? [];
  const setType = (i: number, patch: Partial<TT>) => set("ticketTypes", types.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const num = (v: string) => (v === "" ? ("" as unknown as number) : Number(v));
  const paid = types.some((t) => Number(t.price) > 0);
  return (
    <div className="space-y-4">
      <Field label="Event name" error={err("title")}><Input value={value.title ?? ""} maxLength={120} placeholder="e.g. Sauti Jazz Night" onChange={(e) => set("title", e.target.value)} /></Field>
      <Field label="Venue" error={err("venue")}><Input value={value.venue ?? ""} maxLength={150} placeholder="e.g. Alliance Française, Nairobi" onChange={(e) => set("venue", e.target.value)} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Starts (EAT)" error={err("startsAt")}><Input type="datetime-local" value={value.startsAt ?? ""} onChange={(e) => set("startsAt", e.target.value)} /></Field>
        <Field label="Ends (optional)" error={err("endsAt")}><Input type="datetime-local" value={value.endsAt ?? ""} onChange={(e) => set("endsAt", e.target.value)} /></Field>
      </div>
      <Field label="About the event (optional)" error={err("description")}><Textarea rows={3} maxLength={1000} value={value.description ?? ""} onChange={(e) => set("description", e.target.value)} /></Field>
      <div>
        <p className="mb-2 text-sm font-medium text-slate-700">Ticket types</p>
        {err("ticketTypes") && <p className="mb-2 text-sm text-red-600">{err("ticketTypes")}</p>}
        <div className="space-y-3">
          {types.map((t, i) => (
            <div key={t.id} className="rounded-lg border border-slate-200 p-3" data-testid="ticket-type">
              <div className="grid gap-2 sm:grid-cols-[1fr_110px_110px_90px_auto]">
                <Field label="Name" error={err(`ticketTypes.${i}.name`)}><Input value={t.name} maxLength={60} placeholder="e.g. Regular, VIP" onChange={(e) => setType(i, { name: e.target.value })} /></Field>
                <Field label="Price (KSh)" error={err(`ticketTypes.${i}.price`)}><Input type="number" min={0} value={t.price} onChange={(e) => setType(i, { price: num(e.target.value) })} /></Field>
                <Field label="Available" error={err(`ticketTypes.${i}.quantity`)}><Input type="number" min={1} value={t.quantity} onChange={(e) => setType(i, { quantity: num(e.target.value) })} /></Field>
                <Field label="Per order"><Input type="number" min={1} max={20} value={t.maxPerOrder ?? 10} onChange={(e) => setType(i, { maxPerOrder: num(e.target.value) })} /></Field>
                <div className="flex items-end"><Button variant="ghost" aria-label={`Remove ${t.name || "ticket type"}`} disabled={types.length <= 1} onClick={() => set("ticketTypes", types.filter((_, j) => j !== i))}>✕</Button></div>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto]">
                <Input aria-label="Ticket description" value={t.description ?? ""} maxLength={160} placeholder="What's included (optional)" onChange={(e) => setType(i, { description: e.target.value })} />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={t.onSale !== false} onChange={(e) => setType(i, { onSale: e.target.checked })} />On sale</label>
              </div>
            </div>
          ))}
        </div>
        <Button variant="secondary" className="mt-2" disabled={types.length >= TICKET_MAX_TYPES} onClick={() => set("ticketTypes", [...types, { id: newId(), name: "", description: "", price: 0, quantity: 100, maxPerOrder: 10, onSale: true }])}>+ Ticket type</Button>
      </div>
      {paid && <AccountSelect value={value.accountId} onChange={(id) => set("accountId", id)} error={err("accountId")} label="M-Pesa account that receives ticket money" />}
      <Check checked={!!value.askEmail} onChange={(v) => set("askEmail", v)} title="Ask buyers for an email (optional for them)" />
      <Check checked={value.acceptingOrders !== false} onChange={(v) => set("acceptingOrders", v)} title="Tickets on sale">Untick to stop sales. Sales also stop when the event ends.</Check>
      <Field label="Terms (optional)"><Input value={value.terms ?? ""} maxLength={400} placeholder="No refunds. Over 18s only." onChange={(e) => set("terms", e.target.value)} /></Field>
    </div>
  );
}

const STATUS_TONE: Record<TicketOrderStatus, "green" | "amber" | "red" | "slate" | "blue"> = { paid: "green", free: "blue", pending: "amber", failed: "red", expired: "slate", cancelled: "slate" };

function Comp({ qr }: { qr: QrCode }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const types: TT[] = (qr.payload as V).ticketTypes ?? [];
  const [f, setF] = useState({ typeId: types[0]?.id ?? "", qty: 1, name: "", phone: "" });
  const [link, setLink] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => api.compTickets(qr.id, f),
    onSuccess: (r) => { setLink(r.link); setF({ ...f, name: "", phone: "" }); qc.invalidateQueries({ queryKey: ["tickets", s.org?.id, qr.id] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  if (!s.can("qr:write")) return null;
  return (
    <Card title="Complimentary tickets">
      <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <div className="grid grid-cols-[1fr_80px] gap-2">
          <Select aria-label="Ticket type" value={f.typeId} onChange={(e) => setF({ ...f, typeId: e.target.value })}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
          <Input aria-label="Quantity" type="number" min={1} max={20} value={f.qty} onChange={(e) => setF({ ...f, qty: Number(e.target.value) })} />
        </div>
        <Input aria-label="Guest name" placeholder="Guest name" required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Input aria-label="Guest phone" placeholder="Guest phone" required value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <Button type="submit" loading={m.isPending}>Issue tickets</Button>
      </form>
      {link && <div className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm"><p>Send the guest this link to their tickets:</p><p className="mt-1 break-all font-mono text-xs">{link}</p><Button variant="ghost" onClick={() => navigator.clipboard?.writeText(link).then(() => toast("Link copied"))}>Copy link</Button></div>}
    </Card>
  );
}

function Attendees({ qr }: { qr: QrCode }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: ["tickets", s.org?.id, qr.id, "list", search, page], queryFn: () => api.eventTickets(qr.id, { search: search || undefined, page, pageSize: 25 }), refetchInterval: 20_000 });
  const v = useMutation({
    mutationFn: (x: { id: string; voided: boolean }) => api.setTicketVoided(qr.id, x.id, x.voided),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tickets", s.org?.id, qr.id] }),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  return (
    <Card title="Attendees">
      <Input aria-label="Search attendees" placeholder="Search name, phone or ticket number" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="mb-2" />
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : list.data!.items.length === 0 ? <p className="py-6 text-center text-slate-600">No tickets yet.</p> : <>
        <ul>{list.data!.items.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2 text-sm first:border-0">
            <span><b>{t.holderName}</b> <span className="text-slate-500">· {ticketRef(t.number)} · {t.typeName} · {t.phone}</span></span>
            <span className="flex items-center gap-2">
              {t.status === "void" ? <Badge tone="red">Cancelled</Badge> : t.checkedInAt ? <Badge tone="green">In {fmtDateTime(t.checkedInAt)}{t.checkedInBy ? ` · ${t.checkedInBy}` : ""}</Badge> : <Badge>Not in yet</Badge>}
              {s.can("qr:write") && <Button variant="ghost" onClick={() => { if (t.status === "void" || confirm(`Cancel ticket ${ticketRef(t.number)} for ${t.holderName}? It won't get in at the gate.`)) v.mutate({ id: t.id, voided: t.status !== "void" }); }}>{t.status === "void" ? "Restore" : "Cancel"}</Button>}
            </span>
          </li>
        ))}</ul>
        <Pagination page={page} pageSize={25} total={list.data!.total} onPage={setPage} />
      </>}
    </Card>
  );
}

export function TicketsTab({ qr }: { qr: QrCode }) {
  const s = useSession();
  const [status, setStatus] = useState<TicketOrderStatus | "">("");
  const [page, setPage] = useState(1);
  const sum = useQuery({ queryKey: ["tickets", s.org?.id, qr.id, "summary"], queryFn: () => api.ticketSummary(qr.id), refetchInterval: 15_000 });
  const orders = useQuery({ queryKey: ["tickets", s.org?.id, qr.id, "orders", status, page], queryFn: () => api.ticketOrders(qr.id, { status: status || undefined, page, pageSize: 20 }), refetchInterval: 15_000 });
  const d = sum.data;
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div className="space-y-6">
        <Card>
          <QrPreview content={qr.encodedContent} style={qr.style} size={200} className="mx-auto" />
          <p className="mt-3 text-center text-sm text-slate-600">Share or print this code: people scan it to buy tickets.</p>
          <Link to={`/codes/${qr.id}/gate`} target="_blank" rel="noopener" className="mt-3 block"><Button className="w-full">Open gate check-in ↗</Button></Link>
        </Card>
        <div className="grid grid-cols-2 gap-4">
          <Stat label="Tickets sold" value={d?.sold ?? "…"} sub={d ? quotaText(d.thisMonth, d.limit) : undefined} />
          <Stat label="Checked in" value={d?.checkedIn ?? "…"} sub={d && d.sold ? `${Math.round((d.checkedIn / d.sold) * 100)}%` : undefined} />
          <Stat label="Revenue" value={d ? formatKes(d.revenue) : "…"} sub="paid by M-Pesa" />
          <Stat label="Paying now" value={d?.ordersPending ?? "…"} />
        </div>
        {d && <Card title="By ticket type"><div className="space-y-2 text-sm">{d.types.map((t) => (
          <div key={t.id}>
            <div className="flex justify-between"><span>{t.name} · {t.price ? formatKes(t.price) : "Free"}</span><span className="text-slate-600">{t.sold}/{t.quantity}{t.held ? ` (+${t.held} paying)` : ""}</span></div>
            <div className="mt-1 h-2 rounded bg-slate-100"><div className="h-2 rounded bg-blue-500" style={{ width: `${Math.min(100, ((t.sold + t.held) / t.quantity) * 100)}%` }} /></div>
          </div>
        ))}</div></Card>}
        <StaffPinCard qrId={qr.id} purpose="Gate staff without the app open a ticket with any phone camera and admit it with this PIN." />
        <Comp qr={qr} />
        <ExportButton label="Download attendees CSV" file={`${slug(qr.name)}-attendees.csv`} fetcher={() => api.attendeesCsv(qr.id)} />
      </div>
      <div className="space-y-6">
        <Card title="Orders" actions={<Select aria-label="Order status" className="w-auto" value={status} onChange={(e) => { setStatus(e.target.value as any); setPage(1); }}><option value="">All</option><option value="paid">Paid</option><option value="free">Free</option><option value="pending">Paying</option><option value="failed">Failed</option><option value="expired">Expired</option></Select>}>
          {orders.isLoading ? <Loading /> : orders.error ? <ErrorBox error={orders.error} /> : orders.data!.items.length === 0 ? <p className="py-6 text-center text-slate-600">No orders yet. Scan the code to try it: <code>{qr.shortUrl}</code></p> : <>
            <ul>{orders.data!.items.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2 text-sm first:border-0" data-testid="ticket-order">
                <span><b>#{o.number} {o.name}</b> <span className="text-slate-500">· {o.phone} · {o.lines.map((l) => `${l.qty}× ${l.name}`).join(", ")}{o.comp ? " · complimentary" : ""}</span><br /><span className="text-xs text-slate-500">{fmtDateTime(o.createdAt)}{o.receipt ? ` · M-Pesa ${o.receipt}` : ""}</span></span>
                <span className="flex items-center gap-2"><span className="font-semibold">{o.total ? formatKes(o.total) : "Free"}</span><Badge tone={STATUS_TONE[o.status]}>{o.status === "pending" ? "Paying" : o.status[0]!.toUpperCase() + o.status.slice(1)}</Badge></span>
              </li>
            ))}</ul>
            <Pagination page={page} pageSize={20} total={orders.data!.total} onPage={setPage} />
          </>}
        </Card>
        <Attendees qr={qr} />
      </div>
    </div>
  );
}

/** BarcodeDetector is available in Chrome on Android and desktop; elsewhere staff type the code or use the app. */
declare global { interface Window { BarcodeDetector?: any } }

/** Full-screen gate: scan tickets with the device camera (where supported) or type the code. */
export default function GateScreen() {
  const { id = "" } = useParams();
  const s = useSession();
  const qr = useQuery({ queryKey: ["qr", s.org?.id, id], queryFn: () => api.getQr(id) });
  const sum = useQuery({ queryKey: ["tickets", s.org?.id, id, "summary"], queryFn: () => api.ticketSummary(id), refetchInterval: 10_000, enabled: !!qr.data });
  const [result, setResult] = useState<CheckInResult | null>(null);
  const [text, setText] = useState("");
  const [camera, setCamera] = useState(false);
  const busy = useRef(false);
  const last = useRef<{ code: string; at: number } | null>(null);
  const video = useRef<HTMLVideoElement>(null);

  const submit = async (code: string) => {
    if (busy.current) return;
    if (last.current && last.current.code === code && Date.now() - last.current.at < 4000) return;
    busy.current = true;
    last.current = { code, at: Date.now() };
    try { setResult(await api.checkInTicket(id, code)); sum.refetch(); } catch (e) { setResult({ ok: false, reason: "unknown", message: errorMessage(e) }); } finally { busy.current = false; }
  };

  useEffect(() => {
    if (!camera || !window.BarcodeDetector) return;
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (video.current) { video.current.srcObject = stream; await video.current.play(); }
        timer = window.setInterval(async () => {
          if (!video.current || busy.current) return;
          try { const codes = await detector.detect(video.current); if (codes[0]?.rawValue) void submit(codes[0].rawValue); } catch { /* frame not ready */ }
        }, 350);
      } catch { setCamera(false); }
    })();
    return () => { if (timer) clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [camera]); // eslint-disable-line react-hooks/exhaustive-deps

  if (qr.isLoading) return <Loading />;
  if (qr.error) return <ErrorBox error={qr.error} />;
  const bg = !result ? "bg-slate-100" : result.ok ? "bg-emerald-500" : result.reason === "already" ? "bg-amber-400" : "bg-red-500";
  return (
    <div className={`min-h-screen p-4 transition-colors ${bg}`}>
      <div className="mx-auto max-w-md space-y-4">
        <div className="flex items-center justify-between"><h1 className="text-xl font-bold">{(qr.data!.payload as V).title ?? qr.data!.name} · Gate</h1><Link to={`/codes/${id}`} className="text-sm text-blue-800">Back</Link></div>
        {sum.data && <p className="text-sm">{sum.data.checkedIn} of {sum.data.sold} checked in</p>}
        <div className="rounded-2xl bg-white p-4 text-center shadow" role="status" aria-live="assertive">
          {result ? <>
            <div className="text-5xl">{result.ok ? "✔" : result.reason === "already" ? "⚠" : "✖"}</div>
            <p className="mt-2 text-xl font-bold">{result.message}</p>
            {result.ticket && <p className="text-slate-600">{ticketRef(result.ticket.number)} · {result.ticket.typeName} · {result.ticket.holderName}</p>}
          </> : <p className="text-slate-600">Scan a ticket or type its code.</p>}
        </div>
        {window.BarcodeDetector ? (
          camera ? <div><video ref={video} className="w-full rounded-2xl bg-black" muted playsInline /><Button variant="secondary" className="mt-2 w-full" onClick={() => setCamera(false)}>Stop camera</Button></div>
            : <Button className="w-full" onClick={() => setCamera(true)}>Scan with camera</Button>
        ) : <p className="rounded-lg bg-white/70 p-2 text-sm">This browser can't scan with the camera. Use the QR Nexus app or Chrome, or type the code under the ticket's QR.</p>}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); last.current = null; void submit(text); setText(""); }}>
          <Input aria-label="Ticket code" placeholder="Ticket code or link" value={text} onChange={(e) => setText(e.target.value)} className="font-mono" />
          <Button type="submit" disabled={!text.trim()}>Check</Button>
        </form>
      </div>
    </div>
  );
}
