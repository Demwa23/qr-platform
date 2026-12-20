-- Pay QR codes: customers scan a shop's code and pay its own M-Pesa Till or Paybill by STK push.
-- Each workspace connects its own Daraja app; the keys are stored encrypted (AES-256-GCM, see services/secrets.ts).

ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'pay';

CREATE TABLE payment_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  provider text NOT NULL DEFAULT 'mpesa' CHECK (provider IN ('mpesa')),
  environment text NOT NULL DEFAULT 'production' CHECK (environment IN ('sandbox', 'production')),
  account_type text NOT NULL CHECK (account_type IN ('till', 'paybill')),
  business_short_code text NOT NULL CHECK (business_short_code ~ '^[0-9]{5,8}$'),
  till_number text CHECK (till_number IS NULL OR till_number ~ '^[0-9]{5,8}$'),
  default_reference text NOT NULL DEFAULT '',
  -- Encrypted Daraja consumer key, consumer secret and passkey ("v1:<iv>:<tag>:<ciphertext>", base64).
  consumer_key_enc text,
  consumer_secret_enc text,
  passkey_enc text,
  consumer_key_hint text,
  -- Random secret in the callback URL; Daraja callbacks are unsigned, so results are also confirmed by STK Query.
  callback_token text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true,
  last_verified_at timestamptz,
  last_error text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (account_type <> 'till' OR till_number IS NOT NULL)
);
CREATE INDEX payment_accounts_org_idx ON payment_accounts(org_id);
CREATE TRIGGER payment_accounts_touch BEFORE UPDATE ON payment_accounts FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE shop_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid REFERENCES qr_codes(id) ON DELETE SET NULL,
  account_id uuid REFERENCES payment_accounts(id) ON DELETE SET NULL,
  -- Copied from the code when the payment starts, so branch managers see their own branch's takings.
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  client_id uuid REFERENCES clients(id) ON DELETE SET NULL,
  amount integer NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  phone text NOT NULL,
  reference text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'cancelled')),
  checkout_request_id text UNIQUE,
  merchant_request_id text,
  receipt text,
  result_code text,
  result_desc text,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- SHA-256 of the token in the customer's status-page link (the raw token is never stored).
  view_token_hash text NOT NULL,
  ip_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX shop_payments_org_created_idx ON shop_payments(org_id, created_at DESC);
CREATE INDEX shop_payments_qr_idx ON shop_payments(qr_id, created_at DESC);
CREATE INDEX shop_payments_phone_idx ON shop_payments(phone, created_at DESC);
CREATE INDEX shop_payments_ip_idx ON shop_payments(ip_hash, created_at DESC);
CREATE INDEX shop_payments_pending_idx ON shop_payments(created_at) WHERE status = 'pending';
CREATE TRIGGER shop_payments_touch BEFORE UPDATE ON shop_payments FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON payment_accounts, shop_payments TO qr_app_role;

ALTER TABLE payment_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON payment_accounts
  USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass());
CREATE POLICY org_isolation ON shop_payments
  USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass());
-- Branch managers / agency client users only see payments taken by codes in their branches / clients.
CREATE POLICY scope_limit ON shop_payments AS RESTRICTIVE
  USING (app_scope_ok(branch_id, client_id)) WITH CHECK (app_scope_ok(branch_id, client_id));
-- Connecting or viewing M-Pesa accounts is for the whole workspace, never a scoped member.
CREATE POLICY scope_limit ON payment_accounts AS RESTRICTIVE
  USING (app_bypass() OR (app_scope_branches() IS NULL AND app_scope_clients() IS NULL))
  WITH CHECK (app_bypass() OR (app_scope_branches() IS NULL AND app_scope_clients() IS NULL));

-- Plan limits for Pay codes (admins can change them in the plan editor).
UPDATE plans SET limits = limits || '{"maxPaymentAccounts":1,"paymentRequestsPerMonth":50,"paymentsExport":false}'::jsonb WHERE id = 'free';
UPDATE plans SET limits = limits || '{"maxPaymentAccounts":1,"paymentRequestsPerMonth":2000,"paymentsExport":true}'::jsonb WHERE id = 'starter';
UPDATE plans SET limits = limits || '{"maxPaymentAccounts":5,"paymentRequestsPerMonth":20000,"paymentsExport":true}'::jsonb WHERE id = 'business';
UPDATE plans SET limits = limits || '{"maxPaymentAccounts":-1,"paymentRequestsPerMonth":-1,"paymentsExport":true}'::jsonb WHERE id IN ('enterprise', 'pro');
