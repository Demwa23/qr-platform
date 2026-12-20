import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cardNumber, type LoyaltyMember, type QrCode } from "@qr/shared";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Pagination, QrPreview, Select, Stat, Textarea, useToast } from "../components/ui";
import { api, useSession } from "../lib/session";
import { errorMessage, fmtDateTime, slug } from "../lib/util";
import { Check, ExportButton, StaffPinCard } from "./common";

type V = Record<string, any>;

export function LoyaltyForm({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  return (
    <div className="space-y-4">
      <Field label="Shop or programme name" error={err("title")}><Input value={value.title ?? ""} maxLength={100} placeholder="e.g. Mama Oliech Coffee Club" onChange={(e) => set("title", e.target.value)} /></Field>
      <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
        <Field label="Stamps for a reward" error={err("stampsRequired")}><Input type="number" min={2} max={30} value={value.stampsRequired ?? 10} onChange={(e) => set("stampsRequired", e.target.value === "" ? "" : Number(e.target.value))} /></Field>
        <Field label="Reward" error={err("reward")}><Input value={value.reward ?? ""} maxLength={120} placeholder="e.g. A free coffee" onChange={(e) => set("reward", e.target.value)} /></Field>
      </div>
      <Field label="Description (optional)" error={err("description")}><Textarea rows={2} maxLength={300} value={value.description ?? ""} placeholder="Get a stamp every time you buy a coffee." onChange={(e) => set("description", e.target.value)} /></Field>
      <Field label="Stamps per card per day" hint="Stops one card being stamped many times in a day, even with the PIN.">
        <Select value={value.maxStampsPerDay ?? 1} onChange={(e) => set("maxStampsPerDay", Number(e.target.value))}>{[1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}</Select>
      </Field>
      <Check checked={value.acceptingMembers !== false} onChange={(v) => set("acceptingMembers", v)} title="New customers can join">Existing cards keep working when this is off.</Check>
      <Field label="Terms (optional)" error={err("terms")}><Input value={value.terms ?? ""} maxLength={300} placeholder="One reward per visit. Not exchangeable for cash." onChange={(e) => set("terms", e.target.value)} /></Field>
      <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Customers scan the code once and enter their phone number to get a card on their phone. At the counter, staff open the customer's card and add a stamp with the staff PIN you set on the code page, or find the customer here by phone number.</p>
    </div>
  );
}

function Stamps({ have, need }: { have: number; need: number }) {
  return <span className="inline-flex flex-wrap gap-0.5" aria-label={`${have} of ${need} stamps`}>{Array.from({ length: need }, (_, i) => <span key={i} className={`inline-block h-3 w-3 rounded-full ${i < have ? "bg-emerald-500" : "bg-slate-200"}`} />)}</span>;
}

function MemberRow({ qr, m, need, editable }: { qr: QrCode; m: LoyaltyMember; need: number; editable: boolean }) {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const events = useQuery({ queryKey: ["loyalty", s.org?.id, qr.id, "events", m.id], queryFn: () => api.loyaltyMemberEvents(qr.id, m.id), enabled: open });
  const act = useMutation({
    mutationFn: (a: "stamp" | "redeem") => api.loyaltyAction(qr.id, m.id, a),
    onSuccess: (r, a) => { qc.invalidateQueries({ queryKey: ["loyalty", s.org?.id, qr.id] }); toast(a === "redeem" ? "Reward redeemed" : r.rewardReady ? "Stamp added. The reward is ready!" : "Stamp added"); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  return (
    <li className="border-t border-slate-100 py-3 text-sm" data-testid="member-row">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button className="min-w-0 text-left" onClick={() => setOpen(!open)}>
          <div className="flex flex-wrap items-center gap-2"><b>{m.name || "Member"}</b><span className="text-slate-500">#{cardNumber(m.number)} · {m.phone}</span>{m.rewardReady && <Badge tone="green">Reward ready</Badge>}</div>
          <div className="mt-1 flex items-center gap-2"><Stamps have={Math.min(m.stamps, need)} need={need} /><span className="text-xs text-slate-500">{m.stamps}/{need}{m.lastVisitAt ? ` · last visit ${fmtDateTime(m.lastVisitAt)}` : ""}</span></div>
        </button>
        {editable && (
          <div className="flex gap-2">
            {m.rewardReady && <Button loading={act.isPending && act.variables === "redeem"} onClick={() => act.mutate("redeem")}>Redeem reward</Button>}
            <Button variant="secondary" loading={act.isPending && act.variables === "stamp"} onClick={() => act.mutate("stamp")}>+ Stamp</Button>
          </div>
        )}
      </div>
      {open && (
        <div className="mt-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
          <p>{m.lifetimeStamps} stamps in total · {m.rewardsRedeemed} reward{m.rewardsRedeemed === 1 ? "" : "s"} redeemed · joined {fmtDateTime(m.createdAt)}</p>
          {events.isLoading ? <Loading /> : events.data && <ul className="mt-2 space-y-0.5">{events.data.items.map((e) => <li key={e.id}>{fmtDateTime(e.createdAt)}: {e.kind === "redeem" ? "reward redeemed" : `${e.count} stamp${e.count === 1 ? "" : "s"}`} {e.via === "pin" ? "at the counter (PIN)" : `from the dashboard${e.byName ? ` by ${e.byName}` : ""}`}</li>)}</ul>}
        </div>
      )}
    </li>
  );
}

export function LoyaltyTab({ qr }: { qr: QrCode }) {
  const s = useSession();
  const need = Number((qr.payload as V)?.stampsRequired ?? 10);
  const [search, setSearch] = useState("");
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState(1);
  const sum = useQuery({ queryKey: ["loyalty", s.org?.id, qr.id, "summary"], queryFn: () => api.loyaltySummary(qr.id), refetchInterval: 20_000 });
  const list = useQuery({ queryKey: ["loyalty", s.org?.id, qr.id, "list", search, ready, page], queryFn: () => api.loyaltyMembers(qr.id, { search: search || undefined, ready: ready || undefined, page, pageSize: 25 }), refetchInterval: 20_000 });
  const d = sum.data;
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div className="space-y-6">
        <Card><QrPreview content={qr.encodedContent} style={qr.style} size={240} className="mx-auto" /><p className="mt-3 text-center text-sm text-slate-600">Put it at the counter. Customers scan it once to join.</p></Card>
        <div className="grid grid-cols-2 gap-4">
          <Stat label="Members" value={d?.members ?? "…"} sub={d ? (d.membersLimit < 0 ? `${d.newThisMonth} new this month` : `of ${d.membersLimit.toLocaleString()} · ${d.newThisMonth} new`) : undefined} />
          <Stat label="Stamps today" value={d?.stampsToday ?? "…"} sub={d ? `${d.stampsThisMonth} this month` : undefined} />
          <Stat label="Rewards ready" value={d?.rewardsReady ?? "…"} />
          <Stat label="Redeemed" value={d?.rewardsRedeemedThisMonth ?? "…"} sub="this month" />
        </div>
        <StaffPinCard qrId={qr.id} purpose="Staff type this PIN on a customer's card to add a stamp or hand over a reward. Without a PIN, stamps can only be added here." />
        <ExportButton file={`${slug(qr.name)}-members.csv`} fetcher={() => api.loyaltyMembersCsv(qr.id)} />
      </div>
      <Card title="Members" actions={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ready} onChange={(e) => { setReady(e.target.checked); setPage(1); }} />Reward ready</label>}>
        <Input aria-label="Search members" placeholder="Search by phone, name or card number" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="mb-2" />
        {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : list.data!.items.length === 0
          ? <p className="py-8 text-center text-slate-600">{search || ready ? "No members match." : <>No members yet. Scan the code to join: <code>{qr.shortUrl}</code></>}</p>
          : <><ul>{list.data!.items.map((m) => <MemberRow key={m.id} qr={qr} m={m} need={need} editable={s.can("qr:write")} />)}</ul><Pagination page={page} pageSize={25} total={list.data!.total} onPage={setPage} /></>}
      </Card>
    </div>
  );
}
