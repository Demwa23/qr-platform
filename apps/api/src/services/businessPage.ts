import {
  BUSINESS_FACILITIES, BUSINESS_SOCIALS, businessAddress, businessClock, businessOpenStatus, businessPayload, defaultBusinessPayload,
  fixWhatsappUrl, groupBusinessHours, whatsappLink, type BusinessPayload,
} from "@qr/shared";
import { esc, ICON, onColor, prettyUrl, shade, SOCIAL_ICON, svg, webUrl } from "./cardPage.js";

/**
 * The hosted Business Page a dynamic business code opens: cover and logo, name and tagline, action button,
 * one-tap contact actions, opening hours with a live open/closed label, address and directions, facilities,
 * about, social channels and a welcome screen. Pure HTML and CSS (the landing page CSP allows no scripts):
 * the welcome screen fades out with a CSS animation.
 */

/**
 * Parse a stored (or half-typed, in the editor preview) business payload. Sections that don't validate fall back to
 * their defaults one at a time, so one bad field never blanks the whole page.
 */
export function readBusiness(payload: unknown, placeholderName = "Business"): BusinessPayload {
  let v: Record<string, unknown> = { ...(payload && typeof payload === "object" ? (payload as object) : {}) };
  const defaults = defaultBusinessPayload();
  for (let i = 0; i < 20; i++) {
    const r = businessPayload.safeParse(v);
    if (r.success) return r.data;
    const keys = new Set(r.error.issues.map((x) => String(x.path[0] ?? "")));
    v = { ...v };
    for (const k of keys) {
      if (k === "company") v.company = String(v.company ?? "").trim().slice(0, 120) || placeholderName;
      else if (k && k in defaults) v[k] = defaults[k];
      else if (k) delete v[k];
      else return businessPayload.parse({ ...defaults, company: placeholderName });
    }
  }
  return businessPayload.parse({ ...defaults, company: placeholderName });
}

export const BUSINESS_IMAGE_SLOTS = ["cover", "logo", "welcome"] as const;
export type BusinessImageSlot = (typeof BUSINESS_IMAGE_SLOTS)[number];
export const businessImageId = (p: BusinessPayload, slot: BusinessImageSlot) => (slot === "cover" ? p.coverFileId : slot === "logo" ? p.logoFileId : p.welcomeFileId);

const FACILITY_ICON: Record<string, string> = {
  wifi: svg('<path d="M5 12.5a10 10 0 0 1 14 0"/><path d="M8.5 16a5 5 0 0 1 7 0"/><path d="M2 9a15 15 0 0 1 20 0"/><circle cx="12" cy="19.5" r="1" fill="currentColor"/>'),
  parking: svg('<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>'),
  accessible: svg('<circle cx="12" cy="4" r="2"/><path d="M12 7v6h5l2 5"/><path d="M8 10.5a6 6 0 1 0 7.5 8"/>'),
  toilet: svg('<circle cx="7" cy="4" r="2"/><circle cx="17" cy="4" r="2"/><path d="M5 8h4v6H8v7H6v-7H5z"/><path d="M17 8l-3 8h2v5h2v-5h2z"/>'),
  seating: svg('<path d="M6 3v10h12"/><path d="M6 13v8M18 13v8M6 9h10"/>'),
  restaurant: svg('<path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18"/><path d="M20 15V3a5 5 0 0 0-4 5v6a1 1 0 0 0 1 1h3zm0 0v6"/>'),
  cafe: svg('<path d="M17 8h1a4 4 0 0 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z"/><path d="M6 2v2M10 2v2M14 2v2"/>'),
  bar: svg('<path d="M8 22h8M12 15v7M5 3h14l-7 12z"/><path d="M7.5 7h9"/>'),
  accommodation: svg('<path d="M2 20V8M2 16h20v4M22 16v-3a4 4 0 0 0-4-4h-7v7"/><circle cx="6.5" cy="12" r="2"/>'),
  child: svg('<circle cx="12" cy="5" r="2.5"/><path d="M8 22l1-7-3-3 3-3h6l3 3-3 3 1 7"/>'),
  pets: svg('<circle cx="5" cy="10" r="2"/><circle cx="9" cy="5" r="2"/><circle cx="15" cy="5" r="2"/><circle cx="19" cy="10" r="2"/><path d="M12 11c-3 0-6 4-6 7a3 3 0 0 0 3 3c1.5 0 2-.7 3-.7s1.5.7 3 .7a3 3 0 0 0 3-3c0-3-3-7-6-7z"/>'),
  taxi: svg('<path d="M5 17h14v-5l-2-5H7l-2 5z"/><path d="M10 4h4l1 3"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/><path d="M5 12h14"/>'),
  train: svg('<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M9 21l1.5-4M15 21l-1.5-4"/><circle cx="9" cy="14" r=".8" fill="currentColor"/><circle cx="15" cy="14" r=".8" fill="currentColor"/>'),
  bus: svg('<rect x="4" y="3" width="16" height="15" rx="2"/><path d="M4 11h16M8 18v3M16 18v3"/><circle cx="8" cy="14.5" r=".8" fill="currentColor"/><circle cx="16" cy="14.5" r=".8" fill="currentColor"/>'),
  mpesa: svg('<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M9.5 9h5M12 6.5v7M9.5 12h4a1.5 1.5 0 0 1 0 3H10"/><line x1="11" y1="18.5" x2="13" y2="18.5"/>'),
  card: svg('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>'),
  delivery: svg('<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>'),
  aircon: svg('<path d="M12 2v20M4.9 6.5l14.2 11M4.9 17.5l14.2-11"/><path d="M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5"/>'),
  outdoor: svg('<path d="M12 3L3 13h18z"/><path d="M12 13v8M7 21h10"/>'),
  security: svg('<path d="M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z"/><path d="M9 12l2 2 4-4"/>'),
};

const CLOCK = svg('<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>');
const USER = svg('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>');

function socialIcon(network: string, label: string): string {
  if (network === "whatsapp") return ICON.whatsapp;
  if (SOCIAL_ICON[network]) return SOCIAL_ICON[network]!;
  const letters = label.replace(/[^A-Za-z]/g, "").slice(0, 2);
  return `<span class="bp-mono" aria-hidden="true">${esc(letters || "•")}</span>`;
}

export interface BusinessOptions {
  code: string;
  images: Partial<Record<BusinessImageSlot, string>>;
  /** Workspace brand colour, used when the page has no colour of its own. */
  brandColor: string;
  shareUrl: string;
  now?: Date;
  /** Editor preview: leave out the welcome screen unless asked to play it. */
  preview?: { welcome: boolean };
}

const digits = (v: string) => v.replace(/[^\d+]/g, "");
const ext = (href: string) => (/^https?:/i.test(href) ? ' target="_blank" rel="noopener"' : "");

export function businessPage(p: BusinessPayload, o: BusinessOptions): { title: string; body: string; css: string } {
  const primary = /^#[0-9a-f]{6}$/i.test(p.primaryColor) ? p.primaryColor : /^#[0-9a-f]{6}$/i.test(o.brandColor) ? o.brandColor : "#1d4ed8";
  const secondary = /^#[0-9a-f]{6}$/i.test(p.secondaryColor) ? p.secondaryColor : shade(primary, 0.88);
  const c = p.contact;
  const web = c.website ? webUrl(c.website) : null;
  const wa = whatsappLink(c.whatsapp);
  const email = c.email.trim();
  const address = p.location.mode === "manual" ? businessAddress(p.location) : "";
  const mapUrl = p.location.mode === "url" && p.location.url ? webUrl(p.location.url) : address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.company}, ${address}`)}` : null;
  const status = businessOpenStatus(p.hours, o.now ?? new Date());
  const cta = p.button.label && p.button.url ? webUrl(fixWhatsappUrl(p.button.url)) : null;

  const actions = [
    c.phone ? { href: `tel:${digits(c.phone)}`, icon: ICON.phone, label: "Call" } : null,
    wa ? { href: wa, icon: ICON.whatsapp, label: "WhatsApp" } : null,
    email ? { href: `mailto:${email}`, icon: ICON.mail, label: "Email" } : null,
    web ? { href: web, icon: ICON.web, label: "Website" } : null,
    mapUrl ? { href: mapUrl, icon: ICON.map, label: "Directions" } : null,
  ].filter(Boolean) as { href: string; icon: string; label: string }[];

  const splash = o.images.welcome && (!o.preview || o.preview.welcome)
    ? `<div class="bp-splash" aria-hidden="true"><img src="${esc(o.images.welcome)}" alt=""></div>` : "";
  const cover = o.images.cover
    ? `<div class="bp-cover"><img src="${esc(o.images.cover)}" alt=""></div>` : `<div class="bp-cover bp-cover-plain"></div>`;
  const logo = o.images.logo
    ? `<img class="bp-logo" src="${esc(o.images.logo)}" alt="${esc(p.company)} logo">`
    : `<div class="bp-logo bp-logo-text" aria-hidden="true">${esc(p.company.trim().slice(0, 2).toUpperCase())}</div>`;

  const hero = `<section class="bp-hero">${cover}<div class="bp-id">${logo}
<h1 class="bp-company">${esc(p.company)}</h1>${p.title ? `<div class="bp-title">${esc(p.title)}</div>` : ""}${p.subtitle ? `<p class="bp-sub">${esc(p.subtitle)}</p>` : ""}
${status ? `<div class="bp-status ${status.open ? "is-open" : "is-closed"}"><span class="bp-dot"></span>${esc(status.label)}</div>` : ""}
${cta ? `<a class="bp-cta" href="${esc(cta)}"${ext(cta)}>${esc(p.button.label)}</a>` : ""}
${actions.length ? `<nav class="bp-actions" aria-label="Contact">${actions.map((a) => `<a href="${esc(a.href)}"${ext(a.href)}><span class="bp-ico">${a.icon}</span><span>${a.label}</span></a>`).join("")}</nav>` : ""}
</div></section>`;

  let hours = "";
  if (p.hours.mode === "always") {
    hours = `<section class="bp-sec"><h2>${CLOCK}Opening hours</h2><p class="bp-247">Open 24 hours, 7 days a week</p></section>`;
  } else if (p.hours.mode === "days") {
    const today = businessClock(o.now ?? new Date(), p.hours.timezone).day;
    const rows = groupBusinessHours(p.hours);
    const rowOfToday = rows.findIndex((r) => today >= r.from && today <= r.to);
    hours = `<section class="bp-sec"><h2>${CLOCK}Opening hours</h2><table class="bp-hours">${rows.map((r, i) => `<tr${i === rowOfToday ? ' class="bp-today"' : ""}><th scope="row">${esc(r.days)}</th><td${r.closed ? ' class="bp-closed"' : ""}>${esc(r.hours)}</td></tr>`).join("")}</table></section>`;
  }

  const contactRows = [
    c.name ? { href: "", icon: USER, label: "Contact person", value: c.name } : null,
    c.phone ? { href: `tel:${digits(c.phone)}`, icon: ICON.phone, label: "Phone", value: c.phone } : null,
    wa && digits(c.whatsapp) !== digits(c.phone) ? { href: wa, icon: ICON.whatsapp, label: "WhatsApp", value: c.whatsapp } : null,
    email ? { href: `mailto:${email}`, icon: ICON.mail, label: "Email", value: email } : null,
    web ? { href: web, icon: ICON.web, label: "Website", value: prettyUrl(web) } : null,
  ].filter(Boolean) as { href: string; icon: string; label: string; value: string }[];
  const contact = contactRows.length
    ? `<section class="bp-sec"><h2>${ICON.phone}Contact</h2><ul class="bp-rows">${contactRows.map((r) => `<li>${r.href ? `<a href="${esc(r.href)}"${ext(r.href)}>` : "<div>"}<span class="bp-ico">${r.icon}</span><span><small>${r.label}</small>${esc(r.value)}</span>${r.href ? "</a>" : "</div>"}</li>`).join("")}</ul></section>` : "";

  const location = address || mapUrl
    ? `<section class="bp-sec"><h2>${ICON.map}Location</h2>${address ? `<address>${esc(address)}</address>` : ""}${mapUrl ? `<a class="bp-btn" href="${esc(mapUrl)}" target="_blank" rel="noopener">${ICON.map}<span>Get directions</span></a>` : ""}</section>` : "";

  const facilities = p.facilities.length
    ? `<section class="bp-sec"><h2>${svg('<path d="M12 2l3 7h7l-5.5 4.5 2 7.5-6.5-4.5-6.5 4.5 2-7.5L2 9h7z"/>')}Facilities</h2><ul class="bp-facilities">${BUSINESS_FACILITIES.filter((f) => p.facilities.includes(f.id)).map((f) => `<li><span class="bp-ico">${FACILITY_ICON[f.id] ?? ""}</span><span>${esc(f.label)}</span></li>`).join("")}</ul></section>` : "";

  const about = p.about ? `<section class="bp-sec"><h2>${svg('<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="8"/>')}About ${esc(p.company)}</h2><p class="bp-about">${esc(p.about)}</p></section>` : "";

  const socialMeta = Object.fromEntries(BUSINESS_SOCIALS.map((s) => [s.id, s]));
  const socials = p.socials.length
    ? `<section class="bp-sec"><h2>${ICON.share}Follow us</h2><ul class="bp-socials">${p.socials.map((s) => {
      const meta = socialMeta[s.network] ?? socialMeta.other!;
      const href = webUrl(fixWhatsappUrl(s.url)) ?? "#";
      return `<li><a href="${esc(href)}" target="_blank" rel="noopener"><span class="bp-sico" style="background:${meta.color};color:${onColor(meta.color)}">${socialIcon(s.network, meta.label)}</span><span>${esc(meta.label)}</span></a></li>`;
    }).join("")}</ul></section>` : "";

  const share = encodeURIComponent(`${p.company}${p.title ? ` · ${p.title}` : ""}: ${o.shareUrl}`);
  const footer = `<div class="bp-share"><a href="/r/${esc(encodeURIComponent(o.code))}?download=1">${ICON.save}<span>Save contact</span></a><a href="https://wa.me/?text=${share}" target="_blank" rel="noopener">${ICON.share}<span>Share</span></a></div>`;

  const body = `${splash}<article class="bp">${hero}${hours}${contact}${location}${facilities}${about}${socials}${footer}</article>`;
  return { title: p.company, body, css: businessCss(primary, secondary) };
}

function businessCss(primary: string, secondary: string): string {
  const on = onColor(primary);
  const dark = shade(primary, -0.35);
  const soft = shade(primary, 0.9);
  const onSecondary = onColor(secondary);
  return `:root{--bp:${primary};--bp-on:${on};--bp-dark:${dark};--bp-soft:${soft};--bp2:${secondary};--bp2-on:${onSecondary}}
body{background:linear-gradient(180deg,var(--bp2) 0,var(--bp2) 260px,#f4f6fb 520px)}.wrap{padding:0 0 24px}footer{padding:0 16px}
.bp-splash{position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;background:var(--bp2);animation:bpOut .45s ease 1.3s forwards}
.bp-splash img{max-width:60vw;max-height:40vh;object-fit:contain;animation:bpPop .6s ease both}
@keyframes bpOut{to{opacity:0;visibility:hidden}}@keyframes bpPop{from{opacity:0;transform:scale(.9)}}
@media (prefers-reduced-motion:reduce){.bp-splash{animation-delay:.6s;animation-duration:.01s}.bp-splash img{animation:none}}
.bp-hero{background:#fff;border-radius:0 0 26px 26px;box-shadow:0 14px 40px rgba(15,23,42,.10);overflow:hidden;margin-bottom:14px;text-align:center}
@media (min-width:480px){.wrap{padding-top:16px}.bp-hero{border-radius:24px}}
.bp-cover{height:190px;background:linear-gradient(135deg,var(--bp),var(--bp-dark))}.bp-cover img{width:100%;height:100%;object-fit:cover;display:block}
.bp-id{padding:0 20px 20px}.bp-logo{width:96px;height:96px;border-radius:24px;object-fit:cover;background:#fff;border:4px solid #fff;box-shadow:0 8px 22px rgba(0,0,0,.16);margin:-48px auto 0;display:block;position:relative}
.bp-logo-text{display:flex;align-items:center;justify-content:center;font-weight:800;font-size:2rem;color:var(--bp-dark);background:var(--bp-soft)}
.bp-company{font-size:1.65rem;line-height:1.2;margin:12px 0 0;color:#0f172a;font-weight:800}.bp-title{color:var(--bp);font-weight:700;margin-top:4px}.bp-sub{margin:8px 0 0;color:#475569;font-size:.95rem}
.bp-status{display:inline-flex;align-items:center;gap:8px;margin-top:12px;padding:6px 12px;border-radius:99px;font-size:.82rem;font-weight:700}.bp-dot{width:8px;height:8px;border-radius:50%;background:currentColor}
.bp-status.is-open{background:#dcfce7;color:#166534}.bp-status.is-closed{background:#fee2e2;color:#991b1b}
.bp-cta{display:block;margin:16px 0 0;padding:14px;border-radius:14px;background:var(--bp);color:var(--bp-on);text-decoration:none;font-weight:700;font-size:1rem;box-shadow:0 6px 16px rgba(0,0,0,.12)}
.bp-actions{display:flex;justify-content:center;gap:4px;flex-wrap:wrap;padding-top:16px}.bp-actions a{display:flex;flex-direction:column;align-items:center;gap:6px;text-decoration:none;color:#334155;font-size:.7rem;font-weight:600;width:60px}
.bp-actions .bp-ico{width:48px;height:48px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--bp-soft);color:var(--bp-dark)}
.bp-sec{background:#fff;border-radius:18px;box-shadow:0 8px 24px rgba(15,23,42,.06);padding:18px;margin:0 12px 14px}@media (min-width:480px){.bp-sec{margin:0 0 14px}}
.bp-sec h2{display:flex;align-items:center;gap:8px;font-size:.78rem;text-transform:uppercase;letter-spacing:.08em;color:var(--bp-dark);margin:0 0 10px}.bp-sec h2 svg{width:16px;height:16px;color:var(--bp)}
.bp-hours{width:100%;border-collapse:collapse;font-size:.92rem}.bp-hours th{text-align:left;font-weight:600;color:#334155;padding:8px 6px 8px 0;border-bottom:1px solid #f1f5f9;width:42%}.bp-hours td{padding:8px 0;border-bottom:1px solid #f1f5f9;color:#0f172a;text-align:right}
.bp-hours tr:last-child th,.bp-hours tr:last-child td{border-bottom:0}.bp-hours .bp-today th,.bp-hours .bp-today td{color:var(--bp-dark);font-weight:800}.bp-hours td.bp-closed{color:#94a3b8}.bp-247{font-weight:700;color:#166534;margin:0}
.bp-rows{list-style:none;margin:0;padding:0}.bp-rows li+li{border-top:1px solid #f1f5f9}.bp-rows a,.bp-rows div{display:flex;align-items:center;gap:14px;padding:11px 0;text-decoration:none;color:#0f172a;font-weight:600;word-break:break-word;text-align:left}
.bp-rows .bp-ico{flex:0 0 40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:var(--bp-soft);color:var(--bp-dark)}.bp-rows small{display:block;color:#94a3b8;font-weight:500;font-size:.75rem}
address{font-style:normal;color:#334155;line-height:1.5;margin-bottom:4px}
.bp-btn{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:10px;padding:12px;border-radius:12px;border:1.5px solid var(--bp);color:var(--bp-dark);text-decoration:none;font-weight:700}.bp-btn svg{width:18px;height:18px}
.bp-facilities{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:10px}.bp-facilities li{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;font-size:.74rem;font-weight:600;color:#334155}
.bp-facilities .bp-ico{width:46px;height:46px;border-radius:14px;display:flex;align-items:center;justify-content:center;background:var(--bp-soft);color:var(--bp-dark)}
.bp-about{margin:0;color:#334155}
.bp-socials{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(76px,1fr));gap:12px}.bp-socials a{display:flex;flex-direction:column;align-items:center;gap:6px;text-decoration:none;color:#334155;font-size:.72rem;font-weight:600;text-align:center}
.bp-sico{width:48px;height:48px;border-radius:50%;display:flex;align-items:center;justify-content:center}.bp-mono{font-weight:800;font-size:.95rem;letter-spacing:-.02em}
.bp-share{display:flex;gap:10px;margin:0 12px 14px}@media (min-width:480px){.bp-share{margin:0 0 14px}}.bp-share a{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;padding:12px;border-radius:12px;border:1.5px solid #e2e8f0;background:#fff;color:#334155;text-decoration:none;font-size:.85rem;font-weight:600}.bp-share svg{width:16px;height:16px}`;
}

/** The .vcf behind "Save contact" on a business page. */
export function businessVcf(p: BusinessPayload): string {
  const v = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([;,])/g, "\\$1");
  const lines = ["BEGIN:VCARD", "VERSION:3.0", `N:${v(p.company)};;;;`, `FN:${v(p.company)}`, `ORG:${v(p.company)}`];
  if (p.title) lines.push(`TITLE:${v(p.title)}`);
  if (p.contact.phone) lines.push(`TEL;TYPE=WORK,VOICE:${v(p.contact.phone)}`);
  if (p.contact.whatsapp && digits(p.contact.whatsapp) !== digits(p.contact.phone)) lines.push(`item1.TEL:${v(p.contact.whatsapp)}`, "item1.X-ABLabel:WhatsApp");
  if (p.contact.email) lines.push(`EMAIL;TYPE=WORK:${v(p.contact.email)}`);
  if (p.contact.website) lines.push(`URL:${v(p.contact.website)}`);
  if (p.location.mode === "manual" && businessAddress(p.location)) {
    const l = p.location;
    lines.push(`ADR;TYPE=WORK:;;${v(l.street)};${v(l.city)};${v(l.state)};${v(l.postalCode)};${v(l.country)}`);
  }
  if (p.subtitle || p.about) lines.push(`NOTE:${v([p.subtitle, p.about].filter(Boolean).join("\n\n").slice(0, 1000))}`);
  lines.push("END:VCARD");
  return lines.join("\r\n") + "\r\n";
}
