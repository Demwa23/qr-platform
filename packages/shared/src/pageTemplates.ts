/**
 * Designs for the hosted pages a dynamic code opens when scanned (products, polls, documents, social links,
 * events, Wi-Fi, text and so on). Each workspace picks a default; any code can use a different one.
 * Contact codes use their own business card designs (see card.ts).
 */
export const PAGE_TEMPLATES = [
  { id: "classic", label: "Classic", description: "Light grey background with white cards" },
  { id: "modern", label: "Modern", description: "Brand-colour header band, large rounded cards" },
  { id: "minimal", label: "Minimal", description: "All white, thin borders, no shadows" },
  { id: "dark", label: "Dark", description: "Dark background with brand-colour buttons" },
  { id: "elegant", label: "Elegant", description: "Warm cream background with serif headings" },
] as const;
export type PageTemplate = (typeof PAGE_TEMPLATES)[number]["id"];
export const PAGE_TEMPLATE_IDS = PAGE_TEMPLATES.map((t) => t.id) as [PageTemplate, ...PageTemplate[]];
export const isPageTemplate = (v: unknown): v is PageTemplate => typeof v === "string" && (PAGE_TEMPLATE_IDS as string[]).includes(v);
