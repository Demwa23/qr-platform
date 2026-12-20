import { z } from "zod";

/**
 * Poll / feedback codes. The questions live in the code's payload (so they are edited like any dynamic code);
 * participants' answers are stored separately, one row per submission.
 */

export const POLL_QUESTION_KINDS = ["single", "multiple", "rating", "text"] as const;
export type PollQuestionKind = (typeof POLL_QUESTION_KINDS)[number];

export const POLL_KIND_LABELS: Record<PollQuestionKind, string> = {
  single: "Multiple choice (one answer)",
  multiple: "Checkboxes (several answers)",
  rating: "Rating scale",
  text: "Short text",
};

export const POLL_MAX_QUESTIONS = 50;
export const POLL_MAX_OPTIONS = 20;
export const POLL_TEXT_MAX = 1000;

export const pollQuestion = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9]{4,16}$/, "Invalid question id"),
    kind: z.enum(POLL_QUESTION_KINDS),
    label: z.string().trim().min(1, "Enter the question").max(300),
    options: z.array(z.string().trim().min(1, "Options can't be empty").max(120)).max(POLL_MAX_OPTIONS).optional().default([]),
    required: z.boolean().optional().default(true),
    /** Highest value of a rating scale (1..ratingMax). */
    ratingMax: z.number().int().min(3).max(10).optional().default(5),
  })
  .superRefine((q, ctx) => {
    if (q.kind === "single" || q.kind === "multiple") {
      if (q.options.length < 2) ctx.addIssue({ code: "custom", path: ["options"], message: "Add at least two options" });
      const seen = new Set<string>();
      for (const o of q.options) {
        const k = o.toLowerCase();
        if (seen.has(k)) ctx.addIssue({ code: "custom", path: ["options"], message: `"${o}" is listed twice` });
        seen.add(k);
      }
    }
  })
  .transform((q) => (q.kind === "single" || q.kind === "multiple" ? q : { ...q, options: [] }));

export type PollQuestion = z.infer<typeof pollQuestion>;

export const pollPayload = z
  .object({
    title: z.string().trim().min(1, "Enter a title").max(150),
    description: z.string().max(1000).optional().default(""),
    questions: z.array(pollQuestion).min(1, "Add at least one question").max(POLL_MAX_QUESTIONS),
    /** Turn off to close the poll; the page then says it is closed. */
    acceptingResponses: z.boolean().optional().default(true),
    /** One answer per phone/browser. Turn off for kiosks or a shared tablet. */
    oneResponsePerDevice: z.boolean().optional().default(true),
    /** Show participants the choice/rating totals after they answer (text answers are never shown publicly). */
    showResultsToParticipants: z.boolean().optional().default(false),
    thankYouMessage: z.string().max(300).optional().default(""),
  })
  .superRefine((p, ctx) => {
    const ids = new Set<string>();
    p.questions.forEach((q, i) => {
      if (ids.has(q.id)) ctx.addIssue({ code: "custom", path: ["questions", i, "id"], message: "Duplicate question id" });
      ids.add(q.id);
    });
  });

export type PollPayload = z.infer<typeof pollPayload>;

/** A random id for a new question (letters and digits, stable across edits so results stay attached). */
export function newQuestionId(): string {
  const chars = "abcdefghijkmnpqrstuvwxyz23456789";
  let s = "";
  for (let i = 0; i < 8; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function emptyQuestion(kind: PollQuestionKind = "single"): Record<string, unknown> {
  return { id: newQuestionId(), kind, label: "", options: kind === "single" || kind === "multiple" ? ["", ""] : [], required: true, ratingMax: 5 };
}

/** Answers as stored: question id → chosen option (single), options (multiple), number (rating) or text. */
export type PollAnswers = Record<string, string | string[] | number>;

/**
 * Validate raw answers against the questions. Raw values may come from an HTML form (strings / string arrays)
 * or JSON. Returns the cleaned answers, or field errors keyed by question id.
 */
export function checkPollAnswers(questions: PollQuestion[], raw: Record<string, unknown>): { answers: PollAnswers; errors: Record<string, string> } {
  const answers: PollAnswers = {};
  const errors: Record<string, string> = {};
  const list = (v: unknown): string[] => (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => String(x).trim()).filter(Boolean);
  for (const q of questions) {
    const v = raw[q.id];
    switch (q.kind) {
      case "single": {
        const vals = list(v);
        if (!vals.length) break;
        if (vals.length > 1 || !q.options.includes(vals[0])) { errors[q.id] = "Choose one of the options"; continue; }
        answers[q.id] = vals[0];
        break;
      }
      case "multiple": {
        const vals = [...new Set(list(v))];
        if (!vals.length) break;
        if (vals.some((x) => !q.options.includes(x))) { errors[q.id] = "Choose from the listed options"; continue; }
        answers[q.id] = q.options.filter((o) => vals.includes(o));
        break;
      }
      case "rating": {
        const vals = list(v);
        if (!vals.length) break;
        const n = Number(vals[0]);
        if (vals.length > 1 || !Number.isInteger(n) || n < 1 || n > q.ratingMax) { errors[q.id] = `Pick a number from 1 to ${q.ratingMax}`; continue; }
        answers[q.id] = n;
        break;
      }
      case "text": {
        const t = typeof v === "string" ? v.trim() : Array.isArray(v) ? String(v[0] ?? "").trim() : v == null ? "" : String(v).trim();
        if (!t) break;
        if (t.length > POLL_TEXT_MAX) { errors[q.id] = `Keep it under ${POLL_TEXT_MAX} characters`; continue; }
        answers[q.id] = t;
        break;
      }
    }
    if (q.required && answers[q.id] === undefined && !errors[q.id]) errors[q.id] = "This question needs an answer";
  }
  if (!Object.keys(answers).length && !Object.keys(errors).length) errors._ = "Answer at least one question";
  return { answers, errors };
}

export interface PollQuestionResult {
  id: string;
  kind: PollQuestionKind;
  label: string;
  /** Responses that answered this question. */
  answered: number;
  /** Choice questions: one entry per current option, in order. Rating: one per value 1..ratingMax. */
  options: { label: string; count: number }[];
  average: number | null;
  /** Text questions: newest first. */
  texts: { text: string; at: string }[];
}

export interface PollResults {
  total: number;
  lastResponseAt: string | null;
  questions: PollQuestionResult[];
}

/** Tally responses for the current questions. Answers to options that were since removed are not counted. */
export function summarizePoll(questions: PollQuestion[], responses: { answers: PollAnswers; createdAt: string | Date }[], opts: { textLimit?: number; includeText?: boolean } = {}): PollResults {
  const textLimit = opts.textLimit ?? 100;
  const sorted = [...responses].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const out: PollQuestionResult[] = questions.map((q) => {
    const r: PollQuestionResult = { id: q.id, kind: q.kind, label: q.label, answered: 0, options: [], average: null, texts: [] };
    if (q.kind === "single" || q.kind === "multiple") r.options = q.options.map((o) => ({ label: o, count: 0 }));
    if (q.kind === "rating") r.options = Array.from({ length: q.ratingMax }, (_, i) => ({ label: String(i + 1), count: 0 }));
    let sum = 0;
    for (const resp of sorted) {
      const a = resp.answers?.[q.id];
      if (a === undefined || a === null || a === "") continue;
      if (q.kind === "single") {
        const o = r.options.find((x) => x.label === a);
        if (!o) continue;
        o.count++;
      } else if (q.kind === "multiple") {
        const vals = Array.isArray(a) ? a : [a];
        let hit = false;
        for (const v of vals) {
          const o = r.options.find((x) => x.label === v);
          if (o) { o.count++; hit = true; }
        }
        if (!hit) continue;
      } else if (q.kind === "rating") {
        const n = Number(a);
        if (!Number.isInteger(n) || n < 1 || n > q.ratingMax) continue;
        r.options[n - 1].count++;
        sum += n;
      } else {
        if (opts.includeText !== false && r.texts.length < textLimit) r.texts.push({ text: String(a), at: new Date(resp.createdAt).toISOString() });
      }
      r.answered++;
    }
    if (q.kind === "rating" && r.answered) r.average = Math.round((sum / r.answered) * 100) / 100;
    return r;
  });
  return { total: responses.length, lastResponseAt: sorted[0] ? new Date(sorted[0].createdAt).toISOString() : null, questions: out };
}

/** Share of a count as a whole percentage (choice questions use responses that answered as the base). */
export const pct = (count: number, of: number) => (of > 0 ? Math.round((count / of) * 100) : 0);

/** CSV of all responses: one row per submission, one column per question (current wording). */
export function pollCsv(questions: PollQuestion[], responses: { answers: PollAnswers; createdAt: string | Date }[]): string {
  const cell = (v: unknown) => {
    let s = v == null ? "" : String(v);
    // Neutralise spreadsheet formulas in participant text.
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["Submitted at (UTC)", ...questions.map((q) => q.label)];
  const rows = responses.map((r) => [
    new Date(r.createdAt).toISOString(),
    ...questions.map((q) => {
      const a = r.answers?.[q.id];
      return Array.isArray(a) ? a.join("; ") : a ?? "";
    }),
  ]);
  return "\uFEFF" + [head, ...rows].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
