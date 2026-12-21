-- File bytes kept in the database (STORAGE_DRIVER=db), for hosts whose disk is wiped on restart (Render free).
-- Keyed by files.storage_key / bulk export keys. Server internals only: the app reaches it with app.bypass_rls on.

CREATE TABLE file_blobs (
  key text PRIMARY KEY,
  mime text NOT NULL DEFAULT 'application/octet-stream',
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON file_blobs TO qr_app_role;
ALTER TABLE file_blobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY internal_only ON file_blobs USING (app_bypass()) WITH CHECK (app_bypass());
