import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeStyle, QR_TYPE_LABELS, QR_TYPES, type QrStyleInput, type QrType } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Empty, Field, Loading, Modal, PageHeader, Select, useToast } from "../components/ui";
import { Studio } from "../components/Studio";
import { errorMessage, fmtDateTime, isPlanLimit, saveBlob } from "../lib/util";

export default function Bulk() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const sub = useQuery({ queryKey: ["subscription", s.org?.id], queryFn: () => api.subscription() });
  const folders = useQuery({ queryKey: ["folders", s.org?.id], queryFn: () => api.folders() });
  const jobs = useQuery({
    queryKey: ["bulk", s.org?.id],
    queryFn: () => api.bulkJobs(),
    refetchInterval: (q) => (q.state.data?.items.some((j) => j.status === "queued" || j.status === "processing") ? 2000 : false),
  });
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<"dynamic" | "static">("dynamic");
  const [format, setFormat] = useState<"png" | "svg" | "pdf">("png");
  const [defaultType, setDefaultType] = useState<QrType>("url");
  const [folderId, setFolderId] = useState("");
  const [style, setStyle] = useState<QrStyleInput>(normalizeStyle({}));
  const [studio, setStudio] = useState(false);
  const [details, setDetails] = useState<string | null>(null);

  const start = useMutation({
    mutationFn: () => api.bulkUpload(file!, file!.name, { kind, format, defaultType, style, folderId: folderId || null }),
    onSuccess: () => { toast("Bulk job started"); setFile(null); qc.invalidateQueries({ queryKey: ["bulk"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const maxRows = sub.data?.plan.limits.bulkMaxRows ?? 0;
  if (sub.isLoading) return <Loading />;
  if (!s.can("bulk:run")) return <p className="text-slate-600">Your role can't run bulk jobs.</p>;

  return (
    <>
      <PageHeader title="Bulk generation" subtitle="Create hundreds of codes from a spreadsheet and download them as a ZIP with a printable sheet." />
      {maxRows === 0 ? (
        <Empty title="Bulk generation is a Pro feature" action={<Link to="/billing"><Button>See plans</Button></Link>}>Upgrade to generate up to 5,000 codes at once from a CSV file.</Empty>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <Card title="1. Upload a CSV" actions={<Button variant="ghost" onClick={async () => saveBlob(await api.bulkTemplate(), "bulk-template.csv")}>Download template</Button>}>
            <label className="flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-slate-300 px-6 py-10 text-center hover:border-blue-400"
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setFile(f); }}>
              <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-label="CSV file" />
              <span className="text-3xl" aria-hidden>⇪</span>
              <span className="mt-2 font-medium">{file ? file.name : "Drop a CSV here or click to choose"}</span>
              <span className="mt-1 text-xs text-slate-500">Up to {maxRows.toLocaleString()} rows on your plan · columns: name, type, url (or the fields for each type), tags</span>
            </label>
            <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <b>Columns.</b> <code>name</code> and <code>tags</code> (separated by <code>;</code>) are optional. <code>type</code> defaults to the type chosen here. Content columns match each type:
              url → <code>url</code>; text → <code>text</code>; Wi-Fi → <code>ssid, password, encryption</code>; contact → <code>firstName, lastName, organization, phone, email, website</code>; email → <code>to, subject, body</code>; SMS → <code>number, message</code>; location → <code>latitude, longitude</code>; event → <code>title, start, end, location</code>.
            </div>
          </Card>
          <Card title="2. Options">
            <div className="space-y-4">
              <Field label="Code type"><Select value={kind} onChange={(e) => setKind(e.target.value as any)}><option value="dynamic">Dynamic (editable, tracked)</option><option value="static">Static</option></Select></Field>
              <Field label="Default content type"><Select value={defaultType} onChange={(e) => setDefaultType(e.target.value as QrType)}>{QR_TYPES.map((t) => <option key={t} value={t}>{QR_TYPE_LABELS[t]}</option>)}</Select></Field>
              <Field label="Image format"><Select value={format} onChange={(e) => setFormat(e.target.value as any)}><option value="png">PNG</option><option value="svg">SVG</option><option value="pdf">PDF (one per code)</option></Select></Field>
              <Field label="Folder"><Select value={folderId} onChange={(e) => setFolderId(e.target.value)}><option value="">No folder</option>{folders.data?.items.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>
              <Button variant="secondary" className="w-full" onClick={() => setStudio(true)}>Customize design…</Button>
              <Button className="w-full" disabled={!file} loading={start.isPending} onClick={() => start.mutate()}>Generate codes</Button>
              {start.error && isPlanLimit(start.error) && <Link className="block text-center text-sm text-blue-600" to="/billing">Upgrade your plan →</Link>}
            </div>
          </Card>
        </div>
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
                    <td className="tabular-nums">{j.processed}/{j.total}{j.failed > 0 && <button className="ml-2 text-red-600 underline" onClick={() => setDetails(j.id)}>{j.failed} failed</button>}</td>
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
