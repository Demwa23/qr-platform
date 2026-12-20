import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { checkFeedback, type ReviewPayload } from "@qr/shared";
import { parse } from "../lib/validate.js";
import { BIZ_CSS, deviceId, ensureFormParser, field, formAlert, formFields, loadPublicCode, signForm, tokenMatches, verifyForm } from "../services/publicKit.js";
import { feedbackForCustomer, readReview, submitFeedback } from "../services/feedback.js";
import { complaintTrackBody, reviewFormBody, reviewThanksBody, type ReviewFormState } from "../services/reviewPage.js";
import { message, page, type Look } from "./public.js";

/** A getter: the shared CSS lives in a module that is still loading when this one is first evaluated. */
const css = { get css() { return BIZ_CSS; } };
const COOKIE = "qrf";

function form(reply: FastifyReply, code: string, p: ReviewPayload, look: Look, st: ReviewFormState = {}, status = 200) {
  return page(reply, status, p.title, reviewFormBody(code, p, signForm("feedback", code), st), look, { form: true, ...css });
}

export async function reviewPage(req: FastifyRequest, reply: FastifyReply, code: string, qr: any, look: Look) {
  const p = readReview(qr);
  if (!p) return message(reply, 404, "Page not available", "This feedback page can't be shown right now.", look);
  if (!p.acceptingFeedback) return message(reply, 200, p.title, "We're not collecting feedback here right now. Thank you for thinking of us.", look);
  deviceId(req, reply, code, COOKIE);
  return form(reply, code, p, look);
}

export async function reviewPublicRoutes(app: FastifyInstance) {
  ensureFormParser(app);

  app.post("/r/:code/feedback", { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = await loadPublicCode(req, reply, "review", "Feedback page");
    if (!c) return reply;
    const p = readReview(c.qr);
    if (!p) return message(reply, 404, "Page not available", "This feedback page can't be shown right now.", c.look);
    if (!p.acceptingFeedback) return message(reply, 409, p.title, "We're not collecting feedback here right now.", c.look);
    const f = formFields(req);
    const values: Record<string, string> = {};
    for (const k of ["kind", "rating", "category", "comment", "name", "phone", "email"]) values[k] = field(f, k, k === "comment" ? 2000 : 200);
    if (field(f, "website")) return form(reply, c.code, p, c.look, { values }, 400);
    const t = verifyForm("feedback", c.code, field(f, "t"));
    if (t !== "ok") return form(reply, c.code, p, c.look, { values, alert: formAlert(t) }, 400);
    const { value, errors } = checkFeedback(p, values);
    if (Object.keys(errors).length) return form(reply, c.code, p, c.look, { values, errors, alert: "Please check the highlighted fields." }, 400);
    const dev = deviceId(req, reply, c.code, COOKIE);
    const r = await submitFeedback(c.qr, p, value, dev, req.ip);
    if (!r.ok) {
      if (r.reason === "duplicate") return message(reply, 409, "Thanks, we already have your review", "You can leave another review in a few hours.", c.look);
      if (r.reason === "limit") return message(reply, 503, "We can't take feedback right now", "Please tell a member of staff instead. Sorry about that.", c.look);
      return message(reply, 429, "Too many messages", "Please wait a while and try again.", c.look);
    }
    const link = `/r/${c.code}/feedback/${r.id}?k=${encodeURIComponent(r.viewToken)}`;
    return page(reply, 200, "Thank you", reviewThanksBody(p, { rating: value.rating, complaint: value.kind === "complaint" ? { reference: r.reference, link } : undefined }), c.look, css);
  });

  /** The customer's complaint tracking page (secret link). */
  app.get("/r/:code/feedback/:id", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { id } = parse(z.object({ code: z.string(), id: z.uuid() }), req.params);
    const c = await loadPublicCode(req, reply, "review", "Feedback page");
    if (!c) return reply;
    const p = readReview(c.qr);
    const e = await feedbackForCustomer(id, c.qr.id);
    if (!p || !e || e.kind !== "complaint" || !tokenMatches(String((req.query as any)?.k ?? ""), e.view_token_hash))
      return message(reply, 404, "Report not found", "This link isn't valid.", c.look);
    return page(reply, 200, "Your report", complaintTrackBody(p, { reference: e.reference, status: e.status, response: e.response, createdAt: new Date(e.created_at), comment: e.comment }), c.look, css);
  });
}
