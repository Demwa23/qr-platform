/** Per-route meta for public pages. Shared by the app and by the build step that writes static HTML for crawlers. */
export interface SeoMeta { title: string; description: string }

export const SEO: Record<string, SeoMeta> = {
  "/": { title: "QR Nexus · Dynamic QR codes with analytics for Kenyan businesses", description: "Create branded, trackable QR codes for menus, packaging, posters and products. Edit after printing, see scan analytics, pay with M-Pesa. Start for free." },
  "/pricing": { title: "Pricing · QR Nexus", description: "Free, Starter (KSh 499/mo), Business (KSh 1,499/mo) and Enterprise plans. Pay monthly or yearly by M-Pesa or card." },
  "/features": { title: "Features · QR Nexus", description: "Dynamic QR codes, product pages, scan analytics, bulk generation from Excel, campaigns, branches, white-label and API." },
  "/use-cases": { title: "Use cases · QR Nexus", description: "How restaurants, retailers, manufacturers, agencies, schools and events use QR Nexus QR codes." },
  "/contact": { title: "Contact · QR Nexus", description: "Contact QR Nexus support or sales for plans, large rollouts and enterprise pricing." },
  "/help": { title: "Help centre · QR Nexus", description: "Guides and answers about creating QR codes, M-Pesa billing, analytics and teams." },
  "/report": { title: "Report a QR code · QR Nexus", description: "Report a QR code that leads to phishing, scams, malware or illegal content." },
  "/privacy": { title: "Privacy & data protection · QR Nexus", description: "How QR Nexus handles personal data under the Kenya Data Protection Act, 2019." },
  "/terms": { title: "Terms of service · QR Nexus", description: "Terms for using QR Nexus." },
};

