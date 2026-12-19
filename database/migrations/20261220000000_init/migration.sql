-- ScaleOn OS — initial database migration
-- Generated from database/schema (Prisma 7.10.1) with the hardening section appended.
-- Do not edit applied migrations; create a new one with `pnpm db:migrate:create <name>`.

CREATE TYPE public.actor_type AS ENUM (
    'user',
    'platform_admin',
    'system',
    'ai',
    'integration'
);
CREATE TYPE public.ai_message_role AS ENUM (
    'user',
    'assistant',
    'system',
    'tool'
);
CREATE TYPE public.ai_risk_level AS ENUM (
    'read',
    'draft',
    'write',
    'destructive'
);
CREATE TYPE public.ai_session_mode AS ENUM (
    'voice',
    'text'
);
CREATE TYPE public.ai_session_status AS ENUM (
    'active',
    'ended'
);
CREATE TYPE public.ai_tool_status AS ENUM (
    'pending',
    'awaiting_confirmation',
    'approved',
    'rejected',
    'executed',
    'failed'
);
CREATE TYPE public.assignment_scope_type AS ENUM (
    'organization',
    'department',
    'team',
    'self'
);
CREATE TYPE public.auth_token_purpose AS ENUM (
    'email_verification',
    'password_reset',
    'magic_link'
);
CREATE TYPE public.entitlement_source AS ENUM (
    'plan',
    'override',
    'trial'
);
CREATE TYPE public.file_status AS ENUM (
    'pending',
    'ready',
    'quarantined',
    'deleted'
);
CREATE TYPE public.file_visibility AS ENUM (
    'private',
    'organization',
    'client_portal'
);
CREATE TYPE public.integration_status AS ENUM (
    'connected',
    'disconnected',
    'error'
);
CREATE TYPE public.invitation_status AS ENUM (
    'pending',
    'accepted',
    'revoked',
    'expired'
);
CREATE TYPE public.job_status AS ENUM (
    'queued',
    'active',
    'completed',
    'failed',
    'cancelled',
    'dead_letter'
);
CREATE TYPE public.member_type AS ENUM (
    'internal',
    'client'
);
CREATE TYPE public.membership_status AS ENUM (
    'invited',
    'active',
    'suspended',
    'removed'
);
CREATE TYPE public.notification_channel AS ENUM (
    'in_app',
    'email'
);
CREATE TYPE public.notification_status AS ENUM (
    'unread',
    'read',
    'archived'
);
CREATE TYPE public.organization_status AS ENUM (
    'pending',
    'active',
    'suspended',
    'archived'
);
CREATE TYPE public.outbox_status AS ENUM (
    'pending',
    'processing',
    'published',
    'failed',
    'dead_letter'
);
CREATE TYPE public.permission_scope AS ENUM (
    'organization',
    'platform'
);
CREATE TYPE public.storage_provider AS ENUM (
    'local',
    's3'
);
CREATE TYPE public.subscription_status AS ENUM (
    'trialing',
    'active',
    'past_due',
    'cancelled',
    'suspended'
);
CREATE TYPE public.sync_run_status AS ENUM (
    'running',
    'completed',
    'failed'
);
CREATE TYPE public.user_status AS ENUM (
    'pending_verification',
    'active',
    'suspended',
    'deactivated'
);
CREATE TABLE public.ai_messages (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    session_id uuid NOT NULL,
    role public.ai_message_role NOT NULL,
    content text NOT NULL,
    audio_file_id uuid,
    tool_call_id character varying(120),
    token_count integer,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.ai_sessions (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    user_id uuid NOT NULL,
    title character varying(200),
    mode public.ai_session_mode DEFAULT 'text'::public.ai_session_mode NOT NULL,
    language character varying(35) DEFAULT 'en-IN'::character varying NOT NULL,
    status public.ai_session_status DEFAULT 'active'::public.ai_session_status NOT NULL,
    provider character varying(60),
    model character varying(120),
    config jsonb,
    started_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    ended_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);
CREATE TABLE public.ai_tool_executions (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    session_id uuid,
    message_id uuid,
    user_id uuid NOT NULL,
    tool_name character varying(120) NOT NULL,
    risk_level public.ai_risk_level NOT NULL,
    arguments jsonb,
    result_summary jsonb,
    status public.ai_tool_status DEFAULT 'pending'::public.ai_tool_status NOT NULL,
    permission_decision character varying(20),
    requires_confirmation boolean DEFAULT false NOT NULL,
    confirmed_by uuid,
    error_code character varying(80),
    duration_ms integer,
    started_at timestamp(6) with time zone,
    finished_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.audit_events (
    id uuid NOT NULL,
    organization_id uuid,
    actor_type public.actor_type NOT NULL,
    actor_user_id uuid,
    actor_ip character varying(64),
    actor_user_agent text,
    action character varying(120) NOT NULL,
    resource_type character varying(80) NOT NULL,
    resource_id character varying(120),
    before_state jsonb,
    after_state jsonb,
    metadata jsonb,
    request_id character varying(80),
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.auth_tokens (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    purpose public.auth_token_purpose NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    consumed_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.background_jobs (
    id uuid NOT NULL,
    organization_id uuid,
    queue_name character varying(60) NOT NULL,
    job_name character varying(120) NOT NULL,
    bull_job_id character varying(120),
    idempotency_key character varying(200),
    payload jsonb,
    status public.job_status DEFAULT 'queued'::public.job_status NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 5 NOT NULL,
    last_error text,
    scheduled_at timestamp(6) with time zone,
    started_at timestamp(6) with time zone,
    finished_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);
CREATE TABLE public.departments (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    name character varying(160) NOT NULL,
    code character varying(40) NOT NULL,
    parent_department_id uuid,
    manager_user_id uuid,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL,
    deleted_at timestamp(6) with time zone
);
CREATE TABLE public.features (
    id uuid NOT NULL,
    key character varying(120) NOT NULL,
    name character varying(160) NOT NULL,
    description text,
    category character varying(60) NOT NULL,
    default_enabled boolean DEFAULT false NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);
CREATE TABLE public.files (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    uploaded_by uuid,
    storage_provider public.storage_provider NOT NULL,
    bucket character varying(120),
    object_key text NOT NULL,
    original_name text NOT NULL,
    mime_type character varying(160) NOT NULL,
    size_bytes bigint NOT NULL,
    checksum_sha256 character(64),
    visibility public.file_visibility DEFAULT 'organization'::public.file_visibility NOT NULL,
    status public.file_status DEFAULT 'pending'::public.file_status NOT NULL,
    metadata jsonb,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL,
    deleted_at timestamp(6) with time zone
);
CREATE TABLE public.idempotency_keys (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    key character varying(200) NOT NULL,
    route character varying(200) NOT NULL,
    request_hash character(64) NOT NULL,
    response_status integer,
    response_body jsonb,
    resource_id character varying(120),
    expires_at timestamp(6) with time zone NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.integration_connections (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    provider_key character varying(60) NOT NULL,
    name character varying(120) NOT NULL,
    status public.integration_status DEFAULT 'disconnected'::public.integration_status NOT NULL,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    secret_ref character varying(200),
    encrypted_credentials text,
    scopes text[] DEFAULT ARRAY[]::text[],
    connected_by uuid,
    last_synced_at timestamp(6) with time zone,
    last_error text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL,
    deleted_at timestamp(6) with time zone
);
CREATE TABLE public.integration_sync_runs (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    status public.sync_run_status DEFAULT 'running'::public.sync_run_status NOT NULL,
    cursor text,
    stats jsonb,
    error_code character varying(80),
    error_message text,
    started_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    finished_at timestamp(6) with time zone
);
CREATE TABLE public.notifications (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    recipient_user_id uuid NOT NULL,
    type character varying(80) NOT NULL,
    title character varying(200) NOT NULL,
    body text NOT NULL,
    data jsonb,
    channel public.notification_channel DEFAULT 'in_app'::public.notification_channel NOT NULL,
    status public.notification_status DEFAULT 'unread'::public.notification_status NOT NULL,
    dedupe_key character varying(160),
    read_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.organization_feature_entitlements (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    feature_id uuid NOT NULL,
    enabled boolean NOT NULL,
    limit_value integer,
    source public.entitlement_source DEFAULT 'plan'::public.entitlement_source NOT NULL,
    expires_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);
CREATE TABLE public.organization_invitations (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    email character varying(320) NOT NULL,
    role_id uuid,
    department_id uuid,
    member_type public.member_type DEFAULT 'internal'::public.member_type NOT NULL,
    token_hash text NOT NULL,
    status public.invitation_status DEFAULT 'pending'::public.invitation_status NOT NULL,
    invited_by uuid,
    expires_at timestamp(6) with time zone NOT NULL,
    accepted_at timestamp(6) with time zone,
    accepted_by uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.organization_memberships (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    user_id uuid NOT NULL,
    member_type public.member_type DEFAULT 'internal'::public.member_type NOT NULL,
    client_company_id uuid,
    status public.membership_status DEFAULT 'invited'::public.membership_status NOT NULL,
    joined_at timestamp(6) with time zone,
    invited_by uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL,
    deleted_at timestamp(6) with time zone
);
CREATE TABLE public.organization_settings (
    organization_id uuid NOT NULL,
    timezone character varying(64) DEFAULT 'Asia/Kolkata'::character varying NOT NULL,
    locale character varying(35) DEFAULT 'en-IN'::character varying NOT NULL,
    currency character(3) DEFAULT 'INR'::bpchar NOT NULL,
    fiscal_year_start_month integer DEFAULT 4 NOT NULL,
    brand_name character varying(200),
    brand_primary_color character varying(9),
    brand_logo_file_id uuid,
    date_format character varying(40) DEFAULT 'dd MMM yyyy'::character varying NOT NULL,
    working_hours jsonb,
    notification_defaults jsonb,
    security_settings jsonb,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);
CREATE TABLE public.organization_subscriptions (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    plan_id uuid NOT NULL,
    status public.subscription_status NOT NULL,
    trial_ends_at timestamp(6) with time zone,
    current_period_start timestamp(6) with time zone,
    current_period_end timestamp(6) with time zone,
    cancel_at_period_end boolean DEFAULT false NOT NULL,
    provider_ref character varying(200),
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);
CREATE TABLE public.organizations (
    id uuid NOT NULL,
    name character varying(200) NOT NULL,
    slug character varying(80) NOT NULL,
    status public.organization_status DEFAULT 'pending'::public.organization_status NOT NULL,
    owner_user_id uuid NOT NULL,
    created_by uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL,
    deleted_at timestamp(6) with time zone
);
CREATE TABLE public.outbox_events (
    id uuid NOT NULL,
    organization_id uuid,
    event_type character varying(120) NOT NULL,
    event_version integer DEFAULT 1 NOT NULL,
    aggregate_type character varying(80) NOT NULL,
    aggregate_id text NOT NULL,
    payload jsonb NOT NULL,
    correlation_id character varying(80),
    causation_id character varying(80),
    occurred_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    status public.outbox_status DEFAULT 'pending'::public.outbox_status NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    processed_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.permissions (
    id uuid NOT NULL,
    key character varying(120) NOT NULL,
    scope public.permission_scope NOT NULL,
    domain character varying(60) NOT NULL,
    resource character varying(80) NOT NULL,
    action character varying(40) NOT NULL,
    description text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.plan_features (
    plan_id uuid NOT NULL,
    feature_id uuid NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    limit_value integer
);
CREATE TABLE public.plans (
    id uuid NOT NULL,
    key character varying(60) NOT NULL,
    name character varying(120) NOT NULL,
    description text,
    price_monthly numeric(18,4) NOT NULL,
    currency character(3) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    trial_days integer DEFAULT 14 NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);
CREATE TABLE public.platform_settings (
    key character varying(120) NOT NULL,
    value jsonb NOT NULL,
    description text,
    updated_by uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);
CREATE TABLE public.processed_events (
    consumer_name character varying(80) NOT NULL,
    event_id uuid NOT NULL,
    processed_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.role_permissions (
    role_id uuid NOT NULL,
    permission_id uuid NOT NULL,
    organization_id uuid,
    granted_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.roles (
    id uuid NOT NULL,
    organization_id uuid,
    scope public.permission_scope NOT NULL,
    key character varying(80) NOT NULL,
    name character varying(120) NOT NULL,
    description text,
    is_system boolean DEFAULT false NOT NULL,
    is_assignable boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL,
    deleted_at timestamp(6) with time zone
);
CREATE TABLE public.sessions (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    active_organization_id uuid,
    ip_address character varying(64),
    user_agent text,
    expires_at timestamp(6) with time zone NOT NULL,
    last_used_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    revoked_at timestamp(6) with time zone,
    revoke_reason character varying(200),
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.team_members (
    team_id uuid NOT NULL,
    user_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    added_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.teams (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    department_id uuid,
    name character varying(160) NOT NULL,
    description text,
    lead_user_id uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL,
    deleted_at timestamp(6) with time zone
);
CREATE TABLE public.user_auth_accounts (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    provider character varying(40) NOT NULL,
    provider_account_id character varying(200) NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE public.user_profiles (
    user_id uuid NOT NULL,
    first_name character varying(120) NOT NULL,
    last_name character varying(120) NOT NULL,
    phone character varying(32),
    job_title character varying(120),
    avatar_file_id uuid,
    locale character varying(35) DEFAULT 'en-IN'::character varying NOT NULL,
    timezone character varying(64) DEFAULT 'Asia/Kolkata'::character varying NOT NULL,
    preferences jsonb,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);
CREATE TABLE public.user_role_assignments (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    role_id uuid NOT NULL,
    organization_id uuid,
    scope_type public.assignment_scope_type DEFAULT 'organization'::public.assignment_scope_type NOT NULL,
    scope_id uuid,
    assigned_by uuid,
    assigned_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    expires_at timestamp(6) with time zone
);
CREATE TABLE public.users (
    id uuid NOT NULL,
    email character varying(320) NOT NULL,
    password_hash text,
    status public.user_status DEFAULT 'pending_verification'::public.user_status NOT NULL,
    email_verified_at timestamp(6) with time zone,
    last_login_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL,
    deleted_at timestamp(6) with time zone
);
ALTER TABLE ONLY public.ai_messages
    ADD CONSTRAINT ai_messages_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.ai_sessions
    ADD CONSTRAINT ai_sessions_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.ai_tool_executions
    ADD CONSTRAINT ai_tool_executions_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.background_jobs
    ADD CONSTRAINT background_jobs_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.features
    ADD CONSTRAINT features_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.files
    ADD CONSTRAINT files_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.integration_connections
    ADD CONSTRAINT integration_connections_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.integration_sync_runs
    ADD CONSTRAINT integration_sync_runs_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.organization_feature_entitlements
    ADD CONSTRAINT organization_feature_entitlements_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.organization_invitations
    ADD CONSTRAINT organization_invitations_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.organization_memberships
    ADD CONSTRAINT organization_memberships_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.organization_settings
    ADD CONSTRAINT organization_settings_pkey PRIMARY KEY (organization_id);
ALTER TABLE ONLY public.organization_subscriptions
    ADD CONSTRAINT organization_subscriptions_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.organizations
    ADD CONSTRAINT organizations_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.outbox_events
    ADD CONSTRAINT outbox_events_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.permissions
    ADD CONSTRAINT permissions_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.plan_features
    ADD CONSTRAINT plan_features_pkey PRIMARY KEY (plan_id, feature_id);
ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.platform_settings
    ADD CONSTRAINT platform_settings_pkey PRIMARY KEY (key);
ALTER TABLE ONLY public.processed_events
    ADD CONSTRAINT processed_events_pkey PRIMARY KEY (consumer_name, event_id);
ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (role_id, permission_id);
ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_pkey PRIMARY KEY (team_id, user_id);
ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.user_auth_accounts
    ADD CONSTRAINT user_auth_accounts_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_pkey PRIMARY KEY (user_id);
ALTER TABLE ONLY public.user_role_assignments
    ADD CONSTRAINT user_role_assignments_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);
CREATE INDEX ai_messages_organization_id_created_at_idx ON public.ai_messages USING btree (organization_id, created_at);
CREATE INDEX ai_messages_session_id_created_at_idx ON public.ai_messages USING btree (session_id, created_at);
CREATE INDEX ai_sessions_organization_id_created_at_idx ON public.ai_sessions USING btree (organization_id, created_at DESC);
CREATE INDEX ai_sessions_organization_id_user_id_started_at_idx ON public.ai_sessions USING btree (organization_id, user_id, started_at DESC);
CREATE INDEX ai_tool_executions_organization_id_created_at_idx ON public.ai_tool_executions USING btree (organization_id, created_at DESC);
CREATE INDEX audit_events_organization_id_created_at_idx ON public.audit_events USING btree (organization_id, created_at DESC);
CREATE INDEX audit_events_organization_id_resource_type_resource_id_idx ON public.audit_events USING btree (organization_id, resource_type, resource_id);
CREATE UNIQUE INDEX auth_tokens_token_hash_key ON public.auth_tokens USING btree (token_hash);
CREATE INDEX auth_tokens_user_id_purpose_idx ON public.auth_tokens USING btree (user_id, purpose);
CREATE INDEX background_jobs_organization_id_status_idx ON public.background_jobs USING btree (organization_id, status);
CREATE UNIQUE INDEX background_jobs_queue_name_idempotency_key_key ON public.background_jobs USING btree (queue_name, idempotency_key);
CREATE INDEX departments_organization_id_idx ON public.departments USING btree (organization_id);
CREATE UNIQUE INDEX features_key_key ON public.features USING btree (key);
CREATE UNIQUE INDEX files_object_key_key ON public.files USING btree (object_key);
CREATE INDEX files_organization_id_created_at_idx ON public.files USING btree (organization_id, created_at DESC);
CREATE INDEX idempotency_keys_expires_at_idx ON public.idempotency_keys USING btree (expires_at);
CREATE UNIQUE INDEX idempotency_keys_organization_id_key_route_key ON public.idempotency_keys USING btree (organization_id, key, route);
CREATE INDEX integration_connections_organization_id_idx ON public.integration_connections USING btree (organization_id);
CREATE INDEX integration_sync_runs_organization_id_connection_id_started_idx ON public.integration_sync_runs USING btree (organization_id, connection_id, started_at DESC);
CREATE INDEX notifications_organization_id_created_at_idx ON public.notifications USING btree (organization_id, created_at DESC);
CREATE INDEX notifications_recipient_user_id_status_created_at_idx ON public.notifications USING btree (recipient_user_id, status, created_at DESC);
CREATE UNIQUE INDEX organization_feature_entitlements_organization_id_feature_i_key ON public.organization_feature_entitlements USING btree (organization_id, feature_id);
CREATE INDEX organization_invitations_organization_id_status_idx ON public.organization_invitations USING btree (organization_id, status);
CREATE UNIQUE INDEX organization_invitations_token_hash_key ON public.organization_invitations USING btree (token_hash);
CREATE UNIQUE INDEX organization_memberships_organization_id_user_id_key ON public.organization_memberships USING btree (organization_id, user_id);
CREATE INDEX organization_memberships_user_id_status_idx ON public.organization_memberships USING btree (user_id, status);
CREATE INDEX organization_subscriptions_organization_id_status_idx ON public.organization_subscriptions USING btree (organization_id, status);
CREATE INDEX organizations_status_idx ON public.organizations USING btree (status);
CREATE INDEX outbox_events_organization_id_event_type_idx ON public.outbox_events USING btree (organization_id, event_type);
CREATE INDEX outbox_events_status_occurred_at_idx ON public.outbox_events USING btree (status, occurred_at);
CREATE UNIQUE INDEX permissions_key_key ON public.permissions USING btree (key);
CREATE INDEX permissions_scope_idx ON public.permissions USING btree (scope);
CREATE UNIQUE INDEX plans_key_key ON public.plans USING btree (key);
CREATE INDEX role_permissions_organization_id_idx ON public.role_permissions USING btree (organization_id);
CREATE INDEX roles_organization_id_idx ON public.roles USING btree (organization_id);
CREATE UNIQUE INDEX sessions_token_hash_key ON public.sessions USING btree (token_hash);
CREATE INDEX sessions_user_id_revoked_at_idx ON public.sessions USING btree (user_id, revoked_at);
CREATE INDEX team_members_organization_id_idx ON public.team_members USING btree (organization_id);
CREATE INDEX team_members_user_id_idx ON public.team_members USING btree (user_id);
CREATE INDEX teams_organization_id_idx ON public.teams USING btree (organization_id);
CREATE UNIQUE INDEX user_auth_accounts_provider_provider_account_id_key ON public.user_auth_accounts USING btree (provider, provider_account_id);
CREATE INDEX user_auth_accounts_user_id_idx ON public.user_auth_accounts USING btree (user_id);
CREATE INDEX user_role_assignments_role_id_idx ON public.user_role_assignments USING btree (role_id);
CREATE INDEX user_role_assignments_user_id_organization_id_idx ON public.user_role_assignments USING btree (user_id, organization_id);
ALTER TABLE ONLY public.ai_messages
    ADD CONSTRAINT ai_messages_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.ai_messages
    ADD CONSTRAINT ai_messages_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.ai_sessions(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ONLY public.ai_sessions
    ADD CONSTRAINT ai_sessions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.ai_tool_executions
    ADD CONSTRAINT ai_tool_executions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.ai_tool_executions
    ADD CONSTRAINT ai_tool_executions_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.ai_sessions(id) ON UPDATE CASCADE ON DELETE SET NULL;
ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.auth_tokens
    ADD CONSTRAINT auth_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ONLY public.background_jobs
    ADD CONSTRAINT background_jobs_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_parent_department_id_fkey FOREIGN KEY (parent_department_id) REFERENCES public.departments(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.files
    ADD CONSTRAINT files_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.integration_connections
    ADD CONSTRAINT integration_connections_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.integration_sync_runs
    ADD CONSTRAINT integration_sync_runs_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES public.integration_connections(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ONLY public.integration_sync_runs
    ADD CONSTRAINT integration_sync_runs_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.organization_feature_entitlements
    ADD CONSTRAINT organization_feature_entitlements_feature_id_fkey FOREIGN KEY (feature_id) REFERENCES public.features(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.organization_feature_entitlements
    ADD CONSTRAINT organization_feature_entitlements_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.organization_invitations
    ADD CONSTRAINT organization_invitations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.organization_memberships
    ADD CONSTRAINT organization_memberships_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.organization_memberships
    ADD CONSTRAINT organization_memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.organization_settings
    ADD CONSTRAINT organization_settings_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.organization_subscriptions
    ADD CONSTRAINT organization_subscriptions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.organization_subscriptions
    ADD CONSTRAINT organization_subscriptions_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.outbox_events
    ADD CONSTRAINT outbox_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.plan_features
    ADD CONSTRAINT plan_features_feature_id_fkey FOREIGN KEY (feature_id) REFERENCES public.features(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.plan_features
    ADD CONSTRAINT plan_features_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES public.permissions(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.teams(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_department_id_fkey FOREIGN KEY (department_id) REFERENCES public.departments(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.user_auth_accounts
    ADD CONSTRAINT user_auth_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ONLY public.user_role_assignments
    ADD CONSTRAINT user_role_assignments_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.user_role_assignments
    ADD CONSTRAINT user_role_assignments_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE ONLY public.user_role_assignments
    ADD CONSTRAINT user_role_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

-- =============================================================================
-- ScaleOn OS hardening (appended to the Prisma-generated DDL)
--   1. Case-insensitive unique email address
--   2. Partial unique indexes for soft-deleted records
--   3. CHECK constraints for scope/tenancy consistency
--   4. Append-only audit trail
--   5. Row Level Security (forced) on every tenant-owned table
--   6. Cursor-pagination indexes (created_at DESC, id DESC)
-- =============================================================================

-- 1. Case-insensitive unique email address -----------------------------------
CREATE UNIQUE INDEX "users_email_lower_key" ON "users" (lower("email"));

-- 2. Partial unique indexes for soft-deleted records -------------------------
CREATE UNIQUE INDEX "organizations_slug_active_key"
  ON "organizations" ("slug") WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX "roles_org_key_active_key"
  ON "roles" (COALESCE("organization_id", '00000000-0000-0000-0000-000000000000'::uuid), "key")
  WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX "departments_org_code_active_key"
  ON "departments" ("organization_id", "code") WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX "teams_org_name_active_key"
  ON "teams" ("organization_id", "name") WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX "integration_connections_org_provider_name_active_key"
  ON "integration_connections" ("organization_id", "provider_key", "name")
  WHERE "deleted_at" IS NULL;

-- 3. CHECK constraints -------------------------------------------------------
ALTER TABLE "roles"
  ADD CONSTRAINT "roles_scope_organization_check"
  CHECK (("scope" = 'platform') = ("organization_id" IS NULL));

ALTER TABLE "user_role_assignments"
  ADD CONSTRAINT "user_role_assignments_scope_check"
  CHECK (("scope_type" = 'organization') = ("scope_id" IS NULL));

ALTER TABLE "files"
  ADD CONSTRAINT "files_size_bytes_check"
  CHECK ("size_bytes" >= 0);

-- 4. Append-only audit trail -------------------------------------------------
CREATE OR REPLACE FUNCTION "prevent_audit_event_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "audit_events_immutable"
  BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "prevent_audit_event_mutation"();

-- 5. Row Level Security (forced) ---------------------------------------------
-- Tenant context is set per transaction by withTenant():
--   SELECT set_config('app.current_org_id', '<uuid>', true)
-- Platform operations (seeds, platform admin) opt out explicitly:
--   SELECT set_config('app.bypass_rls', 'on', true)
-- FORCE ROW LEVEL SECURITY makes the policies apply to the table owner too.

-- organizations: the tenant key is the primary key column "id".
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organizations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "organizations_tenant_isolation" ON "organizations"
  USING (
    "id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
  )
  WITH CHECK (
    "id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
  );

-- organization_settings: tenant key is "organization_id" (also the primary key).
ALTER TABLE "organization_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organization_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "organization_settings_tenant_isolation" ON "organization_settings"
  USING (
    "organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid
    OR COALESCE(current_setting('app.bypass_rls', true), 'off') = 'on'
  );

-- Remaining tenant tables share the same "organization_id" policy.
DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'organization_memberships',
    'organization_invitations',
    'departments',
    'teams',
    'team_members',
    'roles',
    'role_permissions',
    'user_role_assignments',
    'organization_subscriptions',
    'organization_feature_entitlements',
    'audit_events',
    'notifications',
    'files',
    'integration_connections',
    'integration_sync_runs',
    'background_jobs',
    'outbox_events',
    'idempotency_keys',
    'ai_sessions',
    'ai_messages',
    'ai_tool_executions'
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

-- 6. Cursor-pagination indexes (created_at DESC, id DESC) --------------------
CREATE INDEX "notifications_org_created_id_idx"
  ON "notifications" ("organization_id", "created_at" DESC, "id" DESC);
CREATE INDEX "files_org_created_id_idx"
  ON "files" ("organization_id", "created_at" DESC, "id" DESC);
CREATE INDEX "ai_sessions_org_created_id_idx"
  ON "ai_sessions" ("organization_id", "created_at" DESC, "id" DESC);
CREATE INDEX "audit_events_org_created_id_idx"
  ON "audit_events" ("organization_id", "created_at" DESC, "id" DESC);
