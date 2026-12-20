-- Barcodes (Code 128, EAN-13, UPC-A, Code 39, ITF-14) for papers, packing sheets, shelves, cartons and products.
-- A barcode can point at a tracked stock item or asset so scanning it in the app updates the item.

CREATE TABLE barcodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  symbology text NOT NULL CHECK (symbology IN ('code128', 'ean13', 'upca', 'code39', 'itf14')),
  -- The printed value (with its check digit for EAN-13, UPC-A and ITF-14).
  value text NOT NULL CHECK (length(value) BETWEEN 1 AND 60),
  -- Printed on labels: e.g. product name and price.
  name text,
  extra text,
  -- Import or sequence this barcode came from, to find and print them together.
  batch text,
  item_id uuid REFERENCES inventory_items(id) ON DELETE SET NULL,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  client_id uuid REFERENCES clients(id) ON DELETE SET NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, symbology, value)
);
CREATE INDEX barcodes_org_idx ON barcodes(org_id, created_at DESC);
CREATE INDEX barcodes_value_idx ON barcodes(org_id, value);
CREATE INDEX barcodes_item_idx ON barcodes(item_id) WHERE item_id IS NOT NULL;
CREATE INDEX barcodes_batch_idx ON barcodes(org_id, batch) WHERE batch IS NOT NULL;
CREATE TRIGGER barcodes_touch BEFORE UPDATE ON barcodes FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON barcodes TO qr_app_role;
ALTER TABLE barcodes ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON barcodes USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass());
CREATE POLICY scope_limit ON barcodes AS RESTRICTIVE USING (app_scope_ok(branch_id, client_id)) WITH CHECK (app_scope_ok(branch_id, client_id));

-- Stock movements made by scanning a barcode in the app.
ALTER TABLE inventory_movements DROP CONSTRAINT IF EXISTS inventory_movements_via_check;
ALTER TABLE inventory_movements ADD CONSTRAINT inventory_movements_via_check CHECK (via IN ('dashboard', 'pin', 'barcode'));

-- Plan limits: saved barcodes per workspace, and rows per bulk import / numbered sequence (0 = single barcodes only).
UPDATE plans SET limits = limits || '{"barcodes":100,"barcodeBulkRows":0}'::jsonb WHERE id = 'free';
UPDATE plans SET limits = limits || '{"barcodes":5000,"barcodeBulkRows":1000}'::jsonb WHERE id = 'starter';
UPDATE plans SET limits = limits || '{"barcodes":50000,"barcodeBulkRows":10000}'::jsonb WHERE id = 'business';
UPDATE plans SET limits = limits || '{"barcodes":-1,"barcodeBulkRows":20000}'::jsonb WHERE id IN ('enterprise', 'pro');
