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

## Anti-counterfeit product verification (type `verify`)

Payload: `{ title, brand, description, warnAfterDevices (1–20), allowReports, supportPhone, buyUrl }` (`packages/shared/src/verify.ts`).

The brand creates **label batches** (up to 5,000 labels each, optional lot number and best-before date). Every label
gets a random 10-character serial (Crockford base32, shown as `XXXXX-XXXXX`, about 10^15 possibilities so serials
can't be guessed) and its own QR code linking to `/r/:code/v/:serial`. Labels are printed from A4 PDF sheets
(600 per PDF part) or sent to a printer as CSV. The code's own QR opens a page where buyers can type a serial.

- **Without PIN:** the first checks show "Genuine product". When a label has been checked on more than
  `warnAfterDevices` different phones the buyer sees "Be careful" and owners/admins get one alert per code per day.
- **With scratch-off PIN:** each label also has a 6-digit PIN (stored encrypted with `PAYMENT_CREDENTIALS_KEY`) that the
  brand prints under a scratch panel. The first phone to enter the right PIN claims it; the same PIN on another phone
  shows "PIN was already used". 5 wrong PINs per label in an hour lock it for the hour. Only owners and admins can export
  PINs (CSV or PDF), and every export is in the audit log.
- Unknown serials show "Not recognised" (HTTP 404); cancelled labels or batches show "Cancelled code" (410).
- Buyers can report a suspected fake (serial, where bought, comment, phone). Reports alert owners/admins (at most hourly).

| Method | Path | Notes |
|---|---|---|
| GET / POST | /r/:code, /r/:code/check | Type-a-serial page. |
| GET / POST | /r/:code/v/:serial | Result page; POST takes the scratch PIN. |
| GET / POST | /r/:code/report | Report a fake. |
| GET | /api/v1/qr/:id/verify/summary | Labels, checked, month checks, genuine/suspicious/unknown (30 days), open reports. |
| GET / POST | /api/v1/qr/:id/verify/batches | `{label, quantity, withPin, lot, expiresOn}`. |
| PATCH | /api/v1/qr/:id/verify/batches/:batchId | `{voided}` cancels or restores the whole batch. |
| GET | /api/v1/qr/:id/verify/batches/:batchId/labels.pdf | `part`, `pins=1` (owner/admin). |
| GET | /api/v1/qr/:id/verify/batches/:batchId/serials.csv | `pins=1` (owner/admin). All plans. |
| GET / PATCH | /api/v1/qr/:id/verify/serials/:serial | History; `{voided}`. |
| GET | /api/v1/qr/:id/verify/checks(.csv) | `result` (or `flagged`); CSV needs `solutionsExport`. |
| GET / PATCH | /api/v1/qr/:id/verify/reports(/:reportId) | `{status: new | investigating | closed}`. |

| Plan | Verification labels per workspace |
|---|---|
| Free | 100 |
| Starter | 5,000 |
| Business | 50,000 |
| Enterprise | Unlimited |

## Staff attendance (type `attendance`)

Payload: `{ title, workdayStart ("HH:MM" EAT), graceMinutes, requireKiosk, pinEveryTime, acceptingClockIns }` (`packages/shared/src/attendance.ts`).

Managers add staff (name, staff number, optional role) and give each person a 4–6 digit PIN (shown once; stored as a
scrypt hash; "New PIN" issues another). A staff member scans the workplace code once, types their staff number and PIN,
and that phone is linked to them (one phone per person; a manager can "Reset phone"). After that, scanning the code shows
their status and one button: Clock in / Clock out. A second tap within a minute is ignored. The first clock-in after
`workdayStart + graceMinutes` (East Africa Time) is marked late. 5 wrong PINs lock that person for 15 minutes.

- **Entrance screen (`requireKiosk`)**: the dashboard's "Open entrance screen" page (`/codes/:id/kiosk`) shows a code
  that changes every 30 seconds (`?k=<window>.<HMAC>`); a link is accepted for about 2 minutes, so a photo of a printed
  code can't be used from home.
- **PIN every time (`pinEveryTime`)**: stops someone clocking in on a colleague's phone.
- **Corrections**: managers add a missed clock-in/out with a reason; shown as "manager" with their name and audited.

| Method | Path | Notes |
|---|---|---|
| GET | /r/:code | Link form, or the linked person's status and clock button. |
| POST | /r/:code/link, /r/:code/clock | Signed no-JS forms. |
| GET / POST | /api/v1/qr/:id/attendance/staff | POST returns `{staff, pin}` (PIN shown once). |
| PATCH | /api/v1/qr/:id/attendance/staff/:staffId | `{name, staffNo, phone, role, active, newPin, unlinkPhone}`. |
| GET | /api/v1/qr/:id/attendance/today | Who is in, late, not in; worked minutes. |
| GET | /api/v1/qr/:id/attendance/timesheet(.csv) | `from`, `to` (YYYY-MM-DD, max 3 months; default this month). CSV `detail=1` lists every event. CSV needs `solutionsExport`. |
| GET / POST | /api/v1/qr/:id/attendance/events | History; POST `{staffId, kind, at, note}` correction. |
| GET | /api/v1/qr/:id/attendance/kiosk | `{url, refreshSeconds}` for the entrance screen. |

| Plan | Active staff on attendance per workspace |
|---|---|
| Free | 5 |
| Starter | 25 |
| Business | 200 |
| Enterprise | Unlimited |

## Event tickets (type `ticket`)

Payload: `{ title, venue, startsAt, endsAt, description, ticketTypes: [{ id, name, description, price, quantity, maxPerOrder, onSale }], accountId, acceptingOrders, askEmail, terms }` (`packages/shared/src/tickets.ts`). Times are East Africa Time (`YYYY-MM-DDTHH:MM`). Any paid type needs `accountId` (one of the workspace's M-Pesa accounts, as for Pay codes).

Buyers scan the event code, choose quantities per type and enter their name and phone. Prices come from the event on the
server. **Free** orders get tickets at once. **Paid** orders hold the seats for 10 minutes and send an M-Pesa prompt
(`shop_payments.purpose = 'tickets'`) to the organiser's own Till/Paybill; when M-Pesa confirms, the tickets are issued in
the same transaction (`services/paymentHooks.ts`). A cancelled or failed payment frees the seats and the buyer can retry
from the order page; a late success still gets its tickets. Sales stop when the event ends.

Every ticket has its own secret code (12 Crockford base32 characters) and QR (`/r/:code/k/:ticket`). The order page
(`/r/:code/t/:orderId?k=<secret>`) shows all tickets. At the gate a ticket is admitted **once**:
- the mobile app's Tickets tab → "Scan tickets at the gate" (camera), or the dashboard's gate page `/codes/:id/gate`
  (camera via BarcodeDetector in Chrome, or type the code) → `POST /qr/:id/tickets/checkin`;
- or any phone camera opens the ticket page and staff admit it with the code's **staff PIN** (same PIN mechanism as loyalty).
Results: admitted (green), already checked in at HH:MM (amber), cancelled / not for this event / unknown (red).
Organisers can cancel tickets, issue complimentary tickets (they count towards capacity and the plan) and export attendees.

| Method | Path | Notes |
|---|---|---|
| GET / POST | /r/:code, /r/:code/tickets | Event page and order. |
| GET / POST | /r/:code/t/:orderId, …/pay | Order + tickets page (`k` secret), retry payment. |
| GET / POST | /r/:code/k/:ticket, …/checkin | Single ticket; gate PIN admit. |
| GET | /api/v1/qr/:id/tickets/summary | Per type sold/held/checked in, revenue, month usage. |
| GET | /api/v1/qr/:id/tickets/orders, /api/v1/qr/:id/tickets | `status`, `search`; attendees `search`, `typeId`, `checkedIn`. |
| POST | /api/v1/qr/:id/tickets/checkin | `{code}`: a scanned ticket link or typed code. Editors and up. |
| PATCH | /api/v1/qr/:id/tickets/:ticketId | `{voided}`. Audited. |
| POST | /api/v1/qr/:id/tickets/comp | `{typeId, qty, name, phone}` → `{order, link}`. Audited. |
| GET | /api/v1/qr/:id/tickets/attendees.csv | Needs `solutionsExport`. |

| Plan | Event tickets issued per month (workspace) |
|---|---|
| Free | 100 |
| Starter | 2,000 |
| Business | 20,000 |
| Enterprise | Unlimited |

## Asset and stock tracking (type `inventory`)

Payload: `{ title, description, locations: string[], publicDetails, contactLine, lowStockAlerts }` (`packages/shared/src/inventory.ts`).

Items are **stock** (counted: quantity, unit, SKU, reorder level) or **assets** (one thing: status in use / in store /
being repaired / lost / retired, assigned person, serial number). Each item gets a random 8-character label code and its
own QR (`/r/:code/i/:tag`), printed from an A4 labels PDF (all items or selected ones).

Anyone who scans a label sees who owns the item and the `contactLine` (handy for lost equipment); with `publicDetails`
they also see its status/quantity and location. Staff enter the code's **staff PIN** once on a label page and stay
signed in on that phone for 8 hours (a signed cookie tied to the PIN version: changing or removing the PIN signs
everyone out). They can receive, issue (never below zero) and count stock, change an asset's status, assignment or
location, and add notes. Quantities only change through these movements, so the history is complete; every movement
records who (user or "staff PIN") and when. When stock falls to its reorder level, owners and admins get an alert
(once a day per item).

| Method | Path | Notes |
|---|---|---|
| GET / POST | /r/:code, /r/:code/find | Register page; type a label code. |
| GET | /r/:code/i/:tag | Item label page (public view or staff view). |
| POST | /r/:code/i/:tag/unlock, …/act, /r/:code/lock | Staff PIN sign-in, an update, sign out. |
| GET | /api/v1/qr/:id/inventory/summary | Items, low stock, units, updates today, assets by status. |
| GET / POST | /api/v1/qr/:id/inventory/items | `search`, `kind`, `status`, `low`, `active`; POST creates. |
| PATCH | /api/v1/qr/:id/inventory/items/:itemId | Name, SKU, unit, reorder level, serial, notes, `active`. |
| POST | /api/v1/qr/:id/inventory/items/:itemId/movements | `{kind: in/out/count/move/status/assign/note, …}`. |
| GET | /api/v1/qr/:id/inventory/movements | `itemId`, `kind`. |
| GET | /api/v1/qr/:id/inventory/labels.pdf | `ids` (comma separated, up to 600). |
| GET | /api/v1/qr/:id/inventory/items.csv, movements.csv | Need `solutionsExport`. |

| Plan | Tracked stock items and assets per workspace |
|---|---|
| Free | 50 |
| Starter | 1,000 |
| Business | 10,000 |
| Enterprise | Unlimited |

## Queue tickets with SMS (type `queue`)

Payload: `{ title, description, prefix, counters: string[], askName, smsEnabled, notifyAhead, maxWaiting, acceptingTickets }`
(`packages/shared/src/queue.ts`).

Customers scan the code at the door and press **Get my number** (name if `askName`; phone number only when SMS is on
for the queue, the platform and the plan). Numbers look like `A-001` and restart every day (East Africa Time). The
customer's page refreshes itself every 15 seconds and shows people ahead, an estimated wait (from today's call rate),
who is being served and, once called, **"It's your turn! Please go to Counter 2"**. A phone keeps one live number per
day (device cookie); the network is capped at 8 numbers per 10 minutes; `maxWaiting` stops new numbers when the line is
long. Customers can leave the queue from their page.

Staff use the code page (web or app): pick their counter, press **Call next** (the previous person at that counter is
marked served), call again, mark done or "didn't come", call someone out of order, remove or put back a number, and give
walk-ins a number. A full-screen **Now serving** board for a TV is at `/codes/:id/display`.

**SMS** (Africa's Talking, set up in `docs/ENVIRONMENT.md`): with `smsEnabled`, customers who leave a phone number get
three texts at most: their number with a tracking link (`/r/:code/q/:ticketId?k=…`, works in any browser), "almost your
turn" when `notifyAhead` people are left ahead (sent once), and "it's your turn, go to counter X" (again on a recall).
Texts are sent after the database change commits, are logged per workspace (Text messages card), and count towards
`smsPerMonth`. A text that can't go out (SMS not configured, not in the plan, monthly limit, bad number) is logged as
skipped and the queue carries on without it.

| Method | Path | Notes |
|---|---|---|
| GET | /r/:code | Take-a-number page, or this phone's live ticket. |
| POST | /r/:code/take, /r/:code/leave-queue | Join (name, optional phone); leave while waiting. |
| GET | /r/:code/q/:ticketId?k= | Tracking link from the SMS. |
| GET | /api/v1/qr/:id/queue/today | Waiting and called lists, counts, average wait, SMS status. |
| POST | /api/v1/qr/:id/queue/next | `{counter}`: call the next number. |
| PATCH | /api/v1/qr/:id/queue/tickets/:ticketId | `{action: call/recall/served/no_show/cancel/requeue, counter}`. |
| POST | /api/v1/qr/:id/queue/tickets | Walk-in `{name?, phone?}`. |
| GET | /api/v1/qr/:id/queue/history, history.csv | `from`, `to` (CSV needs `solutionsExport`). |
| GET | /api/v1/qr/:id/queue/sms | Last 50 texts for this queue. |

| Plan | Queue tickets per month | SMS per month |
|---|---|---|
| Free | 200 | — |
| Starter | 3,000 | 500 |
| Business | 30,000 | 5,000 |
| Enterprise | Unlimited | Unlimited |
