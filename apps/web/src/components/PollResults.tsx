import { pct, type PollQuestionResult, type PollResults } from "@qr/shared";
import { fmtDateTime, fmtNum } from "../lib/util";

/** Bars for one question. `big` is the projector layout. */
export function QuestionResult({ q, big }: { q: PollQuestionResult; big?: boolean }) {
  const top = Math.max(0, ...q.options.map((o) => o.count));
  return (
    <div>
      <div className={`flex items-baseline justify-between gap-3 ${big ? "mb-4" : "mb-2"}`}>
        <h3 className={big ? "text-2xl font-bold lg:text-3xl" : "font-semibold"}>{q.label}</h3>
        <span className={`whitespace-nowrap ${big ? "text-lg text-slate-400" : "text-xs text-slate-500"}`}>{fmtNum(q.answered)} answer{q.answered === 1 ? "" : "s"}</span>
      </div>
      {q.kind === "rating" && (
        <div className={big ? "mb-4 text-5xl font-extrabold text-blue-400" : "mb-2 text-2xl font-bold text-blue-700"}>
          {q.average != null ? q.average.toFixed(1) : "—"}<span className={big ? "text-2xl text-slate-400" : "text-sm text-slate-500"}> / {q.options.length}</span>
        </div>
      )}
      {q.kind !== "text" ? (
        <div className={q.kind === "rating" ? "flex items-end gap-1" : "space-y-2"} style={q.kind === "rating" ? { height: big ? 160 : 80 } : undefined}>
          {q.options.map((o) => q.kind === "rating" ? (
            <div key={o.label} className="flex h-full flex-1 flex-col items-center justify-end" title={`${o.label}: ${o.count}`}>
              <span className={big ? "text-base text-slate-300" : "text-[10px] text-slate-500"}>{o.count || ""}</span>
              <div className={`w-full rounded-t ${big ? "bg-blue-500" : "bg-blue-600"}`} style={{ height: `${top ? (o.count / top) * 100 : 0}%`, minHeight: o.count ? 4 : 1 }} />
              <span className={big ? "mt-1 text-lg" : "mt-0.5 text-xs text-slate-600"}>{o.label}</span>
            </div>
          ) : (
            <div key={o.label}>
              <div className={`flex justify-between gap-3 ${big ? "text-xl" : "text-sm"}`}>
                <span className="min-w-0 break-words">{o.label}</span>
                <span className="whitespace-nowrap font-semibold">{pct(o.count, q.answered)}% <span className={big ? "text-slate-400" : "text-slate-500"}>({fmtNum(o.count)})</span></span>
              </div>
              <div className={`mt-1 overflow-hidden rounded-full ${big ? "h-5 bg-slate-700" : "h-2.5 bg-slate-100"}`}>
                <div className={`h-full rounded-full transition-all duration-700 ${o.count === top && top > 0 ? (big ? "bg-blue-400" : "bg-blue-600") : big ? "bg-blue-600" : "bg-blue-400"}`} style={{ width: `${pct(o.count, q.answered)}%` }} />
              </div>
            </div>
          ))}
        </div>
      ) : q.texts.length ? (
        <ul className={`space-y-2 overflow-y-auto ${big ? "max-h-[50vh] text-xl" : "max-h-72 text-sm"}`}>
          {q.texts.map((t, i) => (
            <li key={`${t.at}-${i}`} className={`rounded-lg px-3 py-2 ${big ? "bg-slate-800" : "bg-slate-50"}`}>
              <span className="whitespace-pre-line break-words">{t.text}</span>
              {!big && <span className="ml-2 text-xs text-slate-400">{fmtDateTime(t.at)}</span>}
            </li>
          ))}
        </ul>
      ) : <p className={big ? "text-xl text-slate-400" : "text-sm text-slate-500"}>No text answers yet.</p>}
    </div>
  );
}

export function PollSummary({ results }: { results: PollResults }) {
  return (
    <div className="space-y-6">
      {results.questions.map((q) => <div key={q.id} className="rounded-lg border border-slate-200 p-4"><QuestionResult q={q} /></div>)}
    </div>
  );
}
