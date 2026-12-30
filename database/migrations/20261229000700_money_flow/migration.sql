-- Lead-to-payment flow: client links, signatures, deposits, change orders, tax rules, reminders.
-- Additive only.

DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_org_id_uq') THEN ALTER TABLE "clients" ADD CONSTRAINT "clients_org_id_uq" UNIQUE (organization_id, id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'proposals_org_id_uq') THEN ALTER TABLE "proposals" ADD CONSTRAINT "proposals_org_id_uq" UNIQUE (organization_id, id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_org_id_uq') THEN ALTER TABLE "leads" ADD CONSTRAINT "leads_org_id_uq" UNIQUE (organization_id, id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_org_id_uq') THEN ALTER TABLE "contracts" ADD CONSTRAINT "contracts_org_id_uq" UNIQUE (organization_id, id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projects_org_id_uq') THEN ALTER TABLE "projects" ADD CONSTRAINT "projects_org_id_uq" UNIQUE (organization_id, id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'finance_invoices_org_id_uq') THEN ALTER TABLE "finance_invoices" ADD CONSTRAINT "finance_invoices_org_id_uq" UNIQUE (organization_id, id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'finance_payments_org_id_uq') THEN ALTER TABLE "finance_payments" ADD CONSTRAINT "finance_payments_org_id_uq" UNIQUE (organization_id, id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'time_entries_org_id_uq') THEN ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_org_id_uq" UNIQUE (organization_id, id); END IF; END $$;

CREATE TABLE "document_sequences" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "kind" VARCHAR(30) NOT NULL,
  "series" VARCHAR(20) NOT NULL,
  "last_value" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "kind", "series")
);

CREATE TABLE "proposal_flows" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "proposal_id" UUID NOT NULL,
  "lead_id" UUID,
  "deposit_percent" DECIMAL(7,4) NOT NULL DEFAULT 0,
  "contract_body" TEXT,
  "contract_id" UUID,
  "project_id" UUID,
  "final_invoice_id" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "proposal_id"),
  FOREIGN KEY ("organization_id", "proposal_id") REFERENCES "proposals"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "lead_id") REFERENCES "leads"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "contract_id") REFERENCES "contracts"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "final_invoice_id") REFERENCES "finance_invoices"("organization_id", "id"),
  CHECK ("deposit_percent" BETWEEN 0 AND 100)
);

CREATE TABLE "client_links" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "scope" VARCHAR(20) NOT NULL,
  "target_id" UUID NOT NULL,
  "client_id" UUID NOT NULL,
  "token_hash" CHAR(64) NOT NULL UNIQUE,
  "recipient_email" VARCHAR(320) NOT NULL,
  "snapshot" JSONB NOT NULL,
  "document_hash" CHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  "used_at" TIMESTAMPTZ(6),
  "view_count" INTEGER NOT NULL DEFAULT 0,
  "last_viewed_at" TIMESTAMPTZ(6),
  "otp_hash" CHAR(64),
  "otp_expires_at" TIMESTAMPTZ(6),
  "otp_attempts" INTEGER NOT NULL DEFAULT 0,
  "otp_send_count" INTEGER NOT NULL DEFAULT 0,
  "otp_sent_at" TIMESTAMPTZ(6),
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  FOREIGN KEY ("organization_id", "client_id") REFERENCES "clients"("organization_id", "id"),
  CHECK ("scope" IN ('proposal','contract','change_order','invoice'))
);
CREATE INDEX "client_links_scope_target_id_idx" ON "client_links" ("organization_id", "scope", "target_id");

CREATE TABLE "signature_records" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "link_id" UUID NOT NULL,
  "scope" VARCHAR(20) NOT NULL,
  "target_id" UUID NOT NULL,
  "document_version" INTEGER NOT NULL DEFAULT 1,
  "signer_name" VARCHAR(160) NOT NULL,
  "signer_email" VARCHAR(320) NOT NULL,
  "signed_at" TIMESTAMPTZ(6) NOT NULL,
  "ip_address" VARCHAR(64),
  "user_agent" VARCHAR(400),
  "document_hash" CHAR(64) NOT NULL,
  "snapshot" JSONB NOT NULL,
  "method" VARCHAR(30) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "link_id"),
  FOREIGN KEY ("organization_id", "link_id") REFERENCES "client_links"("organization_id", "id")
);
CREATE INDEX "signature_records_scope_target_id_idx" ON "signature_records" ("organization_id", "scope", "target_id");

CREATE TABLE "deposits" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "proposal_id" UUID NOT NULL,
  "client_id" UUID NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
  "payment_id" UUID,
  "paid_at" TIMESTAMPTZ(6),
  "applied_invoice_id" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "proposal_id"),
  FOREIGN KEY ("organization_id", "proposal_id") REFERENCES "proposals"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "client_id") REFERENCES "clients"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "payment_id") REFERENCES "finance_payments"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "applied_invoice_id") REFERENCES "finance_invoices"("organization_id", "id"),
  CHECK ("amount" > 0),
  CHECK ("status" IN ('pending','paid','cancelled'))
);

CREATE TABLE "receipt_vouchers" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "number" VARCHAR(40) NOT NULL,
  "deposit_id" UUID NOT NULL,
  "payment_id" UUID NOT NULL,
  "client_id" UUID NOT NULL,
  "received_on" DATE NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "taxable_amount" DECIMAL(18,2) NOT NULL,
  "tax_amount" DECIMAL(18,2) NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "tax_snapshot" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "number"),
  UNIQUE ("organization_id", "deposit_id"),
  FOREIGN KEY ("organization_id", "deposit_id") REFERENCES "deposits"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "payment_id") REFERENCES "finance_payments"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "client_id") REFERENCES "clients"("organization_id", "id")
);

CREATE TABLE "change_orders" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "number" VARCHAR(40) NOT NULL,
  "project_id" UUID NOT NULL,
  "client_id" UUID NOT NULL,
  "contract_id" UUID,
  "title" VARCHAR(240) NOT NULL,
  "description" TEXT NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "timeline_days" INTEGER NOT NULL DEFAULT 0,
  "status" VARCHAR(20) NOT NULL DEFAULT 'draft',
  "sent_at" TIMESTAMPTZ(6),
  "decided_at" TIMESTAMPTZ(6),
  "decision_note" VARCHAR(1000),
  "invoice_id" UUID,
  "task_id" UUID,
  "created_by" UUID NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "number"),
  FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "client_id") REFERENCES "clients"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "contract_id") REFERENCES "contracts"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "finance_invoices"("organization_id", "id") ON DELETE CASCADE,
  CHECK ("amount" >= 0),
  CHECK ("status" IN ('draft','sent','approved','rejected','cancelled'))
);
CREATE INDEX "change_orders_project_id_idx" ON "change_orders" ("organization_id", "project_id");

CREATE TABLE "tax_profiles" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "state_code" VARCHAR(2),
  "supplier_address" TEXT,
  "lut_number" VARCHAR(40),
  "lut_valid_from" DATE,
  "lut_valid_until" DATE,
  "default_gst_rule_key" VARCHAR(40),
  "reminders_enabled" BOOLEAN NOT NULL DEFAULT false,
  "reminder_offsets" JSONB NOT NULL,
  "payment_instructions" TEXT,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id")
);

CREATE TABLE "client_tax_profiles" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "client_id" UUID NOT NULL,
  "gstin" VARCHAR(15),
  "state_code" VARCHAR(2),
  "is_export" BOOLEAN NOT NULL DEFAULT false,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "client_id"),
  FOREIGN KEY ("organization_id", "client_id") REFERENCES "clients"("organization_id", "id")
);

CREATE TABLE "tax_rules" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "kind" VARCHAR(10) NOT NULL,
  "rule_key" VARCHAR(40) NOT NULL,
  "label" VARCHAR(120) NOT NULL,
  "section_code" VARCHAR(40),
  "sac_code" VARCHAR(8),
  "rate_percent" DECIMAL(7,4) NOT NULL,
  "effective_from" DATE NOT NULL,
  "effective_to" DATE,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "kind", "rule_key", "effective_from"),
  CHECK ("kind" IN ('gst','tds')),
  CHECK ("rate_percent" BETWEEN 0 AND 100),
  CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from")
);

CREATE TABLE "invoice_tax_details" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "invoice_id" UUID NOT NULL,
  "regime" VARCHAR(10) NOT NULL,
  "supply_type" VARCHAR(20) NOT NULL,
  "supplier_gstin" VARCHAR(15),
  "client_gstin" VARCHAR(15),
  "place_of_supply" VARCHAR(2),
  "lut_number" VARCHAR(40),
  "cgst" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "sgst" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "igst" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "lines" JSONB NOT NULL,
  "snapshot" JSONB,
  "frozen_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "invoice_id"),
  FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "finance_invoices"("organization_id", "id") ON DELETE CASCADE,
  CHECK ("regime" IN ('gst','non_gst'))
);

CREATE TABLE "payment_tds" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "payment_id" UUID NOT NULL,
  "invoice_id" UUID NOT NULL,
  "tax_rule_id" UUID NOT NULL,
  "section_code" VARCHAR(40) NOT NULL,
  "rate_percent" DECIMAL(7,4) NOT NULL,
  "base_amount" DECIMAL(18,2) NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "deducted_on" DATE NOT NULL,
  "tax_year" VARCHAR(9) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "payment_id"),
  FOREIGN KEY ("organization_id", "payment_id") REFERENCES "finance_payments"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "finance_invoices"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "tax_rule_id") REFERENCES "tax_rules"("organization_id", "id"),
  CHECK ("amount" > 0)
);

CREATE TABLE "billed_time_entries" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "time_entry_id" UUID NOT NULL,
  "invoice_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "time_entry_id"),
  FOREIGN KEY ("organization_id", "time_entry_id") REFERENCES "time_entries"("organization_id", "id"),
  FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "finance_invoices"("organization_id", "id") ON DELETE CASCADE
);

CREATE TABLE "invoice_reminders" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "invoice_id" UUID NOT NULL,
  "reminder_key" VARCHAR(60) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'queued',
  "sent_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "invoice_id", "reminder_key"),
  FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "finance_invoices"("organization_id", "id")
);

CREATE TABLE "generated_documents" (
  "id" UUID PRIMARY KEY,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT,
  "scope" VARCHAR(20) NOT NULL,
  "target_id" UUID NOT NULL,
  "file_name" VARCHAR(160) NOT NULL,
  "content_hash" CHAR(64) NOT NULL,
  "content" BYTEA NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE ("organization_id", "id"),
  UNIQUE ("organization_id", "scope", "target_id", "content_hash")
);

-- Evidence is append-only.
CREATE OR REPLACE FUNCTION "prevent_evidence_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "signature_records_immutable" BEFORE UPDATE OR DELETE ON "signature_records"
  FOR EACH ROW EXECUTE FUNCTION "prevent_evidence_mutation"();
CREATE TRIGGER "receipt_vouchers_immutable" BEFORE UPDATE OR DELETE ON "receipt_vouchers"
  FOR EACH ROW EXECUTE FUNCTION "prevent_evidence_mutation"();
CREATE TRIGGER "audit_events_no_truncate" BEFORE TRUNCATE ON "audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "prevent_evidence_mutation"();

-- Issued invoices keep their content. Only payment progress and voiding may change.
CREATE OR REPLACE FUNCTION "guard_issued_invoice"() RETURNS trigger AS $$
BEGIN
  IF OLD."issued_at" IS NULL OR OLD."status" IN ('draft', 'pending_approval') THEN
    IF TG_OP = 'DELETE' THEN
      UPDATE "proposal_flows" SET "final_invoice_id" = NULL WHERE "final_invoice_id" = OLD."id";
      UPDATE "change_orders" SET "invoice_id" = NULL WHERE "invoice_id" = OLD."id";
      UPDATE "deposits" SET "applied_invoice_id" = NULL WHERE "applied_invoice_id" = OLD."id";
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Deleting an issued invoice is not allowed';
  END IF;
  IF (NEW."invoice_number", NEW."client_id", NEW."currency", NEW."exchange_rate", NEW."issue_date", NEW."due_date",
      NEW."subtotal", NEW."discount_total", NEW."tax_total", NEW."total", NEW."notes", NEW."terms")
     IS DISTINCT FROM
     (OLD."invoice_number", OLD."client_id", OLD."currency", OLD."exchange_rate", OLD."issue_date", OLD."due_date",
      OLD."subtotal", OLD."discount_total", OLD."tax_total", OLD."total", OLD."notes", OLD."terms")
     OR NEW."status" IN ('draft', 'pending_approval') THEN
    RAISE EXCEPTION 'Editing an issued invoice is not allowed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "finance_invoices_issued_guard" BEFORE UPDATE OR DELETE ON "finance_invoices"
  FOR EACH ROW EXECUTE FUNCTION "guard_issued_invoice"();

CREATE OR REPLACE FUNCTION "guard_issued_invoice_item"() RETURNS trigger AS $$
DECLARE target UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN target := NEW."invoice_id"; ELSE target := OLD."invoice_id"; END IF;
  IF EXISTS (SELECT 1 FROM "finance_invoices" WHERE "id" = target AND "issued_at" IS NOT NULL
             AND "status" NOT IN ('draft', 'pending_approval')) THEN
    RAISE EXCEPTION 'Editing lines of an issued invoice is not allowed';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "finance_invoice_items_issued_guard" BEFORE INSERT OR UPDATE OR DELETE ON "finance_invoice_items"
  FOR EACH ROW EXECUTE FUNCTION "guard_issued_invoice_item"();

CREATE OR REPLACE FUNCTION "guard_frozen_tax_detail"() RETURNS trigger AS $$
BEGIN
  IF OLD."frozen_at" IS NOT NULL THEN
    RAISE EXCEPTION 'Changing tax details of an issued invoice is not allowed';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "invoice_tax_details_frozen_guard" BEFORE UPDATE OR DELETE ON "invoice_tax_details"
  FOR EACH ROW EXECUTE FUNCTION "guard_frozen_tax_detail"();

CREATE INDEX "background_jobs_due_idx" ON "background_jobs" ("status", "scheduled_at");

-- Entitlements decide what a workspace may use. Only platform and console logins may write them.
CREATE POLICY "organization_feature_entitlements_insert_guard" ON "organization_feature_entitlements" AS RESTRICTIVE
  FOR INSERT WITH CHECK (pg_has_role(current_user, 'scaleos_rls_bypass', 'MEMBER'));
CREATE POLICY "organization_feature_entitlements_update_guard" ON "organization_feature_entitlements" AS RESTRICTIVE
  FOR UPDATE USING (pg_has_role(current_user, 'scaleos_rls_bypass', 'MEMBER'));
CREATE POLICY "organization_feature_entitlements_delete_guard" ON "organization_feature_entitlements" AS RESTRICTIVE
  FOR DELETE USING (pg_has_role(current_user, 'scaleos_rls_bypass', 'MEMBER'));
CREATE POLICY "organization_subscriptions_insert_guard" ON "organization_subscriptions" AS RESTRICTIVE
  FOR INSERT WITH CHECK (pg_has_role(current_user, 'scaleos_rls_bypass', 'MEMBER'));
CREATE POLICY "organization_subscriptions_update_guard" ON "organization_subscriptions" AS RESTRICTIVE
  FOR UPDATE USING (pg_has_role(current_user, 'scaleos_rls_bypass', 'MEMBER'));
CREATE POLICY "organization_subscriptions_delete_guard" ON "organization_subscriptions" AS RESTRICTIVE
  FOR DELETE USING (pg_has_role(current_user, 'scaleos_rls_bypass', 'MEMBER'));

DO $$
DECLARE tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['document_sequences', 'proposal_flows', 'client_links', 'signature_records', 'deposits', 'receipt_vouchers', 'change_orders', 'tax_profiles', 'client_tax_profiles', 'tax_rules', 'invoice_tax_details', 'payment_tds', 'billed_time_entries', 'invoice_reminders', 'generated_documents']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING ('
      || '"organization_id" = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid'
      || ' OR COALESCE(current_setting(''app.bypass_rls'', true), ''off'') = ''on'''
      || ') WITH CHECK ('
      || '"organization_id" = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid'
      || ' OR COALESCE(current_setting(''app.bypass_rls'', true), ''off'') = ''on'')',
      tenant_table || '_tenant_isolation', tenant_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I AS RESTRICTIVE USING ('
      || 'COALESCE(current_setting(''app.bypass_rls'', true), ''off'') <> ''on'''
      || ' OR pg_has_role(current_user, ''scaleos_rls_bypass'', ''MEMBER'')'
      || ') WITH CHECK ('
      || 'COALESCE(current_setting(''app.bypass_rls'', true), ''off'') <> ''on'''
      || ' OR pg_has_role(current_user, ''scaleos_rls_bypass'', ''MEMBER''))',
      tenant_table || '_bypass_guard', tenant_table);
  END LOOP;
END;
$$;
