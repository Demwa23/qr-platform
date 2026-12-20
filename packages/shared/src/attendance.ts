import { z } from "zod";

/**
 * Staff attendance. Staff link their own phone once (staff number + personal PIN), then clock in and out by scanning
 * the workplace's code. Optionally the code is shown on a screen at the entrance and changes every 30 seconds, so a
 * photo of it can't be used from home. Times are East Africa Time.
 */
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time like 08:00");

export const attendancePayload = z.object({
  /** Workplace or branch name. */
  title: z.string().trim().min(1, "Enter the workplace name").max(100),
  workdayStart: hhmm.optional().default("08:00"),
  /** Minutes after the start before a clock-in counts as late. */
  graceMinutes: z.number().int().min(0).max(240).optional().default(15),
  /** Only accept clock-ins from the rotating code on the entrance screen. */
  requireKiosk: z.boolean().optional().default(false),
  /** Ask for the personal PIN on every clock-in, not only when linking the phone. */
  pinEveryTime: z.boolean().optional().default(false),
  acceptingClockIns: z.boolean().optional().default(true),
});
export type AttendancePayload = z.infer<typeof attendancePayload>;

export const STAFF_NO_RE = /^[A-Za-z0-9-]{1,20}$/;

export const attendanceStaffInput = z.object({
  name: z.string().trim().min(1, "Enter the name").max(80),
  staffNo: z.string().trim().regex(STAFF_NO_RE, "Letters, numbers and dashes only (up to 20)"),
  phone: z.string().trim().max(20).optional().default(""),
  role: z.string().trim().max(60).optional().default(""),
  /** 4–6 digit personal PIN; generated when left out. */
  pin: z.string().regex(/^\d{4,6}$/, "4 to 6 digits").optional(),
});
export type AttendanceStaffInput = z.input<typeof attendanceStaffInput>;

export interface AttendanceStaff {
  id: string;
  name: string;
  staffNo: string;
  phone: string | null;
  role: string | null;
  active: boolean;
  phoneLinked: boolean;
  createdAt: string;
}

export type ClockKind = "in" | "out";
export interface AttendanceEvent { id: string; staffId: string; staffName: string; kind: ClockKind; at: string; via: "qr" | "kiosk" | "manager"; late: boolean; note: string | null; byName: string | null }

export interface AttendanceToday {
  date: string;
  staff: { id: string; name: string; staffNo: string; status: "in" | "out" | "absent"; firstIn: string | null; lastOut: string | null; late: boolean; minutes: number }[];
  present: number;
  late: number;
  absent: number;
}

/** One row per staff member per day. */
export interface TimesheetRow { staffId: string; name: string; staffNo: string; date: string; firstIn: string | null; lastOut: string | null; minutes: number; late: boolean; missingOut: boolean }

/** Pair the day's ins and outs (sorted by time) into worked minutes; an open "in" counts until `until`. */
export function workedMinutes(events: { kind: ClockKind; at: string | Date }[], until?: Date): { minutes: number; open: boolean } {
  let total = 0;
  let start: number | null = null;
  for (const e of events) {
    const t = new Date(e.at).getTime();
    if (e.kind === "in") { if (start === null) start = t; }
    else if (start !== null) { total += t - start; start = null; }
  }
  const open = start !== null;
  if (open && until) total += Math.max(0, until.getTime() - start!);
  return { minutes: Math.round(total / 60000), open };
}

export const fmtMinutes = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
