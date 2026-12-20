-- Staff attendance: staff link their phone once, then clock in/out by scanning the workplace code.

ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'attendance';

CREATE TABLE attendance_staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  name text NOT NULL,
  staff_no text NOT NULL,
  phone text,
  role text,
  pin_hash text NOT NULL,
  -- HMAC of the linked phone's device cookie; one phone per person.
  device_hash text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (qr_id, staff_no)
);
CREATE INDEX attendance_staff_device_idx ON attendance_staff(qr_id, device_hash);
CREATE INDEX attendance_staff_org_idx ON attendance_staff(org_id);

CREATE TABLE attendance_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  staff_id uuid NOT NULL REFERENCES attendance_staff(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('in', 'out', 'pin_fail')),
  at timestamptz NOT NULL DEFAULT now(),
  via text NOT NULL CHECK (via IN ('qr', 'kiosk', 'manager')),
  late boolean NOT NULL DEFAULT false,
  note text,
  by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attendance_events_staff_idx ON attendance_events(staff_id, at);
CREATE INDEX attendance_events_qr_idx ON attendance_events(qr_id, at);

GRANT SELECT, INSERT, UPDATE, DELETE ON attendance_staff, attendance_events TO qr_app_role;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_staff','attendance_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass())', t);
    EXECUTE format('CREATE POLICY scope_limit ON %I AS RESTRICTIVE USING (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = %I.qr_id)) WITH CHECK (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = %I.qr_id))', t, t, t);
  END LOOP;
END $$;

UPDATE plans SET limits = limits || '{"attendanceStaff":5}'::jsonb WHERE id = 'free';
UPDATE plans SET limits = limits || '{"attendanceStaff":25}'::jsonb WHERE id = 'starter';
UPDATE plans SET limits = limits || '{"attendanceStaff":200}'::jsonb WHERE id = 'business';
UPDATE plans SET limits = limits || '{"attendanceStaff":-1}'::jsonb WHERE id IN ('enterprise', 'pro');
