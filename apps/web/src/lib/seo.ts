import { useEffect } from "react";

import { SEO, type SeoMeta } from "./seo-meta";
export { SEO, type SeoMeta };

const setMeta = (attr: "name" | "property", key: string, content: string) => {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) { el = document.createElement("meta"); el.setAttribute(attr, key); document.head.appendChild(el); }
  el.content = content;
};

export function useSeo(m: SeoMeta | undefined) {
  useEffect(() => {
    if (!m) return;
    document.title = m.title;
    setMeta("name", "description", m.description);
    setMeta("property", "og:title", m.title);
    setMeta("property", "og:description", m.description);
    let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) { link = document.createElement("link"); link.rel = "canonical"; document.head.appendChild(link); }
    link.href = window.location.origin + window.location.pathname;
  }, [m]);
}

/** Simple title for signed-in pages. */
export function usePageTitle(title: string) {
  useEffect(() => { document.title = `${title} · QR Nexus`; }, [title]);
}
