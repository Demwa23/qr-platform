-- Event tickets: orders (paid by M-Pesa into the organiser's own account, or free), one QR per ticket, gate check-in.

ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'ticket';

CREATE TABLE ticket_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  number integer NOT NULL,
  name text NOT NULL,
  phone text NOT NULL,
  email text,
  -- [{typeId, name, price, qty}] priced from the event when the order was made.
  lines jsonb NOT NULL,
  total integer NOT NULL CHECK (total >= 0),
  status text NOT NULL CHECK (status IN ('pending', 'paid', 'free', 'failed', 'expired', 'cancelled')),
  -- Complimentary tickets issued from the dashboard.
  comp boolean NOT NULL DEFAULT false,
  payment_id uuid REFERENCES shop_payments(id) ON DELETE SET NULL,
  receipt text,
  -- Seats are held until this time while the guest pays.
  hold_until timestamptz,
  view_token_hash text NOT NULL,
  ip_hash text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (qr_id, number)
);
CREATE INDEX ticket_orders_qr_idx ON ticket_orders(qr_id, created_at DESC);
CREATE INDEX ticket_orders_pending_idx ON ticket_orders(qr_id) WHERE status = 'pending';
CREATE TRIGGER ticket_orders_touch BEFORE UPDATE ON ticket_orders FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES ticket_orders(id) ON DELETE CASCADE,
  number integer NOT NULL,
  type_id text NOT NULL,
  type_name text NOT NULL,
  holder_name text NOT NULL,
  -- Secret in the ticket's QR code (12 Crockford base32 characters).
  code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'void')),
  checked_in_at timestamptz,
  checked_in_by uuid REFERENCES users(id) ON DELETE SET NULL,
  checked_in_via text CHECK (checked_in_via IN ('scanner', 'pin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (qr_id, number)
);
CREATE INDEX tickets_order_idx ON tickets(order_id);
CREATE INDEX tickets_qr_idx ON tickets(qr_id, type_id);
CREATE INDEX tickets_org_month_idx ON tickets(org_id, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON ticket_orders, tickets TO qr_app_role;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ticket_orders','tickets'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass())', t);
    EXECUTE format('CREATE POLICY scope_limit ON %I AS RESTRICTIVE USING (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = %I.qr_id)) WITH CHECK (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = %I.qr_id))', t, t, t);
  END LOOP;
END $$;

UPDATE plans SET limits = limits || '{"ticketsPerMonth":100}'::jsonb WHERE id = 'free';
UPDATE plans SET limits = limits || '{"ticketsPerMonth":2000}'::jsonb WHERE id = 'starter';
UPDATE plans SET limits = limits || '{"ticketsPerMonth":20000}'::jsonb WHERE id = 'business';
UPDATE plans SET limits = limits || '{"ticketsPerMonth":-1}'::jsonb WHERE id IN ('enterprise', 'pro');
