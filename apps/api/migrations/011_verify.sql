-- Anti-counterfeit product verification: printed labels with unique serials (and optional scratch-off PINs).

ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'verify';

CREATE TABLE verify_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  label text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  with_pin boolean NOT NULL DEFAULT false,
  lot text,
  expires_on date,
  voided_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verify_batches_qr_idx ON verify_batches(qr_id, created_at DESC);

CREATE TABLE verify_serials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  batch_id uuid NOT NULL REFERENCES verify_batches(id) ON DELETE CASCADE,
  serial text NOT NULL,
  -- Scratch-off PIN, encrypted (the brand downloads it again to print); null for batches without PINs.
  pin_enc text,
  voided_at timestamptz,
  checks integer NOT NULL DEFAULT 0,
  devices integer NOT NULL DEFAULT 0,
  first_checked_at timestamptz,
  last_checked_at timestamptz,
  pin_used_at timestamptz,
  pin_device_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (qr_id, serial)
);
CREATE INDEX verify_serials_batch_idx ON verify_serials(batch_id, serial);
CREATE INDEX verify_serials_org_idx ON verify_serials(org_id);

CREATE TABLE verify_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  serial_id uuid REFERENCES verify_serials(id) ON DELETE CASCADE,
  -- What was looked up (kept for unknown serials, which have no row).
  serial text NOT NULL,
  result text NOT NULL CHECK (result IN ('genuine', 'warning', 'pin_wrong', 'void', 'unknown')),
  device_hash text NOT NULL,
  ip_hash text NOT NULL,
  country text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verify_checks_qr_idx ON verify_checks(qr_id, created_at DESC);
CREATE INDEX verify_checks_serial_idx ON verify_checks(serial_id, created_at DESC);
CREATE INDEX verify_checks_device_idx ON verify_checks(serial_id, device_hash);
CREATE INDEX verify_checks_ip_idx ON verify_checks(qr_id, ip_hash, result, created_at);

CREATE TABLE verify_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  serial text,
  place text,
  phone text,
  comment text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'investigating', 'closed')),
  ip_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verify_reports_qr_idx ON verify_reports(qr_id, created_at DESC);
CREATE INDEX verify_reports_ip_idx ON verify_reports(ip_hash, created_at);
CREATE TRIGGER verify_reports_touch BEFORE UPDATE ON verify_reports FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON verify_batches, verify_serials, verify_checks, verify_reports TO qr_app_role;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['verify_batches','verify_serials','verify_checks','verify_reports'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass())', t);
    EXECUTE format('CREATE POLICY scope_limit ON %I AS RESTRICTIVE USING (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = %I.qr_id)) WITH CHECK (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = %I.qr_id))', t, t, t);
  END LOOP;
END $$;

UPDATE plans SET limits = limits || '{"verifySerials":100}'::jsonb WHERE id = 'free';
UPDATE plans SET limits = limits || '{"verifySerials":5000}'::jsonb WHERE id = 'starter';
UPDATE plans SET limits = limits || '{"verifySerials":50000}'::jsonb WHERE id = 'business';
UPDATE plans SET limits = limits || '{"verifySerials":-1}'::jsonb WHERE id IN ('enterprise', 'pro');
