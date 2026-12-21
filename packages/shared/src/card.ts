import { z } from "zod";

/**
 * Digital business card options for contact (vCard) codes. A dynamic contact code opens a hosted
 * card page in one of these designs; static codes still carry the plain vCard.
 */
export const CARD_TEMPLATES = [
  { id: "classic", label: "Classic", description: "Colour banner, round photo, centred details" },
  { id: "printed", label: "Printed card", description: "Looks like a real business card, with buttons below" },
  { id: "modern", label: "Modern", description: "Full-colour header with large photo" },
  { id: "minimal", label: "Minimal", description: "Clean, white and left-aligned" },
  { id: "executive", label: "Executive", description: "Dark, premium look with serif name" },
] as const;
export type CardTemplate = (typeof CARD_TEMPLATES)[number]["id"];
export const CARD_TEMPLATE_IDS = CARD_TEMPLATES.map((t) => t.id) as [CardTemplate, ...CardTemplate[]];

/** Suggested brand colours shown as swatches; any #rrggbb colour is accepted. */
export const CARD_COLORS = ["#1d4ed8", "#0f766e", "#15803d", "#b91c1c", "#c2410c", "#7c3aed", "#be185d", "#0f172a", "#a16207"] as const;

export const CARD_SOCIALS = ["linkedin", "x", "facebook", "instagram", "tiktok", "youtube", "github", "telegram", "other"] as const;
export const CARD_SOCIAL_LABELS: Record<(typeof CARD_SOCIALS)[number], string> = {
  linkedin: "LinkedIn", x: "X", facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", github: "GitHub", telegram: "Telegram", other: "Link",
};

const cardUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, "Must be a valid http(s) URL");

/** Extra fields a contact payload may carry for its hosted card page. All optional, so older codes keep working. */
export const cardFields = {
  photoFileId: z.union([z.uuid(), z.literal("")]).optional().default(""),
  whatsapp: z.string().trim().max(40).regex(/^[+0-9 ()-]*$/, "Invalid phone number").optional().default(""),
  socials: z.array(z.object({ network: z.enum(CARD_SOCIALS), url: cardUrl })).max(8, "Up to 8 profiles").optional().default([]),
  template: z.enum(CARD_TEMPLATE_IDS).optional().default("classic"),
  color: z.union([z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #1d4ed8"), z.literal("")]).optional().default(""),
};

/**
 * A phone number as WhatsApp's international form (digits only, country code first), or "" when it has too few digits.
 * wa.me only opens a chat for full international numbers: a local 07xx / 01xx number (or 7xx / 1xx without the 0)
 * is taken as Kenyan (254). "+", "00" and spacing are dropped.
 */
export function whatsappNumber(raw: string | null | undefined): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("2540")) d = `254${d.slice(4)}`;
  if (d.startsWith("0") && d.length === 10) d = `254${d.slice(1)}`;
  else if (/^[17]\d{8}$/.test(d)) d = `254${d}`;
  return d.length >= 8 && d.length <= 15 ? d : "";
}

/** The https://wa.me/… chat link for a phone number, or null when the number isn't usable. */
export function whatsappLink(raw: string | null | undefined): string | null {
  const n = whatsappNumber(raw);
  return n ? `https://wa.me/${n}` : null;
}

/**
 * Fix a WhatsApp chat URL someone typed with a local number (https://wa.me/0712…, api.whatsapp.com/send?phone=07…),
 * which WhatsApp rejects. Other URLs come back unchanged.
 */
export function fixWhatsappUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    if (host === "wa.me") {
      const m = u.pathname.match(/^\/\+?([\d\s().-]+)\/?$/);
      const n = m ? whatsappNumber(m[1]) : "";
      if (n) return `https://wa.me/${n}${u.search}`;
    } else if ((host === "api.whatsapp.com" || host === "whatsapp.com") && u.searchParams.get("phone")) {
      const n = whatsappNumber(u.searchParams.get("phone"));
      if (n) { u.searchParams.set("phone", n); return u.toString(); }
    }
  } catch { /* not a URL */ }
  return url;
}
