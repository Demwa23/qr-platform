import { complaintRef, FEEDBACK_STATUS_PUBLIC, type FeedbackStatus, type ReviewPayload } from "@qr/shared";
import { esc, formGuards } from "./publicKit.js";

/** HTML for the customer side of a review code: rate or complain, thank-you, and the complaint tracking page. */

export interface ReviewFormState {
  values?: Record<string, string>;
  errors?: Record<string, string | undefined>;
  alert?: string;
}

export function reviewFormBody(code: string, p: ReviewPayload, token: string, st: ReviewFormState = {}): string {
  const v = st.values ?? {};
  const e = st.errors ?? {};
  const kind = v.kind === "complaint" && p.allowComplaints ? "complaint" : "review";
  const err = (k: string) => (e[k] ? `<div class="err" role="alert">${esc(e[k])}</div>` : "");
  const stars = [5, 4, 3, 2, 1].map((n) => `<input type="radio" id="r${n}" name="rating" value="${n}"${v.rating === String(n) ? " checked" : ""}><label for="r${n}" title="${n} star${n === 1 ? "" : "s"}" aria-label="${n} star${n === 1 ? "" : "s"}">★</label>`).join("");
  const contact = p.askContact !== "never" || p.allowComplaints;
  return `
<section class="card">
  <h1>${esc(p.title)}</h1>
  ${st.alert ? `<div class="alert" role="alert">${esc(st.alert)}</div>` : ""}
  <form method="post" action="/r/${esc(code)}/feedback" accept-charset="utf-8" novalidate>
    ${formGuards(token)}
    ${p.allowComplaints ? `<div class="choice" role="radiogroup" aria-label="What would you like to do?">
      <label><input type="radio" name="kind" value="review"${kind === "review" ? " checked" : ""}><span>Rate us</span></label>
      <label><input type="radio" name="kind" value="complaint"${kind === "complaint" ? " checked" : ""}><span>Report a problem</span></label></div>` : `<input type="hidden" name="kind" value="review">`}
    <label class="f">${esc(p.question)}</label>
    <div class="stars" role="radiogroup" aria-label="Rating">${stars}</div>${err("rating")}
    ${p.allowComplaints ? `<p class="hint center">Reporting a problem? You can skip the stars.</p>` : ""}
    ${p.categories.length ? `<label class="f" for="category">What was it about? <span class="hint">(optional)</span></label>
      <select class="in" id="category" name="category"><option value="">Choose…</option>${p.categories.map((c) => `<option${c === v.category ? " selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}
    <label class="f" for="comment">Tell us more <span class="hint">(${p.allowComplaints ? "required for a problem" : "optional"})</span></label>
    <textarea class="in${e.comment ? " bad" : ""}" id="comment" name="comment" maxlength="2000">${esc(v.comment ?? "")}</textarea>${err("comment")}
    ${contact ? `<label class="f" for="name">Your name <span class="hint">(optional)</span></label><input class="in" id="name" name="name" maxlength="80" autocomplete="name" value="${esc(v.name ?? "")}">
    <div class="row2"><div><label class="f" for="phone">Phone</label><input class="in${e.phone ? " bad" : ""}" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" value="${esc(v.phone ?? "")}"></div>
    <div><label class="f" for="email">Email</label><input class="in${e.email ? " bad" : ""}" id="email" name="email" type="email" autocomplete="email" value="${esc(v.email ?? "")}"></div></div>${err("phone")}${err("email")}
    <p class="hint">${p.allowComplaints ? "Needed if you report a problem, so we can get back to you." : "Optional, if you'd like us to contact you."}</p>` : ""}
    <button class="btn" type="submit">Send</button>
  </form>
</section>`;
}

export function reviewThanksBody(p: ReviewPayload, o: { rating: number | null; complaint?: { reference: number; link: string } }): string {
  const invite = o.rating != null && p.publicReviewUrl && o.rating >= p.publicReviewMinRating
    ? `<p>Would you share it publicly too? It helps others find us.</p><a class="btn" href="${esc(p.publicReviewUrl)}" rel="noopener">Post a public review</a>` : "";
  if (o.complaint) return `<section class="card state ok"><div class="icon" aria-hidden="true">✓</div><h1>We've got your report</h1>
    <p>Your reference is <b>${complaintRef(o.complaint.reference)}</b>. We'll look into it${p.thankYouMessage ? `. ${esc(p.thankYouMessage)}` : " and get back to you."}</p>
    <a class="btn alt" href="${esc(o.complaint.link)}">Track your report</a><p class="small">Save that link to check for our reply.</p></section>`;
  return `<section class="card state ok"><div class="icon" aria-hidden="true">✓</div><h1>Thank you!</h1><p>${esc(p.thankYouMessage || "Your feedback helps us do better.")}</p>${invite}</section>`;
}

export function complaintTrackBody(p: ReviewPayload, c: { reference: number; status: FeedbackStatus; response: string | null; createdAt: Date; comment: string | null }): string {
  const tone = c.status === "resolved" ? "ok" : c.status === "in_progress" ? "warn" : "";
  return `<section class="card"><div class="meta">${esc(p.title)}</div><h1>Report ${complaintRef(c.reference)}</h1>
    <span class="pill ${tone}">${FEEDBACK_STATUS_PUBLIC[c.status]}</span>
    ${c.comment ? `<p class="muted">“${esc(c.comment.slice(0, 500))}”</p>` : ""}
    ${c.response ? `<h2>Our reply</h2><p>${esc(c.response)}</p>` : `<p class="small">No reply yet. This page shows our reply as soon as we send it.</p>`}</section>`;
}
