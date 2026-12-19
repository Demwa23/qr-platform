# Testing

| Suite | Command | Needs |
|---|---|---|
| Shared (renderer, content encoding) | `npm test -w @qr/shared` | — |
| API integration | `npm test -w @qr/api` | PostgreSQL. Uses the database named in `apps/api/vitest.config.ts` (`qr_test`), drops and re-migrates the schema on each run, and connects as the non-owner app role so RLS is exercised. |
| Mobile unit | `npm test --prefix apps/mobile` | — |
| Type checks | `npm run typecheck`, `npm run typecheck --prefix apps/mobile` | — |
| Mobile lint | `npm run lint --prefix apps/mobile` (`expo lint`) | — |
| Mobile bundles | `cd apps/mobile && CI=1 npx expo export --platform android --platform ios` | — |
| Browser end-to-end | `cd apps/web && npx playwright test` (add `E2E_CHROME=1` to use the installed Chrome/Chromium when Playwright's own browser isn't downloaded) | The running stack (API on :4000, worker, web on :5173), seeded with `npm run seed`. For the `mobile-app` project, also the served mobile web build (see apps/mobile/README.md). |

## Test database setup

Create the roles, then the database, once:
```sql
CREATE ROLE qr_owner LOGIN CREATEROLE PASSWORD 'owner_pw';
CREATE ROLE qr_app LOGIN PASSWORD 'app_pw';
CREATE DATABASE qr_test OWNER qr_owner;
GRANT CONNECT ON DATABASE qr_test TO qr_app;
```

## What the suites cover

**API**
- `auth`: register, login, refresh rotation and reuse detection, email verification, password reset, password change.
- `qr`: CRUD for every content type, validation, plan limits, dynamic redirect and destination change, history, downloads (PNG decoded back with jsQR), blocked domains, redirect loops.
- `isolation`: one workspace cannot read or write another's data, both through the API and directly under RLS, including every commercial table.
- `render-scan`: every dot, eye and frame style combination, plus logos and long content, rendered to PNG and decoded by a real QR reader.
- `analytics`: device, OS, browser and country parsing, unique visitors, time zones, CSV export.
- `bulk`: CSV upload, worker processing, ZIP contents, per-row errors, row limits.
- `bulk-import`: Excel parsing, column mapping suggestions, preview of invalid and duplicate rows, generating only chosen rows, failed-rows CSV, record export.
- `billing-commercial`: the four plans with monthly and annual KES prices, server-side quotes and promo codes (client prices ignored), upgrade credit, scheduled downgrades, invoices and PDF receipts, fully discounted activations, renewal reminders and M-Pesa auto-renewal, auto-renew permissions.
- `commercial`: product pages (no private data), product limits, social and document codes, campaigns (plan gating, end dates, reports), branch-scoped managers, branch limits, client white-label, org branding, folder gating, batch edits, abuse auto-suspension, sales leads.
- `platform`: PDF and CSV reports, usage alerts at 80% and 100%, security notifications, support tickets with priority, super-admin revenue, promotions, refunds, suspensions, abuse queue, settings and health.
- `site`: robots.txt and sitemap, onboarding flags, VAT settings on invoices.
- `billing`: Stripe checkout and signed webhooks (idempotent), M-Pesa STK push and verified callbacks, cancellation, expiry and downgrade.
- `team-admin`: invitations, role changes, API keys, platform admin actions.
- `cors`: preflight rules.

**Browser end-to-end**
- Sign up on Free, create and download a dynamic code; editing its destination shows the upgrade prompt.
- On a paid plan, change where a dynamic code points (following the real redirect), with history.
- Marketing site and KSh pricing (monthly and annual), and the sales enquiry form.
- Static Wi-Fi code with the studio preview.
- Search and filters.
- Bulk generation wizard: upload, column mapping, preview with an invalid and a duplicate row, then generation.
- Analytics, billing (plans, comparison, invoices), team, and admin pages (revenue, plans, health) loading real data.
- Scanner decoding an image.
- Folders and tags.
- Phone-sized layout.
- The mobile app's main flow against the live API, plus its billing screen with annual pricing and invoices.
