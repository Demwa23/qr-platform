# QR Platform mobile app (iOS and Android)

Expo (SDK 58) + Expo Router app that uses the same backend, typed API client and QR renderer (`@qr/shared`) as the web app.

## Screens
| Screen | What it does (all live API calls) |
|---|---|
| Sign in / Create account / Reset password | `/auth/*`. Refresh token kept in the iOS Keychain / Android Keystore (expo-secure-store), access token only in memory, automatic refresh on 401. |
| Dashboard | Workspace overview: scans, unique visitors, codes, daily chart, top codes, countries/devices/OS. 7/30/90 days. |
| Codes | Search, filter (dynamic/static/paused/archived), infinite scroll, pull to refresh. Previews rendered on-device. |
| Create | Two steps: type + content (all 9 types, validated with the API's schemas) then the design studio (presets, saved templates, colours, gradient, shapes, logo on paid plans, frame, error correction). Plan limits shown and enforced by the API (402 → upgrade prompt). |
| Code detail | Overview (copy/share short link, download PNG/SVG/PDF to the share sheet, pause/activate/archive, duplicate, delete), change destination, edit design and save as template, analytics with CSV export, change history. |
| Scan | Camera scanning (expo-camera) or from a photo. Recognises this workspace's own short links and opens the code. |
| Account | Workspace switcher, plan usage, profile, password, email verification, sign out. |
| Plan & billing | Plans, card checkout (Stripe in an in-app browser), M-Pesa STK push with live status polling, cancel, payment history. Owners/admins only. |

Team management, API keys, bulk generation and the platform admin are web-only.

## Run
```bash
cd apps/mobile
npm install                       # separate from the root workspaces (React Native pins its own React)
npm run build -w @qr/shared --prefix ../..   # if packages/shared/dist is missing
EXPO_PUBLIC_API_URL=http://<your-LAN-IP>:4000 npx expo start
```
The app needs a development build (camera, secure store): `npx expo run:android` / `npx expo run:ios`, or `npx eas-cli@latest build --profile development`.
On the Android emulator the host machine is `10.0.2.2`. Add the dev origin to the API's `CORS_ORIGINS` only for the web preview; native apps don't use CORS.

## Checks
```bash
npm run typecheck   # tsc
npm test            # unit tests (vitest)
CI=1 npx expo export --platform android --platform ios   # proves both bundles build
```
End-to-end: `npx expo export --platform web --output-dir /tmp/mobile-web && node scripts/serve-web.mjs /tmp/mobile-web`, then from `apps/web`: `E2E_CHROME=1 npx playwright test --project=mobile-app`.

## Release
Set `ios.bundleIdentifier` / `android.package` in `app.json` to your own IDs and the production API URL in `eas.json`, then `npx eas-cli@latest build --profile production` and `eas submit`. Needs an Apple Developer account and a Google Play Console account (see docs/ENVIRONMENT.md).
