import { z } from "zod";
import { MPESA_MAX_AMOUNT, formatKes } from "./pay.js";

/**
 * Event tickets. Guests scan the event's code, pick ticket types and pay by M-Pesa (into the organiser's own Till or
 * Paybill) or claim free tickets. Every ticket has its own QR code; gate staff scan it with the app, the dashboard's
 * gate page, or any phone camera plus the code's staff PIN. A ticket can be admitted once.
 */

const id = z.string().regex(/^[A-Za-z0-9]{3,16}$/, "Invalid id");
const isoDateTime = z.string().refine((v) => !Number.isNaN(Date.parse(v)) && /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v), "Enter a date and time");

export const TICKET_MAX_TYPES = 12;
export const TICKET_MAX_PER_ORDER = 20;
/** Minutes seats are held while a guest pays. */
export const TICKET_HOLD_MINUTES = 10;

export const ticketType = z.object({
  id,
  name: z.string().trim().min(1, "Name the ticket type").max(60),
  description: z.string().trim().max(160).optional().default(""),
  /** KES; 0 = free. */
  price: z.number({ error: "Enter a price (0 for free)" }).int("Whole shillings only").min(0).max(MPESA_MAX_AMOUNT, `At most ${formatKes(MPESA_MAX_AMOUNT)}`),
  /** How many can be sold. */
  quantity: z.number({ error: "Enter how many are available" }).int().min(1, "At least 1").max(100_000),
  maxPerOrder: z.number().int().min(1).max(TICKET_MAX_PER_ORDER).optional().default(10),
  onSale: z.boolean().optional().default(true),
});
export type TicketType = z.infer<typeof ticketType>;

export const ticketPayload = z
  .object({
    title: z.string().trim().min(1, "Enter the event name").max(120),
    venue: z.string().trim().max(150).optional().default(""),
    startsAt: isoDateTime,
    endsAt: isoDateTime.or(z.literal("")).optional().default(""),
    description: z.string().trim().max(1000).optional().default(""),
    ticketTypes: z.array(ticketType).min(1, "Add at least one ticket type").max(TICKET_MAX_TYPES),
    /** M-Pesa account that receives ticket money (needed when any type costs money). */
    accountId: z.uuid().nullable().optional().default(null),
    acceptingOrders: z.boolean().optional().default(true),
    /** Ask buyers for an email address too (optional for them). */
    askEmail: z.boolean().optional().default(false),
    terms: z.string().trim().max(400).optional().default(""),
  })
  .superRefine((p, ctx) => {
    const ids = new Set<string>();
    p.ticketTypes.forEach((t, i) => {
      if (ids.has(t.id)) ctx.addIssue({ code: "custom", path: ["ticketTypes", i, "id"], message: "Duplicate ticket type id" });
      ids.add(t.id);
    });
    if (p.ticketTypes.some((t) => t.price > 0) && !p.accountId)
      ctx.addIssue({ code: "custom", path: ["accountId"], message: "Choose the M-Pesa account that receives ticket payments" });
    if (p.endsAt && Date.parse(p.endsAt) < Date.parse(p.startsAt)) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "The end is before the start" });
  });
export type TicketPayload = z.infer<typeof ticketPayload>;

export interface TicketLine { typeId: string; name: string; price: number; qty: number }

/** Price a guest's selection from the event's own ticket types (never trust prices from the form). */
export function priceTickets(p: TicketPayload, qty: Record<string, number>): { lines: TicketLine[]; total: number; count: number; errors: string[] } {
  const lines: TicketLine[] = [];
  const errors: string[] = [];
  for (const t of p.ticketTypes) {
    const q = Math.floor(Number(qty[t.id] ?? 0));
    if (!q || q < 0) continue;
    if (!t.onSale) { errors.push(`${t.name} tickets aren't on sale`); continue; }
    if (q > t.maxPerOrder) { errors.push(`At most ${t.maxPerOrder} ${t.name} tickets per order`); continue; }
    lines.push({ typeId: t.id, name: t.name, price: t.price, qty: q });
  }
  const count = lines.reduce((n, l) => n + l.qty, 0);
  if (!count && !errors.length) errors.push("Choose at least one ticket");
  if (count > TICKET_MAX_PER_ORDER) errors.push(`At most ${TICKET_MAX_PER_ORDER} tickets per order`);
  const total = lines.reduce((n, l) => n + l.price * l.qty, 0);
  if (total > MPESA_MAX_AMOUNT) errors.push(`The total is above the M-Pesa limit of ${formatKes(MPESA_MAX_AMOUNT)}. Split it into smaller orders.`);
  return { lines, total, count, errors };
}

export const TICKET_ORDER_STATUSES = ["pending", "paid", "free", "failed", "expired", "cancelled"] as const;
export type TicketOrderStatus = (typeof TICKET_ORDER_STATUSES)[number];

export interface TicketOrder {
  id: string;
  number: number;
  name: string;
  phone: string;
  email: string | null;
  lines: TicketLine[];
  total: number;
  status: TicketOrderStatus;
  receipt: string | null;
  comp: boolean;
  tickets: number;
  createdAt: string;
}

export interface Ticket {
  id: string;
  number: number;
  orderNumber: number;
  typeId: string;
  typeName: string;
  holderName: string;
  phone: string;
  status: "valid" | "void";
  checkedInAt: string | null;
  checkedInBy: string | null;
  createdAt: string;
}

export interface TicketSummary {
  types: { id: string; name: string; price: number; quantity: number; sold: number; held: number; checkedIn: number }[];
  sold: number;
  checkedIn: number;
  revenue: number;
  ordersPending: number;
  thisMonth: number;
  limit: number;
}

export type CheckInResult =
  | { ok: true; ticket: Ticket; message: string }
  | { ok: false; reason: "already" | "void" | "unknown" | "other_event"; ticket?: Ticket; message: string };

/** T-0001 */
export const ticketRef = (n: number) => `T-${String(n).padStart(4, "0")}`;
/** Ticket codes are 12 Crockford base32 characters (60 bits): the secret in each ticket's QR. */
export const TICKET_CODE_RE = /^[0-9A-HJKMNP-TV-Z]{12}$/;
/** Pull the ticket code out of a scanned ticket link (…/r/<code>/k/<ticket>) or a typed code. */
export function ticketCodeFrom(text: string): string | null {
  const m = /\/k\/([0-9A-Za-z]{12})(?:[/?#]|$)/.exec(text);
  const raw = (m ? m[1]! : text).trim().toUpperCase().replace(/[\s-]/g, "");
  return TICKET_CODE_RE.test(raw) ? raw : null;
}
