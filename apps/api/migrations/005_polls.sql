-- Poll / feedback QR codes. The questions are the code's payload; each participant submission is one row here.

ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'poll';

CREATE TABLE poll_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  qr_id uuid NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  answers jsonb NOT NULL,
  -- HMAC of the participant's device token (cookie) and of their IP: used for one-answer-per-device and flood limits.
  -- Never the raw values, so responses stay anonymous.
  device_hash text NOT NULL,
  ip_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX poll_responses_qr_idx ON poll_responses(qr_id, created_at DESC);
CREATE INDEX poll_responses_device_idx ON poll_responses(qr_id, device_hash);
CREATE INDEX poll_responses_ip_idx ON poll_responses(qr_id, ip_hash, created_at);
CREATE INDEX poll_responses_org_month_idx ON poll_responses(org_id, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON poll_responses TO qr_app_role;

ALTER TABLE poll_responses ENABLE ROW LEVEL SECURITY;
-- Same isolation as every org-scoped table.
CREATE POLICY org_isolation ON poll_responses
  USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass());
-- Branch managers / client users only see responses to codes they can see (qr_codes carries the scope policy).
CREATE POLICY scope_limit ON poll_responses AS RESTRICTIVE
  USING (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = poll_responses.qr_id))
  WITH CHECK (EXISTS (SELECT 1 FROM qr_codes q WHERE q.id = poll_responses.qr_id));

-- Plan limits for polls (admins can change them in the plan editor).
UPDATE plans SET limits = limits || '{"pollQuestions":5,"pollResponsesPerMonth":100,"pollExport":false}'::jsonb WHERE id = 'free';
UPDATE plans SET limits = limits || '{"pollQuestions":15,"pollResponsesPerMonth":2000,"pollExport":true}'::jsonb WHERE id = 'starter';
UPDATE plans SET limits = limits || '{"pollQuestions":30,"pollResponsesPerMonth":25000,"pollExport":true}'::jsonb WHERE id = 'business';
UPDATE plans SET limits = limits || '{"pollQuestions":50,"pollResponsesPerMonth":-1,"pollExport":true}'::jsonb WHERE id IN ('enterprise', 'pro');
