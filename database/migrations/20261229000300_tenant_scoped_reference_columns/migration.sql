-- Security foundation 3/n: tenant-scoped keys for reference columns that had no foreign key.
--
-- Some columns hold the id of another tenant record (for example finance_invoices.client_id) but
-- were created without a foreign key, so nothing stopped them pointing into another workspace.
-- This adds composite keys (organization_id, <column>) -> (organization_id, id) for a fixed list of
-- well-known reference names, only where the column is a uuid and has no foreign key yet.
-- MATCH SIMPLE: rows where the reference is NULL are not checked. Additive only.

DO $$
DECLARE
  ref record;
  parent_key text;
  child_key text;
BEGIN
  FOR ref IN
    WITH mapping(column_name, parent_table) AS (
      VALUES
        ('client_id', 'clients'),
        ('project_id', 'projects'),
        ('task_id', 'tasks'),
        ('lead_id', 'leads'),
        ('deal_id', 'deals'),
        ('proposal_id', 'proposals'),
        ('contract_id', 'contracts'),
        ('milestone_id', 'project_milestones'),
        ('invoice_id', 'finance_invoices'),
        ('credit_note_id', 'finance_credit_notes'),
        ('payment_id', 'finance_payments'),
        ('vendor_id', 'finance_vendors'),
        ('service_id', 'services'),
        ('employee_id', 'employees'),
        ('department_id', 'departments'),
        ('team_id', 'teams')
    )
    SELECT col.table_name AS child_table, col.column_name AS child_column, m.parent_table
    FROM information_schema.columns col
    JOIN mapping m ON m.column_name = col.column_name
    WHERE col.table_schema = 'public'
      AND col.data_type = 'uuid'
      AND col.table_name <> m.parent_table
      AND EXISTS (SELECT 1 FROM information_schema.columns o
                  WHERE o.table_schema = 'public' AND o.table_name = col.table_name AND o.column_name = 'organization_id')
      AND EXISTS (SELECT 1 FROM information_schema.tables p WHERE p.table_schema = 'public' AND p.table_name = m.parent_table)
      AND NOT EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey)
        WHERE con.contype = 'f' AND con.conrelid = format('%I', col.table_name)::regclass AND att.attname = col.column_name
      )
    ORDER BY col.table_name, col.column_name
  LOOP
    parent_key := left(ref.parent_table, 40) || '_org_id_uq';
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = parent_key AND conrelid = format('%I', ref.parent_table)::regclass
    ) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (organization_id, id)', ref.parent_table, parent_key);
    END IF;

    child_key := left(ref.child_table || '_' || ref.child_column, 52) || '_tenant_fk';
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (organization_id, %I) REFERENCES %I (organization_id, id) NOT VALID',
      ref.child_table, child_key, ref.child_column, ref.parent_table
    );
    EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I', ref.child_table, child_key);
  END LOOP;
END;
$$;
