-- ScaleOn OS — Phase 2B: clients, sales pipeline, service catalogue, proposals,
-- contracts, onboarding, delivery handoff and client portal foundation.
-- DDL matches database/schema/sales.prisma; tenant hardening appended below.

CREATE TYPE client_status AS ENUM (
    'onboarding',
    'active',
    'inactive',
    'paused',
    'completed',
    'archived'
);

CREATE TYPE client_activity_type AS ENUM (
    'note',
    'call',
    'email',
    'whatsapp',
    'meeting',
    'task',
    'reminder',
    'follow_up',
    'status_change',
    'deal',
    'proposal',
    'contract',
    'onboarding',
    'handoff',
    'document',
    'integration',
    'system'
);

CREATE TYPE document_category AS ENUM (
    'general',
    'proposal',
    'contract_draft',
    'contract_signed',
    'brand_asset',
    'identity',
    'legal',
    'other'
);

CREATE TYPE client_document_visibility AS ENUM (
    'internal',
    'client_portal'
);

CREATE TYPE service_pricing_model AS ENUM (
    'one_time',
    'project',
    'hourly',
    'recurring'
);

CREATE TYPE billing_interval AS ENUM (
    'monthly',
    'quarterly',
    'annual',
    'custom'
);

CREATE TYPE deal_status AS ENUM (
    'open',
    'won',
    'lost',
    'cancelled',
    'postponed'
);

CREATE TYPE proposal_status AS ENUM (
    'draft',
    'pending_approval',
    'approved',
    'sent',
    'viewed',
    'accepted',
    'rejected',
    'expired',
    'withdrawn'
);

CREATE TYPE proposal_item_kind AS ENUM (
    'service',
    'package',
    'custom'
);

CREATE TYPE contract_status AS ENUM (
    'draft',
    'pending_approval',
    'approved',
    'sent',
    'active',
    'expired',
    'terminated',
    'cancelled'
);

CREATE TYPE onboarding_status AS ENUM (
    'pending',
    'in_progress',
    'completed',
    'cancelled'
);

CREATE TYPE onboarding_item_status AS ENUM (
    'pending',
    'in_progress',
    'completed',
    'blocked',
    'skipped'
);

CREATE TYPE handoff_status AS ENUM (
    'draft',
    'pending_approval',
    'approved',
    'completed',
    'cancelled'
);

CREATE TABLE "sales_settings" (
    organization_id UUID NOT NULL,
    require_lost_reason BOOLEAN DEFAULT false NOT NULL,
    proposal_prefix VARCHAR(16) DEFAULT 'PROP' NOT NULL,
    contract_prefix VARCHAR(16) DEFAULT 'CTR' NOT NULL,
    proposal_validity_days INTEGER DEFAULT 14 NOT NULL,
    contract_renewal_reminder_days INTEGER DEFAULT 30 NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE TABLE "clients" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    name VARCHAR(200) NOT NULL,
    name_normalized VARCHAR(240),
    logo_url VARCHAR(500),
    industry VARCHAR(120),
    website VARCHAR(300),
    domain VARCHAR(200),
    description TEXT,
    status client_status DEFAULT 'onboarding'::client_status NOT NULL,
    owner_user_id UUID,
    email VARCHAR(320),
    phone VARCHAR(40),
    tags TEXT[] DEFAULT ARRAY[]::text[],
    custom_fields JSONB DEFAULT '{}'::jsonb NOT NULL,
    internal_notes TEXT,
    business_address JSONB DEFAULT '{}'::jsonb NOT NULL,
    billing_address JSONB DEFAULT '{}'::jsonb NOT NULL,
    communication_preferences JSONB DEFAULT '{}'::jsonb NOT NULL,
    source VARCHAR(60),
    source_detail TEXT,
    source_lead_id UUID,
    converted_at TIMESTAMP(6) WITH TIME ZONE,
    converted_by UUID,
    merged_into_id UUID,
    merged_at TIMESTAMP(6) WITH TIME ZONE,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    archived_at TIMESTAMP(6) WITH TIME ZONE,
    deleted_at TIMESTAMP(6) WITH TIME ZONE
);

CREATE TABLE "client_contacts" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    client_id UUID NOT NULL,
    name VARCHAR(160) NOT NULL,
    designation VARCHAR(120),
    email VARCHAR(320),
    email_normalized VARCHAR(320),
    phone VARCHAR(40),
    phone_normalized VARCHAR(40),
    whatsapp VARCHAR(40),
    whatsapp_normalized VARCHAR(40),
    is_primary BOOLEAN DEFAULT false NOT NULL,
    is_decision_maker BOOLEAN DEFAULT false NOT NULL,
    is_billing BOOLEAN DEFAULT false NOT NULL,
    notes TEXT,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    deleted_at TIMESTAMP(6) WITH TIME ZONE
);

CREATE TABLE "client_activities" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    client_id UUID NOT NULL,
    deal_id UUID,
    proposal_id UUID,
    contract_id UUID,
    type client_activity_type NOT NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    actor_user_id UUID,
    actor_type actor_type DEFAULT 'user'::actor_type NOT NULL,
    channel communication_channel,
    direction VARCHAR(20),
    occurred_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    due_at TIMESTAMP(6) WITH TIME ZONE,
    completed_at TIMESTAMP(6) WITH TIME ZONE,
    is_client_visible BOOLEAN DEFAULT false NOT NULL,
    metadata JSONB,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "client_documents" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    client_id UUID,
    contract_id UUID,
    deal_id UUID,
    proposal_id UUID,
    category document_category DEFAULT 'general'::document_category NOT NULL,
    visibility client_document_visibility DEFAULT 'internal'::client_document_visibility NOT NULL,
    title VARCHAR(240) NOT NULL,
    original_name VARCHAR(300) NOT NULL,
    mime_type VARCHAR(120) NOT NULL,
    size_bytes BIGINT NOT NULL,
    storage_key VARCHAR(400) NOT NULL,
    checksum_sha256 VARCHAR(64) NOT NULL,
    uploaded_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    deleted_at TIMESTAMP(6) WITH TIME ZONE
);

CREATE TABLE "service_categories" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    name VARCHAR(120) NOT NULL,
    description TEXT,
    sort_order INTEGER DEFAULT 0 NOT NULL,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE TABLE "services" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    category_id UUID,
    name VARCHAR(200) NOT NULL,
    code VARCHAR(40),
    description TEXT,
    deliverables JSONB DEFAULT '[]'::jsonb NOT NULL,
    internal_cost DECIMAL(18,2) DEFAULT 0 NOT NULL,
    selling_price DECIMAL(18,2) DEFAULT 0 NOT NULL,
    currency CHAR(3) DEFAULT 'INR' NOT NULL,
    pricing_model service_pricing_model DEFAULT 'project'::service_pricing_model NOT NULL,
    billing_interval billing_interval,
    custom_interval_days INTEGER,
    tax_rate DECIMAL(5,2) DEFAULT 0 NOT NULL,
    tax_label VARCHAR(40),
    terms_and_conditions TEXT,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    deleted_at TIMESTAMP(6) WITH TIME ZONE
);

CREATE TABLE "service_addons" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    service_id UUID NOT NULL,
    name VARCHAR(160) NOT NULL,
    description TEXT,
    price DECIMAL(18,2) DEFAULT 0 NOT NULL,
    currency CHAR(3) DEFAULT 'INR' NOT NULL,
    tax_rate DECIMAL(5,2) DEFAULT 0 NOT NULL,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE TABLE "service_packages" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    name VARCHAR(200) NOT NULL,
    description TEXT,
    price DECIMAL(18,2) DEFAULT 0 NOT NULL,
    currency CHAR(3) DEFAULT 'INR' NOT NULL,
    billing_interval billing_interval,
    tax_rate DECIMAL(5,2) DEFAULT 0 NOT NULL,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    deleted_at TIMESTAMP(6) WITH TIME ZONE
);

CREATE TABLE "service_package_items" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    package_id UUID NOT NULL,
    service_id UUID NOT NULL,
    quantity DECIMAL(12,3) DEFAULT 1 NOT NULL,
    notes TEXT
);

CREATE TABLE "deal_stages" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    key VARCHAR(80) NOT NULL,
    name VARCHAR(120) NOT NULL,
    description TEXT,
    color VARCHAR(20),
    sort_order INTEGER DEFAULT 0 NOT NULL,
    probability INTEGER DEFAULT 0 NOT NULL,
    is_won BOOLEAN DEFAULT false NOT NULL,
    is_lost BOOLEAN DEFAULT false NOT NULL,
    is_active BOOLEAN DEFAULT true NOT NULL,
    is_system BOOLEAN DEFAULT false NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE TABLE "deals" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    name VARCHAR(200) NOT NULL,
    client_id UUID,
    lead_id UUID,
    stage_id UUID NOT NULL,
    status deal_status DEFAULT 'open'::deal_status NOT NULL,
    value DECIMAL(18,2),
    currency CHAR(3) DEFAULT 'INR' NOT NULL,
    expected_close_date TIMESTAMP(6) WITH TIME ZONE,
    probability INTEGER DEFAULT 0 NOT NULL,
    owner_user_id UUID,
    source VARCHAR(60),
    competitors JSONB DEFAULT '[]'::jsonb NOT NULL,
    requirements TEXT,
    objections TEXT,
    internal_notes TEXT,
    next_action VARCHAR(300),
    next_action_at TIMESTAMP(6) WITH TIME ZONE,
    lost_reason VARCHAR(300),
    outcome_notes TEXT,
    won_at TIMESTAMP(6) WITH TIME ZONE,
    lost_at TIMESTAMP(6) WITH TIME ZONE,
    cancelled_at TIMESTAMP(6) WITH TIME ZONE,
    postponed_until TIMESTAMP(6) WITH TIME ZONE,
    closed_by UUID,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    deleted_at TIMESTAMP(6) WITH TIME ZONE
);

CREATE TABLE "deal_service_items" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    deal_id UUID NOT NULL,
    service_id UUID,
    name VARCHAR(200) NOT NULL,
    description TEXT,
    quantity DECIMAL(12,3) DEFAULT 1 NOT NULL,
    unit_price DECIMAL(18,2) DEFAULT 0 NOT NULL,
    billing_interval billing_interval,
    notes TEXT,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "deal_team_members" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    deal_id UUID NOT NULL,
    user_id UUID NOT NULL,
    role VARCHAR(40) DEFAULT 'support' NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "deal_stage_history" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    deal_id UUID NOT NULL,
    from_stage_id UUID,
    to_stage_id UUID NOT NULL,
    changed_by UUID,
    note TEXT,
    changed_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "proposal_templates" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    name VARCHAR(160) NOT NULL,
    description TEXT,
    default_scope TEXT,
    default_terms TEXT,
    default_assumptions TEXT,
    default_exclusions TEXT,
    default_items JSONB DEFAULT '[]'::jsonb NOT NULL,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE TABLE "proposals" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    number VARCHAR(40) NOT NULL,
    title VARCHAR(240) NOT NULL,
    client_id UUID NOT NULL,
    deal_id UUID,
    contact_id UUID,
    template_id UUID,
    status proposal_status DEFAULT 'draft'::proposal_status NOT NULL,
    currency CHAR(3) DEFAULT 'INR' NOT NULL,
    issue_date TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    expiry_date TIMESTAMP(6) WITH TIME ZONE,
    subtotal DECIMAL(18,2) DEFAULT 0 NOT NULL,
    discount_total DECIMAL(18,2) DEFAULT 0 NOT NULL,
    tax_total DECIMAL(18,2) DEFAULT 0 NOT NULL,
    total DECIMAL(18,2) DEFAULT 0 NOT NULL,
    scope TEXT,
    deliverables TEXT,
    assumptions TEXT,
    exclusions TEXT,
    terms TEXT,
    timeline TEXT,
    milestones JSONB DEFAULT '[]'::jsonb NOT NULL,
    notes TEXT,
    current_version INTEGER DEFAULT 0 NOT NULL,
    approval_requested_by UUID,
    approval_requested_at TIMESTAMP(6) WITH TIME ZONE,
    approved_by UUID,
    approved_at TIMESTAMP(6) WITH TIME ZONE,
    approval_note TEXT,
    sent_at TIMESTAMP(6) WITH TIME ZONE,
    first_viewed_at TIMESTAMP(6) WITH TIME ZONE,
    last_viewed_at TIMESTAMP(6) WITH TIME ZONE,
    view_count INTEGER DEFAULT 0 NOT NULL,
    accepted_at TIMESTAMP(6) WITH TIME ZONE,
    accepted_by_name VARCHAR(160),
    accepted_by_email VARCHAR(320),
    accepted_contact_id UUID,
    accepted_ip VARCHAR(64),
    rejected_at TIMESTAMP(6) WITH TIME ZONE,
    rejected_reason TEXT,
    withdrawn_at TIMESTAMP(6) WITH TIME ZONE,
    expired_at TIMESTAMP(6) WITH TIME ZONE,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    deleted_at TIMESTAMP(6) WITH TIME ZONE
);

CREATE TABLE "proposal_items" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    proposal_id UUID NOT NULL,
    sort_order INTEGER DEFAULT 0 NOT NULL,
    kind proposal_item_kind DEFAULT 'custom'::proposal_item_kind NOT NULL,
    service_id UUID,
    package_id UUID,
    name VARCHAR(240) NOT NULL,
    description TEXT,
    quantity DECIMAL(12,3) DEFAULT 1 NOT NULL,
    unit_price DECIMAL(18,2) DEFAULT 0 NOT NULL,
    discount_percent DECIMAL(5,2) DEFAULT 0 NOT NULL,
    tax_rate DECIMAL(5,2) DEFAULT 0 NOT NULL,
    net_amount DECIMAL(18,2) DEFAULT 0 NOT NULL,
    tax_amount DECIMAL(18,2) DEFAULT 0 NOT NULL,
    total_amount DECIMAL(18,2) DEFAULT 0 NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "proposal_versions" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    proposal_id UUID NOT NULL,
    version INTEGER NOT NULL,
    snapshot JSONB NOT NULL,
    change_summary VARCHAR(400),
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "proposal_comments" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    proposal_id UUID NOT NULL,
    author_user_id UUID,
    body TEXT NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "proposal_share_links" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    proposal_id UUID NOT NULL,
    token_hash VARCHAR(128) NOT NULL,
    token_prefix VARCHAR(16) NOT NULL,
    label VARCHAR(120),
    expires_at TIMESTAMP(6) WITH TIME ZONE,
    revoked_at TIMESTAMP(6) WITH TIME ZONE,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    last_viewed_at TIMESTAMP(6) WITH TIME ZONE,
    view_count INTEGER DEFAULT 0 NOT NULL
);

CREATE TABLE "proposal_views" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    proposal_id UUID NOT NULL,
    share_link_id UUID,
    viewer_ip VARCHAR(64),
    user_agent TEXT,
    viewed_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "proposal_events" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    proposal_id UUID NOT NULL,
    type VARCHAR(60) NOT NULL,
    actor_user_id UUID,
    actor_name VARCHAR(160),
    metadata JSONB,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "contract_templates" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    name VARCHAR(160) NOT NULL,
    description TEXT,
    body TEXT NOT NULL,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE TABLE "contract_clauses" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    title VARCHAR(160) NOT NULL,
    category VARCHAR(80),
    body TEXT NOT NULL,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE TABLE "contracts" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    number VARCHAR(40) NOT NULL,
    title VARCHAR(240) NOT NULL,
    client_id UUID NOT NULL,
    proposal_id UUID,
    deal_id UUID,
    template_id UUID,
    signatory_contact_id UUID,
    status contract_status DEFAULT 'draft'::contract_status NOT NULL,
    value DECIMAL(18,2) DEFAULT 0 NOT NULL,
    currency CHAR(3) DEFAULT 'INR' NOT NULL,
    start_date TIMESTAMP(6) WITH TIME ZONE,
    end_date TIMESTAMP(6) WITH TIME ZONE,
    renewal_date TIMESTAMP(6) WITH TIME ZONE,
    auto_renew BOOLEAN DEFAULT false NOT NULL,
    signatory_name VARCHAR(160),
    signatory_email VARCHAR(320),
    signatory_designation VARCHAR(120),
    clauses JSONB DEFAULT '[]'::jsonb NOT NULL,
    body TEXT,
    terms TEXT,
    current_version INTEGER DEFAULT 0 NOT NULL,
    approval_requested_by UUID,
    approval_requested_at TIMESTAMP(6) WITH TIME ZONE,
    approved_by UUID,
    approved_at TIMESTAMP(6) WITH TIME ZONE,
    approval_note TEXT,
    sent_at TIMESTAMP(6) WITH TIME ZONE,
    signed_at TIMESTAMP(6) WITH TIME ZONE,
    activated_at TIMESTAMP(6) WITH TIME ZONE,
    expired_at TIMESTAMP(6) WITH TIME ZONE,
    terminated_at TIMESTAMP(6) WITH TIME ZONE,
    termination_reason VARCHAR(300),
    signature_mode VARCHAR(30) DEFAULT 'manual' NOT NULL,
    external_signature_ref VARCHAR(200),
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    deleted_at TIMESTAMP(6) WITH TIME ZONE
);

CREATE TABLE "contract_versions" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    contract_id UUID NOT NULL,
    version INTEGER NOT NULL,
    snapshot JSONB NOT NULL,
    change_summary VARCHAR(400),
    document_id UUID,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "onboarding_templates" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    name VARCHAR(160) NOT NULL,
    description TEXT,
    service_id UUID,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE TABLE "onboarding_template_items" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    template_id UUID NOT NULL,
    title VARCHAR(240) NOT NULL,
    description TEXT,
    category VARCHAR(80),
    owner_role VARCHAR(30) DEFAULT 'account_manager' NOT NULL,
    due_offset_days INTEGER DEFAULT 0 NOT NULL,
    is_required BOOLEAN DEFAULT true NOT NULL,
    portal_visible BOOLEAN DEFAULT false NOT NULL,
    sort_order INTEGER DEFAULT 0 NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "client_onboardings" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    client_id UUID NOT NULL,
    deal_id UUID,
    template_id UUID,
    status onboarding_status DEFAULT 'pending'::onboarding_status NOT NULL,
    started_at TIMESTAMP(6) WITH TIME ZONE,
    completed_at TIMESTAMP(6) WITH TIME ZONE,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE TABLE "onboarding_items" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    onboarding_id UUID NOT NULL,
    title VARCHAR(240) NOT NULL,
    description TEXT,
    category VARCHAR(80),
    owner_user_id UUID,
    owner_role VARCHAR(30),
    due_date TIMESTAMP(6) WITH TIME ZONE,
    status onboarding_item_status DEFAULT 'pending'::onboarding_item_status NOT NULL,
    completed_at TIMESTAMP(6) WITH TIME ZONE,
    completed_by UUID,
    notes TEXT,
    is_required BOOLEAN DEFAULT true NOT NULL,
    portal_visible BOOLEAN DEFAULT false NOT NULL,
    sort_order INTEGER DEFAULT 0 NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE TABLE "delivery_handoffs" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    client_id UUID NOT NULL,
    deal_id UUID NOT NULL,
    onboarding_id UUID,
    status handoff_status DEFAULT 'draft'::handoff_status NOT NULL,
    title VARCHAR(240) NOT NULL,
    summary TEXT,
    agreed_services JSONB DEFAULT '[]'::jsonb NOT NULL,
    deliverables JSONB DEFAULT '[]'::jsonb NOT NULL,
    scope TEXT,
    assumptions TEXT,
    requirements TEXT,
    resources TEXT,
    client_expectations TEXT,
    success_criteria TEXT,
    timeline JSONB DEFAULT '{}'::jsonb NOT NULL,
    pricing JSONB DEFAULT '{}'::jsonb NOT NULL,
    assigned_account_manager_id UUID,
    proposed_team JSONB DEFAULT '[]'::jsonb NOT NULL,
    project_ref VARCHAR(120),
    submitted_by UUID,
    submitted_at TIMESTAMP(6) WITH TIME ZONE,
    approved_by UUID,
    approved_at TIMESTAMP(6) WITH TIME ZONE,
    approval_note TEXT,
    completed_at TIMESTAMP(6) WITH TIME ZONE,
    created_by UUID,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE TABLE "handoff_items" (
    id UUID NOT NULL,
    organization_id UUID NOT NULL,
    handoff_id UUID NOT NULL,
    title VARCHAR(240) NOT NULL,
    description TEXT,
    owner_user_id UUID,
    is_completed BOOLEAN DEFAULT false NOT NULL,
    completed_at TIMESTAMP(6) WITH TIME ZONE,
    sort_order INTEGER DEFAULT 0 NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

ALTER TABLE ONLY "sales_settings" ADD CONSTRAINT "sales_settings_pkey" PRIMARY KEY (organization_id);
ALTER TABLE ONLY "clients" ADD CONSTRAINT "clients_pkey" PRIMARY KEY (id);
CREATE INDEX "clients_organization_id_created_at_id_idx" ON "clients" ("organization_id", "created_at" DESC, "id" DESC);
CREATE INDEX "clients_organization_id_status_idx" ON "clients" ("organization_id", "status");
CREATE INDEX "clients_organization_id_owner_user_id_idx" ON "clients" ("organization_id", "owner_user_id");
CREATE INDEX "clients_organization_id_name_normalized_idx" ON "clients" ("organization_id", "name_normalized");
CREATE INDEX "clients_organization_id_domain_idx" ON "clients" ("organization_id", "domain");
CREATE INDEX "clients_organization_id_archived_at_idx" ON "clients" ("organization_id", "archived_at");
CREATE UNIQUE INDEX "clients_source_lead_id_key" ON "clients" ("source_lead_id");
ALTER TABLE ONLY "client_contacts" ADD CONSTRAINT "client_contacts_pkey" PRIMARY KEY (id);
CREATE INDEX "client_contacts_organization_id_client_id_idx" ON "client_contacts" ("organization_id", "client_id");
CREATE INDEX "client_contacts_organization_id_email_normalized_idx" ON "client_contacts" ("organization_id", "email_normalized");
CREATE INDEX "client_contacts_organization_id_phone_normalized_idx" ON "client_contacts" ("organization_id", "phone_normalized");
CREATE INDEX "client_contacts_organization_id_whatsapp_normalized_idx" ON "client_contacts" ("organization_id", "whatsapp_normalized");
ALTER TABLE ONLY "client_activities" ADD CONSTRAINT "client_activities_pkey" PRIMARY KEY (id);
CREATE INDEX "client_activities_organization_id_client_id_occurred_at_id_idx" ON "client_activities" ("organization_id", "client_id", "occurred_at" DESC, "id" DESC);
CREATE INDEX "client_activities_organization_id_deal_id_occurred_at_idx" ON "client_activities" ("organization_id", "deal_id", "occurred_at" DESC);
CREATE INDEX "client_activities_organization_id_type_occurred_at_idx" ON "client_activities" ("organization_id", "type", "occurred_at" DESC);
ALTER TABLE ONLY "client_documents" ADD CONSTRAINT "client_documents_pkey" PRIMARY KEY (id);
CREATE INDEX "client_documents_organization_id_client_id_created_at_idx" ON "client_documents" ("organization_id", "client_id", "created_at" DESC);
CREATE INDEX "client_documents_organization_id_contract_id_idx" ON "client_documents" ("organization_id", "contract_id");
CREATE INDEX "client_documents_organization_id_visibility_idx" ON "client_documents" ("organization_id", "visibility");
CREATE UNIQUE INDEX "client_documents_storage_key_key" ON "client_documents" ("storage_key");
ALTER TABLE ONLY "service_categories" ADD CONSTRAINT "service_categories_pkey" PRIMARY KEY (id);
CREATE UNIQUE INDEX "service_categories_organization_id_name_key" ON "service_categories" ("organization_id", "name");
ALTER TABLE ONLY "services" ADD CONSTRAINT "services_pkey" PRIMARY KEY (id);
CREATE UNIQUE INDEX "services_organization_id_code_key" ON "services" ("organization_id", "code");
CREATE INDEX "services_organization_id_category_id_idx" ON "services" ("organization_id", "category_id");
CREATE INDEX "services_organization_id_is_active_idx" ON "services" ("organization_id", "is_active");
ALTER TABLE ONLY "service_addons" ADD CONSTRAINT "service_addons_pkey" PRIMARY KEY (id);
CREATE INDEX "service_addons_organization_id_service_id_idx" ON "service_addons" ("organization_id", "service_id");
ALTER TABLE ONLY "service_packages" ADD CONSTRAINT "service_packages_pkey" PRIMARY KEY (id);
CREATE INDEX "service_packages_organization_id_is_active_idx" ON "service_packages" ("organization_id", "is_active");
ALTER TABLE ONLY "service_package_items" ADD CONSTRAINT "service_package_items_pkey" PRIMARY KEY (id);
CREATE UNIQUE INDEX "service_package_items_package_id_service_id_key" ON "service_package_items" ("package_id", "service_id");
CREATE INDEX "service_package_items_organization_id_package_id_idx" ON "service_package_items" ("organization_id", "package_id");
ALTER TABLE ONLY "deal_stages" ADD CONSTRAINT "deal_stages_pkey" PRIMARY KEY (id);
CREATE UNIQUE INDEX "deal_stages_organization_id_key_key" ON "deal_stages" ("organization_id", "key");
CREATE INDEX "deal_stages_organization_id_sort_order_idx" ON "deal_stages" ("organization_id", "sort_order");
ALTER TABLE ONLY "deals" ADD CONSTRAINT "deals_pkey" PRIMARY KEY (id);
CREATE INDEX "deals_organization_id_status_stage_id_idx" ON "deals" ("organization_id", "status", "stage_id");
CREATE INDEX "deals_organization_id_client_id_idx" ON "deals" ("organization_id", "client_id");
CREATE INDEX "deals_organization_id_owner_user_id_idx" ON "deals" ("organization_id", "owner_user_id");
CREATE INDEX "deals_organization_id_expected_close_date_idx" ON "deals" ("organization_id", "expected_close_date");
CREATE INDEX "deals_organization_id_won_at_idx" ON "deals" ("organization_id", "won_at");
CREATE INDEX "deals_organization_id_created_at_idx" ON "deals" ("organization_id", "created_at" DESC);
ALTER TABLE ONLY "deal_service_items" ADD CONSTRAINT "deal_service_items_pkey" PRIMARY KEY (id);
CREATE INDEX "deal_service_items_organization_id_deal_id_idx" ON "deal_service_items" ("organization_id", "deal_id");
ALTER TABLE ONLY "deal_team_members" ADD CONSTRAINT "deal_team_members_pkey" PRIMARY KEY (id);
CREATE UNIQUE INDEX "deal_team_members_deal_id_user_id_key" ON "deal_team_members" ("deal_id", "user_id");
CREATE INDEX "deal_team_members_organization_id_user_id_idx" ON "deal_team_members" ("organization_id", "user_id");
ALTER TABLE ONLY "deal_stage_history" ADD CONSTRAINT "deal_stage_history_pkey" PRIMARY KEY (id);
CREATE INDEX "deal_stage_history_organization_id_deal_id_changed_at_idx" ON "deal_stage_history" ("organization_id", "deal_id", "changed_at" DESC);
ALTER TABLE ONLY "proposal_templates" ADD CONSTRAINT "proposal_templates_pkey" PRIMARY KEY (id);
CREATE INDEX "proposal_templates_organization_id_is_active_idx" ON "proposal_templates" ("organization_id", "is_active");
ALTER TABLE ONLY "proposals" ADD CONSTRAINT "proposals_pkey" PRIMARY KEY (id);
CREATE UNIQUE INDEX "proposals_organization_id_number_key" ON "proposals" ("organization_id", "number");
CREATE INDEX "proposals_organization_id_status_idx" ON "proposals" ("organization_id", "status");
CREATE INDEX "proposals_organization_id_client_id_idx" ON "proposals" ("organization_id", "client_id");
CREATE INDEX "proposals_organization_id_deal_id_idx" ON "proposals" ("organization_id", "deal_id");
CREATE INDEX "proposals_organization_id_expiry_date_idx" ON "proposals" ("organization_id", "expiry_date");
CREATE INDEX "proposals_organization_id_created_at_idx" ON "proposals" ("organization_id", "created_at" DESC);
ALTER TABLE ONLY "proposal_items" ADD CONSTRAINT "proposal_items_pkey" PRIMARY KEY (id);
CREATE INDEX "proposal_items_organization_id_proposal_id_sort_order_idx" ON "proposal_items" ("organization_id", "proposal_id", "sort_order");
ALTER TABLE ONLY "proposal_versions" ADD CONSTRAINT "proposal_versions_pkey" PRIMARY KEY (id);
CREATE UNIQUE INDEX "proposal_versions_proposal_id_version_key" ON "proposal_versions" ("proposal_id", "version");
CREATE INDEX "proposal_versions_organization_id_proposal_id_idx" ON "proposal_versions" ("organization_id", "proposal_id");
ALTER TABLE ONLY "proposal_comments" ADD CONSTRAINT "proposal_comments_pkey" PRIMARY KEY (id);
CREATE INDEX "proposal_comments_organization_id_proposal_id_created_at_idx" ON "proposal_comments" ("organization_id", "proposal_id", "created_at");
ALTER TABLE ONLY "proposal_share_links" ADD CONSTRAINT "proposal_share_links_pkey" PRIMARY KEY (id);
CREATE INDEX "proposal_share_links_organization_id_proposal_id_idx" ON "proposal_share_links" ("organization_id", "proposal_id");
CREATE UNIQUE INDEX "proposal_share_links_token_hash_key" ON "proposal_share_links" ("token_hash");
ALTER TABLE ONLY "proposal_views" ADD CONSTRAINT "proposal_views_pkey" PRIMARY KEY (id);
CREATE INDEX "proposal_views_organization_id_proposal_id_viewed_at_idx" ON "proposal_views" ("organization_id", "proposal_id", "viewed_at" DESC);
ALTER TABLE ONLY "proposal_events" ADD CONSTRAINT "proposal_events_pkey" PRIMARY KEY (id);
CREATE INDEX "proposal_events_organization_id_proposal_id_created_at_idx" ON "proposal_events" ("organization_id", "proposal_id", "created_at" DESC);
ALTER TABLE ONLY "contract_templates" ADD CONSTRAINT "contract_templates_pkey" PRIMARY KEY (id);
CREATE INDEX "contract_templates_organization_id_is_active_idx" ON "contract_templates" ("organization_id", "is_active");
ALTER TABLE ONLY "contract_clauses" ADD CONSTRAINT "contract_clauses_pkey" PRIMARY KEY (id);
CREATE INDEX "contract_clauses_organization_id_is_active_idx" ON "contract_clauses" ("organization_id", "is_active");
ALTER TABLE ONLY "contracts" ADD CONSTRAINT "contracts_pkey" PRIMARY KEY (id);
CREATE UNIQUE INDEX "contracts_organization_id_number_key" ON "contracts" ("organization_id", "number");
CREATE INDEX "contracts_organization_id_status_idx" ON "contracts" ("organization_id", "status");
CREATE INDEX "contracts_organization_id_client_id_idx" ON "contracts" ("organization_id", "client_id");
CREATE INDEX "contracts_organization_id_renewal_date_idx" ON "contracts" ("organization_id", "renewal_date");
CREATE INDEX "contracts_organization_id_end_date_idx" ON "contracts" ("organization_id", "end_date");
ALTER TABLE ONLY "contract_versions" ADD CONSTRAINT "contract_versions_pkey" PRIMARY KEY (id);
CREATE UNIQUE INDEX "contract_versions_contract_id_version_key" ON "contract_versions" ("contract_id", "version");
CREATE INDEX "contract_versions_organization_id_contract_id_idx" ON "contract_versions" ("organization_id", "contract_id");
ALTER TABLE ONLY "onboarding_templates" ADD CONSTRAINT "onboarding_templates_pkey" PRIMARY KEY (id);
CREATE INDEX "onboarding_templates_organization_id_is_active_idx" ON "onboarding_templates" ("organization_id", "is_active");
ALTER TABLE ONLY "onboarding_template_items" ADD CONSTRAINT "onboarding_template_items_pkey" PRIMARY KEY (id);
CREATE INDEX "onboarding_template_items_organization_id_template_id_sort_order_idx" ON "onboarding_template_items" ("organization_id", "template_id", "sort_order");
ALTER TABLE ONLY "client_onboardings" ADD CONSTRAINT "client_onboardings_pkey" PRIMARY KEY (id);
CREATE INDEX "client_onboardings_organization_id_status_idx" ON "client_onboardings" ("organization_id", "status");
CREATE INDEX "client_onboardings_organization_id_client_id_idx" ON "client_onboardings" ("organization_id", "client_id");
ALTER TABLE ONLY "onboarding_items" ADD CONSTRAINT "onboarding_items_pkey" PRIMARY KEY (id);
CREATE INDEX "onboarding_items_organization_id_onboarding_id_sort_order_idx" ON "onboarding_items" ("organization_id", "onboarding_id", "sort_order");
CREATE INDEX "onboarding_items_organization_id_status_due_date_idx" ON "onboarding_items" ("organization_id", "status", "due_date");
ALTER TABLE ONLY "delivery_handoffs" ADD CONSTRAINT "delivery_handoffs_pkey" PRIMARY KEY (id);
CREATE INDEX "delivery_handoffs_organization_id_status_idx" ON "delivery_handoffs" ("organization_id", "status");
CREATE INDEX "delivery_handoffs_organization_id_client_id_idx" ON "delivery_handoffs" ("organization_id", "client_id");
CREATE UNIQUE INDEX "delivery_handoffs_deal_id_key" ON "delivery_handoffs" ("deal_id");
ALTER TABLE ONLY "handoff_items" ADD CONSTRAINT "handoff_items_pkey" PRIMARY KEY (id);
CREATE INDEX "handoff_items_organization_id_handoff_id_sort_order_idx" ON "handoff_items" ("organization_id", "handoff_id", "sort_order");
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "clients" ADD CONSTRAINT "clients_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "clients" ADD CONSTRAINT "clients_merged_into_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "client_contacts" ADD CONSTRAINT "client_contacts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "client_contacts" ADD CONSTRAINT "client_contacts_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "client_activities" ADD CONSTRAINT "client_activities_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "client_activities" ADD CONSTRAINT "client_activities_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "client_activities" ADD CONSTRAINT "client_activities_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "deals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "client_activities" ADD CONSTRAINT "client_activities_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "client_activities" ADD CONSTRAINT "client_activities_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_categories" ADD CONSTRAINT "service_categories_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "services" ADD CONSTRAINT "services_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "services" ADD CONSTRAINT "services_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "service_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "service_addons" ADD CONSTRAINT "service_addons_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_addons" ADD CONSTRAINT "service_addons_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_packages" ADD CONSTRAINT "service_packages_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_package_items" ADD CONSTRAINT "service_package_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_package_items" ADD CONSTRAINT "service_package_items_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "service_packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "service_package_items" ADD CONSTRAINT "service_package_items_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deal_stages" ADD CONSTRAINT "deal_stages_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deals" ADD CONSTRAINT "deals_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deals" ADD CONSTRAINT "deals_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deals" ADD CONSTRAINT "deals_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "deal_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deal_service_items" ADD CONSTRAINT "deal_service_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deal_service_items" ADD CONSTRAINT "deal_service_items_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "deals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "deal_service_items" ADD CONSTRAINT "deal_service_items_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "deal_team_members" ADD CONSTRAINT "deal_team_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deal_team_members" ADD CONSTRAINT "deal_team_members_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "deals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "deal_stage_history" ADD CONSTRAINT "deal_stage_history_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deal_stage_history" ADD CONSTRAINT "deal_stage_history_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "deals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deal_stage_history" ADD CONSTRAINT "deal_stage_history_from_stage_id_fkey" FOREIGN KEY ("from_stage_id") REFERENCES "deal_stages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "deal_stage_history" ADD CONSTRAINT "deal_stage_history_to_stage_id_fkey" FOREIGN KEY ("to_stage_id") REFERENCES "deal_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposal_templates" ADD CONSTRAINT "proposal_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "deals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "client_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "proposal_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "proposal_items" ADD CONSTRAINT "proposal_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposal_items" ADD CONSTRAINT "proposal_items_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "proposal_items" ADD CONSTRAINT "proposal_items_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "proposal_items" ADD CONSTRAINT "proposal_items_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "service_packages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "proposal_versions" ADD CONSTRAINT "proposal_versions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposal_versions" ADD CONSTRAINT "proposal_versions_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposal_comments" ADD CONSTRAINT "proposal_comments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposal_comments" ADD CONSTRAINT "proposal_comments_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposal_share_links" ADD CONSTRAINT "proposal_share_links_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposal_share_links" ADD CONSTRAINT "proposal_share_links_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposal_views" ADD CONSTRAINT "proposal_views_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposal_views" ADD CONSTRAINT "proposal_views_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposal_events" ADD CONSTRAINT "proposal_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "proposal_events" ADD CONSTRAINT "proposal_events_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contract_clauses" ADD CONSTRAINT "contract_clauses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "deals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "contract_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_signatory_contact_id_fkey" FOREIGN KEY ("signatory_contact_id") REFERENCES "client_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "contract_versions" ADD CONSTRAINT "contract_versions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contract_versions" ADD CONSTRAINT "contract_versions_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "onboarding_templates" ADD CONSTRAINT "onboarding_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "onboarding_template_items" ADD CONSTRAINT "onboarding_template_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "onboarding_template_items" ADD CONSTRAINT "onboarding_template_items_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "onboarding_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "client_onboardings" ADD CONSTRAINT "client_onboardings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "client_onboardings" ADD CONSTRAINT "client_onboardings_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "client_onboardings" ADD CONSTRAINT "client_onboardings_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "deals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "client_onboardings" ADD CONSTRAINT "client_onboardings_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "onboarding_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "onboarding_items" ADD CONSTRAINT "onboarding_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "onboarding_items" ADD CONSTRAINT "onboarding_items_onboarding_id_fkey" FOREIGN KEY ("onboarding_id") REFERENCES "client_onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delivery_handoffs" ADD CONSTRAINT "delivery_handoffs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "delivery_handoffs" ADD CONSTRAINT "delivery_handoffs_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "delivery_handoffs" ADD CONSTRAINT "delivery_handoffs_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "deals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "delivery_handoffs" ADD CONSTRAINT "delivery_handoffs_onboarding_id_fkey" FOREIGN KEY ("onboarding_id") REFERENCES "client_onboardings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "handoff_items" ADD CONSTRAINT "handoff_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "handoff_items" ADD CONSTRAINT "handoff_items_handoff_id_fkey" FOREIGN KEY ("handoff_id") REFERENCES "delivery_handoffs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Platform extensions for portal invitations and lead conversion links ---------
ALTER TABLE "organization_invitations" ADD COLUMN "client_company_id" UUID;
ALTER TABLE "leads" ADD COLUMN "converted_client_id" UUID;
ALTER TABLE "leads" ADD COLUMN "converted_deal_id" UUID;

-- =============================================================================
-- ScaleOn OS Phase 2B tenant hardening
-- =============================================================================
DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'sales_settings',
    'clients',
    'client_contacts',
    'client_activities',
    'client_documents',
    'service_categories',
    'services',
    'service_addons',
    'service_packages',
    'service_package_items',
    'deal_stages',
    'deals',
    'deal_service_items',
    'deal_team_members',
    'deal_stage_history',
    'proposal_templates',
    'proposals',
    'proposal_items',
    'proposal_versions',
    'proposal_comments',
    'proposal_share_links',
    'proposal_views',
    'proposal_events',
    'contract_templates',
    'contract_clauses',
    'contracts',
    'contract_versions',
    'onboarding_templates',
    'onboarding_template_items',
    'client_onboardings',
    'onboarding_items',
    'delivery_handoffs',
    'handoff_items'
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

-- Proposal share tokens are only looked up by hash; never stored in plain text.
CREATE INDEX "proposal_share_links_token_hash_idx" ON "proposal_share_links" ("token_hash");

-- Guard: merged clients keep their row for history, so a merged-away client
-- can never become the target of a second merge.
ALTER TABLE "clients"
  ADD CONSTRAINT "clients_merged_into_not_self"
  CHECK ("merged_into_id" IS NULL OR "merged_into_id" <> "id");

-- Guard: monetary totals on proposals must never be negative.
ALTER TABLE "proposals"
  ADD CONSTRAINT "proposals_totals_non_negative"
  CHECK ("subtotal" >= 0 AND "discount_total" >= 0 AND "tax_total" >= 0 AND "total" >= 0);
