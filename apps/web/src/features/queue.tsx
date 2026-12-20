import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QUEUE_STATUS_LABELS, type QrCode, type QueueTicket } from "@qr/shared";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, QrPreview, Select, Stat, useToast } from "../components/ui";
import { api, useSession } from "../lib/session";
import { errorMessage, slug } from "../lib/util";
import { Check, ExportButton } from "./common";

type V = Record<string, any>;
const eatTime = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Nairobi" }) : "–");
const eatToday = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const minsSince = (iso: string) => Math.max(0, Math.round((Date.now() - +new Date(iso)) / 60000));

export function QueueForm({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const [counters, setCounters] = useState(((value.counters as string[]) ?? []).join(", "));
  return (
    <div className="space-y-4">
      <Field label="Place or service" error={err("title")}><Input value={value.title ?? ""} maxLength={100} placeholder="e.g. Customer service, Ngong Road branch" onChange={(e) => set("title", e.target.value)} /></Field>
      <Field label="Note for customers" hint="Optional, shown above the button." error={err("description")}><Input value={value.description ?? ""} maxLength={300} placeholder="e.g. Have your ID ready" onChange={(e) => set("description", e.target.value)} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Number prefix" hint="Up to 2 letters, e.g. A gives A-001." error={err("prefix")}><Input value={value.prefix ?? "A"} maxLength={2} onChange={(e) => set("prefix", e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))} /></Field>
        <Field label="Counters or desks" hint="Separate with commas. Leave empty for one counter." error={err("counters")}>
          <Input value={counters} placeholder="Counter 1, Counter 2" onChange={(e) => { setCounters(e.target.value); set("counters", e.target.value.split(",").map((x) => x.trim()).filter(Boolean)); }} />
        </Field>
        <Field label="Stop new numbers when this many are waiting" hint="0 means no limit." error={err("maxWaiting")}><Input type="number" min={0} max={2000} value={value.maxWaiting ?? 0} onChange={(e) => set("maxWaiting", Number(e.target.value) || 0)} /></Field>
      </div>
      <Check checked={value.askName !== false} onChange={(v) => set("askName", v)} title="Ask for the customer's name">Staff see the name next to the number.</Check>
      <Check checked={!!value.smsEnabled} onChange={(v) => set("smsEnabled", v)} title="Text customers when their turn is near">Customers can leave a phone number so they can wait outside. Uses your plan's SMS allowance.</Check>
      {value.smsEnabled && (
        <Field label="Send the &quot;almost your turn&quot; text when this many people are ahead" hint="0 sends only the &quot;it's your turn&quot; text.">
          <Select value={value.notifyAhead ?? 2} onChange={(e) => set("notifyAhead", Number(e.target.value))}>{[0, 1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}</Select>
        </Field>
      )}
      <Check checked={value.acceptingTickets !== false} onChange={(v) => set("acceptingTickets", v)} title="Giving out numbers" />
    </div>
  );
}

function TicketRow({ t, children }: { t: QueueTicket; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2 text-sm first:border-0" data-testid="queue-row">
      <span><b className="font-mono text-base">{t.label}</b>{t.name && <> · {t.name}</>}{t.phone && <span className="text-slate-500"> · 📱</span>}
        <span className="text-slate-500"> · {t.status === "called" ? `${t.counter ?? "Counter"}, called ${eatTime(t.calledAt)}${t.recalls ? ` (recalled ${t.recalls}×)` : ""}` : `waiting ${minsSince(t.createdAt)} min`}</span></span>
      {children && <span className="flex gap-1">{children}</span>}
    </li>
  );
}

export function QueueTab({ qr }: { qr: QrCode }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const p = qr.payload as V;
  const counters: string[] = p.counters ?? [];
  const key = ["queue", s.org?.id, qr.id];
  const [counter, setCounter] = useState(() => localStorage.getItem(`queue-counter-${qr.id}`) ?? counters[0] ?? "");
  useEffect(() => { if (counter) localStorage.setItem(`queue-counter-${qr.id}`, counter); }, [counter, qr.id]);
  const today = useQuery({ queryKey: [...key, "today"], queryFn: () => api.queueToday(qr.id), refetchInterval: 5000 });
  const sms = useQuery({ queryKey: [...key, "sms"], queryFn: () => api.queueSms(qr.id), refetchInterval: 30_000 });
  const [range, setRange] = useState({ from: `${eatToday().slice(0, 8)}01`, to: eatToday() });
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const onError = (e: unknown) => toast(errorMessage(e), "error");
  const next = useMutation({
    mutationFn: () => api.queueNext(qr.id, counter || null),
    onSuccess: (r) => { toast(r.ticket ? `Calling ${r.ticket.label}${r.ticket.name ? ` (${r.ticket.name})` : ""}` : "Nobody is waiting"); refresh(); },
    onError,
  });
  const act = useMutation({
    mutationFn: (v: { t: QueueTicket; action: Parameters<typeof api.queueAction>[2] }) => api.queueAction(qr.id, v.t.id, v.action, counter || null),
    onSuccess: refresh, onError,
  });
  const [walkName, setWalkName] = useState("");
  const walk = useMutation({
    mutationFn: () => api.queueWalkIn(qr.id, { name: walkName || undefined }),
    onSuccess: (r) => { toast(`Number ${r.ticket.label} added`); setWalkName(""); refresh(); },
    onError,
  });
  const edit = s.can("qr:write");
  const d = today.data;
  const mineCalled = d?.called.filter((t) => (counter ? t.counter === counter : true)) ?? [];
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div className="space-y-6">
        <Card>
          <QrPreview content={qr.encodedContent} style={qr.style} size={200} className="mx-auto" />
          <p className="mt-3 text-center text-sm text-slate-600">Put this at the door. Customers scan it to take a number and watch the line on their phone.</p>
          <Link to={`/codes/${qr.id}/display`} target="_blank" rel="noopener" className="mt-3 block"><Button variant="secondary" className="w-full">Open &quot;Now serving&quot; screen ↗</Button></Link>
        </Card>
        <div className="grid grid-cols-3 gap-3">
          <Stat label="Waiting" value={d?.waiting.length ?? "…"} />
          <Stat label="Served" value={d?.served ?? "…"} />
          <Stat label="Avg wait" value={d ? (d.avgWaitMinutes == null ? "–" : `${d.avgWaitMinutes}m`) : "…"} />
        </div>
        <Card title="Text messages">
          {!d ? <Loading /> : !d.sms.enabled ? <p className="text-sm text-slate-600">Texts are off for this queue. Turn them on in Settings.</p>
            : !d.sms.configured ? <p className="text-sm text-amber-800">SMS isn't switched on for this platform yet, so customers aren't asked for a phone number.</p>
            : d.sms.limit === 0 ? <p className="text-sm text-amber-800">Your plan doesn't include SMS. <Link className="underline" to="/billing">Upgrade</Link> to text customers.</p>
            : <p className="text-sm text-slate-700">{d.sms.sentThisMonth.toLocaleString()} sent this month{d.sms.limit > 0 ? ` of ${d.sms.limit.toLocaleString()}` : ""}.</p>}
          {(sms.data?.items.length ?? 0) > 0 && (
            <ul className="mt-2 max-h-64 overflow-auto text-xs">{sms.data!.items.map((m) => (
              <li key={m.id} className="border-t border-slate-100 py-1.5">
                <span className="flex justify-between gap-2"><span className="font-mono">{m.to}</span><Badge tone={m.status === "sent" ? "green" : m.status === "failed" ? "red" : "amber"}>{m.status}</Badge></span>
                <span className="text-slate-600">{m.message}</span>{m.error && <span className="block text-red-700">{m.error}</span>}
              </li>
            ))}</ul>
          )}
        </Card>
      </div>
      <div className="space-y-6">
        {edit && (
          <Card>
            <div className="flex flex-wrap items-end gap-3">
              {counters.length > 0 && <Field label="I'm at"><Select value={counter} onChange={(e) => setCounter(e.target.value)}>{counters.map((c) => <option key={c} value={c}>{c}</option>)}</Select></Field>}
              <Button className="min-w-40 py-3 text-lg" loading={next.isPending} onClick={() => next.mutate()} disabled={!d || d.waiting.length === 0}>Call next</Button>
              <form className="ml-auto flex gap-2" onSubmit={(e) => { e.preventDefault(); walk.mutate(); }}>
                <Input aria-label="Walk-in name" placeholder="Walk-in name (optional)" maxLength={60} value={walkName} onChange={(e) => setWalkName(e.target.value)} />
                <Button type="submit" variant="secondary" loading={walk.isPending}>Give a number</Button>
              </form>
            </div>
            {mineCalled.length > 0 && <ul className="mt-3">{mineCalled.map((t) => (
              <TicketRow key={t.id} t={t}>
                <Button variant="ghost" onClick={() => act.mutate({ t, action: "recall" })}>Call again</Button>
                <Button variant="ghost" onClick={() => act.mutate({ t, action: "served" })}>Done</Button>
                <Button variant="ghost" onClick={() => act.mutate({ t, action: "no_show" })}>Didn't come</Button>
              </TicketRow>
            ))}</ul>}
          </Card>
        )}
        <Card title={`Waiting${d ? ` (${d.waiting.length})` : ""}`}>
          {today.isLoading ? <Loading /> : today.error ? <ErrorBox error={today.error} /> : d!.waiting.length === 0 ? <p className="py-4 text-center text-slate-600">Nobody is waiting.</p> : (
            <ul>{d!.waiting.map((t) => (
              <TicketRow key={t.id} t={t}>{edit && <>
                <Button variant="ghost" onClick={() => act.mutate({ t, action: "call" })}>Call now</Button>
                <Button variant="ghost" onClick={() => act.mutate({ t, action: "cancel" })}>Remove</Button>
              </>}</TicketRow>
            ))}</ul>
          )}
        </Card>
        {d && d.called.length > mineCalled.length && (
          <Card title="Being served at other counters"><ul>{d.called.filter((t) => !mineCalled.includes(t)).map((t) => <TicketRow key={t.id} t={t} />)}</ul></Card>
        )}
        <History qr={qr} range={range} setRange={setRange} onRequeue={(t) => act.mutate({ t, action: "requeue" })} />
      </div>
    </div>
  );
}

function History({ qr, range, setRange, onRequeue }: { qr: QrCode; range: { from: string; to: string }; setRange: (r: { from: string; to: string }) => void; onRequeue: (t: QueueTicket) => void }) {
  const s = useSession();
  const [page, setPage] = useState(1);
  const h = useQuery({ queryKey: ["queue", s.org?.id, qr.id, "history", range, page], queryFn: () => api.queueHistory(qr.id, { ...range, page, pageSize: 50 }), refetchInterval: 15_000 });
  const today = eatToday();
  return (
    <Card title="History" actions={<div className="flex gap-2"><Input aria-label="From" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /><Input aria-label="To" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>}>
      {h.isLoading ? <Loading /> : h.error ? <ErrorBox error={h.error} /> : h.data!.items.length === 0 ? <p className="py-4 text-center text-slate-600">No numbers in these dates.</p> : <>
        <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Date</th><th>Number</th><th>Name</th><th>Status</th><th>Joined</th><th>Called</th><th /></tr></thead>
          <tbody>{h.data!.items.map((t) => (
            <tr key={t.id} className="border-t border-slate-100">
              <td className="py-1.5">{t.day}</td><td className="font-mono">{t.label}</td><td>{t.name ?? "–"}</td>
              <td><Badge tone={t.status === "served" ? "green" : t.status === "waiting" || t.status === "called" ? "blue" : "amber"}>{QUEUE_STATUS_LABELS[t.status]}</Badge></td>
              <td>{eatTime(t.createdAt)}</td><td>{eatTime(t.calledAt)}{t.counter ? ` · ${t.counter}` : ""}</td>
              <td className="text-right">{s.can("qr:write") && t.day === today && (t.status === "no_show" || t.status === "cancelled") && <Button variant="ghost" onClick={() => onRequeue(t)}>Put back</Button>}</td>
            </tr>
          ))}</tbody></table>
        {h.data!.total > h.data!.pageSize && (
          <div className="mt-2 flex justify-between text-sm"><Button variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button><span>{h.data!.total} numbers</span><Button variant="ghost" disabled={page * h.data!.pageSize >= h.data!.total} onClick={() => setPage(page + 1)}>Older</Button></div>
        )}
      </>}
      <div className="mt-3"><ExportButton label="Download queue history CSV" file={`${slug(qr.name)}-queue-${range.from}-${range.to}.csv`} fetcher={() => api.queueHistoryCsv(qr.id, range)} /></div>
    </Card>
  );
}

/** Full-screen "Now serving" board for a TV in the waiting area. */
export default function QueueDisplay() {
  const { id = "" } = useParams();
  const s = useSession();
  const qr = useQuery({ queryKey: ["qr", s.org?.id, id], queryFn: () => api.getQr(id) });
  const d = useQuery({ queryKey: ["queue", s.org?.id, id, "today"], queryFn: () => api.queueToday(id), refetchInterval: 4000, enabled: !!qr.data });
  if (qr.isLoading) return <Loading />;
  if (qr.error) return <ErrorBox error={qr.error} />;
  const p = qr.data!.payload as V;
  const called = d.data?.called ?? [];
  return (
    <div className="flex min-h-screen flex-col bg-slate-900 p-8 text-white">
      <h1 className="text-center text-3xl font-bold">{p.title ?? qr.data!.name}</h1>
      <div className="mt-8 grid flex-1 gap-8 lg:grid-cols-[2fr_1fr]">
        <div>
          <p className="text-2xl text-slate-300">Now serving</p>
          {called.length === 0 ? <p className="mt-6 text-4xl text-slate-400">Please wait to be called</p> : (
            <ul className="mt-4 space-y-4">{called.slice(0, 6).map((t, i) => (
              <li key={t.id} className={`flex items-center justify-between rounded-2xl px-6 py-4 ${i === 0 ? "bg-emerald-600 text-6xl" : "bg-slate-800 text-4xl"} font-bold`}>
                <span className="font-mono">{t.label}</span><span>{t.counter ?? ""}</span>
              </li>
            ))}</ul>
          )}
        </div>
        <div className="flex flex-col items-center justify-center gap-4 rounded-2xl bg-white p-6 text-center text-slate-900">
          <QrPreview content={qr.data!.encodedContent} style={qr.data!.style} size={260} />
          <p className="text-xl font-semibold">Scan to take a number</p>
          <p className="text-slate-600">{d.data ? `${d.data.waiting.length} waiting` : ""}</p>
        </div>
      </div>
      <Link to={`/codes/${id}`} className="mt-4 text-center text-sm text-slate-400">Back to dashboard</Link>
    </div>
  );
}
