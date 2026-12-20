import { pct, type PollAnswers, type PollPayload, type PollResults } from "@qr/shared";

/** HTML for the participant side of a poll code. Works with no JavaScript, on any phone browser. */

const esc = (s: unknown) => String(s ?? "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

export const POLL_CSS = `
form{margin:0}fieldset{border:0;padding:0;margin:0}
.q{background:#fff;border-radius:18px;box-shadow:0 10px 30px rgba(0,0,0,.07);padding:20px;margin-bottom:14px}
.q legend{float:left;width:100%;font-weight:700;color:var(--a);font-size:1.02rem;margin-bottom:12px;padding:0;line-height:1.4}.q legend~*{clear:both}
.req{color:#dc2626;margin-left:2px}.hint{display:block;font-weight:400;color:#6b7280;font-size:.8rem;margin-top:2px}
.opt{display:block;position:relative;margin-top:8px}.opt input{position:absolute;opacity:0;width:1px;height:1px}
.opt span{display:block;border:1.5px solid #d1d5db;border-radius:12px;padding:12px 14px;cursor:pointer;line-height:1.35;word-break:break-word}
.opt input:checked+span{border-color:var(--c);background:color-mix(in srgb,var(--c) 10%,#fff);font-weight:600}
.opt input:focus-visible+span{outline:3px solid color-mix(in srgb,var(--c) 40%,transparent);outline-offset:2px}
.scale{display:flex;gap:6px;flex-wrap:wrap}.scale .opt{flex:1 1 0;min-width:40px;margin-top:0}.scale .opt span{text-align:center;padding:12px 0;font-weight:600}
.ends{display:flex;justify-content:space-between;color:#6b7280;font-size:.75rem;margin-top:6px}
textarea{width:100%;border:1.5px solid #d1d5db;border-radius:12px;padding:12px;font:inherit;min-height:96px;resize:vertical}
textarea:focus{outline:none;border-color:var(--c)}
.err{color:#b91c1c;font-size:.85rem;margin-top:8px}.q.bad{box-shadow:0 0 0 2px #fca5a5}
.alert{background:#fef2f2;color:#991b1b;border-radius:12px;padding:12px 14px;margin-bottom:14px;font-size:.9rem}
button.btn{display:block;width:100%;border:0;background:var(--c);color:#fff;padding:15px;border-radius:12px;font:inherit;font-weight:700;font-size:1rem;cursor:pointer}
.hp{position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden}
.bar{margin-top:10px}.bar .row{display:flex;justify-content:space-between;gap:8px;font-size:.9rem}.bar .track{background:#eef0f4;border-radius:99px;height:10px;margin-top:4px;overflow:hidden}
.bar .fill{background:var(--c);height:100%;border-radius:99px}
.done{text-align:center}.done .tick{font-size:2.4rem;line-height:1;margin-bottom:6px;color:var(--c)}`;

export interface FormState {
  values?: Record<string, string[]>;
  errors?: Record<string, string>;
  alert?: string;
}

export function pollFormBody(code: string, poll: PollPayload, token: string, state: FormState = {}): string {
  const v = state.values ?? {};
  const errs = state.errors ?? {};
  const has = (id: string, val: string) => (v[id] ?? []).includes(val);
  const qs = poll.questions.map((q, i) => {
    const name = `q_${q.id}`;
    const hid = `h_${q.id}`;
    let input = "";
    if (q.kind === "single" || q.kind === "multiple") {
      const t = q.kind === "single" ? "radio" : "checkbox";
      input = q.options.map((o) => `<label class="opt"><input type="${t}" name="${name}" value="${esc(o)}"${has(q.id, o) ? " checked" : ""}${q.kind === "single" && q.required ? " required" : ""}><span>${esc(o)}</span></label>`).join("");
    } else if (q.kind === "rating") {
      input = `<div class="scale">${Array.from({ length: q.ratingMax }, (_, k) => k + 1)
        .map((n) => `<label class="opt"><input type="radio" name="${name}" value="${n}"${has(q.id, String(n)) ? " checked" : ""}${q.required ? " required" : ""}><span>${n}</span></label>`).join("")}</div>
        <div class="ends"><span>1 · Poor</span><span>${q.ratingMax} · Excellent</span></div>`;
    } else {
      input = `<textarea name="${name}" maxlength="1000" aria-describedby="${hid}"${q.required ? " required" : ""}>${esc((v[q.id] ?? [])[0] ?? "")}</textarea>`;
    }
    const hint = q.kind === "multiple" ? "Choose all that apply" : q.kind === "text" ? "Up to 1,000 characters" : "";
    return `<fieldset class="q${errs[q.id] ? " bad" : ""}"><legend>${i + 1}. ${esc(q.label)}${q.required ? `<span class="req" aria-label="required">*</span>` : ""}${hint ? `<span class="hint" id="${hid}">${hint}</span>` : ""}</legend>${input}${errs[q.id] ? `<div class="err" role="alert">${esc(errs[q.id])}</div>` : ""}</fieldset>`;
  }).join("");
  return `
<section class="card"><h1>${esc(poll.title)}</h1>${poll.description ? `<p>${esc(poll.description)}</p>` : ""}<div class="meta">Anonymous · no sign-in needed</div></section>
${state.alert || errs._ ? `<div class="alert" role="alert">${esc(state.alert ?? errs._)}</div>` : ""}
<form method="post" action="/r/${esc(code)}/respond" accept-charset="utf-8">
  <input type="hidden" name="t" value="${esc(token)}">
  <div class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
  ${qs}
  <button class="btn" type="submit">Submit answers</button>
</form>`;
}

/** Choice and rating totals for participants. Text answers are never shown publicly. */
export function publicResultsBody(results: PollResults): string {
  const blocks = results.questions
    .filter((q) => q.kind !== "text")
    .map((q) => {
      const rows = q.options.map((o) => `<div class="bar"><div class="row"><span>${esc(o.label)}</span><span>${pct(o.count, q.answered)}% · ${o.count}</span></div><div class="track"><div class="fill" style="width:${pct(o.count, q.answered)}%"></div></div></div>`).join("");
      return `<section class="card"><h2>${esc(q.label)}</h2>${q.kind === "rating" && q.average != null ? `<div class="meta">Average ${q.average} of ${q.options.length}</div>` : ""}${rows}</section>`;
    })
    .join("");
  return blocks ? `<section class="card"><h2>Results so far</h2><p class="meta">${results.total} response${results.total === 1 ? "" : "s"}</p></section>${blocks}` : "";
}

export function thanksBody(poll: PollPayload, title: string, text: string, results?: PollResults | null): string {
  return `<section class="card done"><div class="tick" aria-hidden="true">✓</div><h1>${esc(title)}</h1><p>${esc(text)}</p><div class="meta">${esc(poll.title)}</div></section>${results ? publicResultsBody(results) : ""}`;
}

/** Turn a urlencoded body into question id → values (only fields named q_<id>). */
export function formAnswers(fields: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, vals] of Object.entries(fields)) if (k.startsWith("q_")) out[k.slice(2)] = vals;
  return out;
}

export type { PollAnswers };
