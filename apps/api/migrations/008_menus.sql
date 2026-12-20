-- Restaurant menu codes: guests scan at the table, order, and can pay by M-Pesa (the workspace's own Daraja app).

ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'menu';

-- Shop payments can now pay for something other than a Pay code: an order (menu) or tickets (events).
ALTER TABLE shop_payments ADD COLUMN purpose text NOT NULL DEFAULT 'pay' CHECK (purpose IN ('pay', 'order', 'tickets'));
ALTER TABLE shop_payments ADD COLUMN purpose_id uuid;
CREATE INDEX shop_payments_purpose_idx ON shop_payments(purpose, purpose_id) WHERE purpose <> 'pay';

CREATE TABLE menu_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  -- Order number shown to guests and the kitchen; restarts at 1 every day (East Africa Time) per menu.
  number integer NOT NULL,
  table_label text,
  customer_name text,
  phone text,
  notes text,
  items jsonb NOT NULL,
  total integer NOT NULL CHECK (total >= 0),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'preparing', 'ready', 'served', 'cancelled')),
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'pending', 'paid', 'failed')),
  payment_method text CHECK (payment_method IN ('mpesa', 'cash')),
  payment_id uuid REFERENCES shop_payments(id) ON DELETE SET NULL,
  -- SHA-256 of the token in the guest's order-status link, and an HMAC of their IP for flood limits.
  view_token_hash text NOT NULL,
  ip_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX menu_orders_qr_idx ON menu_orders(qr_id, created_at DESC);
CREATE INDEX menu_orders_open_idx ON menu_orders(qr_id, status) WHERE status NOT IN ('served', 'cancelled');
CREATE INDEX menu_orders_org_month_idx ON menu_orders(org_id, created_at);
CREATE INDEX menu_orders_ip_idx ON menu_orders(ip_hash, created_at);
CREATE TRIGGER menu_orders_touch BEFORE UPDATE ON menu_orders FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON menu_orders TO qr_app_role;
ALTER TABLE menu_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON menu_orders
  USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass());
-- Branch managers / client users only see orders of menus they can see (qr_codes carries the scope policy).
CREATE POLICY scope_limit ON menu_orders AS RESTRICTIVE
  USING (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = menu_orders.qr_id))
  WITH CHECK (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = menu_orders.qr_id));

-- Plan limits (admins can change them in the plan editor). solutionsExport covers CSV exports of every business tool.
UPDATE plans SET limits = limits || '{"menuItems":30,"menuOrdersPerMonth":100,"solutionsExport":false}'::jsonb WHERE id = 'free';
UPDATE plans SET limits = limits || '{"menuItems":150,"menuOrdersPerMonth":2000,"solutionsExport":true}'::jsonb WHERE id = 'starter';
UPDATE plans SET limits = limits || '{"menuItems":500,"menuOrdersPerMonth":20000,"solutionsExport":true}'::jsonb WHERE id = 'business';
UPDATE plans SET limits = limits || '{"menuItems":-1,"menuOrdersPerMonth":-1,"solutionsExport":true}'::jsonb WHERE id IN ('enterprise', 'pro');
