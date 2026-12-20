-- Review and complaint codes: customers rate the service or report a problem; owners follow complaints to resolution.

ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'review';

CREATE TABLE feedback_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  -- Per-code running number; complaints are quoted to customers as C-0001.
  reference integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('review', 'complaint')),
  rating smallint CHECK (rating BETWEEN 1 AND 5),
  category text,
  comment text,
  name text,
  phone text,
  email text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'resolved')),
  -- Reply the customer sees on their complaint tracking page; the internal note is staff-only.
  response text,
  internal_note text,
  view_token_hash text NOT NULL,
  device_hash text NOT NULL,
  ip_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE (qr_id, reference),
  CHECK (kind = 'complaint' OR rating IS NOT NULL)
);
CREATE INDEX feedback_qr_idx ON feedback_entries(qr_id, created_at DESC);
CREATE INDEX feedback_open_idx ON feedback_entries(qr_id, status) WHERE kind = 'complaint' AND status <> 'resolved';
CREATE INDEX feedback_device_idx ON feedback_entries(qr_id, device_hash, created_at);
CREATE INDEX feedback_ip_idx ON feedback_entries(ip_hash, created_at);
CREATE INDEX feedback_org_month_idx ON feedback_entries(org_id, created_at);
CREATE TRIGGER feedback_entries_touch BEFORE UPDATE ON feedback_entries FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON feedback_entries TO qr_app_role;
ALTER TABLE feedback_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON feedback_entries
  USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass());
CREATE POLICY scope_limit ON feedback_entries AS RESTRICTIVE
  USING (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = feedback_entries.qr_id))
  WITH CHECK (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = feedback_entries.qr_id));

UPDATE plans SET limits = limits || '{"feedbackPerMonth":50}'::jsonb WHERE id = 'free';
UPDATE plans SET limits = limits || '{"feedbackPerMonth":1000}'::jsonb WHERE id = 'starter';
UPDATE plans SET limits = limits || '{"feedbackPerMonth":10000}'::jsonb WHERE id = 'business';
UPDATE plans SET limits = limits || '{"feedbackPerMonth":-1}'::jsonb WHERE id IN ('enterprise', 'pro');
