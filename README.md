# QR Nexus

QR Nexus is a multi-tenant, commercial QR code platform built for Kenyan businesses, with prices in KSh. It includes:

- **QR codes:** static and dynamic codes for 12 content types (URL, text, vCard, Wi-Fi, email, phone, SMS, location, event, product page, social links, PDF document).
- **Business pages:** a dynamic `business` code opens a hosted page for a shop, office, restaurant or hotel: cover image, logo, colours, name, title and subtitle, a main button, opening hours (per day with breaks and late nights, or 24/7, 12 or 24-hour clock) with a live "Open now / Closed · opens 9:00 AM" label, contact details, address or map link with directions, 20 facility icons, about, 30 social and booking channels, a welcome screen, Save contact and share. The web editor has a live phone preview. Free plans can edit wording, hours, images and facilities; changing the page's links follows the editable-destinations rule.
- **Digital business cards:** dynamic contact (vCard) codes open a hosted business card in one of five designs (Classic, Printed card, Modern, Minimal, Executive) with the owner's photo, brand colour, one-tap Call / WhatsApp / Email / Website / Directions, social profiles, Save contact (.vcf with photo) and share links. Free plans can change the design; editing contact details on a dynamic code follows the plan's editable-destinations rule.
- **Scan page designs:** every hosted scan page (products, polls, documents, social links, events, Wi-Fi, messages, status pages) uses one of five designs: Classic, Modern, Minimal, Dark, Elegant. The workspace default is set in Settings (all plans); any code can pick its own on its page or when created.
- **Design and generation:** a design studio, and bulk generation from Excel or CSV.
- **Business tools:** products, campaigns, branches and agency clients with white-label branding, and advanced scan analytics.
- **Billing:** Free, Starter, Business and Enterprise plans, billed monthly or annually, paid by M-Pesa STK push or card, with invoices, refunds and promotions.
- **Platform:** a scoped API for Enterprise, support tickets, notifications, a super-admin console, a public marketing site, a web app and an iOS/Android app.

| Part | Path | Stack |
|---|---|---|
| Backend API, redirects, worker | `apps/api` | Node 22, Fastify 5, PostgreSQL 16 with row-level security, optional Redis |
| Web app: marketing site, customer app, super-admin | `apps/web` | React 19, Vite, TanStack Query, Tailwind |
| Mobile app (iOS and Android) | `apps/mobile` | Expo SDK 58, Expo Router |
| Shared code | `packages/shared` | QR content types and validation, SVG QR renderer, typed API client, roles and API scopes |

The web app, the mobile app and the API's PNG, SVG and PDF exports all render codes with the same renderer. Both apps use the same typed client.

## Web routes

| Route | What it is |
|---|---|
| `/` | Public site: Landing (signed-in users go to `/dashboard`) |
| `/pricing`, `/features`, `/use-cases`, `/contact`, `/help` (help centre and FAQ), `/report`, `/privacy`, `/terms` | Public site |
| `/dashboard`, `/codes`, `/templates`, `/products`, `/campaigns`, `/branches`, `/clients`, `/bulk`, `/analytics`, `/billing`, `/team`, `/api-keys`, `/settings`, `/support`, `/scanner` | Customer app |
| `/admin` | Super-admin console |

## Quick start (development)

You need Node 22+ and PostgreSQL 16. Redis is optional.

```bash
npm install
# Create the database roles once (see docs/DEPLOYMENT.md → "Database roles"), then:
cp .env.example apps/api/.env      # set DATABASE_URL, MIGRATION_DATABASE_URL, JWT_SECRET, APP_DB_ROLE=qr_app
npm run build -w @qr/shared
npm run migrate
npm run seed                        # demo@example.com / demo-password-123: platform admin, demo workspace on Enterprise
npm run dev:api                     # http://localhost:4000
npm run dev:worker                  # background jobs: email, bulk generation, renewals, reminders, expiry
npm run dev:web                     # http://localhost:5173
```

For the mobile app, see `apps/mobile/README.md`.

## Production

`docker compose up -d --build` runs Postgres, Redis, migrations, the API (which also serves the web app) and the worker. See **docs/DEPLOYMENT.md** and **docs/ENVIRONMENT.md**.

## Docs

| Doc | Contents |
|---|---|
| [docs/COMMERCIAL.md](docs/COMMERCIAL.md) | Plans, prices, limits, subscription lifecycle, VAT, promotions, refunds |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, data model, security model, request flows |
| [docs/API.md](docs/API.md) | REST API reference |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Docker, database roles, migrations, mobile releases |
| [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md) | Every setting, and the external accounts you need |
| [docs/TESTING.md](docs/TESTING.md) | How to run each test suite |
| [STATUS.md](STATUS.md) | What is built, test results, known limitations, what is still needed |
