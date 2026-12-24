# Development status: QR Nexus

_Last updated: 2026-12-24. Every result below comes from a real run in the development environment, not an estimate._

## Summary

QR Nexus is the commercial upgrade of the first QR platform release. Everything from the first release still works. On top of it, the upgrade adds:
- paid plans in KSh, billed monthly or annually, with a full subscription lifecycle
- verified M-Pesa and card payments, invoices, refunds and promotions
- 12 QR content types, products, campaigns, branches, agency clients and white-label branding
- advanced analytics, an Excel bulk-import wizard and a scoped API
- support, notifications, a super-admin console and a public marketing site with SEO

Launch now depends on external accounts, credentials and owner decisions (see the last two sections), not on more code.

## Implemented

| Area | Evidence |
|---|---|
| Plans (Free, Starter KSh 499, Business KSh 1,499, Enterprise KSh 3,999+), annual billing, admin-editable prices and limits, new plans | `billing-commercial.test.ts`, `platform.test.ts`, e2e (pricing page, admin plans) |
| Subscription lifecycle: upgrade with credit, scheduled downgrade, cancel and resume, auto-renew, reminders, grace, expiry | `billing-commercial.test.ts`, `billing.test.ts` |
| Payments: M-Pesa STK push (verified with STK Query), Stripe subscriptions (signed webhooks), server-side quotes and promos, invoices and PDF receipts, refunds, VAT line | `billing.test.ts`, `billing-commercial.test.ts`, `site.test.ts`, `platform.test.ts` |
| Plan enforcement in the API (402) for every limit and feature | All API suites, e2e (Free plan destination lock) |
| 13 QR types incl. polls, product pages, social links, hosted PDF documents | `qr.test.ts`, `commercial.test.ts` |
| QR management: folders, tags, categories, search and filters, duplicate, archive, pause, expiry, owner, bulk edit, CSV/XLSX export, history | `qr.test.ts`, `commercial.test.ts`, e2e |
| Bulk: Excel/CSV, column mapping, preview, duplicate detection, background job with progress, failed-rows CSV, ZIP | `bulk.test.ts`, `bulk-import.test.ts`, e2e wizard |
| Poll / feedback codes: question builder (choice, checkboxes, rating, text), anonymous answer page with no sign-in, one answer per device, spam and flood protection, live results, projector screen, CSV export, clear between meetings, plan limits; web and mobile | `polls.test.ts`, `poll.test.ts` (shared), mobile unit test, e2e `poll.spec.ts` |
| Products module (public page without private data) | `commercial.test.ts` |
| Campaigns with goals, budgets, reports and comparison | `commercial.test.ts`, `platform.test.ts` |
| Branches and scoped branch managers; agency clients with white-label | `commercial.test.ts` |
| Advanced analytics: hour, weekday, region, device, OS, browser, referrer; bot filtering; performance by branch, campaign, product and client; PDF/CSV reports | `analytics.test.ts`, `platform.test.ts` |
| API keys: scopes, role, per-minute limits, expiry, monthly quota, usage, revocation | `team-admin.test.ts` |
| Support tickets, notifications (usage alerts, security, billing) | `platform.test.ts` |
| Super-admin: revenue and growth, subscriptions, plan editor, grants, transactions and refunds, promotions, abuse queue, support desk, sales leads, settings, health | `platform.test.ts`, e2e |
| Security: RLS on every new table, branch/client scopes, upload type checks, abuse auto-suspension, rate limits, audit log | `isolation.test.ts`, `commercial.test.ts` |
| Marketing site: landing, pricing, features, use cases, contact/sales, help centre and FAQ, abuse reports, privacy, terms; per-page SEO tags, sitemap, robots | `site.test.ts`, e2e, built HTML checked |
| Onboarding checklist, usage warnings, upgrade prompts | e2e, `site.test.ts` |
| Mobile app: rebrand, product/social/document codes, annual billing with quotes and promos, downgrades, cancel/resume, auto-renew, invoice PDFs | Type check, lint, unit tests, e2e of the app's web build |
| Pay codes: shops take M-Pesa payments by QR into their own Till or Paybill (per-workspace Daraja keys encrypted at rest, STK push, callbacks confirmed by STK Query, payments dashboard, CSV, plan limits, web and mobile) | `shop-payments.test.ts` (22 tests), `pay.test.ts`, e2e `pay.spec.ts` |
| Eight business tools (docs/SOLUTIONS.md): restaurant menus with table ordering and M-Pesa, reviews and complaints, loyalty stamp cards, anti-counterfeit verification, staff attendance, event tickets with M-Pesa and gate check-in, asset and stock tracking, queue tickets with SMS; web and mobile screens, plan limits, CSV export | `menus`, `reviews`, `loyalty`, `verify`, `attendance`, `tickets`, `inventory`, `queue` API tests; shared unit tests; e2e `queue.spec.ts` |
| Barcodes (docs/BARCODES.md): Code 128, EAN-13, UPC-A, Code 39, ITF-14 with GS1 check digits; single, Excel/CSV import with preview, numbered batches, barcodes for stock items; PDF labels on 6 A4 sheet sizes and 5 thermal roll sizes plus custom label and roll sizes (any width, height, labels across, gaps, margins, paper) saved per workspace, PNG, SVG, ZIP; link to stock items so a scan in the app or web Scanner receives, issues or counts stock; GS1 Kenya guidance; plan limits; web and mobile | `barcodes.test.ts` (every type rendered to PNG and to PDF labels, rasterised and decoded with zxing), `barcode.test.ts` (shared), mobile unit test, e2e `barcodes.spec.ts` |
| Business Page codes (docs/BUSINESS_PAGES.md): cover, logo, colours, button, opening hours with a live open/closed label, contact, address or map link, 20 facilities, about, 30 social channels, welcome screen, Save contact; web editor with live phone preview; mobile editor | `business.test.ts` (shared, 9), `business-page.test.ts` (API, 9), e2e `business-page.spec.ts`, business test in `mobile-app.spec.ts` |
| Docker image and Compose stack | Rebuilt and booted on 2026-12-19: migrations 001–004 applied, health ok, pricing page and robots served, sign-up, dynamic redirect, 402 gating and annual quote checked, worker running |

## Test results (latest run)

| Suite | Result |
|---|---|
| Shared package (vitest) | 69 / 69 passed (2026-12-24) |
| API integration against PostgreSQL 16 (vitest) | 172 / 172 passed, in 29 files (2026-12-24) |
| Mobile unit (vitest) | 10 / 10 passed (2026-12-24) |
| Type check: shared, API, web, mobile | 0 errors |
| Mobile lint (`expo lint`) | 0 problems |
| Web production build | OK; pre-rendered HTML for each public page |
| Mobile web export | OK |
| Browser e2e (Playwright, Chrome) | 20 / 20 passed on 2026-12-24: 17 desktop specs, the phone-layout spec and both mobile-app specs (two stale "Short link" / "Website URL" selectors in `mobile-app.spec.ts` fixed) |

## Known limitations

- **Queue SMS:** sending was tested against a simulated Africa's Talking API. Real texts need `SMS_PROVIDER=africastalking`, `AT_USERNAME`, `AT_API_KEY` and optionally `AT_SENDER_ID` (docs/ENVIRONMENT.md). Without them queues work, with no SMS.
- **Barcodes:** scanning was tested by decoding rendered PNGs and rasterised label PDFs with zxing and in the web Scanner, not with a handheld scanner or a phone camera. Print one label and test-scan it before a full run, and print at 100% scale. GS1 numbers must be bought from GS1 Kenya; the app only prints them.
- **File storage on Render:** uploads now live in PostgreSQL (`file_blobs`). Photos, logos and files uploaded before 2026-12-21 were on Render's wiped disk and must be uploaded again; their cards show initials until then.
- **Business tools:** browser e2e covers the queue only; the other seven tools are covered by API integration tests and type checks. Mobile screens were type-checked and linted, not run on a device.

- **Pay codes:** tested against simulated Daraja responses. Real STK pushes need a shop's own Daraja app (sandbox keys work for a trial). Card payments for shops are not included: taking card money for shops needs Stripe Connect, so the shop is the merchant of record.
- **Payments:** Stripe and M-Pesa were tested against simulated provider responses, not live sandbox accounts, because that needs your credentials.
  - Card payments are charged in USD, since Stripe doesn't support KES for most accounts. The USD prices are set per plan in admin.
- **M-Pesa refunds:** reverse the transaction in the Safaricom portal, then record it in admin. Daraja's Reversal API needs separate approval and is not integrated.
- **Mobile app:** not run on a physical device or simulator here, because this environment has no Xcode or Android emulator. Camera scanning and secure storage are only exercised on a device. `expo-doctor` could not run because its service is blocked here.
- **Web-only screens:** team, API keys, bulk import, products editing, campaigns, branches and clients, and the super-admin console are web-only. The mobile app covers codes, scanning, analytics and billing.
- **Location analytics:** region and city need a GeoIP database (MaxMind) or CDN headers. Without either, only the country from CDN headers is shown.
- **Load:** no load testing has been done yet.
- **Legal pages:** the Privacy and Terms pages are templates written for the Kenya Data Protection Act. They need legal review and the operator's details.

## Owner decisions and placeholders

- Confirm plan prices and limits, and the USD card prices (docs/COMMERCIAL.md).
- VAT: registered or not, and the rate (Admin → Settings → Billing; currently 0%).
- Replace the placeholder contact details `support@qrnexus.co.ke`, `sales@qrnexus.co.ke` and `+254 700 000 000` (Admin → Settings → Brand). The `qrnexus.co.ke` domain has not been verified.
- Mobile bundle ID and URL scheme are still `com.qrplatform.app` / `qrplatform`. Choose the final ones before the first store release.

## Still needed from you (external)

Each item is described step by step in docs/ENVIRONMENT.md:
1. A domain and hosting.
2. SMTP credentials and a verified sender domain.
3. Stripe: live keys, webhook and signing secret, customer portal.
4. Safaricom Daraja: app credentials, go-live approval for your Paybill or Till, the passkey and a public HTTPS callback.
5. ODPC registration as a data controller/processor, and legal review of the Privacy and Terms pages.
6. Optional: an Africa's Talking account for queue SMS (`SMS_PROVIDER`, `AT_USERNAME`, `AT_API_KEY`, `AT_SENDER_ID`).
7. Optional: an S3-compatible bucket, a MaxMind GeoLite2 database and Redis for multi-instance rate limits.
8. App stores: Apple Developer Program, Google Play Console and an Expo account.

## Deployment readiness

Ready to deploy with `docker compose up -d --build` once `.env` is filled in. Choose `SHORT_URL_BASE` before printing any codes.
