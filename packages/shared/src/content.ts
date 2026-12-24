import { z } from "zod";
import { pollPayload, emptyQuestion } from "./poll.js";
import { cardFields } from "./card.js";

import { formatKes, payPayload } from "./pay.js";
import { menuItemCount, menuPayload, newMenuId } from "./menu.js";
import { queuePayload } from "./queue.js";
import { inventoryPayload } from "./inventory.js";
import { ticketPayload } from "./tickets.js";
import { attendancePayload } from "./attendance.js";
import { verifyPayload } from "./verify.js";
import { loyaltyPayload } from "./loyalty.js";
import { reviewPayload } from "./feedback.js";
import { businessPayload, defaultBusinessPayload } from "./business.js";

/** Every QR content type the platform supports. */
export const QR_TYPES = ["url", "text", "email", "phone", "sms", "wifi", "vcard", "geo", "event", "product", "social", "document", "poll", "pay", "menu", "review", "loyalty", "verify", "attendance", "ticket", "inventory", "queue", "business"] as const;
export type QrType = (typeof QR_TYPES)[number];

const httpUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, "Must be a valid http(s) URL");

export const urlPayload = z.object({ url: httpUrl });
export const textPayload = z.object({ text: z.string().min(1).max(2000) });
export const emailPayload = z.object({
  to: z.email().max(254),
  subject: z.string().max(200).optional().default(""),
  body: z.string().max(1000).optional().default(""),
});
export const phonePayload = z.object({ number: z.string().trim().min(3).max(32).regex(/^[+0-9 ()-]+$/, "Invalid phone number") });
export const smsPayload = z.object({
  number: z.string().trim().min(3).max(32).regex(/^[+0-9 ()-]+$/, "Invalid phone number"),
  message: z.string().max(500).optional().default(""),
});
export const wifiPayload = z.object({
  ssid: z.string().min(1).max(64),
  password: z.string().max(128).optional().default(""),
  encryption: z.enum(["WPA", "WEP", "nopass"]).default("WPA"),
  hidden: z.boolean().optional().default(false),
});
export const vcardPayload = z.object({
  firstName: z.string().max(100).default(""),
  lastName: z.string().max(100).default(""),
  organization: z.string().max(150).optional().default(""),
  title: z.string().max(100).optional().default(""),
  phone: z.string().max(40).optional().default(""),
  mobile: z.string().max(40).optional().default(""),
  email: z.string().max(254).optional().default(""),
  website: z.string().max(500).optional().default(""),
  address: z.string().max(300).optional().default(""),
  note: z.string().max(500).optional().default(""),
  ...cardFields,
}).refine((v) => v.firstName || v.lastName || v.organization, "A name or organization is required");
export const geoPayload = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  label: z.string().max(100).optional().default(""),
});
export const eventPayload = z.object({
  title: z.string().min(1).max(200),
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
  location: z.string().max(300).optional().default(""),
  description: z.string().max(1000).optional().default(""),
}).refine((v) => new Date(v.end) >= new Date(v.start), "End must be after start");

/** A product profile managed in the Products module; the code opens its hosted product page. */
export const productPayload = z.object({ productId: z.uuid("Choose a product") });

export const SOCIAL_NETWORKS = ["facebook", "instagram", "x", "tiktok", "linkedin", "youtube", "whatsapp", "telegram", "website", "other"] as const;
export const socialPayload = z.object({
  title: z.string().trim().min(1, "Enter a page title").max(100),
  description: z.string().max(300).optional().default(""),
  links: z.array(z.object({ network: z.enum(SOCIAL_NETWORKS), label: z.string().max(60).optional().default(""), url: httpUrl })).min(1, "Add at least one link").max(12),
});

/** An uploaded PDF or document (file id from POST /uploads); the code opens a hosted download page. */
export const documentPayload = z.object({
  fileId: z.uuid("Upload a document"),
  title: z.string().trim().min(1, "Enter a title").max(150),
  description: z.string().max(500).optional().default(""),
});

/** Types that need a hosted page, so they can only be dynamic codes. */
export const DYNAMIC_ONLY_TYPES: readonly QrType[] = ["product", "social", "document", "poll", "pay", "menu", "review", "loyalty", "verify", "attendance", "ticket", "inventory", "queue", "business"];

export const payloadSchemas = {
  url: urlPayload,
  text: textPayload,
  email: emailPayload,
  phone: phonePayload,
  sms: smsPayload,
  wifi: wifiPayload,
  vcard: vcardPayload,
  geo: geoPayload,
  event: eventPayload,
  product: productPayload,
  social: socialPayload,
  document: documentPayload,
  poll: pollPayload,
  pay: payPayload,
  menu: menuPayload,
  queue: queuePayload,
  inventory: inventoryPayload,
  ticket: ticketPayload,
  attendance: attendancePayload,
  verify: verifyPayload,
  loyalty: loyaltyPayload,
  review: reviewPayload,
  business: businessPayload,
} as const;

export type PayloadFor<T extends QrType> = z.infer<(typeof payloadSchemas)[T]>;

/** Validate a payload for a type; returns the parsed payload or throws a ZodError. */
export function parsePayload(type: QrType, payload: unknown): Record<string, unknown> {
  const schema = payloadSchemas[type];
  if (!schema) throw new Error(`Unknown QR type: ${type}`);
  return schema.parse(payload) as Record<string, unknown>;
}

function escWifi(v: string): string {
  return v.replace(/([\\;,:"])/g, "\\$1");
}
function escVcard(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([;,])/g, "\\$1");
}
function icsDate(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** Build the raw string that is encoded into a static QR code (or served by a dynamic landing page). */
export function encodeContent(type: QrType, raw: unknown): string {
  const p = parsePayload(type, raw) as any;
  switch (type) {
    case "url":
      return p.url;
    case "text":
      return p.text;
    case "email": {
      const params = new URLSearchParams();
      if (p.subject) params.set("subject", p.subject);
      if (p.body) params.set("body", p.body);
      const q = params.toString().replace(/\+/g, "%20");
      return `mailto:${p.to}${q ? `?${q}` : ""}`;
    }
    case "phone":
      return `tel:${p.number.replace(/[ ()-]/g, "")}`;
    case "sms":
      return `SMSTO:${p.number.replace(/[ ()-]/g, "")}:${p.message ?? ""}`;
    case "wifi":
      return `WIFI:T:${p.encryption};S:${escWifi(p.ssid)};${p.encryption === "nopass" ? "" : `P:${escWifi(p.password ?? "")};`}${p.hidden ? "H:true;" : ""};`;
    case "vcard": {
      const lines = [
        "BEGIN:VCARD",
        "VERSION:3.0",
        `N:${escVcard(p.lastName)};${escVcard(p.firstName)};;;`,
        `FN:${escVcard([p.firstName, p.lastName].filter(Boolean).join(" ") || p.organization)}`,
      ];
      if (p.organization) lines.push(`ORG:${escVcard(p.organization)}`);
      if (p.title) lines.push(`TITLE:${escVcard(p.title)}`);
      if (p.phone) lines.push(`TEL;TYPE=WORK,VOICE:${escVcard(p.phone)}`);
      if (p.mobile) lines.push(`TEL;TYPE=CELL:${escVcard(p.mobile)}`);
      if (p.email) lines.push(`EMAIL:${escVcard(p.email)}`);
      if (p.website) lines.push(`URL:${escVcard(p.website)}`);
      if (p.address) lines.push(`ADR;TYPE=WORK:;;${escVcard(p.address)};;;;`);
      if (p.note) lines.push(`NOTE:${escVcard(p.note)}`);
      lines.push("END:VCARD");
      return lines.join("\n");
    }
    case "geo":
      return `geo:${p.latitude},${p.longitude}${p.label ? `?q=${encodeURIComponent(p.label)}` : ""}`;
    case "event": {
      const lines = [
        "BEGIN:VEVENT",
        `SUMMARY:${escVcard(p.title)}`,
        `DTSTART:${icsDate(p.start)}`,
        `DTEND:${icsDate(p.end)}`,
      ];
      if (p.location) lines.push(`LOCATION:${escVcard(p.location)}`);
      if (p.description) lines.push(`DESCRIPTION:${escVcard(p.description)}`);
      lines.push("END:VEVENT");
      return lines.join("\n");
    }
    case "product":
    case "social":
    case "document":
    case "poll":
    case "pay":
    case "menu":
    case "review":
    case "loyalty":
    case "verify":
    case "attendance":
    case "ticket":
    case "inventory":
    case "queue":
    case "business":
      throw new Error(`${QR_TYPE_LABELS[type]} codes are hosted pages and must be dynamic`);
  }
}

/** Human-readable one-line summary of a payload, used in lists. */
export function summarizeContent(type: QrType, p: any): string {
  switch (type) {
    case "url": return p?.url ?? "";
    case "text": return String(p?.text ?? "").slice(0, 80);
    case "email": return p?.to ?? "";
    case "phone": return p?.number ?? "";
    case "sms": return p?.number ?? "";
    case "wifi": return `Wi-Fi: ${p?.ssid ?? ""}`;
    case "vcard": return [p?.firstName, p?.lastName].filter(Boolean).join(" ") || p?.organization || "Contact";
    case "geo": return `${p?.latitude}, ${p?.longitude}`;
    case "event": return p?.title ?? "Event";
    case "product": return "Product page";
    case "social": return p?.title ?? "Social links";
    case "document": return p?.title ?? "Document";
    case "poll": return `${p?.title ?? "Poll"} · ${(p?.questions ?? []).length} question${(p?.questions ?? []).length === 1 ? "" : "s"}`;
    case "pay": return `${p?.title ?? "Payment"} · ${p?.amountMode === "fixed" ? formatKes(p?.amount) : "any amount"}`;
    case "review": return `${p?.title ?? "Reviews"} · reviews and complaints`;
    case "loyalty": return `${p?.title ?? "Loyalty"} · ${p?.stampsRequired ?? 10} stamps for ${p?.reward ?? "a reward"}`;
    case "verify": return `${p?.brand ? `${p.brand} ` : ""}${p?.title ?? "Product"} · authenticity check`;
    case "attendance": return `${p?.title ?? "Workplace"} · clock in from ${p?.workdayStart ?? "08:00"}`;
    case "ticket": return `${p?.title ?? "Event"}${p?.venue ? ` · ${p.venue}` : ""} · ${(p?.ticketTypes ?? []).length} ticket type${(p?.ticketTypes ?? []).length === 1 ? "" : "s"}`;
    case "inventory": return `${p?.title ?? "Store"} · item labels for stock and assets`;
    case "queue": return `${p?.title ?? "Queue"} · take a number${p?.smsEnabled ? ", SMS when it’s your turn" : ""}`;
    case "business": return [p?.company || "Business page", p?.title].filter(Boolean).join(" · ");
    case "menu": return `${p?.title ?? "Menu"} · ${menuItemCount(p)} dish${menuItemCount(p) === 1 ? "" : "es"}`;
  }
}

export const QR_TYPE_LABELS: Record<QrType, string> = {
  url: "Website URL",
  text: "Plain text",
  email: "Email",
  phone: "Phone call",
  sms: "SMS",
  wifi: "Wi-Fi network",
  vcard: "Contact card (vCard)",
  geo: "Location",
  event: "Calendar event",
  product: "Product page",
  social: "Social media links",
  document: "PDF / document",
  poll: "Poll / feedback",
  pay: "Pay with M-Pesa",
  menu: "Restaurant menu & ordering",
  queue: "Queue tickets",
  inventory: "Asset & stock tracking",
  ticket: "Event tickets",
  attendance: "Staff attendance",
  verify: "Product verification (anti-counterfeit)",
  loyalty: "Loyalty stamp card",
  review: "Reviews & complaints",
  business: "Business page",
};

/** Empty form values for each content type, shared by the web and mobile editors. */
export const DEFAULT_PAYLOADS: Record<QrType, Record<string, unknown>> = {
  url: { url: "https://" },
  text: { text: "" },
  email: { to: "", subject: "", body: "" },
  phone: { number: "" },
  sms: { number: "", message: "" },
  wifi: { ssid: "", password: "", encryption: "WPA", hidden: false },
  vcard: { firstName: "", lastName: "", organization: "", title: "", phone: "", mobile: "", email: "", website: "", address: "", note: "", photoFileId: "", whatsapp: "", socials: [], template: "classic", color: "" },
  geo: { latitude: 0, longitude: 0, label: "" },
  event: { title: "", start: "", end: "", location: "", description: "" },
  product: { productId: "" },
  social: { title: "", description: "", links: [{ network: "instagram", label: "", url: "https://" }] },
  document: { fileId: "", title: "", description: "" },
  get poll() {
    return { title: "", description: "", questions: [emptyQuestion("single")], acceptingResponses: true, oneResponsePerDevice: true, showResultsToParticipants: false, thankYouMessage: "" };
  },
  pay: { accountId: "", title: "", description: "", amountMode: "open", amount: null, minAmount: 1, maxAmount: 250000, askReference: false, referenceLabel: "Order number", referenceRequired: false, acceptingPayments: true, thankYouMessage: "" },
  review: { title: "", question: "How was your experience?", categories: [], allowComplaints: true, askContact: "low_ratings", publicReviewUrl: "", publicReviewMinRating: 4, alertAtOrBelow: 2, acceptingFeedback: true, thankYouMessage: "" },
  loyalty: { title: "", reward: "", stampsRequired: 10, description: "", maxStampsPerDay: 1, acceptingMembers: true, terms: "" },
  verify: { title: "", brand: "", description: "", warnAfterDevices: 3, allowReports: true, supportPhone: "", buyUrl: "" },
  attendance: { title: "", workdayStart: "08:00", graceMinutes: 15, requireKiosk: false, pinEveryTime: false, acceptingClockIns: true },
  ticket: { title: "", venue: "", startsAt: "", endsAt: "", description: "", ticketTypes: [{ id: "regular", name: "Regular", description: "", price: 0, quantity: 100, maxPerOrder: 10, onSale: true }], accountId: null, acceptingOrders: true, askEmail: false, terms: "" },
  inventory: { title: "", description: "", locations: [], publicDetails: false, contactLine: "", lowStockAlerts: true },
  queue: { title: "", description: "", prefix: "A", counters: [], askName: true, smsEnabled: false, notifyAhead: 2, maxWaiting: 0, acceptingTickets: true },
  get business() {
    return defaultBusinessPayload();
  },
  get menu() {
    return { title: "", description: "", sections: [{ id: newMenuId(), name: "Mains", items: [{ id: newMenuId(), name: "", description: "", price: 0, available: true }] }], ordering: "table", tables: [], payment: "none", accountId: null, acceptingOrders: true, footnote: "", thankYouMessage: "" };
  },
};

/** Validate with the same schema the API uses; returns field → first message ("_" for object-level errors). */
export function validatePayload(type: QrType, payload: Record<string, unknown>): Record<string, string> {
  const r = (payloadSchemas[type] as z.ZodTypeAny).safeParse(payload);
  if (r.success) return {};
  const out: Record<string, string> = {};
  for (const i of r.error.issues) {
    out[String(i.path[0] ?? "_")] ??= i.message;
    // Nested lists (poll questions) also get a full path such as "questions.2.label".
    if (i.path.length > 1) out[i.path.map(String).join(".")] ??= i.message;
  }
  return out;
}
