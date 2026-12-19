import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QR_TYPE_LABELS, QR_TYPES, summarizeContent, type QrKind, type QrStatus, type QrType } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Confirm, Empty, ErrorBox, Field, Input, Loading, Modal, PageHeader, Pagination, QrPreview, Select, useDialog, useToast } from "../components/ui";
import { errorMessage, fmtDate, fmtNum } from "../lib/util";

export default function Codes() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const dialog = useDialog();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("search") ?? "");
  const filters = {
    search: params.get("search") ?? undefined,
    type: (params.get("type") as QrType) || undefined,
    kind: (params.get("kind") as QrKind) || undefined,
    status: (params.get("status") as QrStatus) || undefined,
    folderId: params.get("folderId") || undefined,
    tag: params.get("tag") || undefined,
    sort: params.get("sort") || "created_desc",
    page: Number(params.get("page") ?? 1),
    pageSize: 20,
  };
  const setFilter = (k: string, v: string | undefined) => {
    // Read the live URL (not a render-time copy) so a debounced search never overwrites a filter chosen meanwhile.
    const p = new URLSearchParams(window.location.search);
    if (v) p.set(k, v); else p.delete(k);
    if (k !== "page") p.delete("page");
    setParams(p, { replace: true });
  };
  useEffect(() => {
    const t = setTimeout(() => { if ((params.get("search") ?? "") !== search) setFilter("search", search || undefined); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const list = useQuery({ queryKey: ["qr", s.org?.id, filters], queryFn: () => api.listQr(filters), placeholderData: keepPreviousData });
  const folders = useQuery({ queryKey: ["folders", s.org?.id], queryFn: () => api.folders() });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [foldersOpen, setFoldersOpen] = useState(false);
  useEffect(() => setSelected(new Set()), [params]);

  const batch = useMutation({
    mutationFn: (a: { action: Parameters<typeof api.batchQr>[1]; folderId?: string | null; tag?: string }) => api.batchQr([...selected], a.action, { folderId: a.folderId, tag: a.tag }),
    onSuccess: (r) => { toast(`${r.affected} code(s) updated`); setSelected(new Set()); setConfirmDelete(false); setMoveOpen(false); qc.invalidateQueries({ queryKey: ["qr"] }); qc.invalidateQueries({ queryKey: ["folders"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const items = list.data?.items ?? [];
  const allSelected = items.length > 0 && items.every((q) => selected.has(q.id));
  const toggle = (id: string) => setSelected((cur) => { const n = new Set(cur); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <>
      <PageHeader title="QR codes" subtitle={list.data ? `${fmtNum(list.data.total)} code(s)` : undefined}
        actions={<>
          <Button variant="secondary" onClick={() => setFoldersOpen(true)}>Folders</Button>
          {s.can("qr:write") && <Link to="/codes/new"><Button>+ Create</Button></Link>}
        </>} />
      <Card>
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
          <Input className="sm:col-span-2 md:col-span-3 xl:col-span-1" placeholder="Search name, content or short code…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
          <Select aria-label="Type" value={filters.type ?? ""} onChange={(e) => setFilter("type", e.target.value)}><option value="">All types</option>{QR_TYPES.map((t) => <option key={t} value={t}>{QR_TYPE_LABELS[t]}</option>)}</Select>
          <Select aria-label="Kind" value={filters.kind ?? ""} onChange={(e) => setFilter("kind", e.target.value)}><option value="">Static & dynamic</option><option value="dynamic">Dynamic</option><option value="static">Static</option></Select>
          <Select aria-label="Status" value={filters.status ?? ""} onChange={(e) => setFilter("status", e.target.value)}><option value="">Active & paused</option><option value="active">Active</option><option value="paused">Paused</option><option value="archived">Archived</option></Select>
          <Select aria-label="Folder" value={filters.folderId ?? ""} onChange={(e) => setFilter("folderId", e.target.value)}><option value="">All folders</option>{folders.data?.items.map((f) => <option key={f.id} value={f.id}>{f.name} ({f.qrCount})</option>)}</Select>
          <Select aria-label="Sort" value={filters.sort} onChange={(e) => setFilter("sort", e.target.value)}>
            <option value="created_desc">Newest</option><option value="created_asc">Oldest</option><option value="updated_desc">Recently edited</option><option value="name_asc">Name A–Z</option><option value="scans_desc">Most scanned</option>
          </Select>
        </div>
        {filters.tag && <div className="mt-3 text-sm">Tag: <Badge tone="blue">{filters.tag}</Badge> <button className="text-blue-600" onClick={() => setFilter("tag", undefined)}>clear</button></div>}

        {selected.size > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg bg-blue-50 p-2 text-sm">
            <b className="px-2">{selected.size} selected</b>
            {s.can("qr:write") && <>
              <Button variant="secondary" onClick={() => batch.mutate({ action: "activate" })}>Activate</Button>
              <Button variant="secondary" onClick={() => batch.mutate({ action: "pause" })}>Pause</Button>
              <Button variant="secondary" onClick={() => batch.mutate({ action: "archive" })}>Archive</Button>
              <Button variant="secondary" onClick={() => setMoveOpen(true)}>Move…</Button>
              <Button variant="secondary" onClick={async () => { const tag = await dialog.prompt({ title: "Add tag", label: "Tag", confirmLabel: "Add tag", maxLength: 40 }); if (tag?.trim()) batch.mutate({ action: "tag", tag: tag.trim() }); }}>Add tag…</Button>
            </>}
            {s.can("qr:delete") && <Button variant="danger" onClick={() => setConfirmDelete(true)}>Delete</Button>}
          </div>
        )}

        <div className="mt-4">
          {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={() => list.refetch()} /> : items.length === 0 ? (
            <Empty title="No codes match" action={s.can("qr:write") && <Link to="/codes/new"><Button>Create a QR code</Button></Link>}>Try clearing filters, or create a new code.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="w-8 py-2"><input type="checkbox" aria-label="Select all" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(items.map((q) => q.id)))} /></th>
                    <th className="py-2">Code</th><th className="hidden py-2 md:table-cell">Type</th><th className="py-2">Status</th><th className="py-2 pr-4 text-right">Scans</th><th className="hidden py-2 lg:table-cell">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((q) => (
                    <tr key={q.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="py-2"><input type="checkbox" aria-label={`Select ${q.name}`} checked={selected.has(q.id)} onChange={() => toggle(q.id)} /></td>
                      <td className="py-2">
                        <Link to={`/codes/${q.id}`} className="flex items-center gap-3">
                          <QrPreview content={q.encodedContent} style={{ ...q.style, frame: { ...q.style.frame, style: "none" }, logo: null }} size={44} />
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-slate-900">{q.name}</span>
                            <span className="block max-w-xs truncate text-xs text-slate-500">{summarizeContent(q.type, q.payload)}</span>
                            {q.tags.length > 0 && <span className="mt-0.5 flex gap-1">{q.tags.slice(0, 3).map((t) => <button key={t} onClick={(e) => { e.preventDefault(); setFilter("tag", t); }}><Badge tone="blue">{t}</Badge></button>)}</span>}
                          </span>
                        </Link>
                      </td>
                      <td className="hidden py-2 md:table-cell"><Badge tone={q.kind === "dynamic" ? "violet" : "slate"}>{q.kind}</Badge> <span className="text-xs text-slate-500">{QR_TYPE_LABELS[q.type]}</span></td>
                      <td className="py-2"><Badge tone={q.status === "active" ? "green" : q.status === "paused" ? "amber" : "slate"}>{q.status}</Badge></td>
                      <td className="py-2 pr-4 text-right tabular-nums">{q.kind === "dynamic" ? fmtNum(q.scanCount) : "—"}</td>
                      <td className="hidden py-2 text-slate-500 lg:table-cell">{fmtDate(q.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {list.data && <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={(p) => setFilter("page", String(p))} />}
        </div>
      </Card>

      <Confirm open={confirmDelete} onClose={() => setConfirmDelete(false)} danger title={`Delete ${selected.size} code(s)?`} confirmLabel="Delete" loading={batch.isPending}
        message="Dynamic codes stop working and their analytics are deleted. This can't be undone." onConfirm={() => batch.mutate({ action: "delete" })} />
      <MoveModal open={moveOpen} onClose={() => setMoveOpen(false)} folders={folders.data?.items ?? []} onMove={(folderId) => batch.mutate({ action: "move", folderId })} />
      <FoldersModal open={foldersOpen} onClose={() => setFoldersOpen(false)} />
    </>
  );
}

function MoveModal({ open, onClose, folders, onMove }: { open: boolean; onClose: () => void; folders: { id: string; name: string }[]; onMove: (id: string | null) => void }) {
  const [folder, setFolder] = useState("");
  return (
    <Modal open={open} onClose={onClose} title="Move to folder" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => onMove(folder || null)}>Move</Button></>}>
      <Field label="Folder"><Select value={folder} onChange={(e) => setFolder(e.target.value)}><option value="">No folder</option>{folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>
    </Modal>
  );
}

function FoldersModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const dialog = useDialog();
  const folders = useQuery({ queryKey: ["folders", s.org?.id], queryFn: () => api.folders(), enabled: open });
  const [name, setName] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["folders"] });
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); refresh(); } catch (e) { toast(errorMessage(e), "error"); } };
  return (
    <Modal open={open} onClose={onClose} title="Folders">
      {s.can("qr:write") && (
        <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(() => api.createFolder(name.trim()), "Folder created").then(() => setName("")); }}>
          <Input placeholder="New folder name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
          <Button type="submit" disabled={!name.trim()}>Add</Button>
        </form>
      )}
      {folders.isLoading ? <Loading /> : (
        <ul className="divide-y divide-slate-100">
          {folders.data?.items.map((f) => (
            <li key={f.id} className="flex items-center justify-between py-2 text-sm">
              <span>{f.name} <span className="text-slate-400">· {f.qrCount}</span></span>
              {s.can("qr:write") && <span className="flex gap-1">
                <Button variant="ghost" onClick={async () => { const n = await dialog.prompt({ title: "Rename folder", label: "Folder name", initial: f.name, confirmLabel: "Rename", maxLength: 100 }); if (n?.trim()) run(() => api.renameFolder(f.id, n.trim()), "Renamed"); }}>Rename</Button>
                <Button variant="ghost" onClick={async () => (await dialog.confirm({ title: "Delete folder", message: `Delete folder "${f.name}"? Codes inside are kept.`, confirmLabel: "Delete", danger: true })) && run(() => api.deleteFolder(f.id), "Folder deleted")}>Delete</Button>
              </span>}
            </li>
          ))}
          {folders.data?.items.length === 0 && <li className="py-4 text-center text-sm text-slate-500">No folders yet</li>}
        </ul>
      )}
    </Modal>
  );
}
