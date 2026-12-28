-- ScaleOn OS — CRM, lead generation, outreach, follow-ups and integration framework
-- Generated from database/schema (Prisma) with the CRM hardening section appended.

CREATE TYPE communication_channel AS ENUM (
    'phone',
    'email',
    'whatsapp',
    'meeting',
    'other'
);

CREATE TYPE custom_field_type AS ENUM (
    'text',
    'textarea',
    'number',
    'date',
    'boolean',
    'select',
    'multi_select',
    'email',
    'phone',
    'url'
);

CREATE TYPE follow_up_priority AS ENUM (
    'low',
    'medium',
    'high',
    'urgent'
);

CREATE TYPE follow_up_status AS ENUM (
    'pending',
    'completed',
    'cancelled'
);

CREATE TYPE follow_up_type AS ENUM (
    'call',
    'email',
    'whatsapp',
    'meeting',
    'proposal',
    'check_in',
    'other'
);

CREATE TYPE import_status AS ENUM (
    'completed',
    'completed_with_errors',
    'failed'
);

CREATE TYPE lead_activity_type AS ENUM (
    'lead_created',
    'lead_updated',
    'status_change',
    'assignment_change',
    'phone_call',
    'email',
    'whatsapp',
    'meeting',
    'follow_up',
    'note',
    'internal_comment',
    'proposal',
    'attachment',
    'ai_summary',
    'outreach',
    'prospecting_stage_change',
    'merge',
    'import'
);

CREATE TYPE lead_priority AS ENUM (
    'low',
    'medium',
    'high',
    'urgent'
);

CREATE TYPE prospect_stage AS ENUM (
    'discovered',
    'details_verified',
    'qualified',
    'assigned',
    'outreach_started',
    'response_received',
    'followup_scheduled',
    'meeting_booked',
    'converted',
    'disqualified'
);

CREATE TYPE target_metric AS ENUM (
    'leads_created',
    'leads_qualified',
    'outreach_logged',
    'followups_completed',
    'meetings_booked',
    'leads_converted'
);

CREATE TYPE template_category AS ENUM (
    'first_introduction',
    'service_pitch',
    'follow_up',
    'meeting_request',
    'proposal_follow_up',
    're_engagement',
    'custom'
);

CREATE TYPE webhook_event_status AS ENUM (
    'received',
    'processed',
    'failed',
    'duplicate',
    'ignored'
);

CREATE TABLE employee_targets (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    user_id uuid NOT NULL,
    metric target_metric NOT NULL,
    daily_target integer DEFAULT 0 NOT NULL,
    weekly_target integer DEFAULT 0 NOT NULL,
    updated_by uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);

CREATE TABLE follow_ups (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    activity_id uuid,
    title character varying(200) NOT NULL,
    description text,
    type follow_up_type DEFAULT 'call'::follow_up_type NOT NULL,
    channel communication_channel,
    priority follow_up_priority DEFAULT 'medium'::follow_up_priority NOT NULL,
    due_at timestamp(6) with time zone NOT NULL,
    reminder_at timestamp(6) with time zone,
    reminder_sent_at timestamp(6) with time zone,
    assigned_user_id uuid NOT NULL,
    created_by uuid,
    status follow_up_status DEFAULT 'pending'::follow_up_status NOT NULL,
    outcome text,
    completed_at timestamp(6) with time zone,
    completed_by uuid,
    cancelled_at timestamp(6) with time zone,
    cancel_reason character varying(300),
    rescheduled_from_id uuid,
    reschedule_count integer DEFAULT 0 NOT NULL,
    escalated_at timestamp(6) with time zone,
    missed_notified_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);

CREATE TABLE integration_oauth_states (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    provider_key character varying(60) NOT NULL,
    state_hash character varying(128) NOT NULL,
    encrypted_code_verifier text,
    redirect_uri character varying(500) NOT NULL,
    created_by uuid,
    expires_at timestamp(6) with time zone NOT NULL,
    consumed_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE integration_webhook_events (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    provider_key character varying(60) NOT NULL,
    event_id character varying(200) NOT NULL,
    status webhook_event_status DEFAULT 'received'::webhook_event_status NOT NULL,
    signature_valid boolean DEFAULT false NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    payload jsonb NOT NULL,
    error text,
    received_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    processed_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE lead_activities (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    type lead_activity_type NOT NULL,
    title character varying(200) NOT NULL,
    description text,
    actor_user_id uuid,
    actor_type actor_type DEFAULT 'user'::actor_type NOT NULL,
    channel communication_channel,
    direction character varying(20),
    outcome character varying(80),
    occurred_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    follow_up_id uuid,
    outreach_id uuid,
    related_task_id uuid,
    metadata jsonb,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE lead_attachments (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    activity_id uuid,
    file_name character varying(255) NOT NULL,
    mime_type character varying(120) NOT NULL,
    size_bytes integer NOT NULL,
    storage_key character varying(400) NOT NULL,
    uploaded_by uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE lead_custom_fields (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    key character varying(60) NOT NULL,
    label character varying(120) NOT NULL,
    field_type custom_field_type NOT NULL,
    options text[] DEFAULT ARRAY[]::text[],
    help_text character varying(300),
    is_required boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);

CREATE TABLE lead_import_batches (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    file_name character varying(255) NOT NULL,
    format character varying(10) NOT NULL,
    status import_status NOT NULL,
    total_rows integer NOT NULL,
    created_count integer DEFAULT 0 NOT NULL,
    skipped_count integer DEFAULT 0 NOT NULL,
    error_count integer DEFAULT 0 NOT NULL,
    duplicate_count integer DEFAULT 0 NOT NULL,
    errors jsonb DEFAULT '[]'::jsonb NOT NULL,
    duplicates jsonb DEFAULT '[]'::jsonb NOT NULL,
    imported_by uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE lead_stage_history (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    from_stage_id uuid,
    to_stage_id uuid NOT NULL,
    changed_by uuid,
    changed_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    note text,
    source character varying(40) DEFAULT 'manual'::character varying NOT NULL
);

CREATE TABLE leads (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    company_name character varying(200),
    contact_person character varying(160),
    email character varying(320),
    email_normalized character varying(320),
    phone character varying(40),
    phone_normalized character varying(40),
    whatsapp character varying(40),
    whatsapp_normalized character varying(40),
    website character varying(300),
    domain character varying(200),
    industry character varying(120),
    business_location character varying(200),
    company_size character varying(60),
    social_profiles jsonb DEFAULT '{}'::jsonb NOT NULL,
    required_services jsonb DEFAULT '[]'::jsonb NOT NULL,
    estimated_budget numeric(18,2),
    budget_currency character(3),
    source character varying(60) DEFAULT 'manual'::character varying NOT NULL,
    source_detail text,
    discovery_notes text,
    discovered_by uuid,
    owner_user_id uuid,
    department_id uuid,
    assigned_to_user_id uuid,
    priority lead_priority DEFAULT 'medium'::lead_priority NOT NULL,
    stage_id uuid NOT NULL,
    prospecting_stage prospect_stage DEFAULT 'discovered'::prospect_stage NOT NULL,
    qualified_at timestamp(6) with time zone,
    converted_at timestamp(6) with time zone,
    converted_by uuid,
    last_contacted_at timestamp(6) with time zone,
    next_follow_up_at timestamp(6) with time zone,
    notes text,
    tags text[] DEFAULT ARRAY[]::text[],
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    archived_at timestamp(6) with time zone,
    archived_by uuid,
    merged_into_id uuid,
    merged_at timestamp(6) with time zone,
    import_batch_id uuid,
    created_by uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL,
    deleted_at timestamp(6) with time zone
);

CREATE TABLE outreach (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    follow_up_id uuid,
    template_id uuid,
    contact_person character varying(160),
    channel communication_channel NOT NULL,
    direction character varying(20) DEFAULT 'outbound'::character varying NOT NULL,
    subject character varying(300),
    message_summary text NOT NULL,
    outcome character varying(60) NOT NULL,
    next_action character varying(300),
    next_follow_up_at timestamp(6) with time zone,
    assigned_user_id uuid,
    actor_user_id uuid,
    provider_key character varying(60),
    provider_message_id character varying(200),
    delivery_status character varying(30) DEFAULT 'recorded'::character varying NOT NULL,
    occurred_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE outreach_templates (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    name character varying(160) NOT NULL,
    category template_category DEFAULT 'custom'::template_category NOT NULL,
    channel communication_channel,
    subject character varying(300),
    body text NOT NULL,
    variables text[] DEFAULT ARRAY[]::text[],
    is_system boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);

CREATE TABLE pipeline_stages (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    key character varying(80) NOT NULL,
    name character varying(120) NOT NULL,
    description text,
    color character varying(20),
    sort_order integer DEFAULT 0 NOT NULL,
    is_won boolean DEFAULT false NOT NULL,
    is_lost boolean DEFAULT false NOT NULL,
    is_system boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);

ALTER TABLE ONLY employee_targets
    ADD CONSTRAINT employee_targets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY follow_ups
    ADD CONSTRAINT follow_ups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY integration_oauth_states
    ADD CONSTRAINT integration_oauth_states_pkey PRIMARY KEY (id);

ALTER TABLE ONLY integration_webhook_events
    ADD CONSTRAINT integration_webhook_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY lead_activities
    ADD CONSTRAINT lead_activities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY lead_attachments
    ADD CONSTRAINT lead_attachments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY lead_custom_fields
    ADD CONSTRAINT lead_custom_fields_pkey PRIMARY KEY (id);

ALTER TABLE ONLY lead_import_batches
    ADD CONSTRAINT lead_import_batches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY lead_stage_history
    ADD CONSTRAINT lead_stage_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY leads
    ADD CONSTRAINT leads_pkey PRIMARY KEY (id);

ALTER TABLE ONLY outreach
    ADD CONSTRAINT outreach_pkey PRIMARY KEY (id);

ALTER TABLE ONLY outreach_templates
    ADD CONSTRAINT outreach_templates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pipeline_stages
    ADD CONSTRAINT pipeline_stages_pkey PRIMARY KEY (id);

CREATE INDEX employee_targets_organization_id_user_id_idx ON employee_targets USING btree (organization_id, user_id);

CREATE UNIQUE INDEX employee_targets_organization_id_user_id_metric_key ON employee_targets USING btree (organization_id, user_id, metric);

CREATE INDEX follow_ups_organization_id_assigned_user_id_status_due_at_idx ON follow_ups USING btree (organization_id, assigned_user_id, status, due_at);

CREATE INDEX follow_ups_organization_id_lead_id_due_at_idx ON follow_ups USING btree (organization_id, lead_id, due_at);

CREATE INDEX follow_ups_organization_id_status_due_at_idx ON follow_ups USING btree (organization_id, status, due_at);

CREATE INDEX integration_oauth_states_organization_id_connection_id_idx ON integration_oauth_states USING btree (organization_id, connection_id);

CREATE UNIQUE INDEX integration_oauth_states_state_hash_key ON integration_oauth_states USING btree (state_hash);

CREATE UNIQUE INDEX integration_webhook_events_connection_id_event_id_key ON integration_webhook_events USING btree (connection_id, event_id);

CREATE INDEX integration_webhook_events_organization_id_connection_id_re_idx ON integration_webhook_events USING btree (organization_id, connection_id, received_at DESC);

CREATE INDEX lead_activities_organization_id_actor_user_id_occurred_at_idx ON lead_activities USING btree (organization_id, actor_user_id, occurred_at DESC);

CREATE INDEX lead_activities_organization_id_lead_id_occurred_at_id_idx ON lead_activities USING btree (organization_id, lead_id, occurred_at DESC, id DESC);

CREATE INDEX lead_activities_organization_id_occurred_at_idx ON lead_activities USING btree (organization_id, occurred_at DESC);

CREATE INDEX lead_activities_organization_id_type_occurred_at_idx ON lead_activities USING btree (organization_id, type, occurred_at DESC);

CREATE INDEX lead_attachments_organization_id_lead_id_created_at_idx ON lead_attachments USING btree (organization_id, lead_id, created_at DESC);

CREATE UNIQUE INDEX lead_custom_fields_organization_id_key_key ON lead_custom_fields USING btree (organization_id, key);

CREATE INDEX lead_custom_fields_organization_id_sort_order_idx ON lead_custom_fields USING btree (organization_id, sort_order);

CREATE INDEX lead_import_batches_organization_id_created_at_idx ON lead_import_batches USING btree (organization_id, created_at DESC);

CREATE INDEX lead_stage_history_organization_id_lead_id_changed_at_idx ON lead_stage_history USING btree (organization_id, lead_id, changed_at DESC);

CREATE INDEX lead_stage_history_organization_id_to_stage_id_changed_at_idx ON lead_stage_history USING btree (organization_id, to_stage_id, changed_at);

CREATE INDEX leads_organization_id_archived_at_idx ON leads USING btree (organization_id, archived_at);

CREATE INDEX leads_organization_id_assigned_to_user_id_idx ON leads USING btree (organization_id, assigned_to_user_id);

CREATE INDEX leads_organization_id_created_at_id_idx ON leads USING btree (organization_id, created_at DESC, id DESC);

CREATE INDEX leads_organization_id_department_id_idx ON leads USING btree (organization_id, department_id);

CREATE INDEX leads_organization_id_domain_idx ON leads USING btree (organization_id, domain);

CREATE INDEX leads_organization_id_email_normalized_idx ON leads USING btree (organization_id, email_normalized);

CREATE INDEX leads_organization_id_next_follow_up_at_idx ON leads USING btree (organization_id, next_follow_up_at);

CREATE INDEX leads_organization_id_owner_user_id_idx ON leads USING btree (organization_id, owner_user_id);

CREATE INDEX leads_organization_id_phone_normalized_idx ON leads USING btree (organization_id, phone_normalized);

CREATE INDEX leads_organization_id_prospecting_stage_idx ON leads USING btree (organization_id, prospecting_stage);

CREATE INDEX leads_organization_id_stage_id_idx ON leads USING btree (organization_id, stage_id);

CREATE INDEX leads_organization_id_whatsapp_normalized_idx ON leads USING btree (organization_id, whatsapp_normalized);

CREATE INDEX outreach_organization_id_lead_id_occurred_at_idx ON outreach USING btree (organization_id, lead_id, occurred_at DESC);

CREATE INDEX outreach_organization_id_provider_key_provider_message_id_idx ON outreach USING btree (organization_id, provider_key, provider_message_id);

CREATE INDEX outreach_templates_organization_id_category_idx ON outreach_templates USING btree (organization_id, category);

CREATE UNIQUE INDEX pipeline_stages_organization_id_key_key ON pipeline_stages USING btree (organization_id, key);

CREATE INDEX pipeline_stages_organization_id_sort_order_idx ON pipeline_stages USING btree (organization_id, sort_order);

ALTER TABLE ONLY employee_targets
    ADD CONSTRAINT employee_targets_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY follow_ups
    ADD CONSTRAINT follow_ups_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES leads(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY follow_ups
    ADD CONSTRAINT follow_ups_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY integration_oauth_states
    ADD CONSTRAINT integration_oauth_states_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY integration_webhook_events
    ADD CONSTRAINT integration_webhook_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY lead_activities
    ADD CONSTRAINT lead_activities_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES leads(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY lead_activities
    ADD CONSTRAINT lead_activities_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY lead_attachments
    ADD CONSTRAINT lead_attachments_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES leads(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY lead_attachments
    ADD CONSTRAINT lead_attachments_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY lead_custom_fields
    ADD CONSTRAINT lead_custom_fields_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY lead_import_batches
    ADD CONSTRAINT lead_import_batches_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY lead_stage_history
    ADD CONSTRAINT lead_stage_history_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES leads(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY lead_stage_history
    ADD CONSTRAINT lead_stage_history_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY lead_stage_history
    ADD CONSTRAINT lead_stage_history_to_stage_id_fkey FOREIGN KEY (to_stage_id) REFERENCES pipeline_stages(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY leads
    ADD CONSTRAINT leads_merged_into_id_fkey FOREIGN KEY (merged_into_id) REFERENCES leads(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY leads
    ADD CONSTRAINT leads_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY leads
    ADD CONSTRAINT leads_stage_id_fkey FOREIGN KEY (stage_id) REFERENCES pipeline_stages(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY outreach
    ADD CONSTRAINT outreach_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES leads(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY outreach
    ADD CONSTRAINT outreach_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY outreach
    ADD CONSTRAINT outreach_template_id_fkey FOREIGN KEY (template_id) REFERENCES outreach_templates(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY outreach_templates
    ADD CONSTRAINT outreach_templates_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY pipeline_stages
    ADD CONSTRAINT pipeline_stages_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE "integration_connections"
  ADD COLUMN "external_account_id" VARCHAR(200),
  ADD COLUMN "token_expires_at" TIMESTAMPTZ(6),
  ADD COLUMN "last_refresh_at" TIMESTAMPTZ(6),
  ADD COLUMN "refresh_failure_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "next_retry_at" TIMESTAMPTZ(6),
  ADD COLUMN "webhook_id" VARCHAR(200),
  ADD COLUMN "connected_at" TIMESTAMPTZ(6);

-- =============================================================================
-- ScaleOn OS CRM hardening (appended to the Prisma-generated DDL)
-- =============================================================================

-- 1. Tenant isolation: forced RLS on all CRM and integration tables ----------
DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'pipeline_stages',
    'leads',
    'lead_custom_fields',
    'lead_activities',
    'lead_stage_history',
    'outreach_templates',
    'outreach',
    'follow_ups',
    'lead_attachments',
    'lead_import_batches',
    'employee_targets',
    'integration_oauth_states',
    'integration_webhook_events'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING ('
      || '"organization_id" = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid'
      || ' OR COALESCE(current_setting(''app.bypass_rls'', true), ''off'') = ''on'''
      || ') WITH CHECK ('
      || '"organization_id" = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid'
      || ' OR COALESCE(current_setting(''app.bypass_rls'', true), ''off'') = ''on'''
      || ')',
      tenant_table || '_tenant_isolation',
      tenant_table
    );
  END LOOP;
END;
$$;

-- 2. Activity timeline is append-only: history is never overwritten ----------
CREATE OR REPLACE FUNCTION "prevent_lead_activity_mutation"()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'lead_activities is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "lead_activities_immutable"
  BEFORE UPDATE OR DELETE ON "lead_activities"
  FOR EACH ROW EXECUTE FUNCTION "prevent_lead_activity_mutation"();

-- 3. Conversion integrity: a converted lead must have been qualified ---------
ALTER TABLE "leads"
  ADD CONSTRAINT "leads_converted_requires_qualified"
  CHECK ("converted_at" IS NULL OR "qualified_at" IS NOT NULL);
