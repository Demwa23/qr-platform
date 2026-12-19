# Testing

| Suite | Command | Needs |
|---|---|---|
| Shared (renderer, content encoding) | `npm test -w @qr/shared` | — |
| API integration | `npm test -w @qr/api` | PostgreSQL. Uses the database named in `apps/api/vitest.config.ts` (`qr_test`), drops and re-migrates the schema on each run, and connects as the non-owner app role so RLS is exercised. |
| Mobile unit | `npm test --prefix apps/mobile` | — |
| Type checks | `npm run typecheck`, `npm run typecheck --prefix apps/mobile` | — |
| Mobile bundles | `cd apps/mobile && CI=1 npx expo export --platform android --platform ios` | — |
| Browser end-to-end | `cd apps/web && npx playwright test` (add `E2E_CHROME=1` to use installed Chrome) | The running stack (API on :4000, worker, web on :5173), seeded with `npm run seed`. For the `mobile-app` project, also the served mobile web build (see apps/mobile/README.md). |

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
- `isolation`: one workspace cannot read or write another's data, both through the API and directly under RLS.
- `render-scan`: every dot, eye and frame style combination, plus logos and long content, rendered to PNG and decoded by a real QR reader.
- `analytics`: device, OS, browser and country parsing, unique visitors, time zones, CSV export.
- `bulk`: CSV upload, worker processing, ZIP contents, per-row errors, row limits.
- `billing`: Stripe checkout and signed webhooks (idempotent), M-Pesa STK push and verified callbacks, cancellation, expiry and downgrade.
- `team-admin`: invitations, role changes, API keys, platform admin actions.
- `cors`: preflight rules.

**Browser end-to-end**
- Sign up, create a code, download it, and change where a dynamic code points (following the real redirect).
- Static Wi-Fi code with the studio preview.
- Search and filters.
- Bulk CSV generation.
- Analytics, billing, team and admin pages loading real data.
- Scanner decoding an image.
- Folders and tags.
- Phone-sized layout.
- The mobile app's main flow against the live API.
