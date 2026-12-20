-- Loyalty stamp cards, plus a per-code staff PIN (also used by event check-in and stock tracking).

ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'loyalty';

-- Staff PIN for a code: lets counter staff act on a customer's phone (add a stamp, check a ticket) without signing in.
CREATE TABLE qr_staff_pins (
  qr_id uuid PRIMARY KEY REFERENCES qr_codes(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  pin_hash text NOT NULL,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Wrong staff PIN attempts, for lockouts (internal only).
CREATE TABLE qr_pin_failures (
  id bigserial PRIMARY KEY,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  ip_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX qr_pin_failures_idx ON qr_pin_failures(qr_id, created_at);
ALTER TABLE qr_pin_failures ENABLE ROW LEVEL SECURITY;
CREATE POLICY internal_only ON qr_pin_failures USING (app_bypass()) WITH CHECK (app_bypass());
GRANT SELECT, INSERT, DELETE ON qr_pin_failures TO qr_app_role;
GRANT USAGE, SELECT ON SEQUENCE qr_pin_failures_id_seq TO qr_app_role;

CREATE TABLE loyalty_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  number integer NOT NULL,
  name text,
  phone text NOT NULL,
  stamps integer NOT NULL DEFAULT 0 CHECK (stamps >= 0),
  lifetime_stamps integer NOT NULL DEFAULT 0,
  rewards_redeemed integer NOT NULL DEFAULT 0,
  -- SHA-256 of the token in the customer's card cookie.
  card_token_hash text NOT NULL,
  last_visit_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (qr_id, phone),
  UNIQUE (qr_id, number)
);
CREATE INDEX loyalty_cards_org_idx ON loyalty_cards(org_id, created_at);

CREATE TABLE loyalty_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  card_id uuid NOT NULL REFERENCES loyalty_cards(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('stamp', 'redeem', 'adjust', 'pin_fail')),
  count integer NOT NULL DEFAULT 0,
  via text NOT NULL CHECK (via IN ('pin', 'dashboard')),
  by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX loyalty_events_card_idx ON loyalty_events(card_id, created_at DESC);
CREATE INDEX loyalty_events_qr_idx ON loyalty_events(qr_id, kind, created_at);
CREATE INDEX loyalty_events_ip_idx ON loyalty_events(ip_hash, kind, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON qr_staff_pins, loyalty_cards, loyalty_events TO qr_app_role;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['qr_staff_pins','loyalty_cards','loyalty_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass())', t);
    EXECUTE format('CREATE POLICY scope_limit ON %I AS RESTRICTIVE USING (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = %I.qr_id)) WITH CHECK (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = %I.qr_id))', t, t, t);
  END LOOP;
END $$;

UPDATE plans SET limits = limits || '{"loyaltyMembers":50}'::jsonb WHERE id = 'free';
UPDATE plans SET limits = limits || '{"loyaltyMembers":1000}'::jsonb WHERE id = 'starter';
UPDATE plans SET limits = limits || '{"loyaltyMembers":10000}'::jsonb WHERE id = 'business';
UPDATE plans SET limits = limits || '{"loyaltyMembers":-1}'::jsonb WHERE id IN ('enterprise', 'pro');
