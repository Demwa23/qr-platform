# QR Platform

A multi-tenant QR code management platform: static and dynamic QR codes, a design studio, bulk generation, scan analytics, team workspaces, subscriptions (Stripe and M-Pesa), a platform admin, a web app and an iOS/Android app.

| Part | Path | Stack |
|---|---|---|
| Backend API, redirects, worker | `apps/api` | Node 22, Fastify 5, PostgreSQL 16 with row-level security, optional Redis |
| Web app (users + platform admin) | `apps/web` | React 19, Vite, TanStack Query, Tailwind |
| Mobile app (iOS + Android) | `apps/mobile` | Expo SDK 58, Expo Router |
| Shared code | `packages/shared` | QR content types and validation, SVG QR renderer, typed API client, roles |

The web app, the mobile app and the API's PNG/SVG/PDF exports all render QR codes with the same renderer, and both apps talk to the API through the same typed client.

## Quick start (development)

Prerequisites: Node 22+, PostgreSQL 16, optionally Redis.

```bash
npm install
# Create the database roles once (see docs/DEPLOYMENT.md → "Database roles"), then:
cp .env.example apps/api/.env      # set DATABASE_URL, MIGRATION_DATABASE_URL, JWT_SECRET, APP_DB_ROLE=qr_app
npm run build -w @qr/shared
npm run migrate
npm run seed                        # demo@example.com / demo-password-123 (a platform admin)
npm run dev:api                     # http://localhost:4000
npm run dev:worker                  # background jobs: email, bulk generation, subscription expiry
npm run dev:web                     # http://localhost:5173
```
Mobile: see `apps/mobile/README.md`.

## Production

`docker compose up -d --build` runs Postgres, Redis, migrations, the API (which also serves the web app) and the worker. See **docs/DEPLOYMENT.md** and **docs/ENVIRONMENT.md**.

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): components, data model, security model, request flows
- [docs/API.md](docs/API.md): REST API reference
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): Docker, database roles, migrations, mobile releases
- [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md): every setting, and the external accounts you need
- [docs/TESTING.md](docs/TESTING.md): how to run each test suite
- [STATUS.md](STATUS.md): what is built, test results, known issues, what is still needed
