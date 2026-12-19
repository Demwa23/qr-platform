# Architecture

## Components

```
 Browser (web app) ─┐                         ┌─ PostgreSQL 16 (RLS)
 iOS / Android app ─┼─ HTTPS ─ API (Fastify) ─┤
 API-key clients ───┘           │  /r/:code   ├─ Redis (rate-limit store, optional)
 Phone cameras ─────────────────┘             └─ File storage (disk or S3)
                                   Worker ── same database: jobs, email outbox, maintenance
 Stripe / Safaricom Daraja ── webhooks ──▶ API
```

- **API** (`apps/api/src/server.ts`): REST under `/api/v1`, public redirects under `/r/:code`, `/health`, and optionally the built web app (`SERVE_WEB_DIR`).
- **Worker** (`apps/api/src/worker.ts`): pulls jobs from the `jobs` table with `FOR UPDATE SKIP LOCKED`, so you can run several. Job types are `email.send` and `bulk.process`. It also runs hourly maintenance: expires lapsed prepaid subscriptions, enforces each plan's analytics retention, and prunes tokens, sessions and old jobs.
- **Web app**: an SPA. Pages are lazy-loaded.
- **Mobile app**: Expo Router. It renders QR previews on the device with the shared renderer. The refresh token is kept in the Keychain/Keystore.

## Data model (migrations/001_init.sql)

- **Users and access:** `users`, `sessions` (refresh tokens, hashed, with rotation families), `auth_tokens` (email verification and password reset, hashed).
- **Workspaces:** `organizations`, `memberships` (role), `invitations`, `api_keys` (hashed).
- **Codes:** `qr_codes` (`type`, `kind` static/dynamic, `short_code`, `payload` JSONB, `style` JSONB, `status`, `scan_count`, `tags`, `expires_at`), `qr_destination_history`, `folders`, `style_templates`.
- **Analytics:** `scan_events` (time, country, city, device, OS, browser, referrer, `visitor_hash`, `is_unique`).
- **Bulk generation:** `bulk_jobs`, `bulk_job_items`, `files`.
- **Billing:** `plans` (limits JSONB, editable by admins), `subscriptions`, `payments`, `webhook_events` (idempotency).
- **Operations:** `audit_logs`, `blocked_domains`, `jobs`, `email_outbox`, `schema_migrations`.

## Security model

**Database roles.**
- `qr_owner` owns the schema and runs migrations only.
- The API and worker connect as a login role (e.g. `qr_app`) that is a member of `qr_app_role`. That role is `NOBYPASSRLS` and owns nothing, so row-level security always applies to it.

**Row-level security** (`migrations/002_security.sql`).
- Every request runs in a transaction that sets `app.org_id` and `app.user_id`. These come from the authenticated user and the `X-Org-Id` header, which is checked against the user's membership, or from the API key's organization.
- Organization-scoped tables carry an `org_isolation` policy (`org_id = current_setting('app.org_id')`).
- Users can see only their own sessions and memberships.
- Internal tables (`jobs`, `email_outbox`, `webhook_events`) carry no app policy. Only `system()` code paths reach them, with `app.bypass_rls`; those paths are the worker, webhooks and the platform admin.
- `test/isolation.test.ts` proves that one workspace cannot read or change another's data, even through direct SQL.

**Application authorization.**
- Roles are owner, admin, editor and viewer. Permissions are defined once in `packages/shared/src/types.ts` (`PERMISSIONS`, `can()`) and enforced by `requireOrg(req, permission)`.
- Plan limits are enforced by the API: dynamic and static code counts, monthly scans, bulk rows, members, logo and API access. A request over a limit gets HTTP 402.

**Authentication.**
- Passwords are hashed with scrypt.
- Access tokens are 15-minute HS256 JWTs.
- Refresh tokens are opaque and rotate on every use. If an old token is reused, its whole family is revoked.
- The web app keeps the refresh token in an httpOnly, SameSite=Strict cookie scoped to `/api/v1/auth`; refreshing also requires the header `X-Requested-With: qr-web`.
- The mobile app sends the refresh token in the request body.
- API keys (`qrk_…`) are available on the Business plan only and are stored hashed.

**Abuse controls.**
- Rate limits: global, plus tighter limits on auth endpoints. They use a Redis store when one is configured.
- Admins can block destination domains and block individual codes.
- Destinations that loop back to the platform's own short links are rejected.
- Logos must be inline data URLs (no remote fetches, so no SSRF).
- The landing pages for text, Wi-Fi, vCard and event codes are served with a locked-down CSP, and every value on them is HTML-escaped.

**Payments.**
- Stripe webhooks are verified by signature.
- M-Pesa callbacks arrive on a secret path. The payment is then confirmed with Daraja's STK Query API and the amount is checked, so a forged callback cannot activate a plan.
- Webhook events are processed idempotently.

## Key flows

**Dynamic redirect.**
1. `GET /r/:code` looks the code up on every scan, so a destination change applies immediately.
2. Inactive, expired or blocked codes return 410.
3. URL, email, phone and SMS codes get a 302 redirect. Text, Wi-Fi, vCard and event codes get a small HTML page; `?download=1` returns a `.vcf` or `.ics` file.
4. The scan is recorded after the response: user agent and GeoIP are parsed, and a unique visitor is identified by an HMAC of ip, user agent, code and day.

**Bulk generation.**
1. A CSV or JSON upload creates a `bulk_jobs` row plus its items, inside the organization's transaction.
2. A `bulk.process` job is queued.
3. The worker creates each code, renders PNG, SVG or PDF, and zips the results into `files`.
4. Per-row errors are kept on the job.

**Subscriptions.**
- Stripe uses Checkout in subscription mode. Its lifecycle comes from webhooks, and customers manage billing in the Stripe billing portal.
- M-Pesa uses an STK push and buys a 30-day prepaid period. If it isn't renewed, the workspace drops to Free after `SUBSCRIPTION_GRACE_DAYS`.
- Admins can grant a plan manually.
