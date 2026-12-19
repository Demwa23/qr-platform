-- QR Nexus commercial upgrade: plan catalogue with monthly/annual pricing, invoices, refunds, promotions,
-- products, campaigns, branches, agency clients, scoped staff, notifications, support, abuse reports,
-- system settings, API key scopes and usage, richer scan data. Existing rows are preserved.

-- ---------- scoped access (branch managers, agency client users) ----------
CREATE OR REPLACE FUNCTION app_scope_branches() RETURNS uuid[] LANGUAGE sql STABLE AS
$$ SELECT CASE WHEN coalesce(current_setting('app.scope_branches', true), '') = '' THEN NULL
               ELSE string_to_array(current_setting('app.scope_branches', true), ',')::uuid[] END $$;
CREATE OR REPLACE FUNCTION app_scope_clients() RETURNS uuid[] LANGUAGE sql STABLE AS
$$ SELECT CASE WHEN coalesce(current_setting('app.scope_clients', true), '') = '' THEN NULL
               ELSE string_to_array(current_setting('app.scope_clients', true), ',')::uuid[] END $$;
-- A row is visible to a scoped member only when it belongs to one of their branches / clients.
CREATE OR REPLACE FUNCTION app_scope_ok(b uuid, c uuid) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT app_bypass()
          OR ((app_scope_branches() IS NULL OR b = ANY(app_scope_branches()))
          AND (app_scope_clients() IS NULL OR c = ANY(app_scope_clients()))) $$;

-- ---------- plans ----------
ALTER TABLE plans
  ADD COLUMN price_kes_annual integer NOT NULL DEFAULT 0 CHECK (price_kes_annual >= 0),
  ADD COLUMN price_usd_cents_annual integer NOT NULL DEFAULT 0 CHECK (price_usd_cents_annual >= 0),
  ADD COLUMN tagline text NOT NULL DEFAULT '',
  ADD COLUMN highlights text[] NOT NULL DEFAULT '{}',
  ADD COLUMN contact_sales boolean NOT NULL DEFAULT false,
  ADD COLUMN is_public boolean NOT NULL DEFAULT true;

-- ---------- organizations: profile, branding, suspension, agency ----------
ALTER TABLE organizations
  ADD COLUMN legal_name text,
  ADD COLUMN email citext,
  ADD COLUMN phone text,
  ADD COLUMN website text,
  ADD COLUMN address text,
  ADD COLUMN country text NOT NULL DEFAULT 'KE',
  ADD COLUMN tax_pin text,
  ADD COLUMN industry text,
  ADD COLUMN branding jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN onboarding jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN suspended_at timestamptz,
  ADD COLUMN suspended_reason text;

-- ---------- branches and agency clients ----------
CREATE TABLE branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  code text,
  address text,
  city text,
  country text,
  phone text,
  email citext,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);
CREATE TRIGGER branches_touch BEFORE UPDATE ON branches FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  contact_name text,
  contact_email citext,
  notes text,
  branding jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);
CREATE TRIGGER clients_touch BEFORE UPDATE ON clients FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

ALTER TABLE memberships
  ADD COLUMN scope_branch_ids uuid[],
  ADD COLUMN scope_client_ids uuid[],
  ADD COLUMN title text;
ALTER TABLE invitations
  ADD COLUMN scope_branch_ids uuid[],
  ADD COLUMN scope_client_ids uuid[];

-- ---------- campaigns ----------
CREATE TABLE campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  client_id uuid REFERENCES clients(id) ON DELETE SET NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  starts_at timestamptz,
  ends_at timestamptz,
  stop_scans_after_end boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'paused', 'completed', 'archived')),
  budget_kes integer,
  goal_scans integer,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at >= starts_at)
);
CREATE INDEX campaigns_org_idx ON campaigns(org_id, created_at DESC);
CREATE TRIGGER campaigns_touch BEFORE UPDATE ON campaigns FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ---------- products ----------
CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  client_id uuid REFERENCES clients(id) ON DELETE SET NULL,
  campaign_id uuid REFERENCES campaigns(id) ON DELETE SET NULL,
  qr_id uuid,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  product_code text,
  sku text,
  barcode text,
  brand text,
  category text,
  manufacturer text,
  specs jsonb NOT NULL DEFAULT '[]'::jsonb,
  price numeric(14,2),
  currency text NOT NULL DEFAULT 'KES',
  website_url text,
  purchase_url text,
  warranty text,
  contact jsonb NOT NULL DEFAULT '{}'::jsonb,
  theme jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  view_count bigint NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX products_org_idx ON products(org_id, created_at DESC);
CREATE UNIQUE INDEX products_org_sku_idx ON products(org_id, lower(sku)) WHERE sku IS NOT NULL AND status <> 'archived';
CREATE TRIGGER products_touch BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Files gain visibility metadata; product media and QR documents are served publicly only through their owner.
ALTER TABLE files
  ADD COLUMN sha256 text,
  ADD COLUMN width integer,
  ADD COLUMN height integer;

CREATE TABLE product_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  file_id uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('image', 'document')),
  label text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX product_media_product_idx ON product_media(product_id, kind, sort_order);

-- ---------- QR codes: new content types and organisation ----------
ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'product';
ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'social';
ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'document';

ALTER TABLE qr_codes
  ADD COLUMN campaign_id uuid REFERENCES campaigns(id) ON DELETE SET NULL,
  ADD COLUMN branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  ADD COLUMN client_id uuid REFERENCES clients(id) ON DELETE SET NULL,
  ADD COLUMN product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  ADD COLUMN category text,
  ADD COLUMN suspended_at timestamptz,
  ADD COLUMN unique_scan_count bigint NOT NULL DEFAULT 0;
CREATE INDEX qr_codes_campaign_idx ON qr_codes(campaign_id);
CREATE INDEX qr_codes_branch_idx ON qr_codes(branch_id);
CREATE INDEX qr_codes_client_idx ON qr_codes(client_id);
ALTER TABLE products ADD CONSTRAINT products_qr_fk FOREIGN KEY (qr_id) REFERENCES qr_codes(id) ON DELETE SET NULL;

ALTER TABLE scan_events
  ADD COLUMN campaign_id uuid,
  ADD COLUMN branch_id uuid,
  ADD COLUMN client_id uuid,
  ADD COLUMN product_id uuid,
  ADD COLUMN referrer_host text,
  ADD COLUMN source text;
CREATE INDEX scan_events_campaign_idx ON scan_events(campaign_id, scanned_at) WHERE campaign_id IS NOT NULL;
CREATE INDEX scan_events_branch_idx ON scan_events(branch_id, scanned_at) WHERE branch_id IS NOT NULL;
CREATE INDEX scan_events_product_idx ON scan_events(product_id, scanned_at) WHERE product_id IS NOT NULL;

-- Bot / link-preview hits are counted separately and never touch analytics or quotas.
CREATE TABLE scan_bot_hits (
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day date NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, day)
);

-- ---------- subscriptions, payments, invoices, refunds, promotions ----------
ALTER TABLE subscriptions
  ADD COLUMN billing_interval text NOT NULL DEFAULT 'month' CHECK (billing_interval IN ('month', 'year')),
  ADD COLUMN pending_plan_id text REFERENCES plans(id),
  ADD COLUMN pending_interval text CHECK (pending_interval IN ('month', 'year')),
  ADD COLUMN auto_renew boolean NOT NULL DEFAULT false,
  ADD COLUMN renewal_phone text,
  ADD COLUMN last_reminder_at timestamptz,
  ADD COLUMN started_at timestamptz;
ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_status_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_status_check CHECK (status IN ('active', 'past_due', 'canceled', 'trialing', 'expired'));

CREATE TABLE promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code citext NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  percent_off integer CHECK (percent_off BETWEEN 1 AND 100),
  amount_off_kes integer CHECK (amount_off_kes > 0),
  plan_ids text[],
  intervals text[],
  max_redemptions integer,
  redemptions integer NOT NULL DEFAULT 0,
  valid_from timestamptz,
  valid_until timestamptz,
  first_payment_only boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((percent_off IS NULL) <> (amount_off_kes IS NULL))
);

ALTER TABLE payments
  ADD COLUMN reference text,
  ADD COLUMN billing_interval text NOT NULL DEFAULT 'month' CHECK (billing_interval IN ('month', 'year')),
  ADD COLUMN kind text NOT NULL DEFAULT 'new' CHECK (kind IN ('new', 'renewal', 'upgrade', 'manual')),
  ADD COLUMN list_amount integer,
  ADD COLUMN discount_amount integer NOT NULL DEFAULT 0,
  ADD COLUMN credit_amount integer NOT NULL DEFAULT 0,
  ADD COLUMN promotion_id uuid REFERENCES promotions(id) ON DELETE SET NULL,
  ADD COLUMN refunded_amount integer NOT NULL DEFAULT 0;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check CHECK (status IN ('pending', 'succeeded', 'failed', 'refunded', 'partially_refunded', 'canceled'));
CREATE SEQUENCE payment_reference_seq;
UPDATE payments SET reference = 'QRN-' || to_char(created_at, 'YYMM') || '-' || lpad(nextval('payment_reference_seq')::text, 6, '0') WHERE reference IS NULL;
ALTER TABLE payments ALTER COLUMN reference SET DEFAULT ('QRN-' || to_char(now(), 'YYMM') || '-' || lpad(nextval('payment_reference_seq')::text, 6, '0'));
ALTER TABLE payments ALTER COLUMN reference SET NOT NULL;
CREATE UNIQUE INDEX payments_reference_idx ON payments(reference);

CREATE TABLE promotion_redemptions (
  promotion_id uuid NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  payment_id uuid NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (promotion_id, payment_id)
);

CREATE SEQUENCE invoice_number_seq;
CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  payment_id uuid UNIQUE REFERENCES payments(id) ON DELETE SET NULL,
  number text NOT NULL UNIQUE DEFAULT ('INV-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('invoice_number_seq')::text, 6, '0')),
  plan_id text NOT NULL REFERENCES plans(id),
  billing_interval text NOT NULL,
  period_start timestamptz,
  period_end timestamptz,
  currency text NOT NULL,
  subtotal integer NOT NULL,
  discount integer NOT NULL DEFAULT 0,
  credit integer NOT NULL DEFAULT 0,
  total integer NOT NULL,
  refunded integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'refunded', 'partially_refunded', 'void')),
  bill_to jsonb NOT NULL DEFAULT '{}'::jsonb,
  provider text NOT NULL,
  provider_receipt text,
  issued_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invoices_org_idx ON invoices(org_id, issued_at DESC);

CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  payment_id uuid NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount > 0),
  currency text NOT NULL,
  reason text NOT NULL,
  provider_ref text,
  status text NOT NULL DEFAULT 'succeeded' CHECK (status IN ('pending', 'succeeded', 'failed')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refunds_payment_idx ON refunds(payment_id);

-- ---------- API keys: scopes, rate limits, usage ----------
ALTER TABLE api_keys
  ADD COLUMN scopes text[] NOT NULL DEFAULT ARRAY['qr:read','qr:write','analytics:read','products:read','products:write','campaigns:read','campaigns:write','bulk:write'],
  ADD COLUMN rate_limit_per_minute integer NOT NULL DEFAULT 120 CHECK (rate_limit_per_minute BETWEEN 1 AND 10000),
  ADD COLUMN expires_at timestamptz,
  ADD COLUMN request_count bigint NOT NULL DEFAULT 0;
CREATE TABLE api_usage (
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key_id uuid NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  day date NOT NULL,
  requests integer NOT NULL DEFAULT 0,
  errors integer NOT NULL DEFAULT 0,
  PRIMARY KEY (key_id, day)
);
CREATE INDEX api_usage_org_idx ON api_usage(org_id, day);

-- ---------- notifications, support, abuse, settings, leads ----------
CREATE TABLE notifications (
  id bigserial PRIMARY KEY,
  org_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  link text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);
-- Prevents the same threshold alert being sent twice in a period.
CREATE TABLE notification_marks (
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  mark text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, mark)
);

CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number serial UNIQUE,
  org_id uuid REFERENCES organizations(id) ON DELETE SET NULL,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  email citext NOT NULL,
  name text,
  subject text NOT NULL,
  category text NOT NULL DEFAULT 'general' CHECK (category IN ('general', 'billing', 'technical', 'account', 'sales', 'abuse')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER support_tickets_touch BEFORE UPDATE ON support_tickets FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TABLE support_messages (
  id bigserial PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  is_staff boolean NOT NULL DEFAULT false,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE abuse_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  qr_id uuid REFERENCES qr_codes(id) ON DELETE SET NULL,
  short_code text,
  reporter_email citext,
  category text NOT NULL CHECK (category IN ('phishing', 'malware', 'scam', 'spam', 'illegal', 'copyright', 'other')),
  details text NOT NULL DEFAULT '',
  reporter_hash text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'actioned', 'dismissed')),
  resolution text,
  handled_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz
);
CREATE INDEX abuse_reports_status_idx ON abuse_reports(status, created_at DESC);

CREATE TABLE system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sales_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email citext NOT NULL,
  company text,
  phone text,
  message text NOT NULL DEFAULT '',
  plan_interest text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'won', 'lost')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- grants for the new tables (default privileges cover tables; be explicit for sequences) ----------
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qr_app_role;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO qr_app_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO qr_app_role;
REVOKE ALL ON schema_migrations FROM qr_app_role;

-- ---------- row-level security ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['branches','clients','campaigns','products','product_media','invoices','refunds','api_usage','scan_bot_hits'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass())', t);
  END LOOP;
  -- Branch / client scoping on top of org isolation (RESTRICTIVE policies are ANDed with the permissive ones).
  FOREACH t IN ARRAY ARRAY['qr_codes','products','campaigns','scan_events'] LOOP
    EXECUTE format('CREATE POLICY scope_limit ON %I AS RESTRICTIVE USING (app_scope_ok(branch_id, client_id)) WITH CHECK (app_scope_ok(branch_id, client_id))', t);
  END LOOP;
  -- Platform-internal tables.
  FOREACH t IN ARRAY ARRAY['promotions','promotion_redemptions','notification_marks','support_tickets','support_messages','abuse_reports','system_settings','sales_leads'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY internal_only ON %I USING (app_bypass()) WITH CHECK (app_bypass())', t);
  END LOOP;
END $$;
-- Branches and clients: scoped members only see their own.
CREATE POLICY scope_limit ON branches AS RESTRICTIVE USING (app_bypass() OR app_scope_branches() IS NULL OR id = ANY(app_scope_branches()));
CREATE POLICY scope_limit ON clients AS RESTRICTIVE USING (app_bypass() OR app_scope_clients() IS NULL OR id = ANY(app_scope_clients()));

-- Notifications: each user sees their own.
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY notifications_owner ON notifications USING (user_id = app_user_id() OR app_bypass()) WITH CHECK (app_bypass());
CREATE POLICY notifications_mark_read ON notifications FOR UPDATE USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());

-- ---------- plan catalogue (KSh pricing; USD for international cards). Annual = 10 × monthly. ----------
INSERT INTO plans (id, name, description, tagline, price_usd_cents, price_kes, price_usd_cents_annual, price_kes_annual, limits, highlights, sort_order, contact_sales) VALUES
('starter', 'Starter', 'Editable dynamic QR codes with logos and PDF downloads for small businesses.', 'For small businesses getting started',
  399, 499, 3990, 4990,
  '{}', ARRAY['25 dynamic QR codes','Edit destinations any time','Logo on your QR codes','PNG and PDF downloads','Basic analytics','QR management dashboard'], 1, false),
('enterprise', 'Enterprise', 'High-volume QR operations across branches, teams and client accounts, with API and white-label.', 'For organisations, chains and agencies',
  3099, 3999, 30990, 39990,
  '{}', ARRAY['10,000 dynamic QR codes','Multiple branches and locations','Team permissions','API access','Advanced reporting','White-label and agency clients','Priority support'], 3, true)
ON CONFLICT (id) DO NOTHING;

UPDATE plans SET
  description = 'Create static QR codes and try dynamic codes for free.', tagline = 'For trying QR Nexus',
  price_kes_annual = 0, price_usd_cents_annual = 0, sort_order = 0,
  highlights = ARRAY['50 static QR codes','3 dynamic QR codes','Basic customisation','PNG downloads','Basic scan statistics'],
  limits = '{"maxDynamicQr":3,"maxStaticQr":50,"monthlyScans":1000,"bulkMaxRows":0,"apiAccess":false,"teamMembers":1,"analyticsRetentionDays":30,"customLogo":false,
             "editableDestinations":false,"exportFormats":["png"],"advancedAnalytics":false,"campaigns":false,"folders":false,"maxProducts":1,"maxBranches":0,
             "maxClients":0,"whiteLabel":false,"removeBranding":false,"customBranding":false,"excelImport":false,"apiRequestsPerMonth":0,"prioritySupport":false,"reports":false}'
WHERE id = 'free';

UPDATE plans SET
  limits = '{"maxDynamicQr":25,"maxStaticQr":-1,"monthlyScans":25000,"bulkMaxRows":0,"apiAccess":false,"teamMembers":1,"analyticsRetentionDays":180,"customLogo":true,
             "editableDestinations":true,"exportFormats":["png","pdf"],"advancedAnalytics":false,"campaigns":false,"folders":true,"maxProducts":10,"maxBranches":0,
             "maxClients":0,"whiteLabel":false,"removeBranding":false,"customBranding":false,"excelImport":false,"apiRequestsPerMonth":0,"prioritySupport":false,"reports":false}'
WHERE id = 'starter';

UPDATE plans SET
  name = 'Business', description = 'Bulk generation, campaigns, advanced analytics and your own branding for growing teams.', tagline = 'For growing businesses and marketing teams',
  price_usd_cents = 1199, price_kes = 1499, price_usd_cents_annual = 11990, price_kes_annual = 14990, sort_order = 2, contact_sales = false,
  highlights = ARRAY['250 dynamic QR codes','Bulk generation from Excel and CSV','Advanced scan analytics','SVG, PNG and PDF exports','Custom branding','Campaigns and folders','Up to 5 team members'],
  limits = '{"maxDynamicQr":250,"maxStaticQr":-1,"monthlyScans":250000,"bulkMaxRows":2000,"apiAccess":false,"teamMembers":5,"analyticsRetentionDays":730,"customLogo":true,
             "editableDestinations":true,"exportFormats":["png","pdf","svg"],"advancedAnalytics":true,"campaigns":true,"folders":true,"maxProducts":250,"maxBranches":1,
             "maxClients":0,"whiteLabel":false,"removeBranding":true,"customBranding":true,"excelImport":true,"apiRequestsPerMonth":0,"prioritySupport":false,"reports":true}'
WHERE id = 'business';

UPDATE plans SET
  limits = '{"maxDynamicQr":10000,"maxStaticQr":-1,"monthlyScans":5000000,"bulkMaxRows":20000,"apiAccess":true,"teamMembers":100,"analyticsRetentionDays":1095,"customLogo":true,
             "editableDestinations":true,"exportFormats":["png","pdf","svg"],"advancedAnalytics":true,"campaigns":true,"folders":true,"maxProducts":-1,"maxBranches":-1,
             "maxClients":-1,"whiteLabel":true,"removeBranding":true,"customBranding":true,"excelImport":true,"apiRequestsPerMonth":1000000,"prioritySupport":true,"reports":true}'
WHERE id = 'enterprise';

-- The old Pro plan is retired; its subscribers move to Starter (the closest tier) keeping their paid period.
UPDATE plans SET is_active = false, is_public = false,
  limits = limits || '{"editableDestinations":true,"exportFormats":["png","pdf","svg"],"advancedAnalytics":true,"campaigns":true,"folders":true,"maxProducts":100,"maxBranches":1,"maxClients":0,"whiteLabel":false,"removeBranding":true,"customBranding":true,"excelImport":true,"apiRequestsPerMonth":0,"prioritySupport":false,"reports":true}'::jsonb
WHERE id = 'pro';
UPDATE subscriptions SET plan_id = 'starter', updated_at = now() WHERE plan_id = 'pro';

-- ---------- default system settings ----------
INSERT INTO system_settings (key, value) VALUES
  ('brand', '{"name":"QR Nexus","supportEmail":"support@qrnexus.co.ke","salesEmail":"sales@qrnexus.co.ke","supportPhone":"+254 700 000 000"}'),
  ('signup', '{"enabled":true}'),
  ('announcement', '{"enabled":false,"text":"","tone":"info"}'),
  ('billing', '{"graceDays":3,"renewalReminderDays":[7,3,1],"annualDiscountMonths":2,"vatRatePercent":0}'),
  ('abuse', '{"autoSuspendReports":5}')
ON CONFLICT (key) DO NOTHING;
