import { CARD_SOCIAL_LABELS, encodeContent, fixWhatsappUrl, vcardPayload, whatsappLink, whatsappNumber, type CardTemplate } from "@qr/shared";

/**
 * The hosted digital business card a dynamic contact (vCard) code opens: photo or initials, name,
 * title and company, one-tap actions, details, social profiles, Save contact and share links, in
 * one of several owner-chosen designs. Pure HTML and CSS (the landing page CSP allows no scripts).
 */

export const esc = (s: unknown) => String(s ?? "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

export type CardData = ReturnType<typeof readCard>;

/** Parse a stored contact payload with defaults, so codes made before card designs existed still render. */
export function readCard(payload: unknown) {
  const r = vcardPayload.safeParse(payload ?? {});
  const p: any = r.success ? r.data : { ...(payload as object), socials: [], template: "classic", color: "", photoFileId: "", whatsapp: "" };
  return p as {
    firstName: string; lastName: string; organization: string; title: string; phone: string; mobile: string; email: string; website: string;
    address: string; note: string; photoFileId: string; whatsapp: string; socials: { network: keyof typeof CARD_SOCIAL_LABELS; url: string }[]; template: CardTemplate; color: string;
  };
}

export const cardName = (p: { firstName?: string; lastName?: string; organization?: string }) => [p.firstName, p.lastName].filter(Boolean).join(" ") || p.organization || "Contact";

const digits = (v: string) => v.replace(/[^\d+]/g, "");

/** Accept "example.com" as well as full URLs; anything that is not http(s) after that is dropped. */
export function webUrl(v: string): string | null {
  const s = v.trim();
  if (!s) return null;
  const withScheme = /^https?:\/\//i.test(s) ? s : /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s) ? `https://${s}` : null;
  if (!withScheme) return null;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}
export const prettyUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
const validEmail = (v: string) => /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(v.trim());

function initials(p: CardData) {
  const a = [p.firstName, p.lastName].filter(Boolean).map((s) => s.trim()[0]).join("");
  return (a || (p.organization || "?").trim().slice(0, 2)).toUpperCase();
}

/** Readable text colour on top of a brand colour (WCAG relative luminance). */
export function onColor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? "#111827" : "#ffffff";
}
export function shade(hex: string, f: number): string {
  const n = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const m = n.map((c) => Math.round(f < 0 ? c * (1 + f) : c + (255 - c) * f));
  return `#${m.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

// Inline SVG icons (stroke-based, 24px grid). Inline SVG needs no img-src, so it works under the strict CSP.
export const svg = (inner: string, fill = false) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" ${fill ? 'fill="currentColor" stroke="none"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'}>${inner}</svg>`;
export const ICON = {
  phone: svg('<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>'),
  mobile: svg('<rect x="6" y="2" width="12" height="20" rx="2.5"/><line x1="11" y1="18" x2="13" y2="18"/>'),
  whatsapp: svg('<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 .8a4 4 0 0 1-1.8-1.8l.8-1-1-2L9 9.5z"/>'),
  mail: svg('<rect x="2" y="4" width="20" height="16" rx="2"/><polyline points="22,6 12,13 2,6"/>'),
  web: svg('<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>'),
  map: svg('<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>'),
  save: svg('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/>'),
  share: svg('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/>'),
};
export const SOCIAL_ICON: Record<string, string> = {
  linkedin: svg('<path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/>'),
  x: svg('<path d="M4 4l16 16M20 4L4 20"/>'),
  facebook: svg('<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>'),
  instagram: svg('<rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/><line x1="17.5" y1="6.5" x2="17.5" y2="6.5"/>'),
  tiktok: svg('<path d="M16 3a5 5 0 0 0 5 5M16 3v12a5 5 0 1 1-5-5"/>'),
  youtube: svg('<path d="M22.5 6.4a2.8 2.8 0 0 0-1.9-2C18.9 4 12 4 12 4s-6.9 0-8.6.5a2.8 2.8 0 0 0-1.9 2A29 29 0 0 0 1 12a29 29 0 0 0 .5 5.6 2.8 2.8 0 0 0 1.9 2c1.7.4 8.6.4 8.6.4s6.9 0 8.6-.5a2.8 2.8 0 0 0 1.9-2A29 29 0 0 0 23 12a29 29 0 0 0-.5-5.6z"/><polygon points="9.75 15 15.5 12 9.75 9"/>'),
  github: svg('<path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.9a3.4 3.4 0 0 0-.9-2.6c3.1-.3 6.4-1.5 6.4-7A5.4 5.4 0 0 0 20 4.8 5 5 0 0 0 19.9 1S18.7.7 16 2.5a13.4 13.4 0 0 0-7 0C6.3.7 5.1 1 5.1 1A5 5 0 0 0 5 4.8a5.4 5.4 0 0 0-1.5 3.7c0 5.4 3.3 6.6 6.4 7A3.4 3.4 0 0 0 9 18.1V22"/>'),
  telegram: svg('<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>'),
  other: svg('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'),
};

export interface CardOptions {
  code: string;
  /** Hosted photo URL when the payload's photo file exists. */
  photoUrl: string | null;
  /** Company logo from workspace branding, when the plan allows it. */
  logoUrl: string | null;
  /** Workspace brand colour, used when the card has no colour of its own. */
  brandColor: string;
  /** The code's public short URL, for share links. */
  shareUrl: string;
}

/** Build the card page body and its CSS. */
export function cardPage(p: CardData, o: CardOptions): { title: string; body: string; css: string } {
  const name = cardName(p);
  const t: CardTemplate = p.template ?? "classic";
  const color = /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : /^#[0-9a-f]{6}$/i.test(o.brandColor) ? o.brandColor : "#1d4ed8";
  const web = webUrl(p.website);
  const email = validEmail(p.email) ? p.email.trim() : "";
  const callNumber = p.mobile || p.phone;
  const wa = whatsappLink(p.whatsapp);
  const mapUrl = p.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.address)}` : null;
  const saveHref = `/r/${encodeURIComponent(o.code)}?download=1`;

  const actions = [
    callNumber ? { href: `tel:${digits(callNumber)}`, icon: ICON.phone, label: "Call" } : null,
    wa ? { href: wa, icon: ICON.whatsapp, label: "WhatsApp" } : null,
    email ? { href: `mailto:${email}`, icon: ICON.mail, label: "Email" } : null,
    web ? { href: web, icon: ICON.web, label: "Website" } : null,
    mapUrl ? { href: mapUrl, icon: ICON.map, label: "Directions" } : null,
  ].filter(Boolean) as { href: string; icon: string; label: string }[];

  const rows = [
    p.mobile ? { href: `tel:${digits(p.mobile)}`, icon: ICON.mobile, label: "Mobile", value: p.mobile } : null,
    p.phone ? { href: `tel:${digits(p.phone)}`, icon: ICON.phone, label: "Work", value: p.phone } : null,
    wa && whatsappNumber(p.whatsapp) !== whatsappNumber(p.mobile) ? { href: wa, icon: ICON.whatsapp, label: "WhatsApp", value: p.whatsapp } : null,
    email ? { href: `mailto:${email}`, icon: ICON.mail, label: "Email", value: email } : null,
    web ? { href: web, icon: ICON.web, label: "Website", value: prettyUrl(web) } : null,
    p.address ? { href: mapUrl!, icon: ICON.map, label: "Address", value: p.address } : null,
  ].filter(Boolean) as { href: string; icon: string; label: string; value: string }[];

  const ext = (href: string) => (/^https?:/i.test(href) ? ' target="_blank" rel="noopener"' : "");
  const avatar = o.photoUrl
    ? `<img class="vc-avatar" src="${esc(o.photoUrl)}" alt="${esc(name)}">`
    : `<div class="vc-avatar vc-initials" aria-hidden="true">${esc(initials(p))}</div>`;
  const logo = o.logoUrl ? `<img class="vc-logo" src="${esc(o.logoUrl)}" alt="${esc(p.organization)}">` : "";
  const identity = `<h1 class="vc-name">${esc(name)}</h1>${p.title ? `<div class="vc-title">${esc(p.title)}</div>` : ""}${p.organization && name !== p.organization ? `<div class="vc-org">${esc(p.organization)}</div>` : ""}`;
  const actionBar = actions.length
    ? `<nav class="vc-actions" aria-label="Contact">${actions.map((a) => `<a href="${esc(a.href)}"${ext(a.href)}><span class="vc-ico">${a.icon}</span><span>${a.label}</span></a>`).join("")}</nav>` : "";

  let top: string;
  if (t === "printed") {
    const lines = [p.mobile || p.phone ? `${ICON.phone}<span>${esc(p.mobile || p.phone)}</span>` : "", email ? `${ICON.mail}<span>${esc(email)}</span>` : "", web ? `${ICON.web}<span>${esc(prettyUrl(web))}</span>` : "", p.address ? `${ICON.map}<span>${esc(p.address)}</span>` : ""].filter(Boolean);
    top = `<div class="vc-print"><div class="vc-print-head">${logo || (p.organization ? `<div class="vc-print-org">${esc(p.organization)}</div>` : "")}${o.photoUrl ? avatar : ""}</div>
<div class="vc-print-id">${logo ? identity : identity.replace(/<div class="vc-org">.*?<\/div>/, "")}</div>${lines.length ? `<ul class="vc-print-lines">${lines.map((l) => `<li>${l}</li>`).join("")}</ul>` : ""}<div class="vc-print-bar"></div></div>${actionBar}`;
  } else if (t === "minimal") {
    top = `${logo ? `<div class="vc-logo-row">${logo}</div>` : ""}<div class="vc-head">${avatar}<div>${identity}</div></div>${actionBar}`;
  } else {
    top = `<div class="vc-banner">${logo}</div>${avatar}<div class="vc-id">${identity}</div>${actionBar}`;
  }

  const share = encodeURIComponent(`${name}${p.title ? `, ${p.title}` : ""}${p.organization && name !== p.organization ? ` at ${p.organization}` : ""}: ${o.shareUrl}`);
  const socials = p.socials?.length
    ? `<section class="vc-sec"><h2>Connect</h2><div class="vc-socials">${p.socials.map((s) => `<a href="${esc(webUrl(fixWhatsappUrl(s.url)) ?? "#")}" target="_blank" rel="noopener" aria-label="${esc(CARD_SOCIAL_LABELS[s.network] ?? "Link")}" title="${esc(CARD_SOCIAL_LABELS[s.network] ?? "Link")}">${SOCIAL_ICON[s.network] ?? SOCIAL_ICON.other}</a>`).join("")}</div></section>` : "";

  const body = `<article class="vc t-${t}">
<div class="vc-card">${top}
<a class="vc-save" href="${esc(saveHref)}">${ICON.save}<span>Save contact</span></a></div>
${rows.length ? `<section class="vc-sec"><h2>Contact details</h2><ul class="vc-rows">${rows.map((r) => `<li><a href="${esc(r.href)}"${ext(r.href)}><span class="vc-ico">${r.icon}</span><span><small>${r.label}</small>${esc(r.value)}</span></a></li>`).join("")}</ul></section>` : ""}
${p.note ? `<section class="vc-sec"><h2>About</h2><p>${esc(p.note)}</p></section>` : ""}
${socials}
<div class="vc-share"><a href="https://wa.me/?text=${share}" target="_blank" rel="noopener">${ICON.share}<span>Share on WhatsApp</span></a><a href="mailto:?subject=${encodeURIComponent(name)}&amp;body=${share}">${ICON.mail}<span>Email this card</span></a></div>
</article>`;
  return { title: name, body, css: cardCss(t, color) };
}

function cardCss(t: CardTemplate, color: string): string {
  const on = onColor(color);
  const dark = shade(color, -0.35);
  const soft = shade(color, 0.9);
  const base = `:root{--vc:${color};--vc-on:${on};--vc-dark:${dark};--vc-soft:${soft}}
.wrap{padding-top:16px}.vc{display:block}.vc-card{background:#fff;border-radius:22px;box-shadow:0 14px 40px rgba(15,23,42,.10);overflow:hidden;padding-bottom:20px;margin-bottom:14px;text-align:center}
.vc-banner{height:120px;background:linear-gradient(135deg,var(--vc),var(--vc-dark));position:relative}.vc-banner .vc-logo{position:absolute;top:14px;left:14px;max-height:34px;max-width:120px;background:#fff;border-radius:8px;padding:4px 6px;object-fit:contain}
.vc-avatar{width:112px;height:112px;border-radius:50%;object-fit:cover;border:4px solid #fff;box-shadow:0 6px 18px rgba(0,0,0,.14);margin:-58px auto 0;display:block;background:#fff;position:relative}
.vc-initials{display:flex;align-items:center;justify-content:center;font-size:2.4rem;font-weight:700;letter-spacing:.02em;background:var(--vc-soft);color:var(--vc-dark)}
.vc-id{padding:12px 20px 0}.vc-name{font-size:1.6rem;line-height:1.2;margin:0;color:#0f172a;font-weight:750}.vc-title{color:var(--vc);font-weight:600;margin-top:4px}.vc-org{color:#64748b;margin-top:2px}
.vc-actions{display:flex;justify-content:center;gap:4px;flex-wrap:wrap;padding:18px 12px 4px}.vc-actions a{display:flex;flex-direction:column;align-items:center;gap:6px;text-decoration:none;color:#334155;font-size:.7rem;font-weight:600;width:60px}
.vc-actions .vc-ico{width:48px;height:48px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--vc-soft);color:var(--vc-dark)}
.vc-save{display:flex;align-items:center;justify-content:center;gap:8px;margin:16px 20px 0;padding:14px;border-radius:14px;background:var(--vc);color:var(--vc-on);text-decoration:none;font-weight:700;font-size:1rem;box-shadow:0 6px 16px rgba(0,0,0,.12)}
.vc-sec{background:#fff;border-radius:18px;box-shadow:0 8px 24px rgba(15,23,42,.06);padding:18px 18px 8px;margin-bottom:14px}.vc-sec h2{font-size:.75rem;text-transform:uppercase;letter-spacing:.08em;color:#94a3b8;margin:0 0 6px}.vc-sec p{margin:4px 0 12px;color:#334155}
.vc-rows{list-style:none;margin:0;padding:0}.vc-rows li+li{border-top:1px solid #f1f5f9}.vc-rows a{display:flex;align-items:center;gap:14px;padding:12px 0;text-decoration:none;color:#0f172a;font-weight:600;word-break:break-word}
.vc-rows .vc-ico{flex:0 0 40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:var(--vc-soft);color:var(--vc-dark)}.vc-rows small{display:block;color:#94a3b8;font-weight:500;font-size:.75rem}
.vc-socials{display:flex;gap:10px;flex-wrap:wrap;padding:6px 0 12px}.vc-socials a{width:46px;height:46px;border-radius:14px;display:flex;align-items:center;justify-content:center;background:var(--vc);color:var(--vc-on)}
.vc-share{display:flex;gap:10px;margin-bottom:14px}.vc-share a{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;padding:11px;border-radius:12px;border:1.5px solid #e2e8f0;background:#fff;color:#334155;text-decoration:none;font-size:.82rem;font-weight:600}
.vc-share svg{width:16px;height:16px}`;
  const extra: Record<CardTemplate, string> = {
    classic: "",
    modern: `.t-modern .vc-card{background:linear-gradient(160deg,var(--vc) 0%,var(--vc-dark) 100%);color:var(--vc-on)}.t-modern .vc-banner{background:none;height:84px}
.t-modern .vc-avatar{width:132px;height:132px;border-radius:28px;margin-top:-56px;border:0;box-shadow:0 10px 30px rgba(0,0,0,.25)}.t-modern .vc-name,.t-modern .vc-title,.t-modern .vc-org{color:var(--vc-on)}.t-modern .vc-org{opacity:.8}
.t-modern .vc-actions a{color:var(--vc-on)}.t-modern .vc-actions .vc-ico{background:rgba(255,255,255,.18);color:var(--vc-on);border:1px solid rgba(255,255,255,.3)}.t-modern .vc-save{background:#fff;color:var(--vc-dark)}`,
    minimal: `.t-minimal .vc-card{text-align:left;box-shadow:none;border:1px solid #e5e7eb;padding:24px 0 20px;background:linear-gradient(var(--vc),var(--vc)) top/100% 4px no-repeat,#fff}.t-minimal .vc-logo-row{padding:0 20px 14px}.t-minimal .vc-logo{max-height:30px;max-width:130px;object-fit:contain}
.t-minimal .vc-head{display:flex;align-items:center;gap:16px;padding:0 20px}.t-minimal .vc-avatar{width:76px;height:76px;margin:0;border:0;box-shadow:none;flex:0 0 76px}.t-minimal .vc-initials{font-size:1.6rem}
.t-minimal .vc-name{font-size:1.4rem}.t-minimal .vc-actions{justify-content:flex-start;padding:18px 14px 0}.t-minimal .vc-actions .vc-ico{background:#fff;border:1.5px solid #e5e7eb;color:var(--vc)}.t-minimal .vc-save{box-shadow:none}
.t-minimal .vc-sec{box-shadow:none;border:1px solid #e5e7eb}`,
    executive: `body{background:#0b1120}footer{color:#64748b}.t-executive .vc-card,.t-executive .vc-sec{background:#111827;box-shadow:0 14px 40px rgba(0,0,0,.4);border:1px solid #1f2937}
.t-executive .vc-banner{background:linear-gradient(135deg,#111827,#1f2937);height:110px;border-bottom:2px solid var(--vc)}.t-executive .vc-avatar{border-color:var(--vc);background:#111827}.t-executive .vc-initials{background:#1f2937;color:#f8fafc}
.t-executive .vc-name{color:#f8fafc;font-family:Georgia,'Times New Roman',serif;font-weight:600;letter-spacing:.01em}.t-executive .vc-title{color:var(--vc);text-transform:uppercase;letter-spacing:.12em;font-size:.78rem}.t-executive .vc-org{color:#94a3b8}
.t-executive .vc-actions a{color:#cbd5e1}.t-executive .vc-actions .vc-ico,.t-executive .vc-rows .vc-ico{background:#1f2937;color:var(--vc)}.t-executive .vc-rows a{color:#f1f5f9}.t-executive .vc-rows li+li{border-color:#1f2937}.t-executive .vc-sec p{color:#cbd5e1}
.t-executive .vc-share a{background:#111827;border-color:#1f2937;color:#cbd5e1}`,
    printed: `.t-printed .vc-card{background:none;box-shadow:none;overflow:visible;padding-bottom:4px}
.t-printed .vc-print{position:relative;aspect-ratio:1.75/1;background:#fff;border-radius:10px;box-shadow:0 2px 4px rgba(0,0,0,.06),0 18px 40px rgba(15,23,42,.16);text-align:left;padding:18px 20px 22px;display:flex;flex-direction:column;overflow:hidden}
.t-printed .vc-print-head{display:flex;justify-content:space-between;align-items:flex-start;min-height:32px}.t-printed .vc-logo{max-height:34px;max-width:130px;object-fit:contain}.t-printed .vc-print-org{font-weight:800;color:var(--vc);letter-spacing:.04em;text-transform:uppercase;font-size:.8rem}
.t-printed .vc-avatar{width:48px;height:48px;margin:0;border:2px solid var(--vc-soft);box-shadow:none}.t-printed .vc-print-id{margin-top:auto}.t-printed .vc-name{font-size:1.25rem}.t-printed .vc-title{font-size:.82rem}.t-printed .vc-org{font-size:.8rem}
.t-printed .vc-print-lines{list-style:none;margin:8px 0 0;padding:8px 0 0;border-top:1px solid #e5e7eb;display:grid;grid-template-columns:1fr 1fr;gap:3px 12px;font-size:.68rem;color:#334155}.t-printed .vc-print-lines li{display:flex;align-items:center;gap:5px;min-width:0}
.t-printed .vc-print-lines span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.t-printed .vc-print-lines svg{width:11px;height:11px;flex:0 0 11px;color:var(--vc)}.t-printed .vc-print-bar{position:absolute;left:0;right:0;bottom:0;height:7px;background:linear-gradient(90deg,var(--vc),var(--vc-dark))}
.t-printed .vc-actions{padding-top:22px}.t-printed .vc-save{margin:14px 0 0}`,
  };
  return base + extra[t];
}

/** The .vcf served by "Save contact": the plain vCard plus WhatsApp, social profiles and the photo. */
export function cardVcf(p: CardData, photo: { mime: string; data: Buffer } | null): string {
  const lines = encodeContent("vcard", p).split("\n");
  const end = lines.pop()!; // END:VCARD
  const vesc = (v: string) => v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([;,])/g, "\\$1");
  let item = 0;
  if (p.whatsapp && digits(p.whatsapp) !== digits(p.mobile)) {
    item++;
    lines.push(`item${item}.TEL:${vesc(p.whatsapp)}`, `item${item}.X-ABLabel:WhatsApp`);
  }
  for (const s of p.socials ?? []) {
    const u = webUrl(s.url);
    if (!u) continue;
    item++;
    lines.push(`item${item}.URL:${vesc(u)}`, `item${item}.X-ABLabel:${CARD_SOCIAL_LABELS[s.network] ?? "Link"}`);
  }
  if (photo && photo.data.length <= 1024 * 1024 && /^image\/(jpeg|png)$/.test(photo.mime)) {
    const b64 = photo.data.toString("base64");
    const first = `PHOTO;ENCODING=b;TYPE=${photo.mime === "image/png" ? "PNG" : "JPEG"}:`;
    const folded = (first + b64).match(/.{1,74}/g)!.join("\r\n ");
    lines.push(folded);
  }
  lines.push(end);
  return lines.join("\r\n") + "\r\n";
}
