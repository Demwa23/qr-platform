import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useSession } from "../lib/session";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader, Select, Textarea, useToast } from "../components/ui";
import { useOrg } from "../components/OrgRefs";
import { errorMessage, fmtDateTime } from "../lib/util";

export const TICKET_TONE = { open: "blue", pending: "amber", resolved: "green", closed: "slate" } as const;
const CATEGORIES = [["general", "General question"], ["billing", "Billing & payments"], ["technical", "Technical problem"], ["account", "Account & team"], ["feature", "Feature request"]];

export function SupportList() {
  const s = useSession();
  const org = useOrg();
  const t = useQuery({ queryKey: ["tickets", s.user?.id], queryFn: () => api.tickets() });
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader title="Support" subtitle={org.data?.plan.limits.prioritySupport ? "Your plan includes priority support: we answer your tickets first." : "We usually reply within one business day."}
        actions={<><Link to="/help"><Button variant="secondary">Help centre</Button></Link><Button onClick={() => setOpen(true)}>+ New request</Button></>} />
      {open && <NewTicket onClose={() => setOpen(false)} />}
      {t.isLoading ? <Loading /> : t.error ? <ErrorBox error={t.error} /> : !t.data!.items.length ? (
        <Empty title="No support requests yet" action={<Button onClick={() => setOpen(true)}>Contact support</Button>}>Check the <Link to="/help" className="text-blue-600">help centre</Link> for quick answers, or send us a request.</Empty>
      ) : (
        <Card>
          <ul className="divide-y">{t.data!.items.map((x) => (
            <li key={x.id}><Link to={`/support/${x.id}`} className="flex items-center justify-between gap-3 py-3 hover:bg-slate-50">
              <span><span className="font-medium">#{x.number} {x.subject}</span><span className="block text-xs text-slate-500">{x.category} · updated {fmtDateTime(x.updatedAt)}</span></span>
              <span className="flex gap-1">{x.priority === "high" && <Badge tone="violet">priority</Badge>}<Badge tone={TICKET_TONE[x.status]}>{x.status}</Badge></span>
            </Link></li>))}
          </ul>
        </Card>
      )}
    </>
  );
}

function NewTicket({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const [f, setF] = useState({ subject: "", category: "general", body: "" });
  const m = useMutation({ mutationFn: () => api.openTicket(f), onSuccess: (t) => { toast(`Request #${t.number} sent. We'll email you when we reply.`); qc.invalidateQueries({ queryKey: ["tickets"] }); onClose(); nav(`/support/${t.id}`); }, onError: (e) => toast(errorMessage(e), "error") });
  return (
    <Card title="New support request" className="mb-6">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <div className="grid gap-4 sm:grid-cols-[1fr_220px]">
          <Field label="Subject"><Input required minLength={3} maxLength={200} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
          <Field label="Topic"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        </div>
        <Field label="How can we help?" hint="Include the code name or short link if it's about a specific code. Never send passwords or M-Pesa PINs."><Textarea required minLength={10} maxLength={10000} rows={6} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <div className="flex gap-2"><Button type="submit" loading={m.isPending}>Send</Button><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button></div>
      </form>
    </Card>
  );
}

export function SupportDetail() {
  const { id } = useParams();
  const toast = useToast();
  const t = useQuery({ queryKey: ["ticket", id], queryFn: () => api.ticket(id!) });
  const [reply, setReply] = useState("");
  const m = useMutation({ mutationFn: () => api.replyTicket(id!, reply), onSuccess: () => { setReply(""); t.refetch(); }, onError: (e) => toast(errorMessage(e), "error") });
  if (t.isLoading) return <Loading />;
  if (t.error) return <ErrorBox error={t.error} />;
  const x = t.data!;
  return (
    <>
      <PageHeader title={`#${x.number} ${x.subject}`} subtitle={<><Link to="/support" className="text-blue-600 hover:underline">← Support</Link> · <Badge tone={TICKET_TONE[x.status]}>{x.status}</Badge> · {x.category}</>} />
      <div className="space-y-3">{x.messages?.map((m) => (
        <div key={m.id} className={`max-w-3xl rounded-xl border p-4 ${m.isStaff ? "border-blue-200 bg-blue-50" : "ml-auto border-slate-200 bg-white"}`}>
          <div className="mb-1 text-xs text-slate-500">{m.isStaff ? "QR Nexus support" : m.authorName ?? "You"} · {fmtDateTime(m.createdAt)}</div>
          <div className="whitespace-pre-wrap text-sm">{m.body}</div>
        </div>))}
      </div>
      {x.status !== "closed" && (
        <form className="mt-6 max-w-3xl space-y-2" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
          <Textarea required rows={4} maxLength={10000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write a reply…" aria-label="Reply" />
          <Button type="submit" loading={m.isPending} disabled={!reply.trim()}>Send reply</Button>
        </form>
      )}
    </>
  );
}
