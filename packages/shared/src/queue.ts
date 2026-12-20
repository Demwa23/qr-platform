import { z } from "zod";

/**
 * Queue tickets. Customers scan the code to take a number (no app, no paper), watch their place in the line on their
 * phone, and optionally get an SMS when their turn is near and when they're called. Staff call the next number from
 * the dashboard or app; a display screen shows who is being served. Numbers restart every day (East Africa Time).
 */
export const queuePayload = z.object({
  title: z.string().trim().min(1, "Enter the place or service name").max(100),
  description: z.string().trim().max(300).optional().default(""),
  /** Letter(s) in front of numbers, e.g. A-012. */
  prefix: z.string().trim().regex(/^[A-Z]{0,2}$/, "Up to 2 capital letters").optional().default("A"),
  /** Counters, desks or rooms staff call people to. Empty = "the counter". */
  counters: z.array(z.string().trim().min(1).max(30)).max(30).optional().default([]),
  askName: z.boolean().optional().default(true),
  /** Text customers who leave a phone number (needs SMS on the platform and in the plan). */
  smsEnabled: z.boolean().optional().default(false),
  /** Send the "almost your turn" SMS when this many people are ahead (0 = only when called). */
  notifyAhead: z.number().int().min(0).max(20).optional().default(2),
  /** Stop new tickets once this many are waiting (0 = no cap). */
  maxWaiting: z.number().int().min(0).max(2000).optional().default(0),
  acceptingTickets: z.boolean().optional().default(true),
});
export type QueuePayload = z.infer<typeof queuePayload>;

export const QUEUE_STATUSES = ["waiting", "called", "served", "no_show", "cancelled"] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];
export const QUEUE_STATUS_LABELS: Record<QueueStatus, string> = { waiting: "Waiting", called: "Called", served: "Served", no_show: "Didn't come", cancelled: "Left the queue" };

export interface QueueTicket {
  id: string;
  number: number;
  label: string;
  name: string | null;
  phone: string | null;
  status: QueueStatus;
  counter: string | null;
  calledAt: string | null;
  servedAt: string | null;
  recalls: number;
  createdAt: string;
}

export interface QueueToday {
  date: string;
  waiting: QueueTicket[];
  called: QueueTicket[];
  served: number;
  noShow: number;
  cancelled: number;
  issued: number;
  avgWaitMinutes: number | null;
  sms: { enabled: boolean; configured: boolean; sentThisMonth: number; limit: number };
}

export interface SmsLog { id: string; to: string; message: string; status: "sent" | "failed" | "skipped"; error: string | null; cost: string | null; createdAt: string }

export const queueLabel = (prefix: string, n: number) => `${prefix ? `${prefix}-` : ""}${String(n).padStart(3, "0")}`;

/** Rough wait estimate from people ahead and the day's average service time. */
export const estimateWait = (ahead: number, avgServiceMinutes: number | null) => (avgServiceMinutes == null ? null : Math.max(1, Math.round(ahead * avgServiceMinutes)));
