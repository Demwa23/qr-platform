import { z } from "zod";

/**
 * Review and complaint codes. Printed on receipts, tables or posters: customers rate the service or report a problem
 * without an account, and the owner sees it live (and is alerted about complaints and low ratings).
 */

const httpUrl = z.string().trim().max(500).refine((v) => {
  try { const u = new URL(v); return u.protocol === "https:" || u.protocol === "http:"; } catch { return false; }
}, "Must be a valid http(s) link");

export const FEEDBACK_CONTACT_MODES = ["never", "optional", "low_ratings"] as const;
export type FeedbackContactMode = (typeof FEEDBACK_CONTACT_MODES)[number];
export const FEEDBACK_CONTACT_LABELS: Record<FeedbackContactMode, string> = {
  never: "Don't ask for contact details (anonymous)",
  optional: "Ask for contact details (optional)",
  low_ratings: "Ask for contact details when the rating is low",
};

export const reviewPayload = z
  .object({
    /** Business or branch name shown on the page. */
    title: z.string().trim().min(1, "Enter the business name").max(100),
    question: z.string().trim().min(1, "Enter the question").max(150).optional().default("How was your experience?"),
    /** Optional "What was it about?" choices, e.g. Service, Food, Cleanliness. */
    categories: z.array(z.string().trim().min(1, "Categories can't be empty").max(40)).max(12).optional().default([]),
    allowComplaints: z.boolean().optional().default(true),
    askContact: z.enum(FEEDBACK_CONTACT_MODES).default("low_ratings"),
    /** After a high rating, invite the customer to post a public review (e.g. your Google review link). */
    publicReviewUrl: httpUrl.or(z.literal("")).optional().default(""),
    publicReviewMinRating: z.number().int().min(1).max(5).optional().default(4),
    /** Ratings at or below this alert owners and admins (complaints always do). 0 = never. */
    alertAtOrBelow: z.number().int().min(0).max(5).optional().default(2),
    acceptingFeedback: z.boolean().optional().default(true),
    thankYouMessage: z.string().trim().max(300).optional().default(""),
  })
  .superRefine((p, ctx) => {
    const seen = new Set<string>();
    for (const c of p.categories) {
      if (seen.has(c.toLowerCase())) ctx.addIssue({ code: "custom", path: ["categories"], message: `"${c}" is listed twice` });
      seen.add(c.toLowerCase());
    }
  });
export type ReviewPayload = z.infer<typeof reviewPayload>;

export const FEEDBACK_KINDS = ["review", "complaint"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export const FEEDBACK_STATUSES = ["new", "in_progress", "resolved"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];
export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = { new: "New", in_progress: "In progress", resolved: "Resolved" };
/** What the person who complained sees on their tracking page. */
export const FEEDBACK_STATUS_PUBLIC: Record<FeedbackStatus, string> = { new: "Received", in_progress: "Being looked into", resolved: "Resolved" };

export interface FeedbackInput { kind: FeedbackKind; rating: number | null; category: string; comment: string; name: string; phone: string; email: string }

/** Check what the customer submitted against the code's settings. */
export function checkFeedback(p: ReviewPayload, raw: Partial<Record<keyof FeedbackInput, string>>): { value: FeedbackInput; errors: Partial<Record<keyof FeedbackInput, string>> } {
  const kind: FeedbackKind = raw.kind === "complaint" && p.allowComplaints ? "complaint" : "review";
  const r = Number(raw.rating);
  const rating = Number.isInteger(r) && r >= 1 && r <= 5 ? r : null;
  const value: FeedbackInput = {
    kind, rating: kind === "review" ? rating : null,
    category: p.categories.find((c) => c.toLowerCase() === String(raw.category ?? "").trim().toLowerCase()) ?? "",
    comment: String(raw.comment ?? "").trim().slice(0, 2000),
    name: String(raw.name ?? "").trim().slice(0, 80),
    phone: String(raw.phone ?? "").trim().slice(0, 20),
    email: String(raw.email ?? "").trim().slice(0, 200),
  };
  const errors: Partial<Record<keyof FeedbackInput, string>> = {};
  if (kind === "review" && rating == null) errors.rating = "Tap a star to rate";
  if (kind === "complaint" && value.comment.length < 5) errors.comment = "Tell us what went wrong";
  if (value.phone && !/^[+0-9 ()-]{7,20}$/.test(value.phone)) errors.phone = "Enter a valid phone number";
  if (value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) errors.email = "Enter a valid email address";
  if (kind === "complaint" && !value.phone && !value.email) errors.phone = "Leave a phone number or email so we can get back to you";
  return { value, errors };
}

/** Does this submission need the contact fields? */
export const wantsContact = (p: ReviewPayload, kind: FeedbackKind, rating: number | null) =>
  kind === "complaint" || p.askContact === "optional" || (p.askContact === "low_ratings" && rating != null && rating <= 3);

export interface FeedbackEntry {
  id: string;
  qrId: string;
  reference: number;
  kind: FeedbackKind;
  rating: number | null;
  category: string | null;
  comment: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  status: FeedbackStatus;
  response: string | null;
  internalNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface FeedbackSummary {
  reviews: number;
  complaints: number;
  openComplaints: number;
  averageRating: number | null;
  /** Share of reviews rated 4 or 5, 0..100. */
  happyPercent: number | null;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  byCategory: { category: string; count: number; average: number | null }[];
  series: { date: string; reviews: number; average: number | null; complaints: number }[];
  thisMonth: number;
  /** -1 = unlimited */
  limit: number;
}

export const complaintRef = (n: number) => `C-${String(n).padStart(4, "0")}`;
