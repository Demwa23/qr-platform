-- Label sizes a workspace saves for its own label sheets and barcode printer rolls (all sizes in mm).

CREATE TABLE label_layouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  -- The size as entered (validated by the API with the shared customLayoutInput schema).
  spec jsonb NOT NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX label_layouts_org_name_idx ON label_layouts(org_id, lower(name));

GRANT SELECT, INSERT, UPDATE, DELETE ON label_layouts TO qr_app_role;
ALTER TABLE label_layouts ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON label_layouts USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass());
