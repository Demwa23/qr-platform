# Environment configuration

The API and worker read their settings from environment variables. In development they come from `apps/api/.env`; with Docker Compose they come from `.env`. The process refuses to start if any value is invalid, and the error message names the variable. Template: `.env.example`.

## Core (required)

| Variable | Example | Notes |
|---|---|---|
| `DATABASE_URL` | `postgres://qr_app:…@db:5432/qr` | Must be the **app role** (member of `qr_app_role`), never the owner or a superuser. Compose builds this from `QR_APP_PASSWORD`. |
| `MIGRATION_DATABASE_URL` | `postgres://qr_owner:…@db:5432/qr` | Owner role; used only by `migrate`. |
| `APP_DB_ROLE` | `qr_app` | `migrate` grants `qr_app_role` to this role. |
| `JWT_SECRET` | 48+ random bytes | At least 32 characters. Changing it signs everyone out. |
| `SCAN_HASH_SALT` | random | Salts the visitor hashes used to count unique scans. Must be changed from the default in production. |
| `APP_URL` | `https://app.example.com` | Links in emails, Stripe return URLs. |
| `API_PUBLIC_URL` | `https://app.example.com` | Used to build the M-Pesa callback URL. |
| `SHORT_URL_BASE` | `https://app.example.com/r` | Encoded into every dynamic code. **Never change this after printing codes.** |
| `CORS_ORIGINS` | `https://app.example.com` | Comma-separated. Only needed for browser origins different from the API. The native apps don't need CORS. |

Optional core settings:

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_SSL` | — | Set `true` for managed Postgres that requires TLS. |
| `DATABASE_POOL_MAX` | `20` | |
| `TRUST_PROXY` | — | Set `true` behind a reverse proxy or load balancer. |
| `SERVE_WEB_DIR` | set in the image | The API serves the built web app from here. |
| `PORT` | `4000` | |
| `HOST` | `0.0.0.0` | |

## Email: needed for verification, password reset and invitations

| Variable | Example |
|---|---|
| `SMTP_URL` | `smtps://user:pass@smtp.provider.com:465` (any SMTP provider: SES, Postmark, Mailgun, SendGrid, Gmail Workspace…) |
| `EMAIL_FROM` | `QR Nexus <no-reply@example.com>`. Its domain needs SPF/DKIM set up with your provider. |

Without `SMTP_URL`:
- **Development** prints emails to the worker log.
- **Production** refuses to send. The job retries, and the error is recorded on the outbox row.

## Stripe: card payments (USD)

**External setup you need to do:**
1. Create a Stripe account and activate it for live payments.
2. Copy the secret key (`sk_live_…`) into **`STRIPE_SECRET_KEY`**.
3. In Developers → Webhooks, add the endpoint `https://<API_PUBLIC_URL>/api/v1/webhooks/stripe`. Subscribe it to these events:
   - `checkout.session.completed`
   - `checkout.session.expired`
   - `invoice.paid`
   - `invoice.payment_failed`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
4. Copy that endpoint's signing secret (`whsec_…`) into **`STRIPE_WEBHOOK_SECRET`**.
5. In Settings → Billing → Customer portal, activate the portal. It is used by "Manage billing".

You don't need to create products or prices. Checkout creates a USD subscription, monthly or annual, from each plan's USD price in the database; admins edit prices in Admin → Plans & limits. Upgrades and promo codes are applied as a one-time coupon worked out by the server. Card renewals are automatic. If a renewal fails, `invoice.payment_failed` starts the grace period. To test, use `sk_test_…` keys and run `stripe listen --forward-to localhost:4000/api/v1/webhooks/stripe`.

## M-Pesa (Safaricom Daraja): STK push payments (KES)

**External setup you need to do:**
1. Create an app at developer.safaricom.co.ke and enable Lipa Na M-Pesa Online.
2. For live payments, go live with your Paybill or Till number. This needs Safaricom approval.
3. Set the variables:

| Variable | Value |
|---|---|
| `MPESA_ENV` | `sandbox` or `production` |
| `MPESA_CONSUMER_KEY` / `MPESA_CONSUMER_SECRET` | From the Daraja app |
| `MPESA_SHORTCODE` | Paybill or Till number (`174379` in the sandbox) |
| `MPESA_PASSKEY` | The Lipa Na M-Pesa Online passkey |
| `MPESA_CALLBACK_SECRET` | A long random string you choose |

The callback URL is `${API_PUBLIC_URL}/api/v1/webhooks/mpesa/${MPESA_CALLBACK_SECRET}`. It must be public HTTPS, so Daraja cannot reach `localhost`; use a tunnel for testing.

Callbacks are not trusted on their own: every callback is confirmed with Daraja's STK Query API and its amount is checked against the payment.

**How M-Pesa billing works:**
- A verified payment activates the plan for 30 days (monthly) or 365 days (annual). The browser or app reporting success never activates a plan.
- Reminders go out at the days set in Admin → Settings → Billing (default 7, 3 and 1 days before expiry).
- If the customer turned on auto-renew, the worker sends an STK push to their saved phone on the last day.
- If the plan isn't renewed, the workspace drops to Free after the grace days set in Admin → Settings → Billing. When that setting is missing, `SUBSCRIPTION_GRACE_DAYS` applies (default 3).

**Refunds:** reverse the transaction in the M-Pesa business portal first, then record it in Admin → Transactions → Refund with the M-Pesa transaction ID. Daraja's Reversal API needs separate Safaricom approval and is not wired in.

**STK push wording:** the AccountReference is the payment reference and the TransactionDesc is "QRNexus <plan>".

Plans, prices, VAT, promotions and grace days are configured in the admin screens; see [COMMERCIAL.md](COMMERCIAL.md).

If neither Stripe nor M-Pesa is configured, the billing page says payments are not set up. Admins can still grant plans manually.

## Pay codes: shops take M-Pesa payments by QR

Pay codes don't use the `MPESA_*` variables above. Each shop connects **its own** Daraja app in Payments → M-Pesa accounts, so money goes straight to the shop's Till or Paybill and never through the platform.

| Variable | Value |
|---|---|
| `PAYMENT_CREDENTIALS_KEY` | Encrypts each shop's Daraja consumer key, secret and passkey (AES-256-GCM). 64 hex characters, or any random string of 32+ characters. The Render blueprint generates one. If unset, a key derived from `JWT_SECRET` is used. **Never change it after shops have saved keys**: they would have to enter their keys again. |

What each shop needs from Safaricom: a Daraja app with Lipa na M-Pesa Online enabled for its shortcode, the consumer key and secret, and the passkey. For a Till (Buy Goods), the passkey belongs to the store/head-office number, which is entered separately from the till number customers pay into.

## Queue SMS (Africa's Talking)

Queue tickets work without SMS: the customer's page updates by itself and shows "It's your turn". To also text
customers ("almost your turn", "go to Counter 2"), connect one platform-wide Africa's Talking account:

| Variable | Value |
|---|---|
| `SMS_PROVIDER` | `africastalking` to turn SMS on (default `none`). |
| `AT_USERNAME` | Your Africa's Talking app username. `sandbox` sends to the Africa's Talking sandbox (simulator) instead of real phones. |
| `AT_API_KEY` | The API key from the Africa's Talking dashboard (Settings → API Key). Secret. |
| `AT_SENDER_ID` | Optional approved sender ID (alphanumeric, e.g. `QRNEXUS`) or shortcode. Empty uses Africa's Talking's default sender. |

The platform pays Africa's Talking for every SMS, so SMS is metered per workspace by the `smsPerMonth` plan limit
(Free 0, Starter 500, Business 5,000, Enterprise unlimited) and every message is logged with its delivery status and
cost on the queue code's page. Messages that can't be sent (SMS off, limit reached, provider error) are logged as
skipped or failed and never block the queue.


The callback URL is `${API_PUBLIC_URL}/api/v1/webhooks/shop-mpesa/<random token per account>`. Each callback is confirmed with STK Query using the shop's own keys and its amount is checked. The worker settles prompts whose callback is late within about two minutes, and marks prompts nobody answered as cancelled after 30 minutes.

## File storage (bulk ZIP exports, logos, product images and PDF documents)

| Variable | Notes |
|---|---|
| `STORAGE_DRIVER` | `local` (default; a disk volume), `s3`, or `db` (bytes kept in PostgreSQL, table `file_blobs`; the default on Render, which has no lasting disk) |
| `STORAGE_DIR` | Local path; `/data/storage` in the image |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_ENDPOINT` | For AWS S3 or a compatible store (Cloudflare R2, MinIO, Backblaze B2). `S3_ENDPOINT` is only needed for non-AWS stores. |

## Analytics location

- **Country:** read from CDN headers when present (`CF-IPCountry`, `X-Vercel-IP-Country`, `CloudFront-Viewer-Country`, `X-Country-Code`).
- **City and country without a CDN:** download MaxMind GeoLite2-City (free account at maxmind.com), mount the `.mmdb` file into the container, and set `GEOIP_DB_PATH`.

## Limits and tuning

| Variable | Default | Notes |
|---|---|---|
| `REDIS_URL` | unset | Shares rate-limit counters across API instances. Without it, the limits are per process. |
| `RATE_LIMIT_MAX` | `300` | Requests per minute per IP. |
| `AUTH_RATE_LIMIT_MAX` | `20` | Login, register and password reset, per minute per IP. |
| `BULK_MAX_UPLOAD_BYTES` | 5 MB | CSV and Excel bulk uploads |
| `UPLOAD_MAX_IMAGE_BYTES` | 5 MB | Logos and product images (PNG, JPEG, WebP; the file contents are checked, not only the extension) |
| `UPLOAD_MAX_DOCUMENT_BYTES` | 15 MB | PDF documents for document and product codes |
| `SUBSCRIPTION_GRACE_DAYS` | `3` | Fallback only; Admin → Settings → Billing wins |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | |
| `REFRESH_TOKEN_TTL_DAYS` | `30` | |
| `LOG_LEVEL` | `info` | |

## Web and mobile build settings

| Where | Variable | Notes |
|---|---|---|
| Web (build time) | `VITE_API_URL` | Only when the web app is hosted on a different origin from the API. |
| Mobile (build time) | `EXPO_PUBLIC_API_URL` | Set per profile in `apps/mobile/eas.json`. In development, use your LAN IP, or `10.0.2.2` on the Android emulator. |

## External accounts checklist

- [ ] Domain and DNS for the app, and optionally a short-link domain
- [ ] Server or container host, plus PostgreSQL 16 (and optionally Redis)
- [ ] SMTP provider with a verified sending domain
- [ ] Stripe account: live keys, webhook, customer portal
- [ ] Safaricom Daraja app, go-live approval for your shortcode, and the passkey
- [ ] S3-compatible bucket (optional)
- [ ] MaxMind GeoLite2 license (optional)
- [ ] Apple Developer Program and App Store Connect app record
- [ ] Google Play Console account and app
- [ ] Expo account (for EAS Build and Submit)
- [ ] Real support and sales email addresses and phone number (Admin → Settings → Brand; the seeded ones are placeholders)
- [ ] Legal review of the Privacy and Terms pages, the operator's legal name and address on them, and registration with Kenya's Office of the Data Protection Commissioner (ODPC)
- [ ] VAT registration decision (Admin → Settings → Billing → VAT rate)
- [ ] Final app name and bundle IDs: `apps/mobile/app.json` still uses `com.qrplatform.app`. Change it before the first store release, because it can't change afterwards.
