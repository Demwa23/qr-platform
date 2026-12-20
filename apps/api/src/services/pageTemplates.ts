import type { PageTemplate } from "@qr/shared";

/**
 * CSS for each scan page design, layered on top of the base landing page styles in routes/public.ts.
 * Selectors are scoped to the body class (pt-<template>) and come after page CSS, so they also restyle poll and Pay pages.
 * Colours come from the brand variables: --c (primary) and --a (accent / headings).
 */
const CSS: Record<PageTemplate, string> = {
  classic: "",
  modern: `
.pt-modern{background:linear-gradient(160deg,var(--c),color-mix(in srgb,var(--c) 60%,#000)) top/100% 230px no-repeat,#f1f5f9}
.pt-modern .wrap{padding-top:28px}.pt-modern .brand{color:#fff}.pt-modern .brand .logo{background:#fff;border-radius:10px;padding:4px 6px}
.pt-modern .card,.pt-modern .q{border-radius:24px;box-shadow:0 18px 40px rgba(15,23,42,.12);padding:26px}
.pt-modern h1{font-size:1.6rem;letter-spacing:-.01em}.pt-modern a.btn{border-radius:999px;padding:14px;box-shadow:0 6px 16px color-mix(in srgb,var(--c) 30%,transparent)}
.pt-modern a.btn.alt{box-shadow:none}.pt-modern button.btn{border-radius:999px}.pt-modern input.in,.pt-modern .amt{border-radius:16px}.pt-modern .chip{background:color-mix(in srgb,var(--c) 12%,#fff)}`,
  minimal: `
.pt-minimal{background:#fff}.pt-minimal .card,.pt-minimal .q{box-shadow:none;border:1px solid #e5e7eb;border-radius:10px}
.pt-minimal h1,.pt-minimal h2,.pt-minimal .q legend{color:#111827}.pt-minimal h1{font-weight:650}
.pt-minimal .brand{border-bottom:1px solid #e5e7eb;padding-bottom:14px}.pt-minimal a.btn{border-radius:8px}
.pt-minimal .opt span,.pt-minimal textarea,.pt-minimal input.in,.pt-minimal .amt,.pt-minimal button.btn,.pt-minimal .manual,.pt-minimal .rcpt{border-radius:8px}
.pt-minimal label.f,.pt-minimal .big{color:#111827}.pt-minimal .manual{background:#fff;border:1px solid #e5e7eb}.pt-minimal .gallery img{border-radius:6px}`,
  dark: `
.pt-dark{background:#0b1120;color:#e5e7eb}.pt-dark .card,.pt-dark .q{background:#111827;border:1px solid #1f2937;box-shadow:0 14px 34px rgba(0,0,0,.45)}
.pt-dark h1,.pt-dark h2,.pt-dark .q legend,.pt-dark .brand,.pt-dark dd{color:#f8fafc}.pt-dark p,.pt-dark td{color:#cbd5e1}
.pt-dark dt,.pt-dark .meta,.pt-dark .hint,.pt-dark .ends,.pt-dark footer,.pt-dark td:first-child{color:#94a3b8}.pt-dark td{border-color:#1f2937}
.pt-dark a.btn.alt{background:transparent;color:#f8fafc;border-color:color-mix(in srgb,var(--c) 70%,#fff)}
.pt-dark .chip{background:#1f2937;color:#e5e7eb}.pt-dark .price{color:color-mix(in srgb,var(--c) 55%,#fff)}.pt-dark .gallery img{background:#0f172a}
.pt-dark .opt span,.pt-dark textarea,.pt-dark input,.pt-dark select{background:#0f172a;border-color:#334155;color:#f1f5f9}
.pt-dark .opt input:checked+span{background:color-mix(in srgb,var(--c) 25%,#0f172a)}
.pt-dark label.f,.pt-dark .big,.pt-dark .manual b{color:#f8fafc}.pt-dark input.in,.pt-dark .amt{background:#0f172a;border-color:#334155;color:#f1f5f9}
.pt-dark .amt input{color:#f1f5f9;background:transparent;border:0}.pt-dark .amt span,.pt-dark .small{color:#94a3b8}.pt-dark .manual{background:#0f172a;color:#cbd5e1}
.pt-dark .rcpt{background:rgba(22,163,74,.14)}.pt-dark .mp{background:rgba(22,163,74,.18);color:#86efac}.pt-dark .alert{background:rgba(220,38,38,.16);color:#fecaca}
.pt-dark .spin{border-color:#334155;border-top-color:#16a34a}`,
  elegant: `
.pt-elegant{background:#f7f3ec;color:#292524}.pt-elegant .card,.pt-elegant .q{border-radius:6px;box-shadow:0 1px 2px rgba(41,37,36,.06),0 10px 30px rgba(41,37,36,.06);border-top:3px solid var(--c)}
.pt-elegant h1,.pt-elegant h2,.pt-elegant .q legend,.pt-elegant .brand{font-family:Georgia,'Times New Roman',serif;color:#1c1917;font-weight:600}
.pt-elegant h1{font-size:1.65rem}.pt-elegant h2{font-size:1.1rem}.pt-elegant p{color:#44403c}
.pt-elegant a.btn{border-radius:4px;letter-spacing:.04em;text-transform:uppercase;font-size:.85rem}.pt-elegant .chip{border-radius:4px;background:#efe8dc;color:#57534e}
.pt-elegant .opt span,.pt-elegant textarea,.pt-elegant input.in,.pt-elegant .amt,.pt-elegant .manual,.pt-elegant .rcpt{border-radius:4px}
.pt-elegant label.f,.pt-elegant .big{font-family:Georgia,'Times New Roman',serif;color:#1c1917}.pt-elegant button.btn{border-radius:4px;letter-spacing:.04em;text-transform:uppercase;font-size:.9rem}
.pt-elegant .manual{background:#faf7f2}`,
};

export function templateCss(t: PageTemplate | undefined): string {
  return CSS[t ?? "classic"] ?? "";
}
