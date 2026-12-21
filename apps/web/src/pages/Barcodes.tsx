import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  barcodeSequenceInput, checkBarcode, customLayoutInput, GS1_KENYA_PREFIX, LABEL_LAYOUTS, labelFit, PAGE_SIZES, renderBarcodeSvg, resolveCustomLayout, sequenceValues, SYMBOLOGIES, SYMBOLOGY_INFO,
  type CustomLayoutInput, type LabelLayout, type SavedLabelLayout,
  type Barcode, type BarcodeImportResult, type BarcodeLookup, type LinkableItem, type Symbology,
} from "@qr/shared";
import { Badge, Button, Card, Confirm, Empty, ErrorBox, Field, Input, Loading, Modal, PageHeader, Pagination, Select, Stat, useToast } from "../components/ui";
import { api, useSession } from "../lib/session";
import { errorMessage, limitText, saveBlob } from "../lib/util";
import { Check } from "../features/common";

type Filter = { search: string; symbology: Symbology | ""; batch: string; linked: "" | "true" | "false" };
const fileSafe = (s: string) => s.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "barcode";

/** The barcode drawn from the shared encoder (same bars as the PNG, SVG and PDF the server makes). */
export function BarcodeImage({ symbology, value, height = 64, className, showText = true }: { symbology: Symbology; value: string; height?: number; className?: string; showText?: boolean }) {
  const svg = useMemo(() => {
    try { return renderBarcodeSvg(symbology, value, { moduleWidth: 2, showText }).svg; } catch { return null; }
  }, [symbology, value, showText]);
  if (!svg) return <div className="flex items-center justify-center rounded bg-slate-100 text-xs text-slate-500" style={{ height }}>No preview</div>;
  // Our own SVG: values are XML-escaped by the renderer.
  return <div className={className} style={{ height }} role="img" aria-label={`${SYMBOLOGY_INFO[symbology].name} barcode ${value}`}
    dangerouslySetInnerHTML={{ __html: svg.replace("<svg ", `<svg preserveAspectRatio="xMidYMid meet" style="height:100%;width:auto;max-width:100%" `) }} />;
}

export function Gs1Note({ compact }: { compact?: boolean }) {
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <b>Selling in supermarkets?</b> Retail barcodes (EAN-13, UPC-A and ITF-14 for cartons) must use numbers your business owns.
      In Kenya you get them by joining <b>GS1 Kenya</b>, which gives you a company prefix starting with {GS1_KENYA_PREFIX}. Enter those numbers here and we print them.
      {!compact && <> Internal barcodes (Code 128 or Code 39) for papers, packing sheets, shelves, assets and stock are free: make up any value you like.</>}
    </div>
  );
}

function ItemPicker({ value, onChange }: { value: { id: string; name: string } | null; onChange: (v: LinkableItem | null) => void }) {
  const s = useSession();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const items = useQuery({ queryKey: ["barcode-items", s.org?.id, q], queryFn: () => api.barcodeLinkableItems(q || undefined), enabled: open });
  if (value) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-slate-300 px-3 py-2 text-sm">
        <span>🔗 {value.name}</span>
        <button type="button" className="text-blue-600" onClick={() => onChange(null)}>Unlink</button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Input placeholder="Search your stock items and assets (optional)" value={q} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 200)} onChange={(e) => setQ(e.target.value)} />
      {open && (
        <div className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {items.isLoading ? <p className="p-3 text-sm text-slate-500">Searching…</p> : !items.data?.items.length
            ? <p className="p-3 text-sm text-slate-500">No stock items found. Add them on an <Link className="text-blue-600" to="/codes/new?type=inventory">asset and stock tracking</Link> code first.</p>
            : items.data.items.map((it) => (
              <button type="button" key={it.id} className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(it); setOpen(false); setQ(""); }}>
                <b>{it.name}</b> <span className="text-slate-500">{it.sku ? `· ${it.sku} ` : ""}· {it.qrName}{it.barcodes ? ` · ${it.barcodes} barcode${it.barcodes === 1 ? "" : "s"}` : ""}</span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

type CustomForm = { name: string; kind: "sheet" | "roll"; labelW: number; labelH: number; cols: number; rows: number; page: string; pageW: number; pageH: number; marginTop: number; marginLeft: number; gapX: number; gapY: number; padding: string };
const DEFAULT_CUSTOM: CustomForm = { name: "", kind: "roll", labelW: 50, labelH: 30, cols: 1, rows: 1, page: "a4", pageW: 210, pageH: 297, marginTop: 0, marginLeft: 0, gapX: 2, gapY: 0, padding: "" };
const LAST_LAYOUT = "qrn:last-label-layout";

function toInput(f: CustomForm): CustomLayoutInput {
  const sheet = f.kind === "sheet";
  return {
    name: f.name.trim(), kind: f.kind, labelW: f.labelW, labelH: f.labelH, cols: f.cols, rows: sheet ? f.rows : 1,
    pageW: sheet ? f.pageW : undefined, pageH: sheet ? f.pageH : undefined, marginTop: sheet ? f.marginTop : 0, marginLeft: f.marginLeft,
    gapX: f.cols > 1 ? f.gapX : 0, gapY: sheet && f.rows > 1 ? f.gapY : 0, padding: f.padding === "" ? undefined : Number(f.padding),
  };
}
function fromInput(i: SavedLabelLayout["input"]): CustomForm {
  const page = PAGE_SIZES.find((p) => p.w === i.pageW && p.h === i.pageH)?.id ?? (i.kind === "sheet" ? "other" : "a4");
  return { name: i.name, kind: i.kind, labelW: i.labelW, labelH: i.labelH, cols: i.cols, rows: i.rows, page, pageW: i.pageW ?? 210, pageH: i.pageH ?? 297, marginTop: i.marginTop, marginLeft: i.marginLeft, gapX: i.gapX, gapY: i.gapY, padding: i.padding === undefined ? "" : String(i.padding) };
}
function resolveForm(f: CustomForm): { layout: LabelLayout } | { error: string } {
  const p = customLayoutInput.safeParse(toInput(f));
  if (!p.success) return { error: `Check the sizes: ${p.error.issues[0]?.path.join(".")} ${p.error.issues[0]?.message.toLowerCase()}` };
  return resolveCustomLayout(p.data);
}

/** A to-scale drawing of the page and where each label sits. */
function LayoutPreview({ layout }: { layout: LabelLayout }) {
  const maxW = 260, maxH = 180;
  const k = Math.min(maxW / layout.pageW, maxH / layout.pageH);
  const cells: { x: number; y: number }[] = [];
  for (let r = 0; r < Math.min(layout.rows, 40); r++) for (let c = 0; c < layout.cols; c++) cells.push({ x: layout.marginLeft + c * (layout.labelW + layout.gapX), y: layout.marginTop + r * (layout.labelH + layout.gapY) });
  return (
    <div className="flex flex-col items-center gap-1">
      <svg width={layout.pageW * k} height={layout.pageH * k} className="rounded border border-slate-300 bg-white shadow-sm" role="img" aria-label="Label layout preview">
        {cells.map((c, i) => <rect key={i} x={c.x * k} y={c.y * k} width={layout.labelW * k} height={layout.labelH * k} rx={Math.min(2, layout.labelH * k / 6)} fill="#eff6ff" stroke="#2563eb" strokeWidth={0.8} />)}
      </svg>
      <span className="text-xs text-slate-500">{layout.kind === "roll" ? `Each page is one row: ${layout.pageW} × ${layout.pageH} mm` : `${layout.cols * layout.rows} labels on a ${layout.pageW} × ${layout.pageH} mm page`}</span>
    </div>
  );
}

function Num({ label, value, onChange, min = 0, max = 1000, step = 0.1, hint }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number; hint?: string }) {
  return <Field label={label} hint={hint}><Input type="number" inputMode="decimal" min={min} max={max} step={step} value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))} /></Field>;
}

/** Any label size: sheets on any paper, or rolls of any width with one or more labels across. */
function LabelSizeEditor({ f, setF }: { f: CustomForm; setF: (f: CustomForm) => void }) {
  const set = (p: Partial<CustomForm>) => setF({ ...f, ...p });
  const sheet = f.kind === "sheet";
  return (
    <div className="space-y-3 rounded-lg bg-slate-50 p-3">
      <div className="flex gap-2" role="radiogroup" aria-label="Label type">
        {(["roll", "sheet"] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={f.kind === k} onClick={() => set(k === "sheet" ? { kind: k, cols: Math.max(f.cols, 3), rows: Math.max(f.rows, 7) } : { kind: k, cols: 1 })}
            className={`rounded-full border px-3 py-1 text-sm ${f.kind === k ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 bg-white"}`}>{k === "roll" ? "Roll (barcode printer)" : "Sheet (office printer)"}</button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Num label="Label width (mm)" value={f.labelW} min={10} max={300} onChange={(n) => set({ labelW: n })} />
        <Num label="Label height (mm)" value={f.labelH} min={5} max={300} onChange={(n) => set({ labelH: n })} />
        <Num label="Labels across" value={f.cols} min={1} max={12} step={1} onChange={(n) => set({ cols: Math.round(n) })} hint={sheet ? undefined : "2 or 3 for multi-label rolls"} />
        {f.cols > 1 && <Num label="Gap between labels across (mm)" value={f.gapX} max={50} onChange={(n) => set({ gapX: n })} />}
        <Num label={sheet ? "Left margin (mm)" : "Liner edge to first label (mm)"} value={f.marginLeft} max={100} onChange={(n) => set({ marginLeft: n })} />
        {sheet && (
          <>
            <Num label="Rows down" value={f.rows} min={1} max={40} step={1} onChange={(n) => set({ rows: Math.round(n) })} />
            <Num label="Top margin (mm)" value={f.marginTop} max={100} onChange={(n) => set({ marginTop: n })} />
            {f.rows > 1 && <Num label="Gap between rows (mm)" value={f.gapY} max={50} onChange={(n) => set({ gapY: n })} />}
            <Field label="Paper">
              <Select value={f.page} onChange={(e) => { const p = PAGE_SIZES.find((x) => x.id === e.target.value); set(p ? { page: p.id, pageW: p.w, pageH: p.h } : { page: "other" }); }}>
                {PAGE_SIZES.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                <option value="other">Other size…</option>
              </Select>
            </Field>
            {f.page === "other" && <><Num label="Paper width (mm)" value={f.pageW} min={30} max={500} onChange={(n) => set({ pageW: n })} /><Num label="Paper height (mm)" value={f.pageH} min={30} max={1000} onChange={(n) => set({ pageH: n })} /></>}
          </>
        )}
        <Field label="Inner margin (mm)" hint="Blank: automatic"><Input type="number" min={0} max={20} step={0.1} value={f.padding} onChange={(e) => set({ padding: e.target.value })} /></Field>
      </div>
      {!sheet && <p className="text-xs text-slate-500">Measure the label itself, not the backing paper. In the printer settings, set the paper size to the page size shown below and turn off scaling.</p>}
    </div>
  );
}

export function PrintLabels({ open, onClose, ids, filter, sample }: { open: boolean; onClose: () => void; ids?: string[]; filter?: object; sample?: Barcode[] }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const sizes = useQuery({ queryKey: ["label-layouts", s.org?.id], queryFn: () => api.labelLayouts() });
  const saved = sizes.data?.saved ?? [];
  const [o, setO] = useState(() => ({ layout: localStorage.getItem(LAST_LAYOUT) ?? "a4-21", copies: 1, skip: 0, showName: true, showExtra: true, showText: true, outline: false }));
  const [custom, setCustom] = useState<CustomForm>(DEFAULT_CUSTOM);
  const [editing, setEditing] = useState<string | null>(null); // saved size being edited
  const [busy, setBusy] = useState(false);
  const isCustom = o.layout === "custom";
  const savedSel = saved.find((l) => l.id === o.layout);
  const resolved = isCustom ? resolveForm(custom) : null;
  const layout: LabelLayout | null = isCustom ? (resolved && "layout" in resolved ? resolved.layout : null) : savedSel ?? LABEL_LAYOUTS.find((l) => l.id === o.layout) ?? (sizes.isSuccess ? LABEL_LAYOUTS[0]! : null);
  const worst = useMemo(() => {
    if (!layout) return null;
    for (const b of sample ?? []) {
      try { const f = labelFit(layout, b.symbology, b.value, o); if (!f.ok) return { b, f }; } catch { /* ignore */ }
    }
    return null;
  }, [layout, sample, o]);
  const save = useMutation({
    mutationFn: () => (editing ? api.updateLabelLayout(editing, toInput(custom)) : api.saveLabelLayout(toInput(custom))),
    onSuccess: (l) => { toast(`Saved "${l.name}"`); qc.invalidateQueries({ queryKey: ["label-layouts", s.org?.id] }); setEditing(null); choose(l.id); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.deleteLabelLayout(id),
    onSuccess: () => { toast("Label size deleted"); qc.invalidateQueries({ queryKey: ["label-layouts", s.org?.id] }); choose("a4-21"); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const choose = (id: string) => { setO((x) => ({ ...x, layout: id, skip: 0 })); if (id !== "custom") localStorage.setItem(LAST_LAYOUT, id); };
  const count = ids?.length;
  const go = async () => {
    if (!layout) return;
    setBusy(true);
    try {
      const file = layout.custom ? `${layout.labelW}x${layout.labelH}mm` : layout.id;
      saveBlob(await api.barcodeLabelsPdf({ ...o, custom: isCustom ? toInput(custom) : undefined, ids, filter: ids ? undefined : filter }), `barcode-labels-${file}.pdf`);
      onClose();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} wide title={count ? `Print ${count} barcode${count === 1 ? "" : "s"}` : "Print barcodes"} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button loading={busy} disabled={!layout} onClick={go}>Download PDF</Button>
    </>}>
      <div className="grid gap-5 md:grid-cols-[1fr_280px]">
        <div className="space-y-4">
          <Field label="Label size" hint={isCustom ? "Enter your labels' measurements below" : layout?.hint}>
            <Select aria-label="Label size" value={o.layout} onChange={(e) => { setEditing(null); choose(e.target.value); }}>
              {saved.length > 0 && <optgroup label="Your sizes">{saved.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</optgroup>}
              <optgroup label="A4 sheets (office printers)">{LABEL_LAYOUTS.filter((l) => l.kind === "sheet").map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</optgroup>
              <optgroup label="Label rolls (barcode printers)">{LABEL_LAYOUTS.filter((l) => l.kind === "roll").map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</optgroup>
              <option value="custom">Custom size… (any roll or sheet)</option>
            </Select>
          </Field>
          {savedSel && s.can("qr:write") && (
            <div className="-mt-2 flex gap-3 text-sm">
              <button type="button" className="text-blue-600" onClick={() => { setCustom(fromInput(savedSel.input)); setEditing(savedSel.id); setO((x) => ({ ...x, layout: "custom" })); }}>Edit this size</button>
              <button type="button" className="text-red-600" onClick={() => del.mutate(savedSel.id)}>Delete</button>
            </div>
          )}
          {isCustom && (
            <>
              <LabelSizeEditor f={custom} setF={setCustom} />
              {resolved && "error" in resolved && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{resolved.error}</p>}
              {s.can("qr:write") && (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1"><Field label="Save as (optional)"><Input maxLength={60} placeholder="e.g. Xprinter 40 × 30" value={custom.name} onChange={(e) => setCustom({ ...custom, name: e.target.value })} /></Field></div>
                  <Button variant="secondary" loading={save.isPending} disabled={!layout} onClick={() => save.mutate()}>{editing ? "Update size" : "Save size"}</Button>
                </div>
              )}
            </>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Copies of each"><Input type="number" min={1} max={500} value={o.copies} onChange={(e) => setO({ ...o, copies: Math.max(1, Number(e.target.value) || 1) })} /></Field>
            {layout?.kind === "sheet" && <Field label="Skip labels already used" hint="Start lower on a part-used sheet"><Input type="number" min={0} max={layout.cols * layout.rows - 1} value={o.skip} onChange={(e) => setO({ ...o, skip: Math.max(0, Math.min(layout.cols * layout.rows - 1, Number(e.target.value) || 0)) })} /></Field>}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Check checked={o.showName} onChange={(v) => setO({ ...o, showName: v })} title="Name above the barcode" />
            <Check checked={o.showExtra} onChange={(v) => setO({ ...o, showExtra: v })} title="Extra line (price) below" />
            <Check checked={o.showText} onChange={(v) => setO({ ...o, showText: v })} title="Digits under the bars" />
            <Check checked={o.outline} onChange={(v) => setO({ ...o, outline: v })} title="Cut lines" />
          </div>
        </div>
        <div className="space-y-3">
          {layout ? <LayoutPreview layout={layout} /> : <p className="text-sm text-slate-500">Enter a size that fits to see the layout.</p>}
          {worst && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800"><b>{worst.b.value}:</b> {worst.f.tooSmallMessage}</p>}
          <p className="text-xs text-slate-500">Print at <b>100% / Actual size</b> (turn off "Fit to page") so the labels line up and the bars keep their size. Test-scan one label before printing a full batch.</p>
        </div>
      </div>
    </Modal>
  );
}

function EditBarcode({ b, onClose }: { b: Barcode; onClose: () => void }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ name: b.name ?? "", extra: b.extra ?? "", batch: b.batch ?? "" });
  const [item, setItem] = useState<{ id: string; name: string } | null>(b.item ? { id: b.item.id, name: b.item.name } : null);
  const m = useMutation({
    mutationFn: () => api.updateBarcode(b.id, { ...f, itemId: item?.id ?? null }),
    onSuccess: () => { toast("Saved"); qc.invalidateQueries({ queryKey: ["barcodes", s.org?.id] }); onClose(); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  return (
    <Modal open onClose={onClose} title={`${SYMBOLOGY_INFO[b.symbology].name} ${b.value}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button></>}>
      <div className="space-y-3">
        <BarcodeImage symbology={b.symbology} value={b.value} height={90} className="flex justify-center" />
        <Field label="Name on the label"><Input maxLength={100} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Extra line (e.g. price)"><Input maxLength={60} value={f.extra} onChange={(e) => setF({ ...f, extra: e.target.value })} /></Field>
        <Field label="Batch"><Input maxLength={60} value={f.batch} onChange={(e) => setF({ ...f, batch: e.target.value })} /></Field>
        <Field label="Stock item" hint="Scanning this barcode in the app then updates this item's count."><ItemPicker value={item} onChange={setItem} /></Field>
      </div>
    </Modal>
  );
}

function Library({ initial }: { initial: { search: string; batch: string; linked: Filter["linked"] } }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>({ search: initial.search, symbology: "", batch: initial.batch, linked: initial.linked });
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Map<string, Barcode>>(new Map());
  const [allMatching, setAllMatching] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [editing, setEditing] = useState<Barcode | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [zipping, setZipping] = useState<"" | "png" | "svg">("");
  const q = { search: filter.search || undefined, symbology: filter.symbology || undefined, batch: filter.batch || undefined, linked: filter.linked ? filter.linked === "true" : undefined };
  const list = useQuery({ queryKey: ["barcodes", s.org?.id, "list", q, page], queryFn: () => api.barcodes({ ...q, page, pageSize: 50 }) });
  const setF = (p: Partial<Filter>) => { setFilter({ ...filter, ...p }); setPage(1); setAllMatching(false); };
  const rows = list.data?.items ?? [];
  const allOnPage = rows.length > 0 && rows.every((b) => sel.has(b.id));
  const toggle = (b: Barcode, v: boolean) => { const n = new Map(sel); if (v) n.set(b.id, b); else n.delete(b.id); setSel(n); setAllMatching(false); };
  const selection = allMatching ? { filter: q } : { ids: [...sel.keys()] };
  const count = allMatching ? list.data?.total ?? 0 : sel.size;
  const del = useMutation({
    mutationFn: () => api.deleteBarcodes([...sel.keys()]),
    onSuccess: (r) => { toast(`${r.deleted} deleted`); setSel(new Map()); setDeleting(false); qc.invalidateQueries({ queryKey: ["barcodes", s.org?.id] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const zip = async (format: "png" | "svg") => {
    setZipping(format);
    try { saveBlob(await api.barcodesZip({ ...selection, format }), `barcodes-${format}.zip`); } catch (e) { toast(errorMessage(e), "error"); } finally { setZipping(""); }
  };
  const one = async (b: Barcode, format: "png" | "svg") => {
    try { saveBlob(await api.barcodeImage(b.id, format), `${fileSafe(`${b.name ? `${b.name}-` : ""}${b.value}`)}.${format}`); } catch (e) { toast(errorMessage(e), "error"); }
  };

  return (
    <Card>
      <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_10rem_11rem_9rem]">
        <Input aria-label="Search barcodes" placeholder="Search value, name, price or batch" value={filter.search} onChange={(e) => setF({ search: e.target.value })} />
        <Select aria-label="Barcode type" value={filter.symbology} onChange={(e) => setF({ symbology: e.target.value as Symbology | "" })}>
          <option value="">All types</option>{SYMBOLOGIES.map((x) => <option key={x} value={x}>{SYMBOLOGY_INFO[x].name}</option>)}
        </Select>
        <Select aria-label="Linked to stock" value={filter.linked} onChange={(e) => setF({ linked: e.target.value as Filter["linked"] })}>
          <option value="">Linked or not</option><option value="true">Linked to stock</option><option value="false">Not linked</option>
        </Select>
        <Input aria-label="Batch" placeholder="Batch" value={filter.batch} onChange={(e) => setF({ batch: e.target.value })} />
      </div>
      {count > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-blue-50 p-2 text-sm">
          <span className="font-medium">{count.toLocaleString()} selected</span>
          {allOnPage && !allMatching && (list.data?.total ?? 0) > rows.length && <button className="text-blue-700 underline" onClick={() => setAllMatching(true)}>Select all {list.data!.total.toLocaleString()} matching</button>}
          <span className="flex-1" />
          <Button onClick={() => setPrinting(true)}>Print labels</Button>
          <Button variant="secondary" loading={zipping === "png"} onClick={() => zip("png")}>PNG (zip)</Button>
          <Button variant="secondary" loading={zipping === "svg"} onClick={() => zip("svg")}>SVG (zip)</Button>
          {s.can("qr:write") && !allMatching && <Button variant="danger" onClick={() => setDeleting(true)}>Delete</Button>}
          <Button variant="ghost" onClick={() => { setSel(new Map()); setAllMatching(false); }}>Clear</Button>
        </div>
      )}
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={() => list.refetch()} /> : rows.length === 0
        ? <Empty title={filter.search || filter.symbology || filter.batch || filter.linked ? "No barcodes match" : "No barcodes yet"}>Create one, import a spreadsheet or number a batch.</Empty>
        : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="w-8 py-2"><input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={(e) => { const n = new Map(sel); rows.forEach((b) => (e.target.checked ? n.set(b.id, b) : n.delete(b.id))); setSel(n); setAllMatching(false); }} /></th>
                    <th className="py-2">Barcode</th><th className="py-2">Name</th><th className="py-2">Stock item</th><th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((b) => (
                    <tr key={b.id} className="border-b border-slate-100 align-middle">
                      <td className="py-2"><input type="checkbox" aria-label={`Select ${b.value}`} checked={allMatching || sel.has(b.id)} onChange={(e) => toggle(b, e.target.checked)} /></td>
                      <td className="py-2 pr-3">
                        <BarcodeImage symbology={b.symbology} value={b.value} height={40} showText={false} />
                        <div className="mt-1 font-mono text-xs">{b.value} <Badge>{SYMBOLOGY_INFO[b.symbology].name}</Badge></div>
                      </td>
                      <td className="py-2 pr-3">{b.name ?? <span className="text-slate-400">—</span>}{b.extra && <div className="text-xs text-slate-500">{b.extra}</div>}{b.batch && <div className="text-xs text-slate-400">Batch: {b.batch}</div>}</td>
                      <td className="py-2 pr-3">{b.item ? <Link className="text-blue-700" to={`/codes/${b.item.qrId}`}>{b.item.name}</Link> : <span className="text-slate-400">—</span>}
                        {b.item?.kind === "stock" && <div className="text-xs text-slate-500">{b.item.quantity.toLocaleString()} {b.item.unit} · {b.item.qrName}</div>}</td>
                      <td className="whitespace-nowrap py-2 text-right">
                        <Button variant="ghost" onClick={() => one(b, "png")}>PNG</Button>
                        <Button variant="ghost" onClick={() => one(b, "svg")}>SVG</Button>
                        {s.can("qr:write") && <Button variant="ghost" onClick={() => setEditing(b)}>Edit</Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <Pagination page={page} pageSize={50} total={list.data!.total} onPage={setPage} />
              <Button variant="ghost" onClick={async () => { try { saveBlob(await api.barcodesCsv(q), "barcodes.csv"); } catch (e) { toast(errorMessage(e), "error"); } }}>Export CSV</Button>
            </div>
          </>
        )}
      {printing && <PrintLabels open onClose={() => setPrinting(false)} {...selection} sample={allMatching ? rows : [...sel.values()]} />}
      {editing && <EditBarcode b={editing} onClose={() => setEditing(null)} />}
      <Confirm open={deleting} title={`Delete ${sel.size} barcode${sel.size === 1 ? "" : "s"}?`} message="Printed labels keep their bars, but scanning them will no longer find anything in this workspace." confirmLabel="Delete" danger loading={del.isPending} onConfirm={() => del.mutate()} onClose={() => setDeleting(false)} />
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function CreateOne({ onCreated }: { onCreated: () => void }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [sym, setSym] = useState<Symbology>("code128");
  const [value, setValue] = useState("");
  const [name, setName] = useState("");
  const [extra, setExtra] = useState("");
  const [item, setItem] = useState<LinkableItem | null>(null);
  const [saved, setSaved] = useState<Barcode | null>(null);
  const [printing, setPrinting] = useState(false);
  const info = SYMBOLOGY_INFO[sym];
  const check = value.trim() ? checkBarcode(sym, value) : null;
  const m = useMutation({
    mutationFn: () => api.createBarcode({ symbology: sym, value, name, extra, itemId: item?.id ?? null }),
    onSuccess: (b) => { toast("Barcode saved"); setSaved(b); qc.invalidateQueries({ queryKey: ["barcodes", s.org?.id] }); onCreated(); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const download = async (format: "png" | "svg") => {
    if (!check?.ok) return;
    try { saveBlob(await api.renderBarcode(sym, check.value, format), `${fileSafe(`${name ? `${name}-` : ""}${check.value}`)}.${format}`); } catch (e) { toast(errorMessage(e), "error"); }
  };
  const reset = () => { setSaved(null); setValue(""); setName(""); setExtra(""); setItem(null); };
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <Card title="New barcode">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (check?.ok) m.mutate(); }}>
          <Field label="Type" hint={info.use}>
            <Select value={sym} onChange={(e) => { setSym(e.target.value as Symbology); setSaved(null); }}>
              {SYMBOLOGIES.map((x) => <option key={x} value={x}>{SYMBOLOGY_INFO[x].name} — {SYMBOLOGY_INFO[x].use}</option>)}
            </Select>
          </Field>
          {info.gtin && <Gs1Note compact />}
          <Field label={info.gtin ? "Number" : "Value"} hint={`${info.accepts}. Example: ${info.example}${info.gtin ? ". Leave off the last digit and we add the check digit." : ""}`}
            error={check && !check.ok ? check.error : null}>
            <Input value={value} inputMode={info.gtin ? "numeric" : "text"} maxLength={80} className="font-mono" placeholder={info.example} onChange={(e) => { setValue(e.target.value); setSaved(null); }} />
          </Field>
          {check?.ok && check.addedCheckDigit && <p className="text-sm text-green-700">Check digit added: <b className="font-mono">{check.value}</b></p>}
          {check?.ok && check.warning && <p className="text-sm text-amber-700">{check.warning}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name on the label (optional)"><Input maxLength={100} value={name} placeholder="e.g. Sugar 2kg, Delivery note" onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Extra line (optional)"><Input maxLength={60} value={extra} placeholder="e.g. KSh 230" onChange={(e) => setExtra(e.target.value)} /></Field>
          </div>
          <Field label="Link to a stock item (optional)" hint="Then scanning this barcode in the app shows the item and lets staff receive, issue or count it.">
            <ItemPicker value={item} onChange={setItem} />
          </Field>
          <div className="flex flex-wrap gap-2">
            {s.can("qr:write") && <Button type="submit" loading={m.isPending} disabled={!check?.ok || !!saved}>Save barcode</Button>}
            <Button type="button" variant="secondary" disabled={!check?.ok} onClick={() => download("png")}>Download PNG</Button>
            <Button type="button" variant="secondary" disabled={!check?.ok} onClick={() => download("svg")}>Download SVG</Button>
          </div>
        </form>
      </Card>
      <Card title="Preview">
        {check?.ok ? <BarcodeImage symbology={sym} value={check.value} height={130} className="flex justify-center" /> : <p className="py-10 text-center text-sm text-slate-500">Type a value to see the barcode.</p>}
        {name && check?.ok && <p className="mt-2 text-center text-sm font-semibold">{name}</p>}
        {extra && check?.ok && <p className="text-center text-sm">{extra}</p>}
        {saved && (
          <div className="mt-4 space-y-2 rounded-lg bg-green-50 p-3 text-sm text-green-900">
            <p>Saved. Print it on labels or paste the PNG/SVG into your documents.</p>
            <div className="flex gap-2"><Button onClick={() => setPrinting(true)}>Print labels</Button><Button variant="secondary" onClick={reset}>Make another</Button></div>
          </div>
        )}
        <p className="mt-4 text-xs text-slate-500">PNG works in Word, Excel and Google Docs. SVG stays sharp at any size for designers and printers.</p>
      </Card>
      {saved && printing && <PrintLabels open onClose={() => setPrinting(false)} ids={[saved.id]} sample={[saved]} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

const TEMPLATE_CSV = "Barcode,Name,Price,Type,SKU\nPKG-000001,Packing sheet 1,,Code 128,\n616123450001,Sugar 2kg,KSh 310,EAN-13,SUG-2\n";

function ImportCard({ bulkRows }: { bulkRows: number }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [f, setF] = useState<File | null>(null);
  const [sym, setSym] = useState<Symbology | "auto">("auto");
  const [batch, setBatch] = useState("");
  const [res, setRes] = useState<BarcodeImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (dryRun: boolean) => {
    if (!f) return;
    setBusy(true);
    try {
      const r = await api.importBarcodes(f, f.name, { symbology: sym, dryRun, batch: batch || undefined });
      setRes(r);
      if (!dryRun) { toast(`${r.created.toLocaleString()} barcodes created`); qc.invalidateQueries({ queryKey: ["barcodes", s.org?.id] }); }
    } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  return (
    <Card title="Import from Excel or CSV">
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">One barcode per row. Columns we read: <b>Barcode</b> (or Code, Value, EAN, GTIN), <b>Name</b>, <b>Price</b> (extra line), <b>Type</b> (Code 128, EAN-13, UPC-A, Code 39, ITF-14) and <b>SKU</b> to link each row to a stock item with that SKU.</p>
        <button type="button" className="text-blue-600 underline" onClick={() => saveBlob(new Blob([TEMPLATE_CSV], { type: "text/csv" }), "barcodes-template.csv")}>Download a template</button>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Type when the file has no Type column">
            <Select value={sym} onChange={(e) => setSym(e.target.value as Symbology | "auto")}>
              <option value="auto">Work it out (13 digits = EAN-13, 12 = UPC-A, 14 = ITF-14, else Code 128)</option>
              {SYMBOLOGIES.map((x) => <option key={x} value={x}>{SYMBOLOGY_INFO[x].name}</option>)}
            </Select>
          </Field>
          <Field label="Batch name (optional)" hint="Find and print them together later"><Input maxLength={60} value={batch} onChange={(e) => setBatch(e.target.value)} placeholder="e.g. December stock" /></Field>
        </div>
        <input ref={file} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="Spreadsheet" onChange={(e) => { setF(e.target.files?.[0] ?? null); setRes(null); }} />
        <p className="text-xs text-slate-500">Up to {limitText(bulkRows)} rows per file on your plan.</p>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={!f} loading={busy && !res} onClick={() => run(true)}>Check file</Button>
          {res?.dryRun && res.created > 0 && <Button loading={busy} onClick={() => run(false)}>Create {res.created.toLocaleString()} barcode{res.created === 1 ? "" : "s"}</Button>}
        </div>
        {res && (
          <div className="space-y-2 rounded-lg bg-slate-50 p-3">
            <p><b>{res.total.toLocaleString()}</b> rows · <b className="text-green-700">{res.created.toLocaleString()}</b> {res.dryRun ? "ready" : "created"} · {res.duplicates.toLocaleString()} already saved · <span className={res.errors.length ? "text-red-700" : ""}>{res.errors.length.toLocaleString()} with problems</span></p>
            {res.dryRun && res.preview.length > 0 && (
              <ul className="max-h-48 space-y-1 overflow-auto font-mono text-xs">
                {res.preview.slice(0, 20).map((p) => <li key={p.row}>Row {p.row}: {SYMBOLOGY_INFO[p.symbology].name} {p.value}{p.addedCheckDigit ? " (check digit added)" : ""}{p.name ? ` · ${p.name}` : ""}{p.item ? ` · 🔗 ${p.item}` : ""}</li>)}
              </ul>
            )}
            {res.errors.length > 0 && (
              <ul className="max-h-48 space-y-1 overflow-auto text-xs text-red-800">
                {res.errors.slice(0, 100).map((e) => <li key={e.row}>Row {e.row}{e.value ? ` (${e.value})` : ""}: {e.error}</li>)}
              </ul>
            )}
            {!res.dryRun && <Link className="text-blue-600" to={`/barcodes${batch ? `?batch=${encodeURIComponent(batch)}` : ""}`}>See them and print labels</Link>}
          </div>
        )}
      </div>
    </Card>
  );
}

function SequenceCard() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ symbology: "code128" as Symbology, prefix: "PKG-", start: 1, count: 100, digits: 6, name: "", extra: "", batch: "" });
  const preview = useMemo(() => {
    try {
      const all = sequenceValues(barcodeSequenceInput.parse({ ...f, count: Math.min(f.count, 20_000) }));
      return { ok: true as const, first: all[0]!, last: all[all.length - 1]!, n: all.length };
    } catch (e) { return { ok: false as const, error: (e as Error).message }; }
  }, [f]);
  const m = useMutation({
    mutationFn: () => api.barcodeSequence({ ...f, batch: f.batch || `${f.prefix}${f.start}` }),
    onSuccess: (r) => { toast(`${r.created.toLocaleString()} barcodes created${r.duplicates ? `, ${r.duplicates} already existed` : ""}`); qc.invalidateQueries({ queryKey: ["barcodes", s.org?.id] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const gtin = SYMBOLOGY_INFO[f.symbology].gtin;
  return (
    <Card title="Number a batch">
      <form className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <p className="text-slate-600">For packing sheets, delivery notes, files, cartons or new products: a prefix plus a running number.{gtin && " For retail types, use your GS1 company prefix and we add the check digits."}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Type"><Select value={f.symbology} onChange={(e) => { const sym = e.target.value as Symbology; setF({ ...f, symbology: sym, prefix: SYMBOLOGY_INFO[sym].gtin ? GS1_KENYA_PREFIX : f.prefix.replace(/^\d+$/, "PKG-") }); }}>{SYMBOLOGIES.map((x) => <option key={x} value={x}>{SYMBOLOGY_INFO[x].name}</option>)}</Select></Field>
          <Field label={gtin ? "GS1 company prefix" : "Prefix"}><Input className="font-mono" maxLength={40} value={f.prefix} onChange={(e) => setF({ ...f, prefix: e.target.value })} /></Field>
          <Field label="First number"><Input type="number" min={0} value={f.start} onChange={(e) => setF({ ...f, start: Math.max(0, Number(e.target.value) || 0) })} /></Field>
          <Field label="How many"><Input type="number" min={1} max={20000} value={f.count} onChange={(e) => setF({ ...f, count: Math.max(1, Number(e.target.value) || 1) })} /></Field>
          {!gtin && <Field label="Digits (zero padded)"><Input type="number" min={0} max={13} value={f.digits} onChange={(e) => setF({ ...f, digits: Math.max(0, Math.min(13, Number(e.target.value) || 0)) })} /></Field>}
          <Field label="Name on labels (optional)"><Input maxLength={100} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        </div>
        {preview.ok ? <p className="font-mono text-xs">{preview.first} … {preview.last} ({preview.n.toLocaleString()})</p> : <p className="text-red-700">{preview.error}</p>}
        <Button type="submit" loading={m.isPending} disabled={!preview.ok}>Create {preview.ok ? preview.n.toLocaleString() : ""} barcodes</Button>
      </form>
    </Card>
  );
}

function FromStockCard() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation({
    mutationFn: () => api.barcodesFromInventory({}),
    onSuccess: (r) => { toast(r.created ? `${r.created} barcodes made for your stock items` : "Every stock item already has a barcode"); qc.invalidateQueries({ queryKey: ["barcodes", s.org?.id] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  return (
    <Card title="Barcodes for your stock items">
      <p className="mb-3 text-sm text-slate-600">Give every tracked stock item and asset without a barcode a Code 128 barcode (its SKU, or its label code). Print them for shelves and bins, then staff scan them in the QR Nexus app to receive, issue or count.</p>
      <Button variant="secondary" loading={m.isPending} onClick={() => m.mutate()}>Make barcodes for stock items</Button>
    </Card>
  );
}

function Bulk({ bulkRows }: { bulkRows: number }) {
  if (bulkRows === 0) {
    return (
      <div className="space-y-6">
        <Card title="Bulk barcodes">
          <p className="text-sm text-slate-700">Importing hundreds of barcodes from Excel or CSV, and numbering batches, are on the Starter plan and above. You can still create barcodes one at a time.</p>
          <Link to="/billing"><Button className="mt-3">See plans</Button></Link>
        </Card>
        <FromStockCard />
      </div>
    );
  }
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <ImportCard bulkRows={bulkRows} />
      <div className="space-y-6"><SequenceCard /><FromStockCard /></div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

/** After a scan: what it is, and quick stock updates for linked items. */
export function ScanResultPanel({ code }: { code: string }) {
  const s = useSession();
  const toast = useToast();
  const [qty, setQty] = useState(1);
  const [msg, setMsg] = useState<string | null>(null);
  const look = useQuery({ queryKey: ["barcode-lookup", s.org?.id, code], queryFn: () => api.lookupBarcode(code) });
  const [item, setItem] = useState<BarcodeLookup["item"]>(null);
  const it = item ?? look.data?.item ?? null;
  const move = useMutation({
    mutationFn: (kind: "in" | "out" | "count") => api.barcodeStock(it!.id, { kind, qty }),
    onSuccess: (r) => { setMsg(r.message); setItem({ ...it!, quantity: r.item.quantity, low: r.item.low }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  if (look.isLoading) return <p className="text-sm text-slate-500">Looking it up…</p>;
  if (look.error) return null;
  const d = look.data!;
  if (!d.barcode && !it) return <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Not one of this workspace's barcodes or stock items.</p>;
  return (
    <div className="space-y-3 rounded-lg bg-green-50 p-3 text-sm text-green-950">
      {d.barcode && <p>Your barcode <b className="font-mono">{d.barcode.value}</b>{d.barcode.name ? <> · {d.barcode.name}</> : null}{d.barcode.extra ? <> · {d.barcode.extra}</> : null}</p>}
      {it ? (
        <>
          <p><Link className="font-semibold underline" to={`/codes/${it.qrId}`}>{it.name}</Link> in {it.qrName}{it.kind === "stock" ? <> · <b>{it.quantity.toLocaleString()} {it.unit}</b>{it.low && <Badge tone="amber">Low</Badge>}</> : it.status ? ` · ${it.status.replace("_", " ")}` : ""}</p>
          {it.kind === "stock" && s.can("qr:write") && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Quantity"><Input type="number" min={0} className="w-28" value={qty} onChange={(e) => setQty(Math.max(0, Number(e.target.value) || 0))} /></Field>
              <Button loading={move.isPending && move.variables === "in"} disabled={qty < 1} onClick={() => move.mutate("in")}>Receive</Button>
              <Button variant="secondary" loading={move.isPending && move.variables === "out"} disabled={qty < 1} onClick={() => move.mutate("out")}>Issue</Button>
              <Button variant="secondary" loading={move.isPending && move.variables === "count"} onClick={() => move.mutate("count")}>Set count</Button>
            </div>
          )}
          {msg && <p className="font-medium">{msg}</p>}
        </>
      ) : <p>Not linked to a stock item. <Link className="underline" to={`/barcodes?search=${encodeURIComponent(d.barcode!.value)}`}>Link it</Link> to update stock by scanning.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export default function Barcodes() {
  const s = useSession();
  const [params, setParams] = useSearchParams();
  const tab = (["create", "bulk"] as const).find((t) => t === params.get("tab")) ?? "library";
  const sum = useQuery({ queryKey: ["barcodes", s.org?.id, "summary"], queryFn: () => api.barcodeSummary() });
  const d = sum.data;
  const tabs = [["library", "Barcodes"], ["create", "Create"], ["bulk", "Bulk & import"]] as const;
  return (
    <>
      <PageHeader title="Barcodes" subtitle="Striped barcodes for papers, packing sheets, shelves, cartons and products. Print them on labels, paste them into documents, and scan them in the app to update stock." />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label="Saved barcodes" value={d ? d.total.toLocaleString() : "…"} sub={d ? `of ${limitText(d.limit)} on your plan` : undefined} />
        <Stat label="Linked to stock" value={d ? d.linked.toLocaleString() : "…"} />
        <Stat label="Retail (EAN / UPC / ITF)" value={d ? ((d.bySymbology.ean13 ?? 0) + (d.bySymbology.upca ?? 0) + (d.bySymbology.itf14 ?? 0)).toLocaleString() : "…"} />
        <Stat label="Internal (Code 128 / 39)" value={d ? ((d.bySymbology.code128 ?? 0) + (d.bySymbology.code39 ?? 0)).toLocaleString() : "…"} />
      </div>
      {tab !== "create" && <div className="mb-6"><Gs1Note /></div>}
      <div className="mb-6 flex gap-1 border-b border-slate-200" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setParams(id === "library" ? {} : { tab: id })}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{label}</button>
        ))}
      </div>
      {tab === "library" && <Library key={params.toString()} initial={{ search: params.get("search") ?? "", batch: params.get("batch") ?? "", linked: params.get("linked") === "true" ? "true" : "" }} />}
      {tab === "create" && <CreateOne onCreated={() => sum.refetch()} />}
      {tab === "bulk" && (d ? <Bulk bulkRows={d.bulkRows} /> : <Loading />)}
    </>
  );
}

