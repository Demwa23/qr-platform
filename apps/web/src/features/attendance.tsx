import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fmtMinutes, type AttendanceStaff, type QrCode } from "@qr/shared";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, QrPreview, Select, Stat, useToast } from "../components/ui";
import { api, useSession } from "../lib/session";
import { errorMessage, slug } from "../lib/util";
import { Check, ExportButton } from "./common";

type V = Record<string, any>;
/** Times are shown in East Africa Time, like the staff pages. */
const eatTime = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Nairobi" }) : "–");
const eatToday = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);

export function AttendanceForm({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  return (
    <div className="space-y-4">
      <Field label="Workplace or branch" error={err("title")}><Input value={value.title ?? ""} maxLength={100} placeholder="e.g. Westlands branch" onChange={(e) => set("title", e.target.value)} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Work starts at (EAT)" error={err("workdayStart")}><Input type="time" value={value.workdayStart ?? "08:00"} onChange={(e) => set("workdayStart", e.target.value)} /></Field>
        <Field label="Late after" hint="Minutes after the start time.">
          <Select value={value.graceMinutes ?? 15} onChange={(e) => set("graceMinutes", Number(e.target.value))}>{[0, 5, 10, 15, 30, 60].map((n) => <option key={n} value={n}>{n} minutes</option>)}</Select>
        </Field>
      </div>
      <Check checked={!!value.requireKiosk} onChange={(v) => set("requireKiosk", v)} title="Only clock in at the entrance screen">Show a code that changes every 30 seconds on a screen or tablet at the entrance. A photo of a printed code won't work from home.</Check>
      <Check checked={!!value.pinEveryTime} onChange={(v) => set("pinEveryTime", v)} title="Ask for the PIN on every clock-in">Stops someone clocking in on a colleague's phone.</Check>
      <Check checked={value.acceptingClockIns !== false} onChange={(v) => set("acceptingClockIns", v)} title="Clocking in is open" />
      <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">After saving, add your staff on the code page. Each person gets a staff number and PIN to link their own phone once.</p>
    </div>
  );
}

function PinNotice({ who, pin, onClose }: { who: string; pin: string; onClose: () => void }) {
  return (
    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm" role="status">
      <p><b>{who}</b>'s PIN is <b className="font-mono text-lg">{pin}</b>. Give it to them now; it won't be shown again.</p>
      <Button variant="ghost" onClick={onClose}>Done</Button>
    </div>
  );
}

function StaffCard({ qr }: { qr: QrCode }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ name: "", staffNo: "", role: "", pin: "" });
  const [shown, setShown] = useState<{ who: string; pin: string } | null>(null);
  const [all, setAll] = useState(false);
  const list = useQuery({ queryKey: ["attendance", s.org?.id, qr.id, "staff"], queryFn: () => api.attendanceStaff(qr.id) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["attendance", s.org?.id, qr.id] });
  const add = useMutation({
    mutationFn: () => api.addAttendanceStaff(qr.id, { name: f.name, staffNo: f.staffNo, role: f.role, ...(f.pin ? { pin: f.pin } : {}) }),
    onSuccess: (r) => { setShown({ who: r.staff.name, pin: r.pin }); setF({ name: "", staffNo: "", role: "", pin: "" }); refresh(); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const upd = useMutation({
    mutationFn: (v: { staff: AttendanceStaff; b: Parameters<typeof api.updateAttendanceStaff>[2] }) => api.updateAttendanceStaff(qr.id, v.staff.id, v.b),
    onSuccess: (r) => { if (r.pin) setShown({ who: r.staff.name, pin: r.pin }); else toast("Saved"); refresh(); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const edit = s.can("qr:write");
  const items = (list.data?.items ?? []).filter((x) => all || x.active);
  return (
    <Card title="Staff" actions={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Show former staff</label>}>
      {shown && <PinNotice who={shown.who} pin={shown.pin} onClose={() => setShown(null)} />}
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : (
        <ul>{items.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2 text-sm first:border-0" data-testid="staff-row">
            <span><b>{m.name}</b> <span className="text-slate-500">· {m.staffNo}{m.role ? ` · ${m.role}` : ""}</span> {m.active ? (m.phoneLinked ? <Badge tone="green">Phone linked</Badge> : <Badge tone="amber">Phone not linked</Badge>) : <Badge>Former</Badge>}</span>
            {edit && <span className="flex gap-1">
              {m.active && m.phoneLinked && <Button variant="ghost" onClick={() => upd.mutate({ staff: m, b: { unlinkPhone: true } })}>Reset phone</Button>}
              {m.active && <Button variant="ghost" onClick={() => upd.mutate({ staff: m, b: { newPin: true } })}>New PIN</Button>}
              <Button variant="ghost" onClick={() => upd.mutate({ staff: m, b: { active: !m.active } })}>{m.active ? "Remove" : "Restore"}</Button>
            </span>}
          </li>
        ))}{items.length === 0 && <li className="py-4 text-center text-slate-600">No staff yet.</li>}</ul>
      )}
      {edit && (
        <form className="mt-3 grid gap-2 border-t border-slate-100 pt-3 sm:grid-cols-[1fr_110px_1fr_90px_auto]" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <Input aria-label="Name" placeholder="Name" required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input aria-label="Staff number" placeholder="Staff no." required maxLength={20} value={f.staffNo} onChange={(e) => setF({ ...f, staffNo: e.target.value })} />
          <Input aria-label="Role" placeholder="Role (optional)" maxLength={60} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} />
          <Input aria-label="PIN" placeholder="PIN (auto)" inputMode="numeric" maxLength={6} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, "") })} />
          <Button type="submit" loading={add.isPending}>Add</Button>
        </form>
      )}
    </Card>
  );
}

function Correction({ qr, staff }: { qr: QrCode; staff: AttendanceStaff[] }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ staffId: "", kind: "out" as "in" | "out", time: "17:00", date: eatToday(), note: "" });
  const m = useMutation({
    mutationFn: () => api.addAttendanceEvent(qr.id, { staffId: f.staffId, kind: f.kind, at: `${f.date}T${f.time}:00+03:00`, note: f.note }),
    onSuccess: () => { toast("Entry added"); setF({ ...f, note: "" }); qc.invalidateQueries({ queryKey: ["attendance", s.org?.id, qr.id] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  if (!s.can("qr:write")) return null;
  return (
    <Card title="Add a missed clock-in or clock-out">
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <Select aria-label="Staff member" required value={f.staffId} onChange={(e) => setF({ ...f, staffId: e.target.value })}><option value="">Who?</option>{staff.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
        <Select aria-label="In or out" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as "in" | "out" })}><option value="in">Clock in</option><option value="out">Clock out</option></Select>
        <Input aria-label="Date" type="date" value={f.date} max={eatToday()} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <Input aria-label="Time (EAT)" type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />
        <Input aria-label="Reason" className="sm:col-span-2" placeholder="Reason, e.g. forgot to clock out" required minLength={3} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        <Button type="submit" loading={m.isPending} disabled={!f.staffId}>Add entry</Button>
      </form>
    </Card>
  );
}

export function AttendanceTab({ qr }: { qr: QrCode }) {
  const s = useSession();
  const today = useQuery({ queryKey: ["attendance", s.org?.id, qr.id, "today"], queryFn: () => api.attendanceToday(qr.id), refetchInterval: 30_000 });
  const staff = useQuery({ queryKey: ["attendance", s.org?.id, qr.id, "staff"], queryFn: () => api.attendanceStaff(qr.id) });
  const [range, setRange] = useState({ from: `${eatToday().slice(0, 8)}01`, to: eatToday() });
  const ts = useQuery({ queryKey: ["attendance", s.org?.id, qr.id, "timesheet", range], queryFn: () => api.attendanceTimesheet(qr.id, range) });
  const d = today.data;
  const kiosk = !!(qr.payload as V)?.requireKiosk;
  const totals = new Map<string, { name: string; minutes: number; days: number; late: number }>();
  for (const r of ts.data?.items ?? []) {
    const t = totals.get(r.staffId) ?? { name: r.name, minutes: 0, days: 0, late: 0 };
    t.minutes += r.minutes; t.days += 1; t.late += r.late ? 1 : 0;
    totals.set(r.staffId, t);
  }
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div className="space-y-6">
        <Card>
          {kiosk ? <p className="text-sm text-slate-700">Entrance-screen mode is on: staff must scan the code on the screen, which changes every 30 seconds.</p>
            : <><QrPreview content={qr.encodedContent} style={qr.style} size={200} className="mx-auto" /><p className="mt-3 text-center text-sm text-slate-600">Print this at the entrance. Staff scan it to clock in and out.</p></>}
          <Link to={`/codes/${qr.id}/kiosk`} target="_blank" rel="noopener" className="mt-3 block"><Button variant={kiosk ? "primary" : "secondary"} className="w-full">Open entrance screen ↗</Button></Link>
        </Card>
        <div className="grid grid-cols-3 gap-3">
          <Stat label="In today" value={d?.present ?? "…"} />
          <Stat label="Late" value={d?.late ?? "…"} />
          <Stat label="Not in" value={d?.absent ?? "…"} />
        </div>
        <Correction qr={qr} staff={staff.data?.items ?? []} />
      </div>
      <div className="space-y-6">
        <Card title="Today">
          {today.isLoading ? <Loading /> : today.error ? <ErrorBox error={today.error} /> : d!.staff.length === 0 ? <p className="py-4 text-center text-slate-600">Add staff below to start.</p> : (
            <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Name</th><th>Status</th><th>In</th><th>Out</th><th className="text-right">Worked</th></tr></thead>
              <tbody>{d!.staff.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="py-2">{r.name}</td>
                  <td>{r.status === "in" ? <Badge tone="green">In</Badge> : r.status === "out" ? <Badge>Left</Badge> : <Badge tone="amber">Not in</Badge>}{r.late && <> <Badge tone="red">Late</Badge></>}</td>
                  <td>{eatTime(r.firstIn)}</td><td>{eatTime(r.lastOut)}</td><td className="text-right">{fmtMinutes(r.minutes)}</td>
                </tr>
              ))}</tbody></table>
          )}
        </Card>
        <StaffCard qr={qr} />
        <Card title="Timesheet" actions={<div className="flex gap-2"><Input aria-label="From" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /><Input aria-label="To" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>}>
          {ts.isLoading ? <Loading /> : ts.error ? <ErrorBox error={ts.error} /> : ts.data!.items.length === 0 ? <p className="py-4 text-center text-slate-600">No attendance in these dates.</p> : <>
            <div className="mb-3 grid gap-2 sm:grid-cols-2">{[...totals.values()].map((t) => <div key={t.name} className="rounded-lg bg-slate-50 p-2 text-sm"><b>{t.name}</b>: {fmtMinutes(t.minutes)} over {t.days} day{t.days === 1 ? "" : "s"}{t.late ? `, late ${t.late}×` : ""}</div>)}</div>
            <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Date</th><th>Name</th><th>In</th><th>Out</th><th className="text-right">Hours</th></tr></thead>
              <tbody>{ts.data!.items.map((r) => (
                <tr key={`${r.staffId}${r.date}`} className="border-t border-slate-100">
                  <td className="py-1.5">{r.date}</td><td>{r.name}{r.late && <span className="text-red-600"> · late</span>}</td><td>{eatTime(r.firstIn)}</td>
                  <td>{r.missingOut ? <span className="text-amber-700">missing</span> : eatTime(r.lastOut)}</td><td className="text-right">{fmtMinutes(r.minutes)}</td>
                </tr>
              ))}</tbody></table>
          </>}
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <ExportButton label="Download timesheet CSV" file={`${slug(qr.name)}-timesheet-${range.from}-${range.to}.csv`} fetcher={() => api.attendanceTimesheetCsv(qr.id, range)} />
            <ExportButton label="Download every clock event" file={`${slug(qr.name)}-clock-events-${range.from}-${range.to}.csv`} fetcher={() => api.attendanceTimesheetCsv(qr.id, { ...range, detail: true })} />
          </div>
        </Card>
      </div>
    </div>
  );
}

/** Full-screen entrance display: the clock-in code, refreshed before each link expires. */
export default function KioskScreen() {
  const { id = "" } = useParams();
  const s = useSession();
  const qr = useQuery({ queryKey: ["qr", s.org?.id, id], queryFn: () => api.getQr(id) });
  const [tick, setTick] = useState(0);
  const k = useQuery({ queryKey: ["attendance", s.org?.id, id, "kiosk", tick], queryFn: () => api.attendanceKiosk(id), enabled: !!qr.data });
  useEffect(() => {
    if (!k.data) return;
    const t = setTimeout(() => setTick((n) => n + 1), Math.max(2, k.data.refreshSeconds) * 1000);
    return () => clearTimeout(t);
  }, [k.data]);
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  if (qr.isLoading) return <Loading />;
  if (qr.error) return <ErrorBox error={qr.error} />;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-white p-6 text-center">
      <h1 className="text-3xl font-bold text-slate-800">{(qr.data!.payload as V).title ?? qr.data!.name}</h1>
      <p className="text-xl text-slate-600">Scan to clock in or out</p>
      {k.data ? <QrPreview content={k.data.url} style={{ ...qr.data!.style, logo: null } as any} size={360} /> : k.error ? <ErrorBox error={k.error} /> : <Loading />}
      <p className="font-mono text-5xl font-bold text-slate-800">{now.toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Africa/Nairobi" })}</p>
      <Link to={`/codes/${id}`} className="text-sm text-blue-700">Back to dashboard</Link>
    </div>
  );
}
