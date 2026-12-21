# Barcodes

QR Nexus makes the striped (1D) barcodes that go on papers, packing sheets, delivery notes, shelves, bins, cartons and
retail products, next to its QR codes. Web: **Barcodes** in the sidebar (`/barcodes`). Mobile: **Account → Barcodes**,
and the **Scan** tab reads barcodes.

## Types

| Type | Use | Value |
|---|---|---|
| Code 128 | Internal papers, packing sheets, delivery notes, stock and shelf labels | Letters, digits and symbols, up to 60 characters |
| EAN-13 | Retail products sold in supermarkets | 12 digits (we add the check digit) or 13 (we verify it) |
| UPC-A | Retail products for the US and Canada | 11 digits or 12 |
| Code 39 | Older scanners, asset tags, ID cards | A–Z, 0–9, space, `- . $ / + %`, up to 40 characters |
| ITF-14 | Outer cartons and cases of retail products | 13 digits or 14 |

EAN-13, UPC-A and ITF-14 use the GS1 mod-10 check digit. A wrong check digit is refused with the digit it should be,
so typing mistakes never reach a printed label.

### GS1 Kenya (retail numbers)

Barcodes on goods sold in supermarkets must use numbers the business owns. In Kenya the business joins **GS1 Kenya**,
gets a company prefix (starting with `616`), and numbers its products under it. QR Nexus does not sell numbers: it
prints the ones the business enters, or numbers a batch from its GS1 prefix (Bulk → Number a batch). The app says this
on the Barcodes page and the create form. Internal barcodes (Code 128, Code 39) are free and can hold any value.

## Creating barcodes

- **One at a time** (all plans): type, value, name and an extra line (e.g. price) printed on the label, and an
  optional link to a stock item. Live preview; PNG and SVG download without saving.
- **Excel or CSV import** (Starter and above): one row per barcode. Columns read: `Barcode` (or Code, Value, EAN,
  GTIN), `Name`, `Price` (extra line), `Type` and `SKU` (links the row to the stock item with that SKU or label code).
  Without a Type column, 13 digits = EAN-13, 14 = ITF-14, 12 = UPC-A (or EAN-13 without its check digit for `616`
  numbers), anything else = Code 128. "Check file" previews every row first; bad rows and values already saved are
  skipped and listed.
- **Number a batch** (Starter and above): prefix + running number, e.g. `PKG-000001` … `PKG-000500`, or a GS1
  prefix with check digits added.
- **From stock**: give every tracked stock item without a barcode a Code 128 barcode (its SKU, or its label code).

## Printing and downloads

- **PDF labels** at 100% scale, bars drawn as vectors:
  - A4 sheets: 21 (63.5 × 38.1 mm, Avery L7160), 24 (70 × 37 mm), 40 (52.5 × 29.7 mm), 65 (38.1 × 21.2 mm, L7651),
    8 (99.1 × 67.7 mm, L7165, cartons) and a 30-up plain-paper list.
  - Thermal rolls, one label per page: 50 × 25, 40 × 30, 58 × 40, 100 × 50 and 100 × 150 mm (4 × 6 in shipping).
  - **Your own sizes** for any printer: choose "Custom size…" and enter the label width and height, labels across,
    gap between labels and liner edge (rolls), or rows, margins, gaps and paper size (sheets, A4, Letter, A5, A3 or
    any size). Inner margin can be set or left automatic. A drawing to scale shows the result, and the app says when
    the labels don't fit the page. Name a size to save it for the whole workspace (up to 50); it then appears under
    "Your sizes" on the web and in the mobile app. The mobile app can also print a custom roll size directly.
  - Roll tip: measure one label, not the backing paper, and set the printer's paper size to the page size shown
    (for a 3-across roll that is the whole row, e.g. 103 × 25 mm).
  - Options: copies of each, skip used labels on a part-used sheet, name, extra line, digits, cut lines.
  - The print dialog warns when bars would be thinner than scanners need (EAN/UPC 0.264 mm, ITF-14 0.495 mm,
    others 0.19 mm).
- **PNG** (Word, Excel, Google Docs) and **SVG** (designers, printers), one at a time or as a ZIP of up to 2,000.
- **CSV** export of the list (plans with business-tools export).

## Stock link and scanning

A barcode can point at a stock item or asset from an asset and stock tracking code (docs/SOLUTIONS.md). Scanning it in
the mobile app (or the web Scanner) shows the item and its count, and staff with edit rights can **Receive**,
**Issue** or **Set count** right there. Movements are logged with `via = barcode` and the person's name, and low-stock
alerts fire as for any other movement.

A scan is looked up as: a saved barcode → its item; else a stock item whose SKU equals the code; else an item label
code (QR label link `/i/<tag>`). UPC-A is matched whether the phone reports it as 12 or 13 digits.

## Plan limits

| | Free | Starter | Business | Enterprise |
|---|---|---|---|---|
| Saved barcodes (`barcodes`) | 100 | 5,000 | 50,000 | Unlimited |
| Rows per import or batch (`barcodeBulkRows`) | 0 (one at a time) | 1,000 | 10,000 | 20,000 |

Both are editable in Admin → Plans. PDF labels, PNG and SVG are on every plan.

## API

All under `/api/v1`, with the usual bearer token and `X-Org-Id`:

| Method and path | What |
|---|---|
| `GET /barcodes` | List (`search`, `symbology`, `batch`, `linked`, `itemId`, `page`, `pageSize`) |
| `GET /barcodes/summary` | Totals and plan limits |
| `POST /barcodes` | Create `{ symbology, value, name?, extra?, itemId?, batch? }` |
| `PATCH /barcodes/:id`, `DELETE /barcodes/:id`, `POST /barcodes/delete` | Edit (incl. link/unlink), delete |
| `POST /barcodes/check` | Validate a value and get it with its check digit |
| `POST /barcodes/import` | Multipart `file` + `options` JSON, or JSON `{ rows, options }`; `options.dryRun` previews |
| `POST /barcodes/sequence` | Numbered batch |
| `POST /barcodes/from-inventory` | Barcodes for stock items without one |
| `GET /barcodes/items` | Stock items that can be linked |
| `GET /barcodes/lookup?code=` | What a scanned code is |
| `POST /barcodes/stock` | `{ itemId, movement }` stock update after a scan |
| `GET /barcodes/:id/image.png\|svg`, `GET /barcodes/render.png\|svg?symbology=&value=` | Images |
| `POST /barcodes/labels.pdf` | `{ ids \| filter, layout, custom?, copies, skip, showName, showExtra, showText, outline }`; `layout` is a preset id, a saved size id, or `"custom"` with `custom` |
| `GET /barcodes/layouts` | Preset sizes and the workspace's saved sizes |
| `POST /barcodes/layouts/check` | Validate a custom size `{ kind: roll\|sheet, labelW, labelH, cols, rows, pageW?, pageH?, marginTop, marginLeft, gapX, gapY, padding? }` (mm) |
| `POST /barcodes/layouts`, `PUT /barcodes/layouts/:id`, `DELETE /barcodes/layouts/:id` | Save (with `name`), edit, delete a workspace size |
| `POST /barcodes/download.zip`, `GET /barcodes/export.csv` | ZIP of images, CSV |

## Implementation

- Encoders, check digits, layout and SVG: `packages/shared/src/barcode.ts` (used by API, web and mobile).
- API: `apps/api/src/services/barcodes.ts`, `apps/api/src/routes/barcodes.ts`, migration `016_barcodes.sql`
  (RLS by workspace and branch/client scope).
- ITF-14 prints top and bottom bearer bars (GS1 asks for the full frame only on plate-printed corrugated board).
- Tests render every type to PNG and PDF (rasterised with `pdftoppm` at 200–600 dpi) and decode them with zxing.
