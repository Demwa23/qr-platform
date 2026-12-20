import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Product, ProductMedia, ProductSpec } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Confirm, Empty, ErrorBox, Field, Input, Loading, PageHeader, Pagination, QrPreview, Select, Textarea, useToast } from "../components/ui";
import { useOrg, useOrgRefs } from "../components/OrgRefs";
import { UpgradePrompt } from "../components/Plans";
import { AuthImage, downloadFile } from "../components/AuthFile";
import { errorMessage, fmtDate, fmtNum, isPlanLimit, limitText } from "../lib/util";

const STATUS_TONE = { draft: "amber", published: "green", archived: "slate" } as const;

export function ProductList() {
  const s = useSession();
  const org = useOrg();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("search") ?? "");
  const q = { search: params.get("search") || undefined, status: params.get("status") || undefined, page: Number(params.get("page") ?? 1), pageSize: 20 };
  const set = (k: string, v?: string) => { const p = new URLSearchParams(window.location.search); if (v) p.set(k, v); else p.delete(k); if (k !== "page") p.delete("page"); setParams(p, { replace: true }); };
  useEffect(() => { const t = setTimeout(() => { if ((params.get("search") ?? "") !== search) set("search", search || undefined); }, 300); return () => clearTimeout(t); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [search]);
  const list = useQuery({ queryKey: ["products", s.org?.id, q], queryFn: () => api.products(q), placeholderData: keepPreviousData });
  const max = org.data?.plan.limits.maxProducts ?? -1;
  const used = org.data?.usage.products ?? list.data?.total ?? 0;
  const atLimit = max >= 0 && used >= max;

  return (
    <>
      <PageHeader title="Products" subtitle={`Give each product a scannable page with photos, specs, documents and where to buy. ${org.data ? `${fmtNum(used)} of ${limitText(max)} used.` : ""}`}
        actions={s.can("qr:write") && (atLimit ? <Link to="/billing"><Button>Upgrade for more products</Button></Link> : <Link to="/products/new"><Button>+ New product</Button></Link>)} />
      {atLimit && <div className="mb-4"><UpgradePrompt title={`Your plan includes ${limitText(max)} product page${max === 1 ? "" : "s"}`}>Upgrade to Starter or Business to add more products.</UpgradePrompt></div>}
      <div className="mb-4 flex flex-wrap gap-2">
        <Input className="max-w-xs" placeholder="Search name, SKU, barcode…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search products" />
        <Select className="max-w-[10rem]" value={q.status ?? ""} onChange={(e) => set("status", e.target.value || undefined)} aria-label="Status">
          <option value="">All statuses</option><option value="published">Published</option><option value="draft">Draft</option><option value="archived">Archived</option>
        </Select>
      </div>
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={() => list.refetch()} /> : !list.data!.items.length ? (
        <Empty title={q.search || q.status ? "No products match" : "No products yet"} action={!q.search && !atLimit && s.can("qr:write") ? <Link to="/products/new"><Button>Add your first product</Button></Link> : undefined}>
          Customers scan the code on the packaging and see the product details, manuals and where to buy.
        </Empty>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {list.data!.items.map((p) => (
              <Link key={p.id} to={`/products/${p.id}`} className="flex gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:border-blue-400">
                <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-slate-100">{p.images[0] ? <AuthImage fileId={p.images[0].fileId} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-2xl text-slate-300">▣</div>}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><span className="truncate font-semibold">{p.name}</span><Badge tone={STATUS_TONE[p.status]}>{p.status}</Badge></div>
                  <div className="truncate text-xs text-slate-500">{[p.brand, p.sku && `SKU ${p.sku}`, p.category].filter(Boolean).join(" · ") || "—"}</div>
                  <div className="mt-1 text-xs text-slate-500">{p.qrId ? `${fmtNum(p.scans ?? 0)} scans · ${fmtNum(p.viewCount)} page views` : "No QR code yet"}</div>
                </div>
              </Link>
            ))}
          </div>
          <Pagination page={q.page} pageSize={q.pageSize} total={list.data!.total} onPage={(p) => set("page", String(p))} />
        </>
      )}
    </>
  );
}

type Form = Omit<Product, "id" | "images" | "documents" | "qrId" | "shortUrl" | "scans" | "viewCount" | "createdAt" | "updatedAt">;
const EMPTY: Form = {
  name: "", description: "", productCode: null, sku: null, barcode: null, brand: null, category: null, manufacturer: null, specs: [], price: null, currency: "KES",
  websiteUrl: null, purchaseUrl: null, warranty: null, contact: {}, theme: { primaryColor: "#1d4ed8", showLogo: true }, status: "published", branchId: null, clientId: null, campaignId: null,
};
const toForm = (p: Product): Form => { const { id: _i, images: _im, documents: _d, qrId: _q, shortUrl: _s, scans: _sc, viewCount: _v, createdAt: _c, updatedAt: _u, ...f } = p; return f; };
const clean = (f: Form): Partial<Product> => {
  const t = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
  const contact = Object.fromEntries(Object.entries(f.contact).filter(([, v]) => v && String(v).trim()));
  return {
    ...f, productCode: t(f.productCode), sku: t(f.sku), barcode: t(f.barcode), brand: t(f.brand), category: t(f.category), manufacturer: t(f.manufacturer),
    websiteUrl: t(f.websiteUrl), purchaseUrl: t(f.purchaseUrl), warranty: t(f.warranty), contact, specs: f.specs.filter((s) => s.label.trim() && s.value.trim()),
    branchId: f.branchId || null, clientId: f.clientId || null, campaignId: f.campaignId || null,
  };
};

export function ProductEditor() {
  const { id } = useParams();
  const isNew = !id || id === "new";
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const refs = useOrgRefs();
  const org = useOrg();
  const prod = useQuery({ queryKey: ["product", id], queryFn: () => api.product(id!), enabled: !isNew });
  const [f, setF] = useState<Form>(EMPTY);
  const [del, setDel] = useState(false);
  const [planErr, setPlanErr] = useState<string | null>(null);
  const [pending, setPending] = useState<File[]>([]);
  useEffect(() => { if (prod.data) setF(toForm(prod.data)); }, [prod.data]);
  const canEdit = s.can("qr:write");
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((cur) => ({ ...cur, [k]: v }));
  const txt = (k: "productCode" | "sku" | "barcode" | "brand" | "category" | "manufacturer" | "websiteUrl" | "purchaseUrl" | "warranty") => ({ value: f[k] ?? "", onChange: (e: { target: { value: string } }) => set(k, e.target.value), disabled: !canEdit });

  const save = useMutation({
    mutationFn: async () => {
      if (!isNew) return api.updateProduct(id!, clean(f));
      const created = await api.createProduct(clean(f));
      if (!pending.length) return created;
      // Upload the photos/logo picked before the product existed, in the order chosen (first = cover).
      try { for (const file of pending) await api.addProductMedia(created.id, file, file.name, "image"); }
      catch (e) { toast(`Product created, but a photo failed to upload: ${errorMessage(e)}`, "error"); }
      setPending([]);
      return api.product(created.id);
    },
    onSuccess: (p) => { toast(isNew ? (p.images.length ? "Product created. Create its QR code next." : "Product created. Add photos and a QR code next.") : "Product saved"); qc.invalidateQueries({ queryKey: ["products"] }); qc.setQueryData(["product", p.id], p); if (isNew) navigate(`/products/${p.id}`, { replace: true }); },
    onError: (e) => (isPlanLimit(e) ? setPlanErr(errorMessage(e)) : toast(errorMessage(e), "error")),
  });
  const remove = useMutation({ mutationFn: () => api.deleteProduct(id!), onSuccess: () => { toast("Product deleted"); qc.invalidateQueries({ queryKey: ["products"] }); navigate("/products"); }, onError: (e) => toast(errorMessage(e), "error") });
  const makeQr = useMutation({ mutationFn: () => api.createProductQr(id!), onSuccess: () => { toast("QR code created"); prod.refetch(); qc.invalidateQueries({ queryKey: ["qr"] }); }, onError: (e) => (isPlanLimit(e) ? setPlanErr(errorMessage(e)) : toast(errorMessage(e), "error")) });

  if (!isNew && prod.isLoading) return <Loading />;
  if (!isNew && prod.error) return <ErrorBox error={prod.error} />;
  const p = prod.data;

  return (
    <>
      <PageHeader title={isNew ? "New product" : f.name || "Product"} subtitle={<Link to="/products" className="text-blue-600 hover:underline">← All products</Link>}
        actions={canEdit && <><Button loading={save.isPending} disabled={!f.name.trim()} onClick={() => save.mutate()}>{isNew ? "Create product" : "Save changes"}</Button>{!isNew && <Button variant="ghost" onClick={() => setDel(true)}>Delete</Button>}</>} />
      {planErr && <div className="mb-4"><UpgradePrompt title="Plan limit reached">{planErr}</UpgradePrompt></div>}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Product details">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><Field label="Product name"><Input required maxLength={160} value={f.name} onChange={(e) => set("name", e.target.value)} disabled={!canEdit} /></Field></div>
              <div className="sm:col-span-2"><Field label="Description"><Textarea rows={4} maxLength={5000} value={f.description} onChange={(e) => set("description", e.target.value)} disabled={!canEdit} /></Field></div>
              <Field label="Brand"><Input maxLength={120} {...txt("brand")} /></Field>
              <Field label="Category"><Input maxLength={120} {...txt("category")} /></Field>
              <Field label="Manufacturer"><Input maxLength={160} {...txt("manufacturer")} /></Field>
              <Field label="Product code"><Input maxLength={80} {...txt("productCode")} /></Field>
              <Field label="SKU" hint="Unique within your workspace"><Input maxLength={80} {...txt("sku")} /></Field>
              <Field label="Barcode (EAN/UPC)"><Input maxLength={64} {...txt("barcode")} /></Field>
              <Field label="Price"><Input type="number" min={0} step="0.01" value={f.price ?? ""} onChange={(e) => set("price", e.target.value === "" ? null : Number(e.target.value))} disabled={!canEdit} /></Field>
              <Field label="Currency"><Select value={f.currency} onChange={(e) => set("currency", e.target.value)} disabled={!canEdit}>{["KES", "USD", "UGX", "TZS", "RWF", "EUR", "GBP"].map((c) => <option key={c}>{c}</option>)}</Select></Field>
              <Field label="Product website"><Input type="url" placeholder="https://" {...txt("websiteUrl")} /></Field>
              <Field label="Where to buy"><Input type="url" placeholder="https://" {...txt("purchaseUrl")} /></Field>
              <div className="sm:col-span-2"><Field label="Warranty information"><Textarea rows={2} maxLength={1000} {...txt("warranty")} /></Field></div>
            </div>
          </Card>
          <Card title="Specifications" actions={canEdit && <Button variant="ghost" onClick={() => set("specs", [...f.specs, { label: "", value: "" }])}>+ Add row</Button>}>
            {!f.specs.length ? <p className="text-sm text-slate-500">Add rows like "Weight: 500 g" or "Ingredients".</p> : (
              <div className="space-y-2">{f.specs.map((sp: ProductSpec, i) => (
                <div key={i} className="flex gap-2">
                  <Input placeholder="Label" maxLength={80} value={sp.label} disabled={!canEdit} onChange={(e) => set("specs", f.specs.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                  <Input placeholder="Value" maxLength={300} value={sp.value} disabled={!canEdit} onChange={(e) => set("specs", f.specs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                  {canEdit && <Button variant="ghost" aria-label="Remove row" onClick={() => set("specs", f.specs.filter((_, j) => j !== i))}>✕</Button>}
                </div>))}
              </div>
            )}
          </Card>
          <Card title="Customer contact">
            <div className="grid gap-4 sm:grid-cols-2">
              {(["phone", "whatsapp", "email", "website", "address"] as const).map((k) => (
                <Field key={k} label={k === "whatsapp" ? "WhatsApp" : k[0].toUpperCase() + k.slice(1)}>
                  <Input type={k === "email" ? "email" : k === "website" ? "url" : "text"} maxLength={300} value={f.contact[k] ?? ""} disabled={!canEdit} onChange={(e) => set("contact", { ...f.contact, [k]: e.target.value })} />
                </Field>
              ))}
            </div>
          </Card>
          {isNew && canEdit && <PendingPhotos files={pending} onChange={setPending} />}
          {!isNew && p && <MediaCard product={p} kind="image" canEdit={canEdit} onChange={() => prod.refetch()} />}
          {!isNew && p && <MediaCard product={p} kind="document" canEdit={canEdit} onChange={() => prod.refetch()} />}
        </div>
        <div className="space-y-6">
          <Card title="Publishing">
            <div className="space-y-4">
              <Field label="Status" hint="Draft and archived pages are hidden from the public."><Select value={f.status} disabled={!canEdit} onChange={(e) => set("status", e.target.value as Form["status"])}><option value="published">Published</option><option value="draft">Draft</option><option value="archived">Archived</option></Select></Field>
              <Field label="Page colour"><Input type="color" value={f.theme.primaryColor ?? "#1d4ed8"} disabled={!canEdit} onChange={(e) => set("theme", { ...f.theme, primaryColor: e.target.value })} className="h-10 w-20 p-1" /></Field>
              <div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.theme.showLogo !== false} disabled={!canEdit} onChange={(e) => set("theme", { ...f.theme, showLogo: e.target.checked })} /> Show our company logo on the page</label>
                <p className="mt-1 text-xs text-slate-500">{org.data?.plan.limits.customBranding
                  ? <>Your company logo is set in <Link to="/settings" className="text-blue-600 hover:underline">Settings → Landing page branding</Link>. For a product logo, add it under Photos & logo.</>
                  : <>A company logo on product pages needs the Business plan (<Link to="/billing" className="text-blue-600 hover:underline">upgrade</Link>). You can still add a product logo under Photos & logo on any plan.</>}</p>
              </div>
              {refs.campaignsEnabled && refs.campaigns.length > 0 && <Field label="Campaign"><Select value={f.campaignId ?? ""} disabled={!canEdit} onChange={(e) => set("campaignId", e.target.value || null)}><option value="">None</option>{refs.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>}
              {refs.branches.length > 0 && <Field label="Branch"><Select value={f.branchId ?? ""} disabled={!canEdit} onChange={(e) => set("branchId", e.target.value || null)}>{!s.scope?.branchIds && <option value="">Whole organisation</option>}{refs.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>}
              {refs.clients.length > 0 && <Field label="Client"><Select value={f.clientId ?? ""} disabled={!canEdit} onChange={(e) => set("clientId", e.target.value || null)}>{!s.scope?.clientIds && <option value="">None</option>}{refs.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>}
            </div>
          </Card>
          {!isNew && p && (
            <Card title="QR code">
              {p.qrId && p.shortUrl ? (
                <div className="space-y-3 text-center">
                  <QrPreview content={p.shortUrl} size={180} className="mx-auto" />
                  <a href={p.shortUrl} target="_blank" rel="noreferrer" className="block break-all text-sm text-blue-600 hover:underline">{p.shortUrl}</a>
                  <div className="text-sm text-slate-500">{fmtNum(p.scans ?? 0)} scans · {fmtNum(p.viewCount)} page views</div>
                  <Link to={`/codes/${p.qrId}`}><Button variant="secondary" className="w-full">Design, download & analytics</Button></Link>
                </div>
              ) : (
                <div className="space-y-3 text-sm text-slate-600">
                  <p>Create a dynamic QR code that opens this product's page. You can print it on packaging, shelves and flyers.</p>
                  {canEdit && <Button className="w-full" loading={makeQr.isPending} onClick={() => makeQr.mutate()}>Create QR code</Button>}
                </div>
              )}
            </Card>
          )}
          {!isNew && p && <p className="text-xs text-slate-400">Created {fmtDate(p.createdAt)} · updated {fmtDate(p.updatedAt)}</p>}
        </div>
      </div>
      <Confirm open={del} onClose={() => setDel(false)} danger title="Delete this product?" confirmLabel="Delete" loading={remove.isPending} onConfirm={() => remove.mutate()}
        message="Its page stops working. The QR code stays in your list but will show an unavailable page until you point it elsewhere." />
    </>
  );
}

function MediaCard({ product, kind, canEdit, onChange }: { product: Product; kind: "image" | "document"; canEdit: boolean; onChange: () => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const items: ProductMedia[] = kind === "image" ? product.images : product.documents;
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try { for (const file of Array.from(files)) await api.addProductMedia(product.id, file, file.name, kind); toast(`${files.length} file(s) uploaded`); onChange(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  };
  const remove = async (m: ProductMedia) => { try { await api.removeProductMedia(product.id, m.id); onChange(); } catch (e) { toast(errorMessage(e), "error"); } };
  const move = async (i: number, d: -1 | 1) => {
    const ids = items.map((m) => m.id); const j = i + d; if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try { await api.orderProductMedia(product.id, ids); onChange(); } catch (e) { toast(errorMessage(e), "error"); }
  };
  return (
    <Card title={kind === "image" ? "Photos & logo" : "Manuals & documents"} actions={canEdit && (
      <>
        <input ref={input} type="file" hidden multiple accept={kind === "image" ? "image/png,image/jpeg,image/webp" : "application/pdf"} onChange={(e) => upload(e.target.files)} />
        <Button variant="secondary" loading={busy} onClick={() => input.current?.click()}>{kind === "image" ? "Upload photos or logo" : "Upload PDF"}</Button>
      </>)}>
      {!items.length ? <p className="text-sm text-slate-500">{kind === "image" ? "Add product photos or the product's logo. PNG, JPEG or WebP up to 5 MB each. The first image is the cover shown at the top of the page." : "PDF manuals, data sheets or certificates up to 15 MB each."}</p> : kind === "image" ? (
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">{items.map((m, i) => (
          <div key={m.id} className="group relative overflow-hidden rounded-lg border">
            <AuthImage fileId={m.fileId} alt={m.label ?? m.filename} className="aspect-square w-full object-cover" />
            {canEdit && <div className="absolute inset-x-0 bottom-0 flex justify-between bg-white/90 p-1 text-xs">
              <button onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move left">◀</button>
              <button onClick={() => remove(m)} className="text-red-600">Remove</button>
              <button onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label="Move right">▶</button>
            </div>}
          </div>))}
        </div>
      ) : (
        <ul className="divide-y text-sm">{items.map((m) => (
          <li key={m.id} className="flex items-center justify-between py-2">
            <button type="button" onClick={() => downloadFile(m.fileId, m.filename).catch((e) => toast(errorMessage(e), "error"))} className="text-left text-blue-600 hover:underline">📄 {m.label || m.filename}</button>
            <span className="flex items-center gap-3 text-xs text-slate-500">{(m.sizeBytes / 1024 / 1024).toFixed(1)} MB{canEdit && <button className="text-red-600" onClick={() => remove(m)}>Remove</button>}</span>
          </li>))}
        </ul>
      )}
    </Card>
  );
}

/** Photo/logo picker for a product that hasn't been created yet: files are uploaded right after "Create product". */
function PendingPhotos({ files, onChange }: { files: File[]; onChange: (f: File[]) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => { const u = files.map((f) => URL.createObjectURL(f)); setUrls(u); return () => u.forEach((x) => URL.revokeObjectURL(x)); }, [files]);
  const add = (list: FileList | null) => {
    if (!list?.length) return;
    const ok: File[] = [];
    for (const file of Array.from(list)) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) toast(`${file.name}: use a PNG, JPEG or WebP image`, "error");
      else if (file.size > 5 * 1024 * 1024) toast(`${file.name}: images must be under 5 MB`, "error");
      else ok.push(file);
    }
    onChange([...files, ...ok].slice(0, 10));
    if (input.current) input.current.value = "";
  };
  return (
    <Card title="Photos & logo" actions={<>
      <input ref={input} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" aria-label="Choose product photos or logo" onChange={(e) => add(e.target.files)} />
      <Button variant="secondary" onClick={() => input.current?.click()}>Upload photos or logo</Button>
    </>}>
      {!files.length ? <p className="text-sm text-slate-500">Add product photos or the product's logo. PNG, JPEG or WebP up to 5 MB each. The first image is the cover. They upload when you create the product.</p> : (
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">{files.map((file, i) => (
          <div key={`${file.name}-${i}`} className="relative overflow-hidden rounded-lg border">
            {urls[i] && <img src={urls[i]} alt={file.name} className="aspect-square w-full object-cover" />}
            <div className="absolute inset-x-0 bottom-0 flex justify-center bg-white/90 p-1 text-xs"><button type="button" onClick={() => onChange(files.filter((_, j) => j !== i))} className="text-red-600">Remove</button></div>
          </div>))}
        </div>
      )}
    </Card>
  );
}
