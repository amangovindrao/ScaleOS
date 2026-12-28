-- Security foundation 1/n: database roles, least-privilege grants and an RLS bypass guard.
-- Additive only: creates roles, grants and new RESTRICTIVE policies. Existing policies are untouched.
--
-- Group roles (NOLOGIN). Each deployment grants them to its real logins:
--   scaleon_rw          table read/write for the API and worker (tenant requests)
--   scaleon_rls_bypass  marker: the only roles allowed to use app.bypass_rls
--   scaleon_console_ro  Owner Console: column-limited, account and usage data only
-- Recommended logins (see docs/SECURITY_ARCHITECTURE.md):
--   app      -> scaleon_rw
--   platform -> scaleon_rw, scaleon_rls_bypass
--   console  -> scaleon_console_ro, scaleon_rls_bypass
--   owner    -> owns tables, runs migrations and seeds (member of scaleon_rls_bypass)

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'scaleon_rw') THEN
    CREATE ROLE scaleon_rw NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'scaleon_rls_bypass') THEN
    CREATE ROLE scaleon_rls_bypass NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'scaleon_console_ro') THEN
    CREATE ROLE scaleon_console_ro NOLOGIN;
  END IF;
END;
$$;

-- The migration login owns the tables and runs seeds with app.bypass_rls, so it must be
-- recognised by the guard below. Superusers already bypass RLS; this is for non-superuser owners.
DO $$
BEGIN
  IF NOT pg_has_role(current_user, 'scaleon_rls_bypass', 'MEMBER') THEN
    EXECUTE format('GRANT scaleon_rls_bypass TO %I', current_user);
  END IF;
END;
$$;

GRANT USAGE ON SCHEMA public TO scaleon_rw, scaleon_console_ro;

-- Tenant read/write on application tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO scaleon_rw;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO scaleon_rw;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO scaleon_rw;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO scaleon_rw;

-- Migration history is not application data.
REVOKE ALL ON TABLE "_prisma_migrations" FROM scaleon_rw;

-- Audit log: insert and read only. The existing trigger also blocks UPDATE and DELETE.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "audit_events" FROM scaleon_rw;

-- Platform catalogue: the API reads it; only the owner login and the Owner Console change it.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "features", "plans", "plan_features", "permissions", "platform_settings"
  FROM scaleon_rw;

-- Nobody but the owner truncates anything.
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM scaleon_rw;

-- Guard: AND-ed with every existing permissive policy. A request that sets app.bypass_rls = 'on'
-- only bypasses tenant isolation when the login is a member of scaleon_rls_bypass.
DO $$
DECLARE
  tenant_table text;
BEGIN
  FOR tenant_table IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
    ORDER BY c.relname
  LOOP
    EXECUTE format(
      'CREATE POLICY %I ON %I AS RESTRICTIVE USING ('
      || 'COALESCE(current_setting(''app.bypass_rls'', true), ''off'') <> ''on'''
      || ' OR pg_has_role(current_user, ''scaleon_rls_bypass'', ''MEMBER'')'
      || ') WITH CHECK ('
      || 'COALESCE(current_setting(''app.bypass_rls'', true), ''off'') <> ''on'''
      || ' OR pg_has_role(current_user, ''scaleon_rls_bypass'', ''MEMBER'')'
      || ')',
      tenant_table || '_bypass_guard',
      tenant_table
    );
  END LOOP;
END;
$$;
