# Development status

_Last updated: 2026-12-19. Every result below comes from a real run in the development environment, not an estimate._

## Summary

The platform is feature-complete for the scope requested. Backend, web app and mobile app source are done, and so are the database with RLS, payments infrastructure, platform admin, tests, Docker deployment and docs. Going live now depends on **external accounts and credentials** (see "Still needed from you"). It does not depend on more code.

## Implemented

| Area | State | Evidence |
|---|---|---|
| Database schema, migrations, seed | Done | `apps/api/migrations/001–003`; applied cleanly to an empty DB on every test run and in the Docker stack |
| Auth and security (scrypt, JWT, rotating refresh tokens, email verification, reset, API keys, rate limits) | Done | `auth.test.ts`, `team-admin.test.ts` |
| Row-level security and org isolation | Done | `isolation.test.ts` (API and raw-SQL checks as the non-owner app role) |
| Roles (owner/admin/editor/viewer) and plan limits | Done | `isolation.test.ts`, `qr.test.ts`, `bulk.test.ts` |
| Static and dynamic QR, 9 content types | Done | `qr.test.ts` (every type rendered to PNG and decoded back to the exact content) |
| Customisation studio (colours, gradients, 5 dot styles, eye styles, logo, frames, presets, saved templates) | Done | `render-scan.test.ts`: all style combinations decode with a real QR reader |
| Dynamic redirects, destination changes, history, pause/expire | Done | `qr.test.ts`, e2e (live redirect followed before and after the change, web and mobile) |
| Analytics (country/city, device, OS, browser, unique visitors, time zones, CSV) | Done | `analytics.test.ts` |
| Bulk generation and ZIP export (CSV/JSON, PNG/SVG/PDF, print sheet) | Done | `bulk.test.ts`, e2e |
| Subscriptions: Stripe (Checkout, webhooks, portal) and M-Pesa (STK push, verified callbacks, prepaid periods, grace and downgrade) | Done | `billing.test.ts`, run against simulated Stripe/Daraja responses |
| Team workspaces, invitations, audit log | Done | `team-admin.test.ts` |
| Platform admin (stats, users, workspaces, plan editor, manual grants, payments, code and domain blocking, audit, jobs) | Done | `team-admin.test.ts`, e2e |
| Web app (all of the above, responsive) | Done | 7 desktop e2e tests + 1 phone-layout e2e test |
| Mobile app (Expo, iOS and Android): sign-in, dashboard, codes, create with studio, detail/edit/analytics/history/downloads, camera and photo scanner, account, billing incl. M-Pesa | Done | Type check, Android and iOS Hermes bundles build, unit tests, e2e of the app's web build against the live API |
| Background worker (email, bulk, maintenance) | Done | `bulk.test.ts`, Docker stack check |
| Docker image + Compose stack | Done | Built and booted here: migrations applied, `/health` ok, web served, QR created and redirect working, worker processing jobs |
| Docs | Done | README, docs/ARCHITECTURE, API, DEPLOYMENT, ENVIRONMENT, TESTING |

## Test results (latest run)

| Suite | Result |
|---|---|
| Shared package (vitest) | 12 / 12 passed |
| API integration against PostgreSQL 16 (vitest) | 60 / 60 passed, in 9 files |
| Mobile unit (vitest) | 6 / 6 passed |
| Type check: shared, API, web, mobile | 0 errors |
| Web production build | OK. Initial JS 438 kB; pages lazy-loaded |
| Mobile bundles (`expo export`, Android + iOS) | OK |
| Browser e2e (Playwright, Chrome) | 9 / 9 passed (7 desktop, 1 phone layout, 1 mobile app) |

## Fixed during verification

- **CORS:** preflight allowed only GET/HEAD/POST, so cross-origin PATCH/DELETE failed. Regression test added.
- **Analytics:** an unknown `tz` value returned a 500. Time zones are now validated against Postgres.
- **Email:** production now refuses to log message bodies (which contain tokens) when SMTP is not configured.
- **Password change:** it now keeps the current device signed in, with a fresh session, and signs out every other device.
- **Docker image:** it was missing workspace-local dependencies.
- **Earlier fixes:** refresh-token reuse revocation, bulk queueing under RLS, dotted-style scannability, and race conditions in the web filters.

## Known limitations

- The mobile app has not been run on a physical device or simulator here (no Xcode or Android emulator in this environment). Camera scanning and Keychain storage are only exercised on device. Everything else was checked through type checks, native bundles and the web build e2e.
- `expo-doctor` could not run here because its service host is blocked. Native dependency versions come from the SDK's bundled compatibility list.
- Stripe and M-Pesa have been tested against simulated provider responses, not real sandbox accounts, because that needs your credentials.
- No load testing yet. Redirects take one indexed lookup per scan, and scan recording happens after the response.
- Team, API-key, bulk and admin screens are web-only by design.

## Still needed from you (external)

Each item is described step by step in docs/ENVIRONMENT.md:
1. A domain plus hosting (a VM with Docker, or managed Postgres and containers).
2. SMTP provider credentials and a verified sender domain.
3. Stripe: live keys, a webhook endpoint and its signing secret, and the customer portal enabled.
4. Safaricom Daraja: app credentials, go-live approval for your Paybill/Till, the passkey, and a public HTTPS callback.
5. Optional: an S3-compatible bucket and a MaxMind GeoLite2 database.
6. App stores: Apple Developer Program, Google Play Console and an Expo account. Then set your bundle IDs in `apps/mobile/app.json`.

## Deployment readiness

Ready to deploy with `docker compose up -d --build` once `.env` is filled in. Choose `SHORT_URL_BASE` before printing any codes.
