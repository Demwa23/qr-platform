import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useSession } from "../lib/session";
import { fmtDateTime } from "../lib/util";

/** Bell with unread count; opens a panel of recent notifications (plan, billing, security, usage, support). */
export function NotificationBell() {
  const s = useSession();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const count = useQuery({ queryKey: ["unread", s.user?.id, s.org?.id], queryFn: () => api.unreadCount(), refetchInterval: 60_000, enabled: !!s.user });
  const list = useQuery({ queryKey: ["notifications", s.user?.id, s.org?.id], queryFn: () => api.notifications(), enabled: open });
  const read = useMutation({ mutationFn: (b: { ids?: number[]; all?: boolean }) => api.markRead(b), onSuccess: () => { qc.invalidateQueries({ queryKey: ["unread"] }); qc.invalidateQueries({ queryKey: ["notifications"] }); } });
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  const n = count.data?.unread ?? 0;
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="relative rounded-lg p-2 hover:bg-slate-100" aria-label={`Notifications${n ? `, ${n} unread` : ""}`} aria-expanded={open}>
        <span aria-hidden>🔔</span>
        {n > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-red-600 px-1 text-center text-[11px] font-semibold leading-5 text-white">{n > 99 ? "99+" : n}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 max-w-[90vw] rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-2"><span className="font-semibold">Notifications</span>{n > 0 && <button className="text-xs text-blue-600" onClick={() => read.mutate({ all: true })}>Mark all read</button>}</div>
          <ul className="max-h-96 divide-y overflow-auto">
            {list.isLoading && <li className="p-4 text-sm text-slate-500">Loading…</li>}
            {list.data?.items.length === 0 && <li className="p-4 text-sm text-slate-500">You're all caught up.</li>}
            {list.data?.items.map((x) => {
              const body = <><div className={`text-sm ${x.readAt ? "text-slate-600" : "font-semibold"}`}>{x.title}</div><div className="text-xs text-slate-500">{x.body}</div><div className="mt-0.5 text-[11px] text-slate-400">{fmtDateTime(x.createdAt)}</div></>;
              const onClick = () => { if (!x.readAt) read.mutate({ ids: [x.id] }); setOpen(false); };
              return <li key={x.id} className={x.readAt ? "" : "bg-blue-50/50"}>{x.link?.startsWith("/") ? <Link to={x.link} onClick={onClick} className="block px-4 py-3 hover:bg-slate-50">{body}</Link> : <button onClick={onClick} className="block w-full px-4 py-3 text-left hover:bg-slate-50">{body}</button>}</li>;
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
