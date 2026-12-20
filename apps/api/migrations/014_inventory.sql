-- Asset and stock tracking: one QR label per item; staff update items from the label with the code's staff PIN.

ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'inventory';

CREATE TABLE inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  -- Public id in the item's label (8 Crockford base32 characters).
  tag text NOT NULL UNIQUE,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('stock', 'asset')),
  sku text,
  unit text NOT NULL DEFAULT 'pcs',
  quantity integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  reorder_level integer NOT NULL DEFAULT 0,
  location text,
  status text CHECK (status IN ('in_use', 'in_store', 'repair', 'lost', 'retired')),
  assigned_to text,
  serial_no text,
  notes text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_items_qr_idx ON inventory_items(qr_id, name);
CREATE INDEX inventory_items_org_idx ON inventory_items(org_id) WHERE active;
CREATE TRIGGER inventory_items_touch BEFORE UPDATE ON inventory_items FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('in', 'out', 'count', 'move', 'status', 'assign', 'note', 'create')),
  change integer,
  quantity_after integer,
  location text,
  status text,
  assigned_to text,
  note text,
  via text NOT NULL CHECK (via IN ('dashboard', 'pin')),
  by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_movements_item_idx ON inventory_movements(item_id, created_at DESC);
CREATE INDEX inventory_movements_qr_idx ON inventory_movements(qr_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON inventory_items, inventory_movements TO qr_app_role;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inventory_items','inventory_movements'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass())', t);
    EXECUTE format('CREATE POLICY scope_limit ON %I AS RESTRICTIVE USING (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = %I.qr_id)) WITH CHECK (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = %I.qr_id))', t, t, t);
  END LOOP;
END $$;

UPDATE plans SET limits = limits || '{"inventoryItems":50}'::jsonb WHERE id = 'free';
UPDATE plans SET limits = limits || '{"inventoryItems":1000}'::jsonb WHERE id = 'starter';
UPDATE plans SET limits = limits || '{"inventoryItems":10000}'::jsonb WHERE id = 'business';
UPDATE plans SET limits = limits || '{"inventoryItems":-1}'::jsonb WHERE id IN ('enterprise', 'pro');
