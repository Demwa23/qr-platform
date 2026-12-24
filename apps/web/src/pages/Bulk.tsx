import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeStyle, QR_TYPE_LABELS, QR_TYPES, summarizeContent, type BulkParse, type BulkPreview, type QrStyleInput, type QrType } from "@qr/shared";
import { OrgRefFields, useOrg, useOrgRefs } from "../components/OrgRefs";
import { UpgradePrompt } from "../components/Plans";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Field, Loading, Modal, PageHeader, Select, Stat, useToast } from "../components/ui";
import { Studio } from "../components/Studio";
import { errorMessage, fmtDateTime, fmtNum, isPlanLimit, saveBlob } from "../lib/util";

type Step = "upload" | "map" | "preview";

export default function Bulk() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const org = useOrg();
  const refs = useOrgRefs();
  const folders = useQuery({ queryKey: ["folders", s.org?.id], queryFn: () => api.folders(), enabled: !!org.data?.plan.limits.folders });
  const jobs = useQuery({
    queryKey: ["bulk", s.org?.id],
    queryFn: () => api.bulkJobs(),
    refetchInterval: (q) => (q.state.data?.items.some((j) => j.status === "queued" || j.status === "processing") ? 2000 : false),
  });
  const [step, setStep] = useState<Step>("upload");
  const [parsed, setParsed] = useState<BulkParse | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<BulkPreview | null>(null);
  const [skipInvalid, setSkipInvalid] = useState(true);
  const [skipDupes, setSkipDupes] = useState(true);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<"dynamic" | "static">("dynamic");
  const [format, setFormat] = useState<"png" | "svg" | "pdf">("png");
  const [defaultType, setDefaultType] = useState<QrType>("url");
  const [folderId, setFolderId] = useState("");
  const [orgRefs, setOrgRefs] = useState({ campaignId: "", branchId: s.scope?.branchIds?.[0] ?? "", clientId: s.scope?.clientIds?.[0] ?? "", category: "" });
  const [style, setStyle] = useState<QrStyleInput>(normalizeStyle({}));
  const [studio, setStudio] = useState(false);
  const [details, setDetails] = useState<string | null>(null);
  const reset = () => { setStep("upload"); setParsed(null); setPreview(null); setMapping({}); };

  const upload = async (file: File | null | undefined) => {
    if (!file) return;
    setBusy(true);
    try { const r = await api.bulkParse(file, file.name); setParsed(r); setMapping(r.suggestedMapping); setStep("map"); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  const runPreview = async () => {
    setBusy(true);
    try { setPreview(await api.bulkPreview(parsed!.uploadId, mapping, defaultType)); setStep("preview"); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  const allowedFormats = (org.data?.plan.limits.exportFormats ?? ["png"]) as string[];
  const skipRows = preview ? [...(skipInvalid ? preview.invalid.map((x) => x.row) : []), ...(skipDupes ? preview.duplicates.map((x) => x.row) : [])] : [];
  const toCreate = preview ? preview.total - new Set(skipRows).size : 0;
  const start = useMutation({
    mutationFn: () => api.bulkFromUpload(parsed!.uploadId, mapping, {
      kind, format, defaultType, style, folderId: folderId || null,
      campaignId: orgRefs.campaignId || null, branchId: orgRefs.branchId || null, clientId: orgRefs.clientId || null, category: orgRefs.category.trim() || null,
    }, [...new Set(skipRows)]),
    onSuccess: () => { toast("Bulk job started. You can leave this page; it keeps running."); reset(); qc.invalidateQueries({ queryKey: ["bulk"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const maxRows = org.data?.plan.limits.bulkMaxRows ?? 0;
  if (org.isLoading) return <Loading />;
  if (!s.can("bulk:run")) return <p className="text-slate-600">Your role can't run bulk jobs.</p>;
  const excel = !!org.data?.plan.limits.excelImport;
  const stepBadge = (n: number, label: string, on: boolean) => <span className={`flex items-center gap-2 ${on ? "font-semibold text-blue-700" : "text-slate-400"}`}><span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${on ? "bg-blue-600 text-white" : "bg-slate-200"}`}>{n}</span>{label}</span>;

  return (
    <>
      <PageHeader title="Bulk generation" subtitle="Create hundreds of codes from a spreadsheet, then download them as a ZIP with a printable sheet." />
      {maxRows === 0 ? (
        <UpgradePrompt title="Bulk generation is part of the Business plan">Upload an Excel or CSV file and create up to {fmtNum(2000)} codes at once, with column mapping, validation and duplicate checks.</UpgradePrompt>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-6 text-sm">{stepBadge(1, "Upload", step === "upload")}{stepBadge(2, "Match columns", step === "map")}{stepBadge(3, "Check & generate", step === "preview")}</div>
          {step === "upload" && (
            <Card title="Upload a spreadsheet" actions={<Button variant="ghost" onClick={async () => { try { saveBlob(await api.bulkTemplate(), "bulk-template.csv"); } catch (e) { toast(errorMessage(e), "error"); } }}>Download template</Button>}>
              <label className="flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-slate-300 px-6 py-10 text-center hover:border-blue-400"
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files[0]); }}>
                <input type="file" accept={excel ? ".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : ".csv,text/csv"} className="sr-only" onChange={(e) => upload(e.target.files?.[0])} aria-label="Spreadsheet file" />
                <span className="text-3xl" aria-hidden>⇪</span>
                <span className="mt-2 font-medium">{busy ? "Reading file…" : `Drop a ${excel ? "CSV or Excel (.xlsx)" : "CSV"} file here, or click to choose`}</span>
                <span className="mt-1 text-xs text-slate-500">Up to {fmtNum(maxRows)} rows on your plan.{!excel && " Excel import comes with the Business plan."}</span>
              </label>
              <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                Any column names work: you'll match them to fields next. Typical columns: <code>name</code>, <code>type</code>, <code>url</code>, <code>tags</code> (separated by <code>;</code>), and the fields for each type, such as <code>ssid, password</code> for Wi-Fi or <code>firstName, phone, email</code> for contacts.
              </div>
            </Card>
          )}
          {step === "map" && parsed && (
            <Card title={`Match columns · ${fmtNum(parsed.rowCount)} rows found`} actions={<Button variant="ghost" onClick={reset}>Start over</Button>}>
              {parsed.rowCount > maxRows && <p className="mb-3 rounded bg-amber-50 p-2 text-sm text-amber-900">This file has {fmtNum(parsed.rowCount)} rows; your plan allows {fmtNum(maxRows)} per job. Split the file or upgrade.</p>}
              <div className="mb-4 grid gap-4 sm:grid-cols-2">
                <Field label="Default content type" hint="Used for rows without a type column"><Select value={defaultType} onChange={(e) => setDefaultType(e.target.value as QrType)}>{QR_TYPES.filter((t) => t !== "product" && t !== "document" && t !== "pay" && t !== "business").map((t) => <option key={t} value={t}>{QR_TYPE_LABELS[t]}</option>)}</Select></Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {parsed.fields.map((f) => (
                  <Field key={f} label={f}>
                    <Select aria-label={`Column for ${f}`} value={mapping[f] ?? ""} onChange={(e) => setMapping((m) => { const n = { ...m }; if (e.target.value) n[f] = e.target.value; else delete n[f]; return n; })}>
                      <option value="">Not used</option>{parsed.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                    </Select>
                  </Field>
                ))}
              </div>
              <h3 className="mb-2 mt-6 text-sm font-semibold">First rows of your file</h3>
              <div className="max-h-64 overflow-auto rounded border">
                <table className="w-full text-xs"><thead className="sticky top-0 bg-slate-50"><tr>{parsed.headers.map((h) => <th key={h} className="p-2 text-left">{h}</th>)}</tr></thead>
                  <tbody>{parsed.sample.map((r, i) => <tr key={i} className="border-t">{parsed.headers.map((h) => <td key={h} className="max-w-[12rem] truncate p-2">{r[h]}</td>)}</tr>)}</tbody></table>
              </div>
              <div className="mt-4 flex justify-end"><Button loading={busy} disabled={!Object.keys(mapping).length} onClick={runPreview}>Check rows</Button></div>
            </Card>
          )}
          {step === "preview" && preview && (
            <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
              <Card title="Check your data" actions={<Button variant="ghost" onClick={() => setStep("map")}>← Back to columns</Button>}>
                <div className="grid grid-cols-3 gap-3">
                  <Stat label="Rows" value={fmtNum(preview.total)} />
                  <Stat label="Valid" value={fmtNum(preview.valid)} />
                  <Stat label="Will be created" value={fmtNum(toCreate)} />
                </div>
                {preview.invalidCount > 0 && (
                  <div className="mt-4">
                    <label className="flex items-center gap-2 text-sm font-medium text-red-700"><input type="checkbox" checked={skipInvalid} onChange={(e) => setSkipInvalid(e.target.checked)} /> Skip {fmtNum(preview.invalidCount)} invalid row(s)</label>
                    <ul className="mt-2 max-h-40 space-y-1 overflow-auto text-xs">{preview.invalid.map((x) => <li key={x.row} className="rounded bg-red-50 p-1.5"><b>Row {x.row}:</b> {x.error}</li>)}</ul>
                  </div>
                )}
                {preview.duplicateCount > 0 && (
                  <div className="mt-4">
                    <label className="flex items-center gap-2 text-sm font-medium text-amber-700"><input type="checkbox" checked={skipDupes} onChange={(e) => setSkipDupes(e.target.checked)} /> Skip {fmtNum(preview.duplicateCount)} duplicate row(s)</label>
                    <p className="mt-1 text-xs text-slate-500">{preview.duplicates.slice(0, 20).map((d) => `row ${d.row} = row ${d.duplicateOf}`).join(", ")}{preview.duplicateCount > 20 ? "…" : ""}</p>
                  </div>
                )}
                {preview.existingDestinations.length > 0 && <p className="mt-4 rounded bg-blue-50 p-2 text-xs text-blue-900">{fmtNum(preview.existingDestinations.length)} destination(s) already have a code in this workspace, for example {preview.existingDestinations.slice(0, 3).join(", ")}. They'll get a second code unless you remove them from the file.</p>}
                <h3 className="mb-2 mt-6 text-sm font-semibold">Preview</h3>
                <ul className="divide-y text-sm">{preview.preview.map((r) => <li key={r.row} className="flex gap-3 py-1.5"><span className="w-10 text-slate-400">#{r.row}</span><span className="w-40 truncate font-medium">{r.name}</span><Badge>{QR_TYPE_LABELS[r.type]}</Badge><span className="min-w-0 flex-1 truncate text-slate-500">{summarizeContent(r.type, r.payload as any)}</span></li>)}</ul>
              </Card>
              <Card title="Options">
                <div className="space-y-4">
                  <Field label="Code type"><Select value={kind} onChange={(e) => setKind(e.target.value as "dynamic" | "static")}><option value="dynamic">Dynamic (editable, tracked)</option><option value="static">Static</option></Select></Field>
                  <Field label="Image format"><Select value={format} onChange={(e) => setFormat(e.target.value as "png" | "svg" | "pdf")}>{(["png", "svg", "pdf"] as const).filter((f) => allowedFormats.includes(f)).map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}</Select></Field>
                  {!!folders.data?.items.length && <Field label="Folder"><Select value={folderId} onChange={(e) => setFolderId(e.target.value)}><option value="">No folder</option>{folders.data.items.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>}
                  <OrgRefFields refs={refs} value={orgRefs} onChange={setOrgRefs} />
                  <Button variant="secondary" className="w-full" onClick={() => setStudio(true)}>Customise design…</Button>
                  <Button className="w-full" disabled={toCreate <= 0} loading={start.isPending} onClick={() => start.mutate()}>Generate {fmtNum(toCreate)} code(s)</Button>
                  {start.error && isPlanLimit(start.error) && <Link className="block text-center text-sm text-blue-600" to="/billing">Upgrade your plan →</Link>}
                </div>
              </Card>
            </div>
          )}
        </>
      )}

      <Card title="Jobs" className="mt-6">
        {jobs.isLoading ? <Loading /> : !jobs.data?.items.length ? <p className="text-sm text-slate-500">No bulk jobs yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">Started</th><th>Status</th><th>Progress</th><th>Format</th><th /></tr></thead>
              <tbody>
                {jobs.data.items.map((j) => (
                  <tr key={j.id} className="border-b border-slate-100">
                    <td className="py-2">{fmtDateTime(j.createdAt)}</td>
                    <td><Badge tone={j.status === "completed" ? "green" : j.status === "failed" ? "red" : "amber"}>{j.status}</Badge></td>
                    <td className="tabular-nums">{j.processed}/{j.total}{j.failed > 0 && <><button className="ml-2 text-red-600 underline" onClick={() => setDetails(j.id)}>{j.failed} failed</button> <button className="ml-1 text-xs text-slate-600 underline" onClick={async () => { try { saveBlob(await api.bulkErrorsCsv(j.id), `failed-rows-${j.id.slice(0, 8)}.csv`); } catch (e) { toast(errorMessage(e), "error"); } }}>CSV</button></>}{(j.status === "queued" || j.status === "processing") && j.total > 0 && <div className="mt-1 h-1.5 w-32 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-blue-600" style={{ width: `${(j.processed / j.total) * 100}%` }} /></div>}</td>
                    <td>{j.kind} · {j.format.toUpperCase()}</td>
                    <td className="py-2 text-right">{j.resultFileId && <Button variant="secondary" onClick={async () => { try { saveBlob(await api.downloadFile(j.resultFileId!), `qr-bulk-${j.id.slice(0, 8)}.zip`); } catch (e) { toast(errorMessage(e), "error"); } }}>Download ZIP</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={studio} onClose={() => setStudio(false)} title="Design for every code in this job" wide footer={<Button onClick={() => setStudio(false)}>Use this design</Button>}>
        <Studio content="https://example.com/bulk-preview" value={style} onChange={setStyle} />
      </Modal>
      <JobErrors id={details} onClose={() => setDetails(null)} />
    </>
  );
}

function JobErrors({ id, onClose }: { id: string | null; onClose: () => void }) {
  const j = useQuery({ queryKey: ["bulkjob", id], queryFn: () => api.bulkJob(id!), enabled: !!id });
  return (
    <Modal open={!!id} onClose={onClose} title="Rows that failed" wide>
      {j.isLoading ? <Loading /> : (
        <ul className="max-h-96 space-y-2 overflow-auto text-sm">
          {j.data?.errors.map((e) => <li key={e.row} className="rounded bg-red-50 p-2"><b>Row {e.row}:</b> {e.error}</li>)}
        </ul>
      )}
    </Modal>
  );
}
