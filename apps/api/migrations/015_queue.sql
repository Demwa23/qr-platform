-- Queue tickets (take a number by QR) and the SMS log (Africa's Talking), metered per workspace.

ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'queue';

CREATE TABLE queue_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  -- East Africa Time date; numbers restart each day.
  day date NOT NULL,
  number integer NOT NULL,
  name text,
  phone text,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'called', 'served', 'no_show', 'cancelled')),
  counter text,
  called_at timestamptz,
  served_at timestamptz,
  recalls integer NOT NULL DEFAULT 0,
  near_sms_sent boolean NOT NULL DEFAULT false,
  view_token_hash text,
  device_hash text,
  ip_hash text,
  added_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (qr_id, day, number)
);
CREATE INDEX queue_tickets_open_idx ON queue_tickets(qr_id, day, status, number);
CREATE INDEX queue_tickets_org_month_idx ON queue_tickets(org_id, created_at);
CREATE INDEX queue_tickets_device_idx ON queue_tickets(qr_id, device_hash, day);

CREATE TABLE sms_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid REFERENCES qr_codes(id) ON DELETE CASCADE,
  ref_id uuid,
  to_phone text NOT NULL,
  message text NOT NULL,
  provider text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  provider_message_id text,
  cost text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sms_messages_org_month_idx ON sms_messages(org_id, created_at) WHERE status IN ('pending', 'sent');
CREATE INDEX sms_messages_qr_idx ON sms_messages(qr_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON queue_tickets, sms_messages TO qr_app_role;
ALTER TABLE queue_tickets ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON queue_tickets USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass());
CREATE POLICY scope_limit ON queue_tickets AS RESTRICTIVE USING (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = queue_tickets.qr_id)) WITH CHECK (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = queue_tickets.qr_id));
ALTER TABLE sms_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON sms_messages USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass());
CREATE POLICY scope_limit ON sms_messages AS RESTRICTIVE USING (qr_id IS NULL OR EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = sms_messages.qr_id)) WITH CHECK (qr_id IS NULL OR EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = sms_messages.qr_id));

UPDATE plans SET limits = limits || '{"queueTicketsPerMonth":200,"smsPerMonth":0}'::jsonb WHERE id = 'free';
UPDATE plans SET limits = limits || '{"queueTicketsPerMonth":3000,"smsPerMonth":500}'::jsonb WHERE id = 'starter';
UPDATE plans SET limits = limits || '{"queueTicketsPerMonth":30000,"smsPerMonth":5000}'::jsonb WHERE id = 'business';
UPDATE plans SET limits = limits || '{"queueTicketsPerMonth":-1,"smsPerMonth":-1}'::jsonb WHERE id IN ('enterprise', 'pro');
