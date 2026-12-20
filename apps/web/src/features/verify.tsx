import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  formatSerial, LABELS_PER_PDF, MAX_BATCH_SIZE, normalizeSerial, REPORT_STATUSES, VERIFY_RESULT_LABELS,
  type QrCode, type ReportStatus, type VerifyBatch, type VerifyResult,
} from "@qr/shared";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Pagination, QrPreview, Select, Stat, Textarea, useToast } from "../components/ui";
import { api, useSession } from "../lib/session";
import { errorMessage, fmtDateTime, saveBlob, slug } from "../lib/util";
import { Check, ExportButton } from "./common";

type V = Record<string, any>;

export function VerifyForm({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Product name" error={err("title")}><Input value={value.title ?? ""} maxLength={100} placeholder="e.g. Hybrid maize seed H614" onChange={(e) => set("title", e.target.value)} /></Field>
        <Field label="Brand (optional)" error={err("brand")}><Input value={value.brand ?? ""} maxLength={80} placeholder="e.g. Shamba Bora" onChange={(e) => set("brand", e.target.value)} /></Field>
      </div>
      <Field label="Description (optional)" error={err("description")}><Textarea rows={2} maxLength={400} value={value.description ?? ""} placeholder="What buyers should see on a genuine result" onChange={(e) => set("description", e.target.value)} /></Field>
      <Field label="Warn when a label is checked on more than" hint="Labels without a scratch PIN: a genuine label is usually checked on one or two phones (the shop and the buyer). Many more suggests it was copied.">
        <Select value={value.warnAfterDevices ?? 3} onChange={(e) => set("warnAfterDevices", Number(e.target.value))}>{[1, 2, 3, 5, 10, 20].map((n) => <option key={n} value={n}>{n} phone{n === 1 ? "" : "s"}</option>)}</Select>
      </Field>
      <Check checked={value.allowReports !== false} onChange={(v) => set("allowReports", v)} title="Let buyers report suspected fakes">Reports alert owners and admins and appear on this code's page.</Check>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Support phone (optional)" error={err("supportPhone")}><Input value={value.supportPhone ?? ""} maxLength={30} onChange={(e) => set("supportPhone", e.target.value)} /></Field>
        <Field label="Where to buy genuine (optional)" error={err("buyUrl")}><Input type="url" value={value.buyUrl ?? ""} placeholder="https://…" onChange={(e) => set("buyUrl", e.target.value)} /></Field>
      </div>
      <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">After saving, create label batches on the code page. Every label gets its own serial and QR code (optionally with a scratch-off PIN), which you print and stick on each item.</p>
    </div>
  );
}

const RESULT_TONE: Record<VerifyResult, "green" | "amber" | "red"> = { genuine: "green", warning: "amber", pin_wrong: "amber", void: "red", unknown: "red" };

function NewBatch({ qr, onDone }: { qr: QrCode; onDone: () => void }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ label: "", quantity: 100, withPin: false, lot: "", expiresOn: "" });
  const m = useMutation({
    mutationFn: () => api.createVerifyBatch(qr.id, f),
    onSuccess: (b) => { qc.invalidateQueries({ queryKey: ["verify", s.org?.id, qr.id] }); toast(`${b.quantity.toLocaleString()} labels created`); onDone(); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  return (
    <form className="space-y-3 rounded-lg bg-slate-50 p-3" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
        <Field label="Batch name"><Input required maxLength={80} value={f.label} placeholder="e.g. January production" onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
        <Field label="Labels"><Input type="number" min={1} max={MAX_BATCH_SIZE} required value={f.quantity} onChange={(e) => setF({ ...f, quantity: Number(e.target.value) })} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Lot / batch number (optional)"><Input maxLength={60} value={f.lot} onChange={(e) => setF({ ...f, lot: e.target.value })} /></Field>
        <Field label="Best before (optional)"><Input type="date" value={f.expiresOn} onChange={(e) => setF({ ...f, expiresOn: e.target.value })} /></Field>
      </div>
      <Check checked={f.withPin} onChange={(v) => setF({ ...f, withPin: v })} title="Add a scratch-off PIN to each label">Strongest protection: the buyer scratches the panel after buying, and a PIN works for one phone only. You print the PINs and cover them with scratch-off stickers.</Check>
      <div className="flex gap-2"><Button type="submit" loading={m.isPending}>Create labels</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

function BatchRow({ qr, b }: { qr: QrCode; b: VerifyBatch }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const parts = Math.max(1, Math.ceil(b.quantity / LABELS_PER_PDF));
  const admin = s.can("qr:delete");
  const dl = async (key: string, fn: () => Promise<Blob>, file: string) => {
    setBusy(key);
    try { saveBlob(await fn(), file); } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  };
  const voidM = useMutation({
    mutationFn: () => api.setVerifyBatchVoided(qr.id, b.id, !b.voided),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["verify", s.org?.id, qr.id] }),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const base = `${slug(qr.name)}-${slug(b.label)}`;
  return (
    <li className="border-t border-slate-100 py-3 text-sm" data-testid="batch-row">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2"><b>{b.label}</b>{b.withPin && <Badge tone="blue">Scratch PIN</Badge>}{b.voided && <Badge tone="red">Cancelled</Badge>}</div>
          <p className="text-xs text-slate-500">{b.quantity.toLocaleString()} labels · {b.checked.toLocaleString()} checked{b.flagged ? ` · ${b.flagged} suspicious` : ""}{b.lot ? ` · lot ${b.lot}` : ""}{b.expiresOn ? ` · best before ${b.expiresOn}` : ""} · {fmtDateTime(b.createdAt)}</p>
        </div>
        {s.can("qr:write") && <Button variant="ghost" loading={voidM.isPending} onClick={() => { if (b.voided || confirm(`Cancel all ${b.quantity} labels in "${b.label}"? Buyers will be told not to use them.`)) voidM.mutate(); }}>{b.voided ? "Restore" : "Cancel batch"}</Button>}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {Array.from({ length: parts }, (_, i) => (
          <Button key={i} variant="secondary" loading={busy === `pdf${i}`} onClick={() => dl(`pdf${i}`, () => api.verifyLabelsPdf(qr.id, b.id, { part: i + 1 }), `${base}-labels${parts > 1 ? `-${i + 1}` : ""}.pdf`)}>
            Labels PDF{parts > 1 ? ` ${i + 1}/${parts}` : ""}
          </Button>
        ))}
        <Button variant="secondary" loading={busy === "csv"} onClick={() => dl("csv", () => api.verifySerialsCsv(qr.id, b.id), `${base}-serials.csv`)}>Serials CSV</Button>
        {b.withPin && admin && <>
          <Button variant="secondary" loading={busy === "pins"} onClick={() => dl("pins", () => api.verifySerialsCsv(qr.id, b.id, true), `${base}-serials-with-pins.csv`)}>CSV with PINs</Button>
          {Array.from({ length: parts }, (_, i) => (
            <Button key={`p${i}`} variant="secondary" loading={busy === `pp${i}`} onClick={() => dl(`pp${i}`, () => api.verifyLabelsPdf(qr.id, b.id, { part: i + 1, pins: true }), `${base}-labels-with-pins${parts > 1 ? `-${i + 1}` : ""}.pdf`)}>
              Labels with PINs{parts > 1 ? ` ${i + 1}/${parts}` : ""}
            </Button>
          ))}
        </>}
      </div>
    </li>
  );
}

function SerialLookup({ qr }: { qr: QrCode }) {
  const s = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [serial, setSerial] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["verify", s.org?.id, qr.id, "serial", serial], queryFn: () => api.verifySerial(qr.id, serial!), enabled: !!serial, retry: false });
  const voidM = useMutation({
    mutationFn: (v: boolean) => api.setVerifySerialVoided(qr.id, serial!, v),
    onSuccess: (r) => { qc.setQueryData(["verify", s.org?.id, qr.id, "serial", serial], r); qc.invalidateQueries({ queryKey: ["verify", s.org?.id, qr.id, "summary"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const valid = normalizeSerial(text);
  return (
    <Card title="Look up a serial">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (valid) setSerial(valid); }}>
        <Input aria-label="Serial" placeholder="XXXXX-XXXXX" value={text} onChange={(e) => setText(e.target.value)} className="font-mono" />
        <Button type="submit" disabled={!valid}>Look up</Button>
      </form>
      {serial && (q.isLoading ? <Loading /> : q.error ? <p className="mt-3 text-sm text-red-700">{errorMessage(q.error)}</p> : q.data && (
        <div className="mt-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p><b className="font-mono">{formatSerial(q.data.serial.serial)}</b> · {q.data.serial.batchLabel} {q.data.serial.voided && <Badge tone="red">Cancelled</Badge>}</p>
            {s.can("qr:write") && <Button variant="ghost" loading={voidM.isPending} onClick={() => voidM.mutate(!q.data!.serial.voided)}>{q.data.serial.voided ? "Restore" : "Cancel this label"}</Button>}
          </div>
          <p className="text-xs text-slate-500">{q.data.serial.checks} checks on {q.data.serial.devices} phone{q.data.serial.devices === 1 ? "" : "s"}{q.data.serial.pinUsedAt ? ` · PIN used ${fmtDateTime(q.data.serial.pinUsedAt)}` : ""}</p>
          <ul className="mt-2 space-y-1">{q.data.checks.map((c) => <li key={c.id} className="flex justify-between"><span>{fmtDateTime(c.createdAt)}{c.country ? ` · ${c.country}` : ""}</span><Badge tone={RESULT_TONE[c.result]}>{VERIFY_RESULT_LABELS[c.result]}</Badge></li>)}</ul>
        </div>
      ))}
    </Card>
  );
}

function Reports({ qr }: { qr: QrCode }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: ["verify", s.org?.id, qr.id, "reports", page], queryFn: () => api.verifyReports(qr.id, { page, pageSize: 20 }), refetchInterval: 30_000 });
  const m = useMutation({
    mutationFn: (v: { id: string; status: ReportStatus }) => api.setVerifyReportStatus(qr.id, v.id, v.status),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["verify", s.org?.id, qr.id] }),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  if (list.isLoading) return <Card title="Fake reports"><Loading /></Card>;
  if (list.error) return <Card title="Fake reports"><ErrorBox error={list.error} /></Card>;
  return (
    <Card title="Fake reports">
      {list.data!.items.length === 0 ? <p className="text-sm text-slate-600">No reports from buyers.</p> : <>
        <ul>{list.data!.items.map((r) => (
          <li key={r.id} className="border-t border-slate-100 py-2 text-sm first:border-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span><b>{r.place || "Unknown place"}</b>{r.serial ? <span className="font-mono text-slate-500"> · {r.serial.length === 10 ? formatSerial(r.serial) : r.serial}</span> : null}</span>
              <Select aria-label="Report status" className="w-auto" value={r.status} disabled={!s.can("qr:write")} onChange={(e) => m.mutate({ id: r.id, status: e.target.value as ReportStatus })}>
                {REPORT_STATUSES.map((x) => <option key={x} value={x}>{x === "new" ? "New" : x === "investigating" ? "Investigating" : "Closed"}</option>)}
              </Select>
            </div>
            {r.comment && <p className="mt-1 whitespace-pre-line">{r.comment}</p>}
            <p className="text-xs text-slate-500">{fmtDateTime(r.createdAt)}{r.phone ? ` · ${r.phone}` : ""}</p>
          </li>
        ))}</ul>
        <Pagination page={page} pageSize={20} total={list.data!.total} onPage={setPage} />
      </>}
    </Card>
  );
}

export function VerifyTab({ qr }: { qr: QrCode }) {
  const s = useSession();
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState<VerifyResult | "flagged" | "">("flagged");
  const [page, setPage] = useState(1);
  const sum = useQuery({ queryKey: ["verify", s.org?.id, qr.id, "summary"], queryFn: () => api.verifySummary(qr.id), refetchInterval: 30_000 });
  const batches = useQuery({ queryKey: ["verify", s.org?.id, qr.id, "batches"], queryFn: () => api.verifyBatches(qr.id) });
  const checks = useQuery({ queryKey: ["verify", s.org?.id, qr.id, "checks", filter, page], queryFn: () => api.verifyChecks(qr.id, { result: filter || undefined, page, pageSize: 25 }), refetchInterval: 30_000 });
  const d = sum.data;
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div className="space-y-6">
        <Card><QrPreview content={qr.encodedContent} style={qr.style} size={200} className="mx-auto" /><p className="mt-3 text-center text-sm text-slate-600">This code opens a page where buyers type a serial. Each label has its own code that checks it in one scan.</p></Card>
        <div className="grid grid-cols-2 gap-4">
          <Stat label="Labels" value={d?.serials.toLocaleString() ?? "…"} sub={d ? (d.serialsLimit < 0 ? `${d.batches} batches` : `plan allows ${d.serialsLimit.toLocaleString()}`) : undefined} />
          <Stat label="Checked" value={d?.checked.toLocaleString() ?? "…"} sub={d ? `${d.checksThisMonth} checks this month` : undefined} />
          <Stat label="Suspicious" value={d?.flagged30d ?? "…"} sub="last 30 days" />
          <Stat label="Unknown serials" value={d?.unknown30d ?? "…"} sub="last 30 days" />
        </div>
        <SerialLookup qr={qr} />
        <Reports qr={qr} />
        <ExportButton label="Download checks CSV" file={`${slug(qr.name)}-checks.csv`} fetcher={() => api.verifyChecksCsv(qr.id)} />
      </div>
      <div className="space-y-6">
        <Card title="Label batches" actions={s.can("qr:write") && !adding ? <Button onClick={() => setAdding(true)}>New batch</Button> : undefined}>
          {adding && <NewBatch qr={qr} onDone={() => setAdding(false)} />}
          {batches.isLoading ? <Loading /> : batches.error ? <ErrorBox error={batches.error} /> : batches.data!.items.length === 0
            ? !adding && <p className="py-6 text-center text-slate-600">No labels yet. Create a batch, print the labels and stick one on each item.</p>
            : <ul>{batches.data!.items.map((b) => <BatchRow key={b.id} qr={qr} b={b} />)}</ul>}
        </Card>
        <Card title="Checks" actions={
          <Select aria-label="Result" className="w-auto" value={filter} onChange={(e) => { setFilter(e.target.value as any); setPage(1); }}>
            <option value="flagged">Suspicious only</option><option value="">All checks</option>
            {(Object.keys(VERIFY_RESULT_LABELS) as VerifyResult[]).map((r) => <option key={r} value={r}>{VERIFY_RESULT_LABELS[r]}</option>)}
          </Select>}>
          {checks.isLoading ? <Loading /> : checks.error ? <ErrorBox error={checks.error} /> : checks.data!.items.length === 0
            ? <p className="py-6 text-center text-slate-600">{filter === "flagged" ? "Nothing suspicious so far." : "No checks yet."}</p>
            : <><ul>{checks.data!.items.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2 text-sm first:border-0">
                <span><span className="font-mono">{c.serial.length === 10 ? formatSerial(c.serial) : c.serial}</span><span className="text-slate-500">{c.batchLabel ? ` · ${c.batchLabel}` : ""} · {fmtDateTime(c.createdAt)}{c.country ? ` · ${c.country}` : ""}</span></span>
                <Badge tone={RESULT_TONE[c.result]}>{VERIFY_RESULT_LABELS[c.result]}</Badge>
              </li>
            ))}</ul><Pagination page={page} pageSize={25} total={checks.data!.total} onPage={setPage} /></>}
        </Card>
      </div>
    </div>
  );
}
