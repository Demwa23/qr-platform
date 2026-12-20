import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ASSET_STATUS_LABELS, ASSET_STATUSES, MOVEMENT_LABELS, type AssetStatus, type InventoryItem, type ItemKind, type MovementInput, type QrCode } from "@qr/shared";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Pagination, Select, Stat, Textarea, useToast } from "../components/ui";
import { api, useSession } from "../lib/session";
import { errorMessage, fmtDateTime, saveBlob, slug } from "../lib/util";
import { Link } from "react-router-dom";
import { Check, ExportButton, StaffPinCard } from "./common";

/** Striped barcodes (Code 128) for items, for shelves and bins; scanning one in the app updates the item. */
function MakeBarcodes({ qrId, ids }: { qrId: string; ids: string[] }) {
  const toast = useToast();
  const [done, setDone] = useState<number | null>(null);
  const m = useMutation({
    mutationFn: () => api.barcodesFromInventory({ qrId, itemIds: ids.length ? ids : undefined }),
    onSuccess: (r) => setDone(r.created),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  return (
    <div className="space-y-1">
      <Button variant="secondary" className="w-full" loading={m.isPending} onClick={() => m.mutate()}>{ids.length ? `Make barcodes for ${ids.length} selected` : "Make barcodes for all items"}</Button>
      {done !== null && <p className="text-xs text-slate-600">{done ? `${done} barcode${done === 1 ? "" : "s"} made.` : "These items already have barcodes."} <Link className="text-blue-600" to="/barcodes?linked=true">Print them on the Barcodes page</Link>. Scanning one in the app updates the item.</p>}
    </div>
  );
}

type V = Record<string, any>;

export function InventoryForm({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const [locs, setLocs] = useState<string>((value.locations ?? []).join(", "));
  useEffect(() => setLocs((value.locations ?? []).join(", ")), [JSON.stringify(value.locations)]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-4">
      <Field label="Store, warehouse or site" error={err("title")}><Input value={value.title ?? ""} maxLength={100} placeholder="e.g. Duka Kuu store, Head office" onChange={(e) => set("title", e.target.value)} /></Field>
      <Field label="Description (optional)" error={err("description")}><Textarea rows={2} maxLength={300} value={value.description ?? ""} onChange={(e) => set("description", e.target.value)} /></Field>
      <Field label="Locations (optional)" error={err("locations")} hint="Comma separated, e.g. Back store, Shop floor, Branch 2. Leave empty to type any location.">
        <Input value={locs} onChange={(e) => setLocs(e.target.value)} onBlur={() => set("locations", locs.split(",").map((l) => l.trim()).filter(Boolean))} />
      </Field>
      <Field label="Line shown on every label (optional)" error={err("contactLine")}><Input value={value.contactLine ?? ""} maxLength={150} placeholder="If found, please call 0700 000 000" onChange={(e) => set("contactLine", e.target.value)} /></Field>
      <Check checked={!!value.publicDetails} onChange={(v) => set("publicDetails", v)} title="Show item details to anyone who scans a label">Off: strangers only see who owns the item. Staff always see everything after the PIN.</Check>
      <Check checked={value.lowStockAlerts !== false} onChange={(v) => set("lowStockAlerts", v)} title="Alert me when stock is low">Owners and admins get a notice and email when an item falls to its reorder level.</Check>
      <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">After saving, add items on the code page and print their labels. Staff scan a label and enter the staff PIN to receive, issue, count or move items.</p>
    </div>
  );
}

function NewItem({ qr, onDone }: { qr: QrCode; onDone: () => void }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const locations: string[] = (qr.payload as V).locations ?? [];
  const [f, setF] = useState({ name: "", kind: "stock" as ItemKind, sku: "", unit: "pcs", quantity: 0, reorderLevel: 0, location: locations[0] ?? "", status: "in_store" as AssetStatus, assignedTo: "", serialNo: "" });
  const m = useMutation({
    mutationFn: () => api.createInventoryItem(qr.id, f),
    onSuccess: (it) => { toast(`${it.name} added`); qc.invalidateQueries({ queryKey: ["inventory", s.org?.id, qr.id] }); setF({ ...f, name: "", sku: "", serialNo: "", quantity: 0, assignedTo: "" }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const stock = f.kind === "stock";
  return (
    <form className="mb-4 space-y-3 rounded-lg bg-slate-50 p-3" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
        <Field label="Item name"><Input required maxLength={100} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Type"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ItemKind })}><option value="stock">Stock (counted)</option><option value="asset">Asset (one item)</option></Select></Field>
      </div>
      {stock ? (
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="SKU (optional)"><Input maxLength={40} value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} /></Field>
          <Field label="Unit"><Input maxLength={20} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} /></Field>
          <Field label="Quantity now"><Input type="number" min={0} value={f.quantity} onChange={(e) => setF({ ...f, quantity: Number(e.target.value) })} /></Field>
          <Field label="Reorder at"><Input type="number" min={0} value={f.reorderLevel} onChange={(e) => setF({ ...f, reorderLevel: Number(e.target.value) })} /></Field>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Serial no. (optional)"><Input maxLength={60} value={f.serialNo} onChange={(e) => setF({ ...f, serialNo: e.target.value })} /></Field>
          <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as AssetStatus })}>{ASSET_STATUSES.map((x) => <option key={x} value={x}>{ASSET_STATUS_LABELS[x]}</option>)}</Select></Field>
          <Field label="Assigned to (optional)"><Input maxLength={80} value={f.assignedTo} onChange={(e) => setF({ ...f, assignedTo: e.target.value })} /></Field>
        </div>
      )}
      <Field label="Location">{locations.length ? <Select value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })}>{locations.map((l) => <option key={l}>{l}</option>)}</Select> : <Input maxLength={60} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />}</Field>
      <div className="flex gap-2"><Button type="submit" loading={m.isPending}>Add item</Button><Button type="button" variant="ghost" onClick={onDone}>Close</Button></div>
    </form>
  );
}

function ItemRow({ qr, it, selected, onSelect }: { qr: QrCode; it: InventoryItem; selected: boolean; onSelect: (v: boolean) => void }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const locations: string[] = (qr.payload as V).locations ?? [];
  const hist = useQuery({ queryKey: ["inventory", s.org?.id, qr.id, "hist", it.id], queryFn: () => api.inventoryMovements(qr.id, { itemId: it.id, pageSize: 20 }), enabled: open });
  const mv = useMutation({
    mutationFn: (m: MovementInput) => api.inventoryMove(qr.id, it.id, m),
    onSuccess: (r) => { toast(r.message); setQty(""); setNote(""); qc.invalidateQueries({ queryKey: ["inventory", s.org?.id, qr.id] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const upd = useMutation({
    mutationFn: (b: { active: boolean }) => api.updateInventoryItem(qr.id, it.id, b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["inventory", s.org?.id, qr.id] }),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const edit = s.can("qr:write");
  const n = Number(qty);
  return (
    <li className="border-t border-slate-100 py-2 text-sm first:border-0" data-testid="inventory-row">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex min-w-0 items-center gap-2">
          <input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={`Select ${it.name}`} />
          <button className="text-left" onClick={() => setOpen(!open)}>
            <b>{it.name}</b> <span className="text-slate-500">{it.sku ? `· ${it.sku} ` : ""}{it.serialNo ? `· ${it.serialNo} ` : ""}· {it.tag}{it.location ? ` · ${it.location}` : ""}{it.assignedTo ? ` · ${it.assignedTo}` : ""}</span>
          </button>
        </label>
        <span className="flex items-center gap-2">
          {it.kind === "stock" ? <><span className="font-semibold">{it.quantity.toLocaleString()} {it.unit}</span>{it.low && <Badge tone="red">Low</Badge>}</> : <Badge tone={it.status === "lost" ? "red" : it.status === "repair" ? "amber" : it.status === "in_use" ? "green" : "slate"}>{ASSET_STATUS_LABELS[it.status!]}</Badge>}
        </span>
      </div>
      {open && (
        <div className="mt-2 space-y-3 rounded-lg bg-slate-50 p-3">
          {edit && it.kind === "stock" && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Quantity"><Input type="number" min={0} className="w-28" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
              <Field label="Note (optional)"><Input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              <Button disabled={!(n > 0)} onClick={() => mv.mutate({ kind: "in", qty: n, note })}>Receive</Button>
              <Button variant="secondary" disabled={!(n > 0)} onClick={() => mv.mutate({ kind: "out", qty: n, note })}>Issue</Button>
              <Button variant="secondary" disabled={qty === "" || n < 0} onClick={() => mv.mutate({ kind: "count", qty: n, note })}>Set count</Button>
            </div>
          )}
          {edit && it.kind === "asset" && (
            <div className="grid gap-2 sm:grid-cols-3">
              <Field label="Status"><Select value={it.status ?? "in_store"} onChange={(e) => mv.mutate({ kind: "status", status: e.target.value as AssetStatus })}>{ASSET_STATUSES.map((x) => <option key={x} value={x}>{ASSET_STATUS_LABELS[x]}</option>)}</Select></Field>
              <Field label="Assigned to"><Input defaultValue={it.assignedTo ?? ""} maxLength={80} onBlur={(e) => { if (e.target.value !== (it.assignedTo ?? "")) mv.mutate({ kind: "assign", assignedTo: e.target.value }); }} /></Field>
              <Field label="Location">{locations.length
                ? <Select value={it.location ?? ""} onChange={(e) => mv.mutate({ kind: "move", location: e.target.value })}><option value="" disabled>Choose…</option>{locations.map((l) => <option key={l}>{l}</option>)}</Select>
                : <Input defaultValue={it.location ?? ""} maxLength={60} onBlur={(e) => { if (e.target.value && e.target.value !== it.location) mv.mutate({ kind: "move", location: e.target.value }); }} />}</Field>
            </div>
          )}
          {edit && it.kind === "stock" && locations.length > 0 && (
            <Field label="Location"><Select className="w-auto" value={it.location ?? ""} onChange={(e) => mv.mutate({ kind: "move", location: e.target.value })}><option value="" disabled>Choose…</option>{locations.map((l) => <option key={l}>{l}</option>)}</Select></Field>
          )}
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">History</p>
            {hist.isLoading ? <Loading /> : <ul className="space-y-0.5 text-xs">{hist.data?.items.map((m) => (
              <li key={m.id}>{fmtDateTime(m.createdAt)} · <b>{m.kind === ("create" as any) ? "Added" : MOVEMENT_LABELS[m.kind]}</b>{m.change ? ` ${m.change > 0 ? "+" : ""}${m.change}` : ""}{m.quantityAfter != null && m.kind !== ("create" as any) ? ` → ${m.quantityAfter}` : ""}{m.location && m.kind === "move" ? ` → ${m.location}` : ""}{m.status ? ` → ${ASSET_STATUS_LABELS[m.status]}` : ""}{m.kind === "assign" ? ` → ${m.assignedTo ?? "nobody"}` : ""}{m.note ? ` · ${m.note}` : ""}{m.byName ? ` · ${m.byName}` : ""}</li>
            ))}</ul>}
          </div>
          {edit && <Button variant="ghost" className="text-red-600" onClick={() => { if (confirm(`Remove ${it.name}? Its label will stop working. History is kept.`)) upd.mutate({ active: false }); }}>Remove item</Button>}
        </div>
      )}
    </li>
  );
}

export function InventoryTab({ qr }: { qr: QrCode }) {
  const s = useSession();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState<{ search: string; kind: ItemKind | ""; low: boolean }>({ search: "", kind: "", low: false });
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [printing, setPrinting] = useState(false);
  const sum = useQuery({ queryKey: ["inventory", s.org?.id, qr.id, "summary"], queryFn: () => api.inventorySummary(qr.id), refetchInterval: 30_000 });
  const items = useQuery({ queryKey: ["inventory", s.org?.id, qr.id, "items", filter, page], queryFn: () => api.inventoryItems(qr.id, { search: filter.search || undefined, kind: filter.kind || undefined, low: filter.low || undefined, page, pageSize: 50 }), refetchInterval: 30_000 });
  const d = sum.data;
  const print = async () => {
    setPrinting(true);
    try { saveBlob(await api.inventoryLabelsPdf(qr.id, [...sel]), `${slug(qr.name)}-labels.pdf`); } catch (e) { toast(errorMessage(e), "error"); } finally { setPrinting(false); }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4">
          <Stat label="Items" value={d?.items ?? "…"} sub={d ? `${d.stockItems} stock · ${d.assets} assets` : undefined} />
          <Stat label="Low stock" value={d?.lowStock ?? "…"} />
          <Stat label="Units in stock" value={d?.unitsInStock.toLocaleString() ?? "…"} />
          <Stat label="Updates today" value={d?.movementsToday ?? "…"} />
        </div>
        {d && d.assets > 0 && <Card title="Assets"><div className="space-y-1 text-sm">{ASSET_STATUSES.map((x) => <div key={x} className="flex justify-between"><span>{ASSET_STATUS_LABELS[x]}</span><span>{d.byStatus[x] ?? 0}</span></div>)}</div></Card>}
        <StaffPinCard qrId={qr.id} purpose="Staff scan an item's label and enter this PIN to update it. They stay signed in on that phone for 8 hours; changing the PIN signs everyone out." />
        <Button variant="secondary" className="w-full" loading={printing} onClick={print}>{sel.size ? `Print ${sel.size} selected label${sel.size === 1 ? "" : "s"}` : "Print all labels (PDF)"}</Button>
        {s.can("qr:write") && <MakeBarcodes qrId={qr.id} ids={[...sel]} />}
        <ExportButton label="Download items CSV" file={`${slug(qr.name)}-items.csv`} fetcher={() => api.inventoryItemsCsv(qr.id)} />
        <ExportButton label="Download history CSV" file={`${slug(qr.name)}-movements.csv`} fetcher={() => api.inventoryMovementsCsv(qr.id)} />
      </div>
      <Card title="Items" actions={s.can("qr:write") && !adding ? <Button onClick={() => setAdding(true)}>Add item</Button> : undefined}>
        {adding && <NewItem qr={qr} onDone={() => setAdding(false)} />}
        <div className="mb-2 flex flex-wrap gap-2">
          <Input aria-label="Search items" placeholder="Search name, SKU, serial, label, location, person" className="min-w-0 flex-1" value={filter.search} onChange={(e) => { setFilter({ ...filter, search: e.target.value }); setPage(1); }} />
          <Select aria-label="Type" className="w-auto" value={filter.kind} onChange={(e) => { setFilter({ ...filter, kind: e.target.value as any }); setPage(1); }}><option value="">All</option><option value="stock">Stock</option><option value="asset">Assets</option></Select>
          <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={filter.low} onChange={(e) => { setFilter({ ...filter, low: e.target.checked }); setPage(1); }} />Low stock</label>
        </div>
        {items.isLoading ? <Loading /> : items.error ? <ErrorBox error={items.error} /> : items.data!.items.length === 0
          ? <p className="py-6 text-center text-slate-600">{filter.search || filter.kind || filter.low ? "No items match." : "No items yet. Add your first item, then print its label."}</p>
          : <><ul>{items.data!.items.map((it) => <ItemRow key={it.id} qr={qr} it={it} selected={sel.has(it.id)} onSelect={(v) => { const n = new Set(sel); if (v) n.add(it.id); else n.delete(it.id); setSel(n); }} />)}</ul>
            <Pagination page={page} pageSize={50} total={items.data!.total} onPage={setPage} /></>}
      </Card>
    </div>
  );
}
