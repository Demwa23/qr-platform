import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, useSession } from "../lib/session";
import { ErrorBox, Loading, QrPreview } from "../components/ui";
import { QuestionResult } from "../components/PollResults";
import { fmtNum } from "../lib/util";

/** Full-screen live results for a projector or shared screen. Refreshes every few seconds. */
export default function PollPresent() {
  const { id = "" } = useParams();
  const s = useSession();
  const qr = useQuery({ queryKey: ["qr", s.org?.id, id], queryFn: () => api.getQr(id) });
  const res = useQuery({ queryKey: ["qr", s.org?.id, id, "poll"], queryFn: () => api.pollResults(id), refetchInterval: 3000, refetchIntervalInBackground: true, enabled: qr.data?.type === "poll" });
  const [idx, setIdx] = useState<number | "all">(0);
  const count = res.data?.questions.length ?? 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") setIdx((i) => (i === "all" ? 0 : Math.min(count - 1, i + 1)));
      if (e.key === "ArrowLeft" || e.key === "PageUp") setIdx((i) => (i === "all" ? 0 : Math.max(0, i - 1)));
      if (e.key.toLowerCase() === "a") setIdx((i) => (i === "all" ? 0 : "all"));
      if (e.key.toLowerCase() === "f") toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [count]);

  if (qr.isLoading) return <Loading />;
  if (qr.error) return <div className="p-6"><ErrorBox error={qr.error} onRetry={() => qr.refetch()} /></div>;
  if (qr.data!.type !== "poll") return <div className="p-6">This code is not a poll. <Link className="text-blue-600" to={`/codes/${id}`}>Back</Link></div>;
  const code = qr.data!;
  const payload = code.payload as any;
  const r = res.data;
  const current = typeof idx === "number" ? r?.questions[Math.min(idx, Math.max(0, count - 1))] : null;
  const host = code.shortUrl?.replace(/^https?:\/\//, "");

  return (
    <div className="min-h-screen bg-slate-900 text-white">
      <div className="mx-auto grid min-h-screen max-w-[1600px] gap-8 p-6 lg:grid-cols-[minmax(280px,380px)_1fr] lg:p-10">
        <aside className="flex flex-col items-center gap-4 text-center lg:sticky lg:top-10 lg:self-start">
          <div className="text-sm uppercase tracking-widest text-slate-400">Scan to answer</div>
          <div className="rounded-2xl bg-white p-4"><QrPreview content={code.encodedContent} style={code.style} size={300} /></div>
          <div className="break-all font-mono text-lg text-slate-300">{host}</div>
          <div className="mt-2">
            <div className="text-6xl font-extrabold tabular-nums" aria-live="polite">{fmtNum(r?.total ?? 0)}</div>
            <div className="text-slate-400">response{r?.total === 1 ? "" : "s"}</div>
          </div>
          {payload.acceptingResponses === false && <div className="rounded-full bg-amber-500/20 px-4 py-1 text-amber-300">Poll closed</div>}
        </aside>
        <main className="min-w-0">
          <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-3xl font-extrabold lg:text-5xl">{payload.title}</h1>
              {payload.description && <p className="mt-2 max-w-3xl text-lg text-slate-300">{payload.description}</p>}
            </div>
            <div className="flex flex-wrap gap-2 text-sm">
              {count > 1 && <>
                <button className="rounded-lg bg-slate-800 px-3 py-2 hover:bg-slate-700 disabled:opacity-40" disabled={idx === 0} onClick={() => setIdx((i) => (i === "all" ? 0 : Math.max(0, i - 1)))} aria-label="Previous question">←</button>
                <span className="px-2 py-2 text-slate-400">{typeof idx === "number" ? `${idx + 1} / ${count}` : "All"}</span>
                <button className="rounded-lg bg-slate-800 px-3 py-2 hover:bg-slate-700 disabled:opacity-40" disabled={idx === count - 1} onClick={() => setIdx((i) => (i === "all" ? 0 : Math.min(count - 1, i + 1)))} aria-label="Next question">→</button>
                <button className="rounded-lg bg-slate-800 px-3 py-2 hover:bg-slate-700" onClick={() => setIdx((i) => (i === "all" ? 0 : "all"))}>{idx === "all" ? "One at a time" : "Show all"}</button>
              </>}
              <button className="rounded-lg bg-slate-800 px-3 py-2 hover:bg-slate-700" onClick={toggleFullscreen}>Full screen</button>
              <Link to={`/codes/${id}`} className="rounded-lg bg-slate-800 px-3 py-2 hover:bg-slate-700">Exit</Link>
            </div>
          </div>
          {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} /> : idx === "all" ? (
            <div className="grid gap-6 xl:grid-cols-2">{r!.questions.map((q) => <section key={q.id} className="rounded-2xl bg-slate-800/60 p-6"><QuestionResult q={q} big /></section>)}</div>
          ) : current ? <section className="rounded-2xl bg-slate-800/60 p-6 lg:p-10"><QuestionResult q={current} big /></section> : null}
          <p className="mt-6 text-sm text-slate-500">Updates live every few seconds. Keys: ← → to switch questions, A for all, F for full screen.</p>
        </main>
      </div>
    </div>
  );
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen?.().catch(() => {});
}
