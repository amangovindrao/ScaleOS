-- Security foundation 2/n: tenant-scoped foreign keys.
--
-- Foreign key checks in PostgreSQL ignore row-level security, so a row in workspace B could point
-- at a client or project that belongs to workspace A. For every single-column foreign key between
-- two tenant tables, this adds a second, composite key on (organization_id, <column>) referencing
-- (organization_id, id). Existing keys are kept (additive only). NO ACTION is checked at the end of
-- each statement, so existing ON DELETE CASCADE / SET NULL behaviour still works.

DO $$
DECLARE
  fk record;
  parent_key text;
  child_key text;
BEGIN
  FOR fk IN
    SELECT
      con.conname,
      child.relname  AS child_table,
      child_att.attname AS child_column,
      parent.relname AS parent_table
    FROM pg_constraint con
    JOIN pg_class child ON child.oid = con.conrelid
    JOIN pg_class parent ON parent.oid = con.confrelid
    JOIN pg_namespace ns ON ns.oid = child.relnamespace
    JOIN pg_attribute child_att ON child_att.attrelid = con.conrelid AND child_att.attnum = con.conkey[1]
    JOIN pg_attribute parent_att ON parent_att.attrelid = con.confrelid AND parent_att.attnum = con.confkey[1]
    WHERE con.contype = 'f'
      AND ns.nspname = 'public'
      AND array_length(con.conkey, 1) = 1
      AND parent_att.attname = 'id'
      AND child_att.attname <> 'organization_id'
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = con.conrelid AND a.attname = 'organization_id' AND NOT a.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = con.confrelid AND a.attname = 'organization_id' AND NOT a.attisdropped)
    ORDER BY child.relname, child_att.attname
  LOOP
    parent_key := left(fk.parent_table, 40) || '_org_id_uq';
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = parent_key AND conrelid = format('%I', fk.parent_table)::regclass
    ) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (organization_id, id)', fk.parent_table, parent_key);
    END IF;

    child_key := left(fk.child_table || '_' || fk.child_column, 52) || '_tenant_fk';
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = child_key AND conrelid = format('%I', fk.child_table)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (organization_id, %I) REFERENCES %I (organization_id, id) NOT VALID',
        fk.child_table, child_key, fk.child_column, fk.parent_table
      );
      EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I', fk.child_table, child_key);
    END IF;
  END LOOP;
END;
$$;
