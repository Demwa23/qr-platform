# Deployment

## Option A: Docker Compose on one server (recommended to start)

This was verified here on 2026-12-19 with the QR Nexus release:
- the image builds and migrations 001–004 apply to an empty database
- `/health` is ok
- the pre-rendered pricing page, robots.txt and the public site API are served
- sign-up, creating a dynamic code and its redirect work
- plan gating returns 402 and the annual quote is correct
- the worker processes jobs

1. **Server.** A Linux VM with Docker. 2 vCPU and 2 GB RAM is enough to start. Point a domain at it, for example `app.example.com`.
2. **Configure.**
   ```bash
   git clone git@github.com:Demwa23/qr-platform.git && cd qr-platform
   cp .env.example .env
   # Fill in the required values (docs/ENVIRONMENT.md). Generate secrets with: openssl rand -base64 48
   ```
3. **Start.**
   ```bash
   docker compose up -d --build
   docker compose logs -f migrate api worker
   ```
   `migrate` runs once per start and only applies new migrations. `api` and `worker` wait for it to succeed.
4. **TLS.** Put a reverse proxy in front of port 4000. For example, a Caddyfile:
   ```
   app.example.com {
     reverse_proxy localhost:4000
   }
   ```
   `TRUST_PROXY=true` is already set in the compose file, so client IPs (used for analytics and rate limits) come from `X-Forwarded-For`.
5. **First platform admin.**
   ```bash
   docker compose run --rm api node apps/api/dist/scripts/create-admin.js admin@example.com "Admin Name" 'a-strong-password'
   ```
   The command also promotes an existing user. Sign in at `https://app.example.com/admin`.
   Then set your real details in Admin → Settings: brand contact email and phone, VAT rate and grace days. Confirm the plan prices in Admin → Plans & limits (see docs/COMMERCIAL.md).
6. **Payments.** Register the webhooks described in docs/ENVIRONMENT.md.
7. **Backups.** Back up the `pgdata` volume, or run `pg_dump`, plus the `storage` volume (bulk ZIPs). You can also set `STORAGE_DRIVER=s3`.

Updating: `git pull && docker compose up -d --build`. New migrations apply automatically. Upgrading an existing installation to QR Nexus applies `004_commercial.sql`. That migration only adds tables and columns, moves Pro subscribers to Starter and seeds the new plans. Back up the database first as usual.

Behind a TLS-inspecting corporate proxy, build with
`docker build --build-arg HTTPS_PROXY=… --secret id=npm_ca,src=/path/to/ca.pem .`.

## Option B: Managed services

- **Database:** any PostgreSQL 16 (RDS, Cloud SQL, Neon, Supabase…). Create the roles below and set `DATABASE_SSL=true` if the provider needs TLS.
- **API:** run the image with the default command and expose port 4000. Scale horizontally behind a load balancer, and set `REDIS_URL` so rate limits are shared.
- **Worker:** the same image with `node apps/api/dist/worker.js`. You can run several, because jobs are claimed with `SKIP LOCKED`.
- **Migrations:** `node apps/api/dist/scripts/migrate.js`, run as a release step with `MIGRATION_DATABASE_URL` (owner role) and `APP_DB_ROLE`.
- **Web app on a CDN (optional):** build with `VITE_API_URL=https://api.example.com npm run build -w @qr/web`, host `apps/web/dist` with SPA fallback to `index.html` (serve `dist/<route>/index.html` first where it exists, so public pages keep their SEO tags), proxy `/robots.txt`, `/sitemap.xml` and `/r/*` to the API, and add the web origin to `CORS_ORIGINS`. The refresh cookie is `SameSite=Strict`, so the web app and the API must share a registrable domain (e.g. `app.example.com` and `api.example.com`).

### Database roles

Run once as a superuser (`docker/postgres-init.sh` does this for Compose):
```sql
CREATE ROLE qr_owner LOGIN CREATEROLE PASSWORD '…';   -- owns the schema; migrations only
CREATE ROLE qr_app   LOGIN PASSWORD '…';              -- API + worker; never owns tables
CREATE DATABASE qr OWNER qr_owner;
GRANT CONNECT ON DATABASE qr TO qr_app;
```
- The first migration creates `qr_app_role` (`NOLOGIN NOBYPASSRLS`) and the RLS policies.
- `migrate.js` then runs `GRANT qr_app_role TO <APP_DB_ROLE>`.
- Never point `DATABASE_URL` at the owner or a superuser: they bypass row-level security.

On a managed provider that doesn't allow `CREATEROLE`, create `qr_app_role` yourself before the first migration (`CREATE ROLE qr_app_role NOLOGIN NOBYPASSRLS; GRANT qr_app_role TO qr_app;`). The migration skips creating it when it already exists.

## Option C: Render + Neon (free, for a demo or a pilot)

One free Render web service runs the API, the web app and the worker in one container (`render.yaml`, start command `node apps/api/dist/scripts/start-all.js`). The database is a free Neon PostgreSQL project.

1. **Neon.** Create a project at neon.tech (PostgreSQL 16 or newer, region AWS Europe (Frankfurt)). Copy the connection string from **Connect**. The default `neondb_owner` role has `CREATEROLE`, which the start script needs. A `-pooler` host is switched to the direct host automatically.
2. **Render.** New → Blueprint, pick this repository. Fill in `MIGRATION_DATABASE_URL` (the Neon string), `ADMIN_EMAIL` and `ADMIN_PASSWORD`. The other secrets are generated.
3. **Deploy.** On every start, `start-all` creates or updates the `qr_app` login role (with `APP_DB_PASSWORD`), applies new migrations as the owner, creates the admin if missing (an existing user is only promoted), starts the worker loop in the same process (`RUN_WORKER_IN_PROCESS=true`) and then the API. The API connects as `qr_app`, so row-level security applies.
4. **URLs.** `APP_URL`, `API_PUBLIC_URL`, `SHORT_URL_BASE` and `CORS_ORIGINS` default to `RENDER_EXTERNAL_URL` (`https://<service>.onrender.com`). Set `PUBLIC_URL` or those variables to your own domain before you print dynamic codes, because `SHORT_URL_BASE` must never change afterwards.

Limits of the free plans:
- The service sleeps after 15 minutes without traffic; the next visit takes about a minute to wake it. Scheduled work (renewal reminders, expiry) only runs while it is awake.
- While it sleeps, the first scan of a dynamic code shows Render's own loading screen for up to a minute before the redirect. Once awake, a link scan is a single database lookup and an instant `302` with no page in between. To keep scans instant, either move to a paid instance (it never sleeps) or have a free uptime monitor (for example UptimeRobot) request `https://<service>.onrender.com/health` every 5–10 minutes; one always-on free service fits inside Render's 750 free hours a month.
- URL codes can also be made as **direct links** (static): the code holds the website address itself and scans never touch the platform, at the cost of scan tracking and editing.
- There is no persistent disk, so on Render the app keeps uploaded photos, logos, images, PDFs and bulk ZIP exports in PostgreSQL (`STORAGE_DRIVER=db`, chosen automatically when the `RENDER` variable is present). Neon's free tier holds 0.5 GB in total, so for many large PDFs or bulk exports set `STORAGE_DRIVER=s3` with an S3-compatible bucket (Cloudflare R2 has a free tier) instead. Files uploaded before this change were stored on the wiped disk and must be uploaded again.
- Without `SMTP_URL`, no emails are sent (verification, password reset, invitations). Sign-in does not need a verified email.
- Move to a paid Render instance (and a separate worker service) before real customers depend on it.

## Short links domain

Dynamic codes encode `SHORT_URL_BASE/<code>`. That URL is printed on physical media, so choose it before you go live and never change it. It can be the app domain (`https://app.example.com/r`) or a short domain (`https://qr.example.com/r`) pointed at the same API.

## Mobile apps

1. In `apps/mobile/app.json`, set your own `ios.bundleIdentifier` and `android.package`. In `apps/mobile/eas.json`, set the production `EXPO_PUBLIC_API_URL`.
2. Run `npx eas-cli@latest login`, then `npx eas-cli@latest init`. Init writes the EAS project id into app.json.
3. Run `npx eas-cli@latest build --platform all --profile production`.
4. Run `npx eas-cli@latest submit --platform ios` and `--platform android`.
   - iOS needs an Apple Developer Program membership and an App Store Connect app record.
   - Android needs a Google Play Console account and an app created there. The first upload to Play must be done manually or through a service account.
5. Store listing: privacy policy URL, screenshots, and the camera and photo permission strings (already set in app.json).
