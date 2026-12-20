# REST API reference

Base URL: `https://<your-host>/api/v1`. JSON in and out. Errors look like `{ "error": "code", "message": "…", "details"?: … }`.

| Status | Meaning |
|---|---|
| 400 | Validation error (`details` lists the fields) |
| 401 | Not signed in / token expired |
| 402 | Plan limit reached, or the feature isn't on the plan |
| 403 | Your role can't do this |
| 404 | Not found (also returned for another workspace's resources, and for branches or clients outside a member's assigned scope) |
| 409 | Conflict |
| 423 | Workspace suspended by the platform |
| 410 | QR code inactive, expired or blocked (redirects only) |
| 429 | Rate limited |

**Authentication**
- `Authorization: Bearer <accessToken>`, together with `X-Org-Id: <organization id>` on workspace endpoints.
- Or `Authorization: Bearer qrk_…`, an API key. This needs a plan with API access (Enterprise by default), and the key fixes the workspace.
  - Each key has **scopes**: `qr:read`, `qr:write`, `analytics:read`, `products:read`, `products:write`, `campaigns:read`, `campaigns:write`, `bulk:write`. A call outside its scopes gets 403.
  - Each key has a per-minute rate limit (1–1000) and an optional expiry. Going over the key's rate limit returns 429. The plan's `apiRequestsPerMonth` applies to the whole workspace, and going over it returns 402.
  - Usage is counted per key and per day (`GET /api-keys/usage`).
  - **Never put an API key in browser or mobile app code.** Call the API from your server.

The typed client in `packages/shared/src/client.ts` (`QrApi`) covers every endpoint below.

## Auth and profile
| Method | Path | Notes |
|---|---|---|
| POST | /auth/register | `{email, password, name, orgName?}` → `{user, accessToken, refreshToken, expiresIn, orgId}`. Password: 10+ characters, letters and digits. Creates a workspace on the Free plan. |
| POST | /auth/login | `{email, password}` → same shape |
| POST | /auth/refresh | Body `{refreshToken}` (mobile/API) or the `qr_rt` cookie plus header `X-Requested-With: qr-web` (web). Rotates the token; reusing an old one revokes the session family. |
| POST | /auth/logout | Revokes the refresh token |
| POST | /auth/verify-email, /auth/resend-verification | |
| POST | /auth/forgot-password, /auth/reset-password | The reply never reveals whether the account exists |
| GET/PATCH | /me | Profile and memberships |
| POST | /me/password | `{currentPassword, newPassword}`; revokes every session and returns a fresh token pair for this device |

## Workspaces and team
| Method | Path | Permission |
|---|---|---|
| POST | /orgs | any user (creates a workspace, you become its owner) |
| GET / PATCH / DELETE | /org | read / org:manage / owner (`{confirm: <org name>}`) |
| GET, PATCH /:userId, DELETE /:userId | /members | members:manage to change. PATCH also takes `title`, `scopeBranchIds` and `scopeClientIds`: a member with a scope sees only those branches' or clients' codes, products and analytics. |
| GET, POST, DELETE /:id | /invitations | members:manage; `GET /invitations/lookup?token=`, `POST /invitations/accept` |
| GET, POST, PATCH /:id, DELETE /:id | /api-keys | org:manage; API-access plan. `{name, scopes, role, rateLimitPerMinute, expiresAt?}`. The full key is returned once. `GET /api-keys/usage` gives usage per key and per day. |
| GET | /audit-logs | org:manage |

## QR codes
| Method | Path | Notes |
|---|---|---|
| GET | /qr | `search, type, kind, status, folderId, tag, campaignId, branchId, clientId, category, expiring, sort (created_desc, created_asc, name_asc, scans_desc, updated_desc), page, pageSize ≤ 100` |
| POST | /qr | `{name, type, kind, payload, style?, folderId?, tags?, expiresAt?, category?, campaignId?, branchId?, clientId?, ownerId?}`. Types: url, text, email, phone, sms, wifi, vcard, geo, event, product, social, document (product, social and document are dynamic only). Payload schemas: `packages/shared/src/content.ts`. |
| GET / PATCH / DELETE | /qr/:id | PATCH a dynamic code's `payload` to change its destination; the change is logged. |
| POST | /qr/:id/duplicate | |
| POST | /qr/batch | `{ids, action, …}`: archive, activate, pause, delete, move, tag, untag, assign (category, expiry, campaign, branch, client, owner) |
| GET | /qr-export | `format=csv or xlsx` (xlsx needs Excel import on the plan), same filters as /qr |
| GET | /qr-facets | Tags and categories in use |
| GET | /qr/:id/history | Destination change history |
| GET | /qr/:id/download | `format=png, svg, pdf` (limited to the plan's export formats); `size=128..4096` |
| POST | /qr/preview | Renders without saving |
| GET | /qr/:id/analytics | `days` or `from`/`to`, `tz` (IANA name) → totals, daily series, countries, cities, devices, OS, browsers |
| GET | /qr/:id/scans.csv | |
| GET | /analytics/overview, /analytics/export.csv | Whole workspace. Filters: `campaignId, branchId, clientId`. Advanced breakdowns (hour, weekday, region, referrer, bot hits) need advanced analytics on the plan. The period is capped by the plan's retention. |
| GET | /analytics/performance | `by=branch, campaign, product or client` |
| GET | /analytics/report | `format=pdf or csv`; needs reports on the plan |
| CRUD | /folders, /templates | |

## Polls and feedback (type `poll`)
A poll is a dynamic code whose payload holds the questions: `{ title, description, questions: [{ id, kind: single | multiple | rating | text, label, options, required, ratingMax }], acceptingResponses, oneResponsePerDevice, showResultsToParticipants, thankYouMessage }`. Create and edit it with `POST /qr` and `PATCH /qr/:id` like any code. Question ids must stay the same across edits so results stay attached. Every plan can edit poll questions; the number of questions is limited by `pollQuestions`.

| Method | Path | Notes |
|---|---|---|
| GET | /qr/:id/poll/results | Totals per option, rating averages and distribution, text answers (newest first). Polled every few seconds by the live results screen. |
| GET | /qr/:id/poll/responses.csv | One row per response. Needs `pollExport` on the plan. Cells that start with `= + - @` are prefixed with `'` so spreadsheets don't run them. |
| DELETE | /qr/:id/poll/responses | Clears every answer, so the code can be reused at the next meeting. Owner or admin. Audited. |

## Products, campaigns, branches, clients
| Method | Path | Notes |
|---|---|---|
| CRUD | /products | Product pages (name, SKU, price, description, specs, contact, status draft or published). Count limited by the plan. |
| POST, DELETE, POST order | /products/:id/media, /products/:id/media/:mediaId, /products/:id/media/order | Attach uploaded images and PDFs |
| POST | /products/:id/qr | Create a product QR code |
| CRUD | /campaigns | Needs campaigns on the plan. `GET /campaigns/:id/report` (`format=json, pdf or csv`), `GET /campaigns-compare?ids=` |
| CRUD | /branches, /clients | Limited by `maxBranches` and `maxClients`. Clients carry white-label branding. |
| POST | /uploads | multipart `file` + `purpose` (logo, image, document). Type is checked by the file contents. |
| GET | /files/:id/download | Authenticated; workspace-isolated by RLS |

## Support and notifications
| Method | Path | Notes |
|---|---|---|
| GET, POST | /support/tickets | Priority support plans are flagged to the support desk |
| GET, POST messages | /support/tickets/:id, /support/tickets/:id/messages | |
| GET | /notifications, /notifications/unread-count | |
| POST | /notifications/read | `{ids?}`; no ids marks everything read |

## Bulk generation
| Method | Path | Notes |
|---|---|---|
| GET | /bulk/template.csv | Every supported column |
| POST | /bulk/parse | Upload CSV or XLSX (XLSX needs Excel import) and get the columns and rows back for mapping |
| POST | /bulk/preview | Mapped rows → per-row validation, duplicates within the file, destinations that already exist |
| GET | /bulk/:id/errors.csv | Failed rows with the reason |
| POST | /bulk | multipart (`file` + `options` JSON) or JSON `{rows, options}`. Options: `{kind, format: png, svg or pdf, defaultType?, style?, folderId?, size?}`. Row limit depends on the plan. |
| GET | /bulk, /bulk/:id | Status, progress, per-row errors |
| GET | /files/:id/download | ZIP of the generated images |

## Billing
| Method | Path | Notes |
|---|---|---|
| GET | /billing/plans | Public plans plus which providers are configured |
| GET | /billing/subscription | Plan, subscription (interval, period end, grace, pending change, auto-renew), usage |
| POST | /billing/quote | `{planId, interval: month or year, currency, promoCode?}` → list price, promotion discount, credit for unused days, total. The server always recomputes this at checkout. |
| POST | /billing/checkout | `{planId, interval, provider: "stripe", promoCode?}` → `{url}`; `{planId, interval, provider: "mpesa", phone, autoRenew?, promoCode?}` → `{paymentId}` (an STK push is sent to the phone) |
| GET | /billing/payments, /billing/payments/:id | Poll an M-Pesa payment until it is `succeeded` or `failed`. A plan is only activated by the verified callback, never by this call. |
| POST | /billing/change | Schedule a downgrade (or move to Free) for the end of the period; `{planId: null}` cancels the scheduled change |
| POST | /billing/cancel, /billing/resume | Cancel at period end, or undo it |
| POST | /billing/auto-renew | `{enabled, phone?}` for M-Pesa renewals |
| POST | /billing/portal | Stripe customer portal (card details) |
| GET | /billing/invoices, /billing/invoices/:id/pdf | Invoices and receipts |
| POST | /webhooks/stripe | Stripe signature verified |
| POST | /webhooks/mpesa/:secret | Daraja callback; confirmed with an STK Query |

## Business tools
Restaurant menus with ordering, reviews, loyalty cards, product verification, staff attendance, event tickets, stock tracking and queues each have their own endpoints. See [SOLUTIONS.md](SOLUTIONS.md).

## Shop payments (Pay codes)
A `pay` QR code (dynamic only) opens a payment page: the customer enters an amount (or sees a fixed one) and their phone number, and approves an M-Pesa STK push to the workspace's own Till or Paybill. Payload: `{accountId, title, description?, amountMode: "open"|"fixed", amount?, minAmount?, maxAmount?, askReference?, referenceLabel?, referenceRequired?, acceptingPayments?, thankYouMessage?}`.

| Method | Path | Notes |
|---|---|---|
| GET | /payment-accounts | The workspace's M-Pesa accounts. Daraja keys are never returned (only `hasCredentials` and the key's last 4 characters). Owner, admin, editor. |
| POST / PATCH / DELETE | /payment-accounts, /payment-accounts/:id | `{name, environment: sandbox|production, accountType: till|paybill, businessShortCode, tillNumber?, defaultReference?, consumerKey, consumerSecret, passkey, isActive?}`. Keys are encrypted at rest; omit them on PATCH to keep the saved ones. Owner or admin. Plan limit `maxPaymentAccounts`. Delete is refused while a Pay code uses the account. |
| POST | /payment-accounts/:id/verify | Checks the keys with Daraja's OAuth endpoint (no money moves) |
| GET | /shop-payments | `?qrId&accountId&status&from&to&search&page&pageSize`; `search` matches the receipt, phone or reference. Returns `paidAmount` for the filter. API key scope `payments:read`. |
| GET | /shop-payments/summary | Today and this month (in `tz`), pending, failed today, requests used against `paymentRequestsPerMonth` |
| GET | /shop-payments/:id | Settles a pending payment by STK Query if its callback is late |
| GET | /shop-payments/export.csv | Plan feature `paymentsExport` |
| POST | /webhooks/shop-mpesa/:token | Daraja callback for one account; confirmed with an STK Query using that shop's keys |

Customer pages (no account, no JavaScript): `GET /r/:code` shows the form, `POST /r/:code/pay` (signed form token, honeypot, per-phone and per-IP limits, one waiting prompt per phone) sends the STK push and redirects to `GET /r/:code/pay/:paymentId?k=<token>`, which refreshes itself until the payment is paid, failed or cancelled.

## Platform admin (`isPlatformAdmin` users only)
- `GET /admin/stats`, `GET /admin/revenue` (MRR, ARR, by month, plan and method, growth), `GET /admin/volume`, `GET /admin/health`
- Subscriptions: `GET /admin/subscriptions`; grant: `POST /admin/orgs/:id/grant` (`{planId, interval, days, amountKes?}`); suspend: `PATCH /admin/orgs/:id`
- Plans: `GET/POST /admin/plans`, `PATCH /admin/plans/:id` (prices, limits, visibility)
- Refunds: `POST /admin/payments/:id/refund`, `GET /admin/refunds`
- Promotions: `GET/POST /admin/promotions`, `PATCH /admin/promotions/:id`
- Abuse: `GET /admin/abuse-reports`, `PATCH /admin/abuse-reports/:id`
- Support: `GET /admin/support/tickets`, `POST /admin/support/tickets/:id/reply`
- Sales leads: `GET /admin/sales-leads`, `PATCH /admin/sales-leads/:id`
- Settings: `GET /admin/settings`, `PUT /admin/settings/:key` (brand, announcement, billing, signup, abuse)
- Users: `GET /admin/users`, `PATCH /admin/users/:id` (disable, make admin)
- Workspaces: `GET /admin/orgs`, `GET /admin/orgs/:id`, `POST /admin/orgs/:id/subscription` (grant a plan)
- Plans: `GET/PATCH /admin/plans/:id`
- Payments: `GET /admin/payments`
- Codes: `GET /admin/qr`, `PATCH /admin/qr/:id` (block or unblock)
- Blocked domains: `GET/POST/DELETE /admin/blocked-domains`
- Audit: `GET /admin/audit-logs`
- Jobs: `GET /admin/jobs`, `POST /admin/jobs/:id/retry`

## Public
- `GET /r/:code`: the dynamic QR redirect or landing page (product pages, social link pages, documents via `/r/:code/file`, poll answer forms).
- `POST /r/:code/respond`: a participant's poll answers, as a plain HTML form (no JavaScript, no account). Protected by a signed form token (must be at least 1.5 seconds and at most 12 hours old), a device cookie for one answer per device, a honeypot field, 20 posts per minute per IP, at most 150 answers per poll per network in 10 minutes, and the plan's monthly response quota. Only HMACs of the device token and IP are stored. Product pages show only published products and their public product fields, never workspace, owner or internal data.
- `GET /api/v1/public/site`: brand, contact details, announcement and public plans for the marketing site.
- `POST /api/v1/public/sales-leads`, `POST /public/contact`, `POST /api/v1/public/abuse-reports`: rate-limited forms.
- `GET /robots.txt`, `GET /sitemap.xml`.
- `GET /health`: liveness and database check.
