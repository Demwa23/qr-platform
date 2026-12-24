import { z } from "zod";

/**
 * Business Page codes: one hosted page for a shop, office, restaurant or hotel. Cover image and logo, name and tagline,
 * an action button, opening hours with a live "Open now" label, contact details, address and directions, facilities,
 * an about section, social channels and an optional welcome screen shown while the page opens.
 */

export const BUSINESS_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type BusinessDay = (typeof BUSINESS_DAYS)[number];
export const BUSINESS_DAY_LABELS: Record<BusinessDay, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
export const BUSINESS_DAY_SHORT: Record<BusinessDay, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

export const BUSINESS_FACILITIES = [
  { id: "wifi", label: "Wi-Fi" },
  { id: "parking", label: "Parking" },
  { id: "accessible", label: "Accessible" },
  { id: "toilet", label: "Toilet" },
  { id: "seating", label: "Seating" },
  { id: "restaurant", label: "Restaurant" },
  { id: "cafe", label: "Cafe" },
  { id: "bar", label: "Bar" },
  { id: "accommodation", label: "Accommodation" },
  { id: "child", label: "Child-friendly" },
  { id: "pets", label: "Pet-friendly" },
  { id: "taxi", label: "Taxi" },
  { id: "train", label: "Train" },
  { id: "bus", label: "Bus / matatu stop" },
  { id: "mpesa", label: "M-Pesa accepted" },
  { id: "card", label: "Cards accepted" },
  { id: "delivery", label: "Delivery" },
  { id: "aircon", label: "Air conditioning" },
  { id: "outdoor", label: "Outdoor seating" },
  { id: "security", label: "Security guard" },
] as const;
export type BusinessFacility = (typeof BUSINESS_FACILITIES)[number]["id"];
const FACILITY_IDS = BUSINESS_FACILITIES.map((f) => f.id) as [BusinessFacility, ...BusinessFacility[]];

/** Social and booking channels, with each network's own colour for the icon buttons. */
export const BUSINESS_SOCIALS = [
  { id: "facebook", label: "Facebook", color: "#1877f2" },
  { id: "instagram", label: "Instagram", color: "#e1306c" },
  { id: "x", label: "X", color: "#000000" },
  { id: "tiktok", label: "TikTok", color: "#010101" },
  { id: "whatsapp", label: "WhatsApp", color: "#25d366" },
  { id: "linkedin", label: "LinkedIn", color: "#0a66c2" },
  { id: "youtube", label: "YouTube", color: "#ff0000" },
  { id: "telegram", label: "Telegram", color: "#229ed9" },
  { id: "threads", label: "Threads", color: "#000000" },
  { id: "snapchat", label: "Snapchat", color: "#f7d400" },
  { id: "pinterest", label: "Pinterest", color: "#e60023" },
  { id: "google", label: "Google reviews", color: "#4285f4" },
  { id: "tripadvisor", label: "Tripadvisor", color: "#00af87" },
  { id: "booking", label: "Booking.com", color: "#003580" },
  { id: "airbnb", label: "Airbnb", color: "#ff5a5f" },
  { id: "yelp", label: "Yelp", color: "#d32323" },
  { id: "ubereats", label: "Uber Eats", color: "#06c167" },
  { id: "glovo", label: "Glovo", color: "#ffc244" },
  { id: "boltfood", label: "Bolt Food", color: "#34d186" },
  { id: "jumia", label: "Jumia", color: "#f68b1e" },
  { id: "spotify", label: "Spotify", color: "#1db954" },
  { id: "soundcloud", label: "SoundCloud", color: "#ff5500" },
  { id: "twitch", label: "Twitch", color: "#9146ff" },
  { id: "discord", label: "Discord", color: "#5865f2" },
  { id: "reddit", label: "Reddit", color: "#ff4500" },
  { id: "github", label: "GitHub", color: "#181717" },
  { id: "behance", label: "Behance", color: "#1769ff" },
  { id: "dribbble", label: "Dribbble", color: "#ea4c89" },
  { id: "medium", label: "Medium", color: "#000000" },
  { id: "vimeo", label: "Vimeo", color: "#1ab7ea" },
  { id: "other", label: "Other link", color: "#475569" },
] as const;
export type BusinessSocial = (typeof BUSINESS_SOCIALS)[number]["id"];
const SOCIAL_IDS = BUSINESS_SOCIALS.map((s) => s.id) as [BusinessSocial, ...BusinessSocial[]];

/** Suggested colour pairs (primary, secondary) shown as swatches in the editor. */
export const BUSINESS_COLOR_PAIRS: [string, string][] = [
  ["#1d4ed8", "#e0e7ff"], ["#0f766e", "#ccfbf1"], ["#15803d", "#fef9c3"], ["#b91c1c", "#fee2e2"],
  ["#c2410c", "#ffedd5"], ["#7c3aed", "#ede9fe"], ["#be185d", "#fce7f3"], ["#0f172a", "#f59e0b"],
];

/** "example.com" becomes "https://example.com"; anything that is not then an http(s) URL is rejected. */
export function normalizeWebUrl(v: string): string {
  const s = v.trim();
  if (!s) return "";
  return /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s.replace(/^\/+/, "")}`;
}
const isHttpUrl = (v: string) => {
  try { const u = new URL(v); return (u.protocol === "http:" || u.protocol === "https:") && u.hostname.includes("."); } catch { return false; }
};
const webUrl = (max = 500) => z.string().max(max).transform(normalizeWebUrl).refine((v) => v === "" || isHttpUrl(v), "Enter a web address like example.com");

const color = z.union([z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #1d4ed8"), z.literal("")]).optional().default("");
const fileId = z.union([z.uuid(), z.literal("")]).optional().default("");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 09:00");
const phone = z.string().trim().max(40).regex(/^[+0-9 ()-]*$/, "Invalid phone number").optional().default("");

export const businessSlot = z.object({ from: time, to: time });
export const businessDayHours = z.object({
  open: z.boolean().default(true),
  /** Up to three opening periods, e.g. 08:00–13:00 and 14:00–18:00. A period that ends at or before it starts runs past midnight. */
  slots: z.array(businessSlot).max(3, "Up to 3 opening periods a day").default([]),
});
export type BusinessDayHours = z.infer<typeof businessDayHours>;

export const businessHours = z.object({
  /** none: hide the section; days: per-day hours; always: open 24/7. */
  mode: z.enum(["none", "days", "always"]).default("none"),
  format: z.enum(["12", "24"]).default("12"),
  timezone: z.string().max(64).refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Unknown time zone").default("Africa/Nairobi"),
  days: z.array(businessDayHours).length(7).default(() => defaultDays()),
}).superRefine((h, ctx) => {
  if (h.mode !== "days") return;
  h.days.forEach((d, i) => {
    if (d.open && !d.slots.length) ctx.addIssue({ code: "custom", path: ["days", i, "slots"], message: `Add opening times for ${BUSINESS_DAY_LABELS[BUSINESS_DAYS[i]!]} or mark it closed` });
    d.slots.forEach((s, j) => { if (s.from === s.to) ctx.addIssue({ code: "custom", path: ["days", i, "slots", j, "to"], message: "Closing time must differ from opening time" }); });
  });
});
export type BusinessHours = z.infer<typeof businessHours>;

export const businessPayload = z.object({
  company: z.string().trim().min(1, "Enter the company name").max(120),
  title: z.string().trim().max(120).optional().default(""),
  subtitle: z.string().trim().max(300).optional().default(""),
  primaryColor: color,
  secondaryColor: color,
  coverFileId: fileId,
  logoFileId: fileId,
  welcomeFileId: fileId,
  button: z.object({
    label: z.string().trim().max(40).default(""),
    url: webUrl(),
  }).default({ label: "", url: "" }).refine((b) => !b.label || b.url, { message: "Enter where the button goes", path: ["url"] })
    .refine((b) => !b.url || b.label, { message: "Enter the button text", path: ["label"] }),
  hours: businessHours.default(() => businessHours.parse({})),
  contact: z.object({
    name: z.string().trim().max(120).default(""),
    phone,
    whatsapp: phone,
    email: z.union([z.email("Enter a valid email").max(254), z.literal("")]).default(""),
    website: webUrl(),
  }).default({ name: "", phone: "", whatsapp: "", email: "", website: "" }),
  location: z.object({
    mode: z.enum(["manual", "url"]).default("manual"),
    street: z.string().trim().max(200).default(""),
    postalCode: z.string().trim().max(20).default(""),
    city: z.string().trim().max(100).default(""),
    state: z.string().trim().max(100).default(""),
    country: z.string().trim().max(100).default(""),
    /** A Google Maps (or any map) link, used when mode is "url". */
    url: webUrl(1000),
  }).default({ mode: "manual", street: "", postalCode: "", city: "", state: "", country: "", url: "" }),
  facilities: z.array(z.enum(FACILITY_IDS)).max(FACILITY_IDS.length).optional().default([]).transform((a) => [...new Set(a)]),
  about: z.string().trim().max(2000).optional().default(""),
  socials: z.array(z.object({ network: z.enum(SOCIAL_IDS), url: webUrl() })).max(20, "Up to 20 channels").optional().default([])
    .superRefine((a, ctx) => a.forEach((s, i) => { if (!s.url) ctx.addIssue({ code: "custom", path: [i, "url"], message: "Enter the link" }); })),
});
export type BusinessPayload = z.infer<typeof businessPayload>;

export function defaultDays(): BusinessDayHours[] {
  return BUSINESS_DAYS.map((d) => (d === "sun" ? { open: false, slots: [] } : { open: true, slots: [{ from: "09:00", to: d === "sat" ? "14:00" : "19:00" }] }));
}

export function defaultBusinessPayload(): Record<string, unknown> {
  return {
    company: "", title: "", subtitle: "", primaryColor: "", secondaryColor: "", coverFileId: "", logoFileId: "", welcomeFileId: "",
    button: { label: "", url: "" },
    hours: { mode: "days", format: "12", timezone: "Africa/Nairobi", days: defaultDays() },
    contact: { name: "", phone: "", whatsapp: "", email: "", website: "" },
    location: { mode: "manual", street: "", postalCode: "", city: "", state: "", country: "", url: "" },
    facilities: [], about: "", socials: [],
  };
}

/** "09:00" as "9:00 AM" (12-hour) or "09:00" (24-hour). */
export function formatBusinessTime(hhmm: string, format: "12" | "24"): string {
  if (format === "24") return hhmm;
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

const slotsKey = (d: BusinessDayHours) => (d.open ? d.slots.map((s) => `${s.from}-${s.to}`).join(",") : "closed");

/** Rows for the hours table: consecutive days with the same hours are merged ("Mon – Fri"). */
export function groupBusinessHours(h: Pick<BusinessHours, "days" | "format">): { days: string; hours: string; closed: boolean; from: number; to: number }[] {
  const out: { days: string; hours: string; closed: boolean; from: number; to: number }[] = [];
  let i = 0;
  while (i < 7) {
    let j = i;
    while (j + 1 < 7 && slotsKey(h.days[j + 1]!) === slotsKey(h.days[i]!)) j++;
    const d = h.days[i]!;
    const label = i === j ? BUSINESS_DAY_LABELS[BUSINESS_DAYS[i]!] : `${BUSINESS_DAY_SHORT[BUSINESS_DAYS[i]!]} – ${BUSINESS_DAY_SHORT[BUSINESS_DAYS[j]!]}`;
    const closed = !d.open || !d.slots.length;
    out.push({ days: label, closed, from: i, to: j, hours: closed ? "Closed" : d.slots.map((s) => `${formatBusinessTime(s.from, h.format)} – ${formatBusinessTime(s.to, h.format)}`).join(", ") });
    i = j + 1;
  }
  return out;
}

const mins = (t: string) => { const [h, m] = t.split(":").map(Number) as [number, number]; return h * 60 + m; };

/** Day of week (0 = Monday) and minutes since midnight at `now` in the business's time zone. */
export function businessClock(now: Date, timezone: string): { day: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
  return { day: Math.max(0, day), minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

/**
 * Whether the business is open at `now`, with a short label: "Open now · closes 7:00 PM", "Closed · opens 9:00 AM",
 * "Closed · opens Mon 9:00 AM" or "Open 24 hours". Null when hours are hidden or no day has opening times.
 */
export function businessOpenStatus(h: BusinessHours, now: Date): { open: boolean; label: string } | null {
  if (h.mode === "none") return null;
  if (h.mode === "always") return { open: true, label: "Open 24 hours" };
  const { day, minute } = businessClock(now, h.timezone);
  const week = 7 * 1440;
  const t = day * 1440 + minute;
  // Every opening period as [start, end) minutes from Monday 00:00; overnight periods end on the next day.
  const periods: [number, number][] = [];
  h.days.forEach((d, i) => {
    if (!d.open) return;
    for (const s of d.slots) {
      const a = i * 1440 + mins(s.from);
      let b = i * 1440 + mins(s.to);
      if (b <= a) b += 1440;
      periods.push([a, b]);
    }
  });
  if (!periods.length) return null;
  const at = (x: number) => { const m = ((x % week) + week) % week; return { day: Math.floor(m / 1440), time: `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}` }; };
  for (const [a, b] of periods) {
    for (const shift of [0, -week]) {
      if (t >= a + shift && t < b + shift) {
        // Merge back-to-back periods (e.g. 18:00–00:00 then 00:00–02:00) so the closing time is the real one.
        let end = b + shift;
        for (let k = 0; k < 14; k++) {
          const next = periods.find(([a2]) => a2 === ((end % week) + week) % week);
          if (!next) break;
          end += next[1] - next[0];
        }
        const close = at(end);
        return { open: true, label: `Open now · closes ${close.day !== day && end - t > 12 * 60 ? `${BUSINESS_DAY_SHORT[BUSINESS_DAYS[close.day]!]} ` : ""}${formatBusinessTime(close.time, h.format)}` };
      }
    }
  }
  // Next opening: the smallest start after now (wrapping into next week).
  let best = Infinity;
  for (const [a] of periods) best = Math.min(best, a > t ? a : a + week);
  const open = at(best);
  const sameDay = open.day === day && best - t < 1440;
  const tomorrow = open.day === (day + 1) % 7 && best - t < 2 * 1440;
  return { open: false, label: `Closed · opens ${sameDay ? "" : tomorrow ? "tomorrow " : `${BUSINESS_DAY_SHORT[BUSINESS_DAYS[open.day]!]} `}${formatBusinessTime(open.time, h.format)}` };
}

/** The address on one line, from the manual address fields. */
export function businessAddress(l: BusinessPayload["location"]): string {
  return [l.street, [l.postalCode, l.city].filter(Boolean).join(" "), l.state, l.country].map((s) => s.trim()).filter(Boolean).join(", ");
}
