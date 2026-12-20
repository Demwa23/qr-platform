# Business tools

Eight QR solutions for everyday business problems, built on the same pieces as polls and Pay codes. Each one is a
**dynamic QR type** whose payload holds the tool's settings (menu, ticket types, queue settings…). Every plan can
edit that content after printing, within the tool's own limits; it never counts as "changing the destination".

Shared rules for every tool:
- **Hosted pages work without JavaScript** on any phone browser: plain HTML forms, meta-refresh for live pages,
  and the workspace's scan page design and branding.
- **Public forms are protected** by a signed form token (must be a few seconds old and not stale), a hidden honeypot
  field, per-IP rate limits, and per-network flood caps. Only HMACs of IPs and device cookies are stored.
- **Secret links** (order status, tickets, loyalty cards, queue tickets) carry a random token; only its SHA-256 is stored.
- **Row-level security**: every new table has `org_isolation` plus a restrictive `scope_limit` policy, so branch
  managers and client users only see data of codes they can see.
- **Plan limits** are enforced by the API (402) and editable by platform admins. `solutionsExport` turns on CSV
  export for all of the tools (Starter and above).
- **M-Pesa** for menus and tickets goes through the workspace's own Daraja app (the same accounts as Pay codes), so
  money lands in the business's own Till or Paybill. Payments appear in **Payments** alongside Pay-code payments, and
  count towards `paymentRequestsPerMonth`.

## Restaurant menus and table ordering (type `menu`)

Payload: `{ title, description, sections: [{ id, name, items: [{ id, name, description, price, available }] }], ordering: off | table | pickup, tables: string[], payment: none | optional | required, accountId, acceptingOrders, footnote, thankYouMessage }`.
Schema and the server-side pricing: `packages/shared/src/menu.ts`.

Guests scan, set quantities, choose their table (pre-filled by table cards, `/r/:code?t=5`) and send the order.
With M-Pesa on, the STK push for the order total goes to the restaurant's Till or Paybill (reference `Order <n>`);
the guest's order page follows the kitchen and the payment and refreshes itself. Prices always come from the menu
on the server; the form only sends quantities.

| Method | Path | Notes |
|---|---|---|
| GET | /r/:code | The menu (with quantity boxes when ordering is on). |
| POST | /r/:code/order | Place an order. 15/min per IP, 12 orders per network in 10 minutes, monthly quota. |
| GET | /r/:code/order/:orderId?k= | Guest order status. Refreshes every 10 s (4 s while waiting for the M-Pesa PIN). |
| POST | /r/:code/order/:orderId/pay | Pay, or retry paying, from the status page. |
| GET | /api/v1/qr/:id/orders | `?open=true` for the kitchen board (oldest first), `status`, `from`, `to`, paging. |
| GET | /api/v1/qr/:id/orders/summary | Today's orders, sales, paid amount, open orders, month usage. |
| PATCH | /api/v1/qr/:id/orders/:orderId | `{status}` (new → accepted/preparing → ready → served, or cancelled) or `{paidCash: true}`. Editors and up. Audited. |
| GET | /api/v1/qr/:id/orders.csv | Needs `solutionsExport`. |
| GET | /api/v1/qr/:id/menu/table-cards.pdf | One printable card per table, each pre-filling its table. |

Web: Orders tab (today's numbers, kitchen board, history), full-screen kitchen screen at `/codes/:id/kitchen` with a
beep for new orders. Mobile: menu builder and a live orders list with the same actions.

| Plan | Dishes per menu | Orders per month |
|---|---|---|
| Free | 30 | 100 |
| Starter | 150 | 2,000 |
| Business | 500 | 20,000 |
| Enterprise | Unlimited | Unlimited |

## Customer reviews and complaints (type `review`)

Payload: `{ title, question, categories: string[], allowComplaints, askContact: never | optional | low_ratings, publicReviewUrl, publicReviewMinRating, alertAtOrBelow, acceptingFeedback, thankYouMessage }` (`packages/shared/src/feedback.ts`).

Customers tap 1–5 stars (or choose "Report a problem"), pick a topic and comment. One review per phone per code every
12 hours; complaints need a phone or email, get a reference (`C-0001`) and a private tracking link where the owner's
reply appears. Complaints always alert owners and admins (in-app and email); low ratings alert at most once an hour
per code. After a high rating the page can invite the customer to post on Google (or any public review link).

| Method | Path | Notes |
|---|---|---|
| GET / POST | /r/:code, /r/:code/feedback | Form and submission. |
| GET | /r/:code/feedback/:id?k= | Complaint tracking page (status and reply, never internal notes). |
| GET | /api/v1/qr/:id/feedback | `kind`, `status`, `rating`, `search`, paging. |
| GET | /api/v1/qr/:id/feedback/summary | Average, % rated 4–5, distribution, by topic, daily series (`days`, default 30), open complaints, month usage. |
| PATCH | /api/v1/qr/:id/feedback/:entryId | `{status, response, internalNote}`. Editors and up. Audited. |
| GET | /api/v1/qr/:id/feedback.csv | Needs `solutionsExport`. |

| Plan | Reviews and complaints per month |
|---|---|
| Free | 50 |
| Starter | 1,000 |
| Business | 10,000 |
| Enterprise | Unlimited |

## Loyalty stamp cards (type `loyalty`)

Payload: `{ title, reward, stampsRequired (2–30), description, maxStampsPerDay (1–10), acceptingMembers, terms }` (`packages/shared/src/loyalty.ts`).

A customer scans the shop's code once and enters a phone number (and optional name). The card lives on their phone
behind a private cookie link; scanning the code again opens their card. At the counter staff type the code's **staff
PIN** on the customer's card to add stamps or hand over the reward when the card is full. The PIN is set by owners and
admins on the code page (`PUT /qr/:id/staff-pin`), stored as a scrypt hash, and locks for 15 minutes after 8 wrong
tries. A card can be stamped at most `maxStampsPerDay` times a day, whoever stamps it. A number that already has a card
can only be restored on a new phone with the staff PIN. Staff can also find members by phone, name or card number on
the dashboard or in the mobile app and stamp or redeem there (audited).

| Method | Path | Notes |
|---|---|---|
| GET / POST | /r/:code, /r/:code/join | Join form, or the customer's own card. |
| POST | /r/:code/stamp | Staff PIN + `action` stamp/redeem (+ `count`). |
| GET / PUT | /api/v1/qr/:id/staff-pin | `{set, updatedAt}`; PUT `{pin}` (null removes) needs owner/admin. |
| GET | /api/v1/qr/:id/loyalty/members | `search`, `ready`, paging. |
| GET | /api/v1/qr/:id/loyalty/summary | Members, new this month, stamps today/month, rewards ready/redeemed. |
| GET | /api/v1/qr/:id/loyalty/members/:cardId/events | Stamp history. |
| POST | /api/v1/qr/:id/loyalty/members/:cardId/stamp \| redeem | `{count}` for stamps. Editors and up. |
| GET | /api/v1/qr/:id/loyalty/members.csv | Needs `solutionsExport`. |

| Plan | Loyalty members per code workspace |
|---|---|
| Free | 50 |
| Starter | 1,000 |
| Business | 10,000 |
| Enterprise | Unlimited |
