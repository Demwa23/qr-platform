import { POLL_KIND_LABELS, POLL_MAX_OPTIONS, POLL_QUESTION_KINDS, emptyQuestion, type PollQuestionKind } from "@qr/shared";
import { Button, Field, Input, Select, Textarea } from "./ui";
import { useOrg } from "./OrgRefs";

type Q = { id: string; kind: PollQuestionKind; label: string; options: string[]; required: boolean; ratingMax: number };

/** Question builder for poll / feedback codes. Question ids stay stable across edits so results stay attached. */
export function PollBuilder({ value, onChange, errors, showErrors }: { value: Record<string, any>; onChange: (v: Record<string, any>) => void; errors: Record<string, string>; showErrors: boolean }) {
  const org = useOrg();
  const maxQuestions = org.data?.plan.limits.pollQuestions ?? 50;
  const questions: Q[] = value.questions ?? [];
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const setQ = (i: number, patch: Partial<Q>) => set("questions", questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...questions];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    set("questions", next);
  };
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const atLimit = maxQuestions >= 0 && questions.length >= maxQuestions;

  return (
    <div className="space-y-5">
      <Field label="Poll title" error={err("title")}><Input value={value.title ?? ""} maxLength={150} placeholder="Monday team meeting" onChange={(e) => set("title", e.target.value)} /></Field>
      <Field label="Intro (optional)" hint="Shown above the questions."><Textarea rows={2} maxLength={1000} value={value.description ?? ""} onChange={(e) => set("description", e.target.value)} /></Field>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-slate-700">Questions</div>
          <div className="text-xs text-slate-500">{questions.length}{maxQuestions >= 0 ? ` of ${maxQuestions}` : ""} on your plan</div>
        </div>
        {questions.map((q, i) => {
          const choice = q.kind === "single" || q.kind === "multiple";
          const p = `questions.${i}`;
          return (
            <div key={q.id} className="space-y-3 rounded-lg border border-slate-200 p-3" data-testid="poll-question">
              <div className="grid gap-2 sm:grid-cols-[1fr_220px]">
                <Field label={`Question ${i + 1}`} error={err(`${p}.label`)}>
                  <Input value={q.label} maxLength={300} placeholder={q.kind === "rating" ? "How useful was today's meeting?" : "Which day works best?"} onChange={(e) => setQ(i, { label: e.target.value })} />
                </Field>
                <Field label="Answer type">
                  <Select value={q.kind} onChange={(e) => {
                    const kind = e.target.value as PollQuestionKind;
                    const nowChoice = kind === "single" || kind === "multiple";
                    setQ(i, { kind, options: nowChoice ? (q.options.length >= 2 ? q.options : ["", ""]) : [] });
                  }}>
                    {POLL_QUESTION_KINDS.map((k) => <option key={k} value={k}>{POLL_KIND_LABELS[k]}</option>)}
                  </Select>
                </Field>
              </div>
              {choice && (
                <div className="space-y-2">
                  {q.options.map((o, oi) => (
                    <div key={oi} className="flex gap-2">
                      <span className="mt-2 text-slate-400" aria-hidden>{q.kind === "single" ? "○" : "☐"}</span>
                      <Input aria-label={`Option ${oi + 1}`} value={o} maxLength={120} placeholder={`Option ${oi + 1}`} onChange={(e) => setQ(i, { options: q.options.map((x, k) => (k === oi ? e.target.value : x)) })} />
                      <Button variant="ghost" aria-label={`Remove option ${oi + 1}`} disabled={q.options.length <= 2} onClick={() => setQ(i, { options: q.options.filter((_, k) => k !== oi) })}>✕</Button>
                    </div>
                  ))}
                  {err(`${p}.options`) && <p className="text-xs text-red-600">{err(`${p}.options`)}</p>}
                  <Button variant="secondary" disabled={q.options.length >= POLL_MAX_OPTIONS} onClick={() => setQ(i, { options: [...q.options, ""] })}>+ Add option</Button>
                </div>
              )}
              {q.kind === "rating" && (
                <Field label="Scale">
                  <Select value={q.ratingMax ?? 5} onChange={(e) => setQ(i, { ratingMax: Number(e.target.value) })}>
                    {[3, 5, 7, 10].map((n) => <option key={n} value={n}>1 to {n}</option>)}
                  </Select>
                </Field>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={q.required !== false} onChange={(e) => setQ(i, { required: e.target.checked })} /> Required</label>
                <div className="flex gap-1">
                  <Button variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
                  <Button variant="ghost" aria-label="Move down" disabled={i === questions.length - 1} onClick={() => move(i, 1)}>↓</Button>
                  <Button variant="ghost" aria-label={`Remove question ${i + 1}`} disabled={questions.length <= 1} onClick={() => set("questions", questions.filter((_, j) => j !== i))}>Remove</Button>
                </div>
              </div>
            </div>
          );
        })}
        {showErrors && errors.questions && !Object.keys(errors).some((k) => k.startsWith("questions.")) && <p className="text-xs text-red-600">{errors.questions}</p>}
        <Button variant="secondary" disabled={atLimit} onClick={() => set("questions", [...questions, emptyQuestion("single")])}>+ Add question</Button>
        {atLimit && <p className="text-xs text-slate-500">Your plan allows {maxQuestions} questions per poll. Upgrade for more.</p>}
      </div>

      <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-sm">
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={value.acceptingResponses !== false} onChange={(e) => set("acceptingResponses", e.target.checked)} />
          <span><b>Accepting responses</b><br /><span className="text-slate-600">Turn off to close the poll. The page then says it's closed.</span></span></label>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={value.oneResponsePerDevice !== false} onChange={(e) => set("oneResponsePerDevice", e.target.checked)} />
          <span><b>One answer per phone</b><br /><span className="text-slate-600">Turn off for a shared tablet or kiosk.</span></span></label>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={!!value.showResultsToParticipants} onChange={(e) => set("showResultsToParticipants", e.target.checked)} />
          <span><b>Show results to participants</b><br /><span className="text-slate-600">After answering they see the totals for choice and rating questions. Text answers stay private to you.</span></span></label>
      </div>
      <Field label="Thank-you message (optional)"><Input value={value.thankYouMessage ?? ""} maxLength={300} placeholder="Thanks! See you next week." onChange={(e) => set("thankYouMessage", e.target.value)} /></Field>
    </div>
  );
}
