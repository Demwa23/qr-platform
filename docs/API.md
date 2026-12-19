# REST API reference

Base URL: `https://<your-host>/api/v1`. JSON in and out. Errors look like `{ "error": "code", "message": "…", "details"?: … }`.

| Status | Meaning |
|---|---|
| 400 | Validation error (`details` lists the fields) |
| 401 | Not signed in / token expired |
| 402 | Plan limit reached, or the feature isn't on the plan |
| 403 | Your role can't do this |
| 404 | Not found (also returned for another workspace's resources) |
| 409 | Conflict |
| 410 | QR code inactive, expired or blocked (redirects only) |
| 429 | Rate limited |

**Authentication**
- `Authorization: Bearer <accessToken>`, together with `X-Org-Id: <organization id>` on workspace endpoints.
- Or `Authorization: Bearer qrk_…`, an API key. This needs the Business plan, and the key fixes the workspace.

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
| GET, PATCH /:userId, DELETE /:userId | /members | members:manage to change |
| GET, POST, DELETE /:id | /invitations | members:manage; `GET /invitations/lookup?token=`, `POST /invitations/accept` |
| GET, POST, DELETE /:id | /api-keys | org:manage; Business plan. The full key is returned once. |
| GET | /audit-logs | org:manage |

## QR codes
| Method | Path | Notes |
|---|---|---|
| GET | /qr | `search, type, kind, status, folderId, tag, sort (created_desc, created_asc, name_asc, scans_desc, updated_desc), page, pageSize ≤ 100` |
| POST | /qr | `{name, type, kind, payload, style?, folderId?, tags?, expiresAt?}`. Types: url, text, email, phone, sms, wifi, vcard, geo, event. Payload schemas: `packages/shared/src/content.ts`. |
| GET / PATCH / DELETE | /qr/:id | PATCH a dynamic code's `payload` to change its destination; the change is logged. |
| POST | /qr/:id/duplicate | |
| POST | /qr/batch | `{ids, action: archive, activate, pause, delete, move, tag, folderId?, tag?}` |
| GET | /qr/:id/history | Destination change history |
| GET | /qr/:id/download | `format=png, svg, pdf`; `size=128..4096` |
| POST | /qr/preview | Renders without saving |
| GET | /qr/:id/analytics | `days` or `from`/`to`, `tz` (IANA name) → totals, daily series, countries, cities, devices, OS, browsers |
| GET | /qr/:id/scans.csv | |
| GET | /analytics/overview, /analytics/export.csv | Whole workspace |
| CRUD | /folders, /templates | |

## Bulk generation
| Method | Path | Notes |
|---|---|---|
| GET | /bulk/template.csv | Every supported column |
| POST | /bulk | multipart (`file` + `options` JSON) or JSON `{rows, options}`. Options: `{kind, format: png, svg or pdf, defaultType?, style?, folderId?, size?}`. Row limit depends on the plan. |
| GET | /bulk, /bulk/:id | Status, progress, per-row errors |
| GET | /files/:id/download | ZIP of the generated images |

## Billing
| Method | Path | Notes |
|---|---|---|
| GET | /billing/plans | Plans plus which providers are configured |
| GET | /billing/subscription | Plan, subscription, usage |
| POST | /billing/checkout | `{planId, provider: "stripe"}` → `{url}`; `{planId, provider: "mpesa", phone}` → `{paymentId}` (an STK push is sent to the phone) |
| GET | /billing/payments, /billing/payments/:id | Poll an M-Pesa payment until it is `succeeded` or `failed` |
| POST | /billing/portal, /billing/cancel | Cancel takes effect at the end of the period |
| POST | /webhooks/stripe | Stripe signature verified |
| POST | /webhooks/mpesa/:secret | Daraja callback; confirmed with an STK Query |

## Platform admin (`isPlatformAdmin` users only)
- `GET /admin/stats`
- Users: `GET /admin/users`, `PATCH /admin/users/:id` (disable, make admin)
- Workspaces: `GET /admin/orgs`, `GET /admin/orgs/:id`, `POST /admin/orgs/:id/subscription` (grant a plan)
- Plans: `GET/PATCH /admin/plans/:id`
- Payments: `GET /admin/payments`
- Codes: `GET /admin/qr`, `PATCH /admin/qr/:id` (block or unblock)
- Blocked domains: `GET/POST/DELETE /admin/blocked-domains`
- Audit: `GET /admin/audit-logs`
- Jobs: `GET /admin/jobs`, `POST /admin/jobs/:id/retry`

## Public
- `GET /r/:code`: the dynamic QR redirect or landing page.
- `GET /health`: liveness and database check.
