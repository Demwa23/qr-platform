# Business Page codes (type `business`)

A dynamic QR code that opens a hosted page for a shop, office, restaurant, clinic or hotel. Built to match and go
beyond the "Business Page" QR codes of other QR generators.

## What the owner can set

| Section | Fields |
|---|---|
| Design | Primary and secondary colour (8 suggested pairs or any colour), cover image, logo |
| Business information | Company name (required), title, subtitle, one main button (text + link, e.g. "Book now", "Chat on WhatsApp") |
| Opening hours | Set hours / Open 24/7 / don't show; AM/PM or 24-hour clock; "Monday – Friday" shortcut or each day separately; up to 3 periods a day (lunch breaks); periods past midnight; time zone |
| Contact | Contact person, phone, WhatsApp, email, website |
| Location | Manual address (street, postal code, city, county/state, country) or a pasted map link; both give a "Get directions" button |
| Facilities | 20 icons: the competitor's 13 plus M-Pesa accepted, cards, delivery, bus/matatu stop, air conditioning, outdoor seating, security |
| About | Up to 2,000 characters |
| Social networks | 30 channels incl. Google reviews, Tripadvisor, Booking.com, Airbnb, Uber Eats, Glovo, Bolt Food, Jumia, plus "Other link" |
| Welcome screen | An image shown full-screen for about a second while the page opens (CSS only) |
| QR code name | The usual code name in Settings |

Images: JPG, PNG or WebP up to 5 MB (`UPLOAD_MAX_IMAGE_BYTES`). SVG is refused on purpose: SVG files can carry scripts.

## What scanners see

Cover and logo (or initials), name, title, subtitle, a live **Open now · closes 7:00 PM / Closed · opens tomorrow 9:00 AM**
label worked out in the business's time zone, the main button, one-tap Call / WhatsApp / Email / Website / Directions,
opening hours with today highlighted, contact rows, address with directions, facilities, about, social icons in each
network's colour, **Save contact** (.vcf) and **Share** on WhatsApp. No JavaScript; strict CSP like every scan page.

Local WhatsApp numbers (07…) and wa.me links typed with them are converted to 254… so chats open.

## Editor

Web: numbered, collapsible sections with a live phone preview rendered by the server from the unsaved content
(`POST /api/v1/qr/page-preview`; the workspace's own images are inlined). Mobile app: the same sections and validation.

## Plans

Every plan can create Business Page codes (they count as dynamic codes). Wording, hours, images, colours and facilities
can be edited on every plan. Changing the page's links (button, website, map link, social channels) counts as
changing the destination and needs the plan's editable-destinations feature (Starter and up), like other dynamic codes.

## Code

- Schema, hours logic, facilities and channels: `packages/shared/src/business.ts`
- Page renderer and .vcf: `apps/api/src/services/businessPage.ts`; routes in `routes/public.ts` (`/r/:code`, `/r/:code/image/:slot`) and `routes/qr.ts` (preview)
- Migration `019_business_pages.sql` adds the enum value; everything else lives in `qr_codes.payload`
- Web editor `apps/web/src/components/BusinessForm.tsx`; mobile `apps/mobile/src/components/Business.tsx`
- Tests: `business.test.ts` (shared), `business-page.test.ts` (API), `e2e/business-page.spec.ts`, business test in `e2e/mobile-app.spec.ts`
