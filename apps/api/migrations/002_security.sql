-- Row-level security. The API connects as a login role that is a member of qr_app_role.
-- qr_app_role does not own any table and has no BYPASSRLS, so every query it runs is filtered by these policies.
-- Each request sets app.org_id / app.user_id with set_config(..., true) inside its transaction; trusted server
-- internals (auth lookups, redirects, webhooks, workers, platform admin) set app.bypass_rls = 'on'.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qr_app_role') THEN
    CREATE ROLE qr_app_role NOLOGIN NOBYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO qr_app_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qr_app_role;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO qr_app_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO qr_app_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO qr_app_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO qr_app_role;
-- The migrations bookkeeping table is not for the application.
REVOKE ALL ON schema_migrations FROM qr_app_role;

-- ---------- org-scoped tables: one isolation policy each ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['folders','qr_codes','qr_destination_history','scan_events','style_templates','files',
                           'bulk_jobs','bulk_job_items','api_keys','invitations','payments','subscriptions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass())', t);
  END LOOP;
END $$;

-- ---------- organizations ----------
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY orgs_select ON organizations FOR SELECT
  USING (id = app_org_id() OR app_bypass() OR id IN (SELECT org_id FROM memberships WHERE user_id = app_user_id()));
CREATE POLICY orgs_update ON organizations FOR UPDATE USING (id = app_org_id() OR app_bypass()) WITH CHECK (id = app_org_id() OR app_bypass());
CREATE POLICY orgs_delete ON organizations FOR DELETE USING (id = app_org_id() OR app_bypass());
CREATE POLICY orgs_insert ON organizations FOR INSERT WITH CHECK (app_bypass());

-- ---------- memberships ----------
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY memberships_select ON memberships FOR SELECT
  USING (org_id = app_org_id() OR user_id = app_user_id() OR app_bypass());
CREATE POLICY memberships_write ON memberships FOR INSERT WITH CHECK (org_id = app_org_id() OR app_bypass());
CREATE POLICY memberships_update ON memberships FOR UPDATE USING (org_id = app_org_id() OR app_bypass()) WITH CHECK (org_id = app_org_id() OR app_bypass());
CREATE POLICY memberships_delete ON memberships FOR DELETE USING (org_id = app_org_id() OR app_bypass());

-- ---------- users: yourself, people in your current org, or trusted internals ----------
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_select ON users FOR SELECT USING (
  id = app_user_id() OR app_bypass() OR id IN (SELECT user_id FROM memberships WHERE org_id = app_org_id())
);
CREATE POLICY users_update ON users FOR UPDATE USING (id = app_user_id() OR app_bypass()) WITH CHECK (id = app_user_id() OR app_bypass());
CREATE POLICY users_insert ON users FOR INSERT WITH CHECK (app_bypass());
CREATE POLICY users_delete ON users FOR DELETE USING (app_bypass());

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY sessions_owner ON sessions USING (user_id = app_user_id() OR app_bypass()) WITH CHECK (user_id = app_user_id() OR app_bypass());

-- ---------- audit logs ----------
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_select ON audit_logs FOR SELECT USING (org_id = app_org_id() OR app_bypass());
CREATE POLICY audit_insert ON audit_logs FOR INSERT WITH CHECK (
  app_bypass() OR org_id = app_org_id() OR (org_id IS NULL AND actor_user_id = app_user_id())
);

-- ---------- global catalogue: readable by all, writable by trusted internals ----------
ALTER TABLE plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY plans_read ON plans FOR SELECT USING (true);
CREATE POLICY plans_write ON plans FOR ALL USING (app_bypass()) WITH CHECK (app_bypass());

ALTER TABLE blocked_domains ENABLE ROW LEVEL SECURITY;
CREATE POLICY blocked_read ON blocked_domains FOR SELECT USING (true);
CREATE POLICY blocked_write ON blocked_domains FOR ALL USING (app_bypass()) WITH CHECK (app_bypass());

-- ---------- internal-only tables ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['auth_tokens','webhook_events','jobs','email_outbox'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY internal_only ON %I USING (app_bypass()) WITH CHECK (app_bypass())', t);
  END LOOP;
END $$;
