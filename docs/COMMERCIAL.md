# Plans, pricing and subscriptions (QR Nexus)

Everything on this page can be changed by a platform admin in the web app (**Admin**), with no code change or redeploy.

## Plan catalogue (seeded by `migrations/004_commercial.sql`)

| | Free | Starter | Business | Enterprise |
|---|---|---|---|---|
| Monthly | KSh 0 | KSh 499 | KSh 1,499 | KSh 3,999 (Contact Sales shown too) |
| Annual (10 × monthly, "2 months free") | — | KSh 4,990 | KSh 14,990 | KSh 39,990 |
| Card price (USD, cents) | 0 | 399 / 3,990 | 1,199 / 11,990 | 3,099 / 30,990 |
| Dynamic codes | 3 | 25 | 250 | 10,000 |
| Static codes | 50 | unlimited | unlimited | unlimited |
| Scans per month | 1,000 | 25,000 | 250,000 | 5,000,000 |
| Edit dynamic destinations | no | yes | yes | yes |
| Logo on codes | no | yes | yes | yes |
| Download formats | PNG | PNG, PDF | PNG, PDF, SVG | PNG, PDF, SVG |
| Analytics | basic, 30 days | basic, 180 days | advanced, 2 years | advanced, 3 years |
| Bulk rows per job / Excel import | 0 / no | 0 / no | 2,000 / yes | 20,000 / yes |
| Campaigns, reports | no | no | yes | yes |
| Folders | no | yes | yes | yes |
| Products | 1 | 10 | 250 | unlimited |
| Branches / agency clients | 0 / 0 | 0 / 0 | 1 / 0 | unlimited |
| Team members | 1 | 1 | 5 | 100 |
| Custom branding / remove QR Nexus branding | no | no | yes / yes | yes / yes |
| White-label, API (requests/month), priority support | no | no | no | yes (1,000,000) |

These prices and limits are the starting values. The owner should confirm them before launch, together with the USD card prices, which were derived from KSh at about 130 KSh = 1 USD.

The retired "Pro" plan from the first release is hidden, and its subscribers are moved to Starter with their paid period kept.

### Poll limits (added by `migrations/005_polls.sql`)

| Plan | Questions per poll | Responses per month (whole workspace) | CSV export |
|---|---|---|---|
| Free | 5 | 100 | No |
| Starter | 15 | 2,000 | Yes |
| Business | 30 | 25,000 | Yes |
| Enterprise | 50 | Unlimited | Yes |

Poll codes are dynamic codes, so they also count toward `maxDynamicQr`. When the monthly quota is used up, participants see "this poll can't take more answers" and owners and admins get one notification and email per month.
### Pay code limits (added by `migrations/006_shop_payments.sql`)

| | Free | Starter | Business | Enterprise |
|---|---|---|---|---|
| M-Pesa accounts (`maxPaymentAccounts`) | 1 | 1 | 5 | Unlimited |
| Customer payments per month (`paymentRequestsPerMonth`, every STK push counts) | 50 | 2,000 | 20,000 | Unlimited |
| Payments CSV export (`paymentsExport`) | — | ✓ | ✓ | ✓ |

Pay codes are dynamic, so they also count against `maxDynamicQr`. Every plan can change a Pay code's amount and wording after printing; moving it to a different M-Pesa account needs `editableDestinations`. At the monthly limit the payment page asks customers to pay at the counter, and owners are warned at 80% and 100%. The platform takes no cut: money goes straight to the shop's own Till or Paybill.

## Changing plans: Admin → Plans & limits

- **Edit** opens the full editor:
  - name, tagline, description and highlights
  - KSh and USD prices for monthly and annual
  - public or hidden, Contact Sales, and sort order
  - every numeric limit (−1 means unlimited) and every feature switch
  - allowed export formats
- **+ New plan** creates an inactive, hidden plan. You can use it for custom enterprise deals and grant it to one workspace from Admin → Workspaces.
- **Changes take effect immediately.** The API reads limits on every request, so there is no cache to clear.

## Where limits are enforced

All limits are enforced by the API (`apps/api/src/services/plans.ts`, `assertFeature`, `assertExportFormat` and the count checks). They are never enforced only in the browser.

| Situation | API response |
|---|---|
| Over a limit, or the feature is not on the plan | HTTP 402. The web and mobile apps show an upgrade prompt linking to Billing. |
| Workspace suspended | HTTP 423 |
| Dynamic code past the monthly scan cap | Still redirects, so printed codes never break. The dashboard warns at 80% of any limit and owners get a notification. |

## Subscription lifecycle

| Event | What happens |
|---|---|
| Upgrade | Takes effect as soon as the payment is **verified server-side**. Unused days on the current paid plan are credited against the new price (shown on the quote). |
| Downgrade | Scheduled for the end of the paid period. The customer can cancel the scheduled downgrade ("Keep plan"). |
| Cancel | Turns off renewal. The plan stays until the period ends, then the workspace moves to Free. "Resume" undoes it. |
| Renewal, card | Stripe charges automatically. `invoice.paid` extends the period and `invoice.payment_failed` starts the grace period. |
| Renewal, M-Pesa | If auto-renew is on, an STK push is sent to the saved phone on the last day. Reminder emails and in-app notifications go out at the days set in `billing.renewalReminderDays` (default 7, 3 and 1 days before). |
| Expiry | After the period plus **grace days** (Admin → Settings → Billing, default 3), the worker moves the workspace to Free. Existing codes keep working. Features above the Free plan are paused, and new codes need room under the Free limits, until the customer upgrades again. |
| Manual grant | Admin → Workspaces → a workspace → Grant plan: choose the plan, interval and days, and optionally record an offline amount (an invoice is issued). |

## Invoices, receipts and VAT

- Every verified payment creates an invoice numbered `INV-YYYY-NNNNNN`. Customers download it as a PDF from Billing, on the web or in the app.
- The PDF shows the workspace's legal name and KRA PIN, which are set in Settings → Organisation profile.
- **VAT** is set in Admin → Settings → Billing → `vatRatePercent`, default 0. Plan prices are VAT-inclusive. When the rate is above 0, the invoice shows "Includes VAT at X%: KSh …".
- **Owner decision:** whether QR Nexus is VAT-registered, and at what rate (16% is the standard Kenyan rate).

## Promotions

In Admin → Promotions, a promotion can be:
- a percent or fixed-KSh discount
- limited to certain plans and intervals
- limited by maximum redemptions and a date window

Customers enter the code at checkout. The quote is recalculated on the server, so a code typed in the browser cannot change the price on its own.

## Refunds

Admin → Transactions → Refund.

- **Card payments** are refunded through Stripe automatically.
- **M-Pesa payments** must first be reversed in the Safaricom M-Pesa business portal, because Daraja's reversal API needs separate approval. Then record the refund in admin with the M-Pesa transaction ID. Either way, the payment status, invoice and revenue reports update, and the action is written to the audit log.

## Branding placeholders (Admin → Settings → Brand)

The seeded contact details are **placeholders**:
- `support@qrnexus.co.ke`
- `sales@qrnexus.co.ke`
- `+254 700 000 000`

Replace them before launch. They appear in the site footer, Contact page, Help centre and emails. The domain `qrnexus.co.ke` was not verified as registered.

### Business tools limits
Limits for menus, reviews, loyalty, verification serials, attendance staff, tickets, stock items and queues (and `solutionsExport`) are listed per tool in [SOLUTIONS.md](SOLUTIONS.md). Each tool's code is a dynamic code and counts toward `maxDynamicQr`.

Barcodes (`barcodes`: 100 / 5,000 / 50,000 / unlimited saved; `barcodeBulkRows`: 0 / 1,000 / 10,000 / 20,000 per import) are described in [BARCODES.md](BARCODES.md).
