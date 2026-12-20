import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { complaintRef, FEEDBACK_CONTACT_LABELS, FEEDBACK_CONTACT_MODES, FEEDBACK_STATUS_LABELS, FEEDBACK_STATUSES, type FeedbackEntry, type FeedbackStatus, type QrCode } from "@qr/shared";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Pagination, QrPreview, Select, Stat, Textarea, useToast } from "../components/ui";
import { api, useSession } from "../lib/session";
import { errorMessage, fmtDateTime, slug } from "../lib/util";
import { Check, ExportButton, quotaText } from "./common";

type V = Record<string, any>;

export function ReviewForm({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const [cats, setCats] = useState<string>((value.categories ?? []).join(", "));
  useEffect(() => setCats((value.categories ?? []).join(", ")), [JSON.stringify(value.categories)]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-4">
      <Field label="Business or branch name" error={err("title")}><Input value={value.title ?? ""} maxLength={100} placeholder="e.g. Java House Kimathi Street" onChange={(e) => set("title", e.target.value)} /></Field>
      <Field label="Question" error={err("question")}><Input value={value.question ?? ""} maxLength={150} onChange={(e) => set("question", e.target.value)} /></Field>
      <Field label="Topics (optional)" error={err("categories")} hint="Comma separated, e.g. Service, Food, Cleanliness. Customers pick one so you can see which area needs work.">
        <Input value={cats} onChange={(e) => setCats(e.target.value)} onBlur={() => set("categories", cats.split(",").map((c) => c.trim()).filter(Boolean))} />
      </Field>
      <Check checked={value.allowComplaints !== false} onChange={(v) => set("allowComplaints", v)} title="Let customers report a problem">Complaints get a reference number and a tracking link, and alert owners and admins straight away.</Check>
      <Field label="Contact details">
        <Select value={value.askContact ?? "low_ratings"} onChange={(e) => set("askContact", e.target.value)}>{FEEDBACK_CONTACT_MODES.map((m) => <option key={m} value={m}>{FEEDBACK_CONTACT_LABELS[m]}</option>)}</Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
        <Field label="Public review link (optional)" error={err("publicReviewUrl")} hint="e.g. your Google review link. Shown after a high rating."><Input type="url" value={value.publicReviewUrl ?? ""} placeholder="https://g.page/r/…/review" onChange={(e) => set("publicReviewUrl", e.target.value)} /></Field>
        <Field label="Show it from"><Select value={value.publicReviewMinRating ?? 4} onChange={(e) => set("publicReviewMinRating", Number(e.target.value))}>{[3, 4, 5].map((n) => <option key={n} value={n}>{n} stars up</option>)}</Select></Field>
      </div>
      <Field label="Alert me about ratings of" hint="Owners and admins get an in-app notice and email (at most one an hour per code).">
        <Select value={value.alertAtOrBelow ?? 2} onChange={(e) => set("alertAtOrBelow", Number(e.target.value))}>
          <option value={0}>Never</option>{[1, 2, 3].map((n) => <option key={n} value={n}>{n} star{n === 1 ? "" : "s"} or less</option>)}
        </Select>
      </Field>
      <Check checked={value.acceptingFeedback !== false} onChange={(v) => set("acceptingFeedback", v)} title="Collecting feedback" />
      <Field label="Thank-you message (optional)"><Input value={value.thankYouMessage ?? ""} maxLength={300} onChange={(e) => set("thankYouMessage", e.target.value)} /></Field>
    </div>
  );
}

const stars = (n: number | null) => (n == null ? "" : "★".repeat(n) + "☆".repeat(5 - n));

function EntryRow({ qr, e, editable }: { qr: QrCode; e: FeedbackEntry; editable: boolean }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [resp, setResp] = useState(e.response ?? "");
  const [note, setNote] = useState(e.internalNote ?? "");
  const save = useMutation({
    mutationFn: (b: { status?: FeedbackStatus; response?: string; internalNote?: string }) => api.updateFeedback(qr.id, e.id, b),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["feedback", s.org?.id, qr.id] }); toast("Saved"); },
    onError: (x) => toast(errorMessage(x), "error"),
  });
  const complaint = e.kind === "complaint";
  return (
    <li className="border-t border-slate-100 py-3 text-sm" data-testid="feedback-row">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {complaint ? <Badge tone="red">Complaint {complaintRef(e.reference)}</Badge> : <span className="text-amber-500" aria-label={`${e.rating} stars`}>{stars(e.rating)}</span>}
            {e.category && <Badge>{e.category}</Badge>}
            <span className="text-xs text-slate-500">{fmtDateTime(e.createdAt)}</span>
          </div>
          {e.comment && <p className="mt-1 whitespace-pre-line text-slate-800">{e.comment}</p>}
          {(e.name || e.phone || e.email) && <p className="mt-1 text-xs text-slate-600">{[e.name, e.phone, e.email].filter(Boolean).join(" · ")}</p>}
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={e.status === "resolved" ? "green" : e.status === "in_progress" ? "amber" : "blue"}>{FEEDBACK_STATUS_LABELS[e.status]}</Badge>
          {editable && <Button variant="ghost" onClick={() => setOpen(!open)}>{open ? "Close" : complaint ? "Follow up" : "Note"}</Button>}
        </div>
      </div>
      {open && (
        <div className="mt-3 space-y-3 rounded-lg bg-slate-50 p-3">
          {complaint && <Field label="Reply to the customer" hint="Shown on their tracking page."><Textarea rows={2} maxLength={1000} value={resp} onChange={(x) => setResp(x.target.value)} /></Field>}
          <Field label="Internal note (staff only)"><Textarea rows={2} maxLength={2000} value={note} onChange={(x) => setNote(x.target.value)} /></Field>
          <div className="flex flex-wrap gap-2">
            {FEEDBACK_STATUSES.map((st) => <Button key={st} variant={st === e.status ? "primary" : "secondary"} loading={save.isPending && save.variables?.status === st} onClick={() => save.mutate({ status: st, ...(complaint ? { response: resp } : {}), internalNote: note })}>{st === e.status ? "Save" : `Save as ${FEEDBACK_STATUS_LABELS[st].toLowerCase()}`}</Button>)}
          </div>
        </div>
      )}
    </li>
  );
}

export function ReviewsTab({ qr }: { qr: QrCode }) {
  const s = useSession();
  const [filter, setFilter] = useState<{ kind?: "review" | "complaint"; status?: FeedbackStatus; rating?: number }>({});
  const [page, setPage] = useState(1);
  const sum = useQuery({ queryKey: ["feedback", s.org?.id, qr.id, "summary"], queryFn: () => api.feedbackSummary(qr.id), refetchInterval: 15_000 });
  const list = useQuery({ queryKey: ["feedback", s.org?.id, qr.id, "list", filter, page], queryFn: () => api.feedback(qr.id, { ...filter, page, pageSize: 25 }), refetchInterval: 15_000 });
  const d = sum.data;
  const maxBar = d ? Math.max(1, ...Object.values(d.distribution)) : 1;
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div className="space-y-6">
        <Card><QrPreview content={qr.encodedContent} style={qr.style} size={240} className="mx-auto" /><p className="mt-3 text-center text-sm text-slate-600">Print it on receipts, tables or the counter.</p></Card>
        <div className="grid grid-cols-2 gap-4">
          <Stat label="Average rating" value={d?.averageRating != null ? `${d.averageRating.toFixed(1)} ★` : "—"} sub={d ? `${d.reviews} review${d.reviews === 1 ? "" : "s"}` : undefined} />
          <Stat label="Happy customers" value={d?.happyPercent != null ? `${d.happyPercent}%` : "—"} sub="rated 4 or 5" />
          <Stat label="Open complaints" value={d?.openComplaints ?? "…"} sub={d ? `${d.complaints} in total` : undefined} />
          <Stat label="This month" value={d?.thisMonth ?? "…"} sub={d ? quotaText(d.thisMonth, d.limit) : undefined} />
        </div>
        {d && (
          <Card title="Ratings">
            <div className="space-y-1">{([5, 4, 3, 2, 1] as const).map((n) => (
              <button key={n} className="flex w-full items-center gap-2 text-sm" onClick={() => { setFilter({ kind: "review", rating: n }); setPage(1); }}>
                <span className="w-8 text-amber-500">{n}★</span><span className="h-2 flex-1 rounded bg-slate-100"><span className="block h-2 rounded bg-amber-400" style={{ width: `${(d.distribution[n] / maxBar) * 100}%` }} /></span><span className="w-8 text-right text-slate-600">{d.distribution[n]}</span>
              </button>
            ))}</div>
            {d.byCategory.length > 0 && <div className="mt-4 space-y-1 text-sm">{d.byCategory.map((c) => <div key={c.category} className="flex justify-between"><span>{c.category}</span><span className="text-slate-600">{c.average != null ? `${c.average.toFixed(1)} ★ · ` : ""}{c.count}</span></div>)}</div>}
          </Card>
        )}
        <ExportButton file={`${slug(qr.name)}-feedback.csv`} fetcher={() => api.feedbackCsv(qr.id)} />
      </div>
      <Card title="Inbox" actions={
        <div className="flex gap-2">
          <Select aria-label="Type" value={filter.kind ?? ""} onChange={(e) => { setFilter({ ...filter, kind: (e.target.value || undefined) as any, rating: undefined }); setPage(1); }} className="w-auto"><option value="">All</option><option value="review">Reviews</option><option value="complaint">Complaints</option></Select>
          <Select aria-label="Status" value={filter.status ?? ""} onChange={(e) => { setFilter({ ...filter, status: (e.target.value || undefined) as any }); setPage(1); }} className="w-auto"><option value="">Any status</option>{FEEDBACK_STATUSES.map((x) => <option key={x} value={x}>{FEEDBACK_STATUS_LABELS[x]}</option>)}</Select>
        </div>}>
        {filter.rating && <p className="mb-2 text-sm">Showing {filter.rating}-star reviews · <button className="text-blue-600" onClick={() => setFilter({})}>show all</button></p>}
        {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : list.data!.items.length === 0
          ? <p className="py-8 text-center text-slate-600">Nothing here yet. Scan the code to try it: <code>{qr.shortUrl}</code></p>
          : <><ul>{list.data!.items.map((e) => <EntryRow key={e.id} qr={qr} e={e} editable={s.can("qr:write")} />)}</ul><Pagination page={page} pageSize={25} total={list.data!.total} onPage={setPage} /></>}
      </Card>
    </div>
  );
}
