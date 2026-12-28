-- Name: FinanceWebhookStatus; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public."FinanceWebhookStatus" AS ENUM (
    'received',
    'processed',
    'ignored',
    'failed',
    'invalid_signature'
);



--
-- Name: finance_approval_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_approval_status AS ENUM (
    'pending',
    'approved',
    'rejected',
    'processed',
    'failed',
    'skipped',
    'cancelled'
);



--
-- Name: finance_credit_note_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_credit_note_status AS ENUM (
    'draft',
    'pending_approval',
    'issued',
    'applied',
    'void'
);



--
-- Name: finance_document_kind; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_document_kind AS ENUM (
    'invoice',
    'payment_receipt',
    'credit_note',
    'vendor_bill',
    'expense_receipt',
    'reimbursement',
    'financial_statement',
    'tax_document'
);



--
-- Name: finance_expense_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_expense_status AS ENUM (
    'draft',
    'submitted',
    'info_requested',
    'approved',
    'rejected',
    'reimbursed',
    'cancelled'
);



--
-- Name: finance_gateway_mode; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_gateway_mode AS ENUM (
    'test',
    'live'
);



--
-- Name: finance_gateway_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_gateway_status AS ENUM (
    'connected',
    'error',
    'disabled'
);



--
-- Name: finance_invoice_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_invoice_status AS ENUM (
    'draft',
    'pending_approval',
    'issued',
    'partially_paid',
    'paid',
    'overdue',
    'cancelled',
    'void'
);



--
-- Name: finance_payment_method; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_payment_method AS ENUM (
    'bank_transfer',
    'upi',
    'cash',
    'card',
    'payment_gateway',
    'other'
);



--
-- Name: finance_payment_source; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_payment_source AS ENUM (
    'manual',
    'gateway'
);



--
-- Name: finance_payment_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_payment_status AS ENUM (
    'recorded',
    'pending_verification',
    'failed',
    'refunded',
    'partially_refunded',
    'reversed'
);



--
-- Name: finance_recurring_frequency; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_recurring_frequency AS ENUM (
    'weekly',
    'monthly',
    'quarterly',
    'semi_annual',
    'annual',
    'custom'
);



--
-- Name: finance_recurring_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_recurring_status AS ENUM (
    'active',
    'paused',
    'completed',
    'cancelled'
);



--
-- Name: finance_reimbursement_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_reimbursement_status AS ENUM (
    'pending',
    'approved',
    'paid',
    'rejected',
    'cancelled'
);



--
-- Name: finance_transaction_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_transaction_status AS ENUM (
    'created',
    'pending',
    'succeeded',
    'failed',
    'cancelled',
    'refunded'
);



--
-- Name: finance_vendor_bill_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.finance_vendor_bill_status AS ENUM (
    'draft',
    'pending_approval',
    'approved',
    'partially_paid',
    'paid',
    'overdue',
    'cancelled',
    'void'
);



--
-- Name: finance_approval_policies; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_approval_policies (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    workflow_type character varying(60) NOT NULL,
    name character varying(160) NOT NULL,
    levels integer DEFAULT 1 NOT NULL,
    min_amount numeric(18,4),
    max_amount numeric(18,4),
    department_id uuid,
    require_independent_approver boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_approvals; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_approvals (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    workflow_type character varying(60) NOT NULL,
    entity_type character varying(60) NOT NULL,
    entity_id uuid NOT NULL,
    level integer DEFAULT 1 NOT NULL,
    status public.finance_approval_status DEFAULT 'pending'::public.finance_approval_status NOT NULL,
    comment text,
    decided_by uuid,
    decided_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);



--
-- Name: finance_credit_note_items; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_credit_note_items (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    credit_note_id uuid NOT NULL,
    description text NOT NULL,
    quantity numeric(14,4) NOT NULL,
    unit_price numeric(18,4) NOT NULL,
    tax_rate_percent numeric(9,4) DEFAULT 0 NOT NULL,
    net_amount numeric(18,4) NOT NULL,
    tax_amount numeric(18,4) NOT NULL,
    total_amount numeric(18,4) NOT NULL
);



--
-- Name: finance_credit_notes; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_credit_notes (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    credit_note_number character varying(60) NOT NULL,
    invoice_id uuid NOT NULL,
    client_id uuid,
    status public.finance_credit_note_status DEFAULT 'draft'::public.finance_credit_note_status NOT NULL,
    currency character(3) NOT NULL,
    issue_date date NOT NULL,
    subtotal numeric(18,4) DEFAULT 0 NOT NULL,
    tax_total numeric(18,4) DEFAULT 0 NOT NULL,
    total numeric(18,4) DEFAULT 0 NOT NULL,
    applied_amount numeric(18,4) DEFAULT 0 NOT NULL,
    reason text NOT NULL,
    notes text,
    created_by uuid NOT NULL,
    approved_by uuid,
    issued_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_documents; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_documents (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    kind public.finance_document_kind NOT NULL,
    file_id uuid,
    number character varying(80),
    invoice_id uuid,
    payment_id uuid,
    credit_note_id uuid,
    vendor_id uuid,
    vendor_bill_id uuid,
    expense_id uuid,
    reimbursement_id uuid,
    metadata jsonb,
    created_by uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);



--
-- Name: finance_expense_categories; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_expense_categories (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    description character varying(500),
    is_default boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_expenses; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_expenses (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    expense_number character varying(60) NOT NULL,
    title character varying(200) NOT NULL,
    description text,
    category_id uuid NOT NULL,
    amount numeric(18,4) NOT NULL,
    currency character(3) NOT NULL,
    exchange_rate numeric(18,8) DEFAULT 1 NOT NULL,
    expense_date date NOT NULL,
    payment_method public.finance_payment_method NOT NULL,
    method_label character varying(80),
    vendor_id uuid,
    vendor_bill_id uuid,
    recipient_name character varying(200),
    department_id uuid,
    project_id uuid,
    submitted_by uuid NOT NULL,
    receipt_file_id uuid,
    status public.finance_expense_status DEFAULT 'draft'::public.finance_expense_status NOT NULL,
    is_reimbursable boolean DEFAULT false NOT NULL,
    reimbursement_id uuid,
    recurring_expense_id uuid,
    internal_notes text,
    submitted_at timestamp(6) with time zone,
    reviewed_by uuid,
    reviewed_at timestamp(6) with time zone,
    decision_comment text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_gateway_connections; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_gateway_connections (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    provider character varying(60) NOT NULL,
    display_name character varying(120) NOT NULL,
    mode public.finance_gateway_mode DEFAULT 'test'::public.finance_gateway_mode NOT NULL,
    status public.finance_gateway_status DEFAULT 'disabled'::public.finance_gateway_status NOT NULL,
    is_enabled boolean DEFAULT false NOT NULL,
    credentials_encrypted text NOT NULL,
    config jsonb,
    last_verified_at timestamp(6) with time zone,
    last_error text,
    created_by uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_invoice_events; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_invoice_events (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    event_type character varying(60) NOT NULL,
    actor_user_id uuid,
    metadata jsonb,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);



--
-- Name: finance_invoice_items; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_invoice_items (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    service_id uuid,
    description text NOT NULL,
    quantity numeric(14,4) NOT NULL,
    unit_price numeric(18,4) NOT NULL,
    discount_percent numeric(9,4) DEFAULT 0 NOT NULL,
    tax_rate_percent numeric(9,4) DEFAULT 0 NOT NULL,
    tax_name character varying(60),
    tax_inclusive boolean DEFAULT false NOT NULL,
    gross_amount numeric(18,4) NOT NULL,
    discount_amount numeric(18,4) NOT NULL,
    net_amount numeric(18,4) NOT NULL,
    tax_amount numeric(18,4) NOT NULL,
    total_amount numeric(18,4) NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);



--
-- Name: finance_invoice_revisions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_invoice_revisions (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    revision integer NOT NULL,
    snapshot jsonb NOT NULL,
    changed_by uuid NOT NULL,
    reason text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);



--
-- Name: finance_invoices; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_invoices (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    invoice_number character varying(60) NOT NULL,
    status public.finance_invoice_status DEFAULT 'draft'::public.finance_invoice_status NOT NULL,
    client_id uuid,
    project_id uuid,
    deal_id uuid,
    proposal_id uuid,
    contract_id uuid,
    milestone_id uuid,
    recurring_invoice_id uuid,
    parent_invoice_id uuid,
    source_type character varying(40),
    source_id uuid,
    currency character(3) NOT NULL,
    exchange_rate numeric(18,8) DEFAULT 1 NOT NULL,
    issue_date date NOT NULL,
    due_date date NOT NULL,
    payment_terms_days integer DEFAULT 15 NOT NULL,
    subtotal numeric(18,4) DEFAULT 0 NOT NULL,
    discount_total numeric(18,4) DEFAULT 0 NOT NULL,
    tax_total numeric(18,4) DEFAULT 0 NOT NULL,
    total numeric(18,4) DEFAULT 0 NOT NULL,
    amount_paid numeric(18,4) DEFAULT 0 NOT NULL,
    amount_credited numeric(18,4) DEFAULT 0 NOT NULL,
    balance_due numeric(18,4) DEFAULT 0 NOT NULL,
    notes text,
    terms text,
    internal_notes text,
    revision integer DEFAULT 1 NOT NULL,
    created_by uuid NOT NULL,
    approved_by uuid,
    approved_at timestamp(6) with time zone,
    issued_at timestamp(6) with time zone,
    paid_at timestamp(6) with time zone,
    cancelled_at timestamp(6) with time zone,
    cancel_reason text,
    voided_at timestamp(6) with time zone,
    void_reason text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_payments; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_payments (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    receipt_number character varying(60) NOT NULL,
    invoice_id uuid,
    client_id uuid,
    project_id uuid,
    amount numeric(18,4) NOT NULL,
    currency character(3) NOT NULL,
    method public.finance_payment_method NOT NULL,
    method_label character varying(80),
    reference_number character varying(160),
    payment_date date NOT NULL,
    notes text,
    status public.finance_payment_status DEFAULT 'recorded'::public.finance_payment_status NOT NULL,
    source public.finance_payment_source DEFAULT 'manual'::public.finance_payment_source NOT NULL,
    is_manual_entry boolean DEFAULT true NOT NULL,
    recorded_by uuid,
    connection_id uuid,
    provider_transaction_id character varying(200),
    idempotency_key character varying(160),
    verified_at timestamp(6) with time zone,
    verified_by uuid,
    failure_reason text,
    reversal_of_payment_id uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_recurring_expenses; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_recurring_expenses (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    title character varying(200) NOT NULL,
    description text,
    category_id uuid NOT NULL,
    amount numeric(18,4) NOT NULL,
    currency character(3) NOT NULL,
    vendor_id uuid,
    department_id uuid,
    project_id uuid,
    frequency public.finance_recurring_frequency DEFAULT 'monthly'::public.finance_recurring_frequency NOT NULL,
    custom_interval_days integer,
    start_date date NOT NULL,
    end_date date,
    next_run_date date NOT NULL,
    status public.finance_recurring_status DEFAULT 'active'::public.finance_recurring_status NOT NULL,
    created_by uuid NOT NULL,
    last_run_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_recurring_invoices; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_recurring_invoices (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    name character varying(160) NOT NULL,
    client_id uuid NOT NULL,
    project_id uuid,
    frequency public.finance_recurring_frequency NOT NULL,
    custom_interval_days integer,
    start_date date NOT NULL,
    end_date date,
    next_billing_date date NOT NULL,
    status public.finance_recurring_status DEFAULT 'active'::public.finance_recurring_status NOT NULL,
    currency character(3) NOT NULL,
    template jsonb NOT NULL,
    auto_issue boolean DEFAULT false NOT NULL,
    reminder_days_before integer DEFAULT 3 NOT NULL,
    last_generated_at timestamp(6) with time zone,
    last_invoice_id uuid,
    generated_count integer DEFAULT 0 NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_refunds; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_refunds (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    payment_id uuid NOT NULL,
    invoice_id uuid,
    amount numeric(18,4) NOT NULL,
    currency character(3) NOT NULL,
    reason text NOT NULL,
    status public.finance_approval_status DEFAULT 'pending'::public.finance_approval_status NOT NULL,
    requested_by uuid NOT NULL,
    approved_by uuid,
    approved_at timestamp(6) with time zone,
    processed_at timestamp(6) with time zone,
    provider_refund_id character varying(200),
    notes text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_reimbursements; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_reimbursements (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    reimbursement_number character varying(60) NOT NULL,
    user_id uuid NOT NULL,
    amount numeric(18,4) NOT NULL,
    currency character(3) NOT NULL,
    status public.finance_reimbursement_status DEFAULT 'pending'::public.finance_reimbursement_status NOT NULL,
    method public.finance_payment_method,
    method_label character varying(80),
    reference_number character varying(160),
    notes text,
    requested_by uuid NOT NULL,
    approved_by uuid,
    approved_at timestamp(6) with time zone,
    paid_by uuid,
    paid_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_settings; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_settings (
    organization_id uuid NOT NULL,
    base_currency character(3) DEFAULT 'INR'::bpchar NOT NULL,
    supported_currencies jsonb,
    tax_inclusive_default boolean DEFAULT false NOT NULL,
    default_payment_terms integer DEFAULT 15 NOT NULL,
    invoice_prefix character varying(20) DEFAULT 'INV'::character varying NOT NULL,
    invoice_number_format character varying(80) DEFAULT '{prefix}-{year}-{seq:4}'::character varying NOT NULL,
    next_invoice_sequence integer DEFAULT 1 NOT NULL,
    credit_note_prefix character varying(20) DEFAULT 'CN'::character varying NOT NULL,
    next_credit_note_sequence integer DEFAULT 1 NOT NULL,
    receipt_prefix character varying(20) DEFAULT 'RCPT'::character varying NOT NULL,
    next_receipt_sequence integer DEFAULT 1 NOT NULL,
    expense_prefix character varying(20) DEFAULT 'EXP'::character varying NOT NULL,
    next_expense_sequence integer DEFAULT 1 NOT NULL,
    bill_prefix character varying(20) DEFAULT 'BILL'::character varying NOT NULL,
    next_bill_sequence integer DEFAULT 1 NOT NULL,
    reimbursement_prefix character varying(20) DEFAULT 'REIMB'::character varying NOT NULL,
    next_reimbursement_sequence integer DEFAULT 1 NOT NULL,
    financial_year_start_month integer DEFAULT 4 NOT NULL,
    gst_enabled boolean DEFAULT false NOT NULL,
    gstin character varying(20),
    legal_name character varying(200),
    tax_registration_number character varying(40),
    invoice_notes text,
    invoice_terms text,
    invoice_brand_color character varying(9),
    invoice_logo_file_id uuid,
    aging_periods jsonb,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_tax_rates; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_tax_rates (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    name character varying(80) NOT NULL,
    rate_percent numeric(9,4) NOT NULL,
    is_inclusive boolean DEFAULT false NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    description text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_transactions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_transactions (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    invoice_id uuid,
    payment_id uuid,
    provider character varying(60) NOT NULL,
    provider_order_id character varying(200),
    provider_transaction_id character varying(200),
    amount numeric(18,4) NOT NULL,
    currency character(3) NOT NULL,
    status public.finance_transaction_status DEFAULT 'created'::public.finance_transaction_status NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    error_code character varying(80),
    error_message text,
    metadata jsonb,
    created_by uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_vendor_bill_payments; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_vendor_bill_payments (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    bill_id uuid NOT NULL,
    amount numeric(18,4) NOT NULL,
    currency character(3) NOT NULL,
    payment_date date NOT NULL,
    method public.finance_payment_method NOT NULL,
    reference_number character varying(160),
    notes text,
    recorded_by uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);



--
-- Name: finance_vendor_bills; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_vendor_bills (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    bill_number character varying(60) NOT NULL,
    vendor_reference character varying(120),
    vendor_id uuid NOT NULL,
    project_id uuid,
    category_id uuid,
    status public.finance_vendor_bill_status DEFAULT 'draft'::public.finance_vendor_bill_status NOT NULL,
    currency character(3) NOT NULL,
    issue_date date NOT NULL,
    due_date date NOT NULL,
    subtotal numeric(18,4) DEFAULT 0 NOT NULL,
    tax_total numeric(18,4) DEFAULT 0 NOT NULL,
    total numeric(18,4) DEFAULT 0 NOT NULL,
    amount_paid numeric(18,4) DEFAULT 0 NOT NULL,
    balance_due numeric(18,4) DEFAULT 0 NOT NULL,
    description text,
    notes text,
    created_by uuid NOT NULL,
    approved_by uuid,
    approved_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_vendors; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_vendors (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    contact_name character varying(160),
    email character varying(320),
    phone character varying(32),
    website character varying(300),
    address_line1 character varying(200),
    address_line2 character varying(200),
    city character varying(120),
    state character varying(120),
    postal_code character varying(20),
    country character(2),
    tax_id character varying(40),
    category character varying(80),
    payment_terms_days integer DEFAULT 15 NOT NULL,
    notes text,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);



--
-- Name: finance_webhook_events; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.finance_webhook_events (
    id uuid NOT NULL,
    organization_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    provider character varying(60) NOT NULL,
    event_id character varying(200) NOT NULL,
    event_type character varying(120) NOT NULL,
    signature_verified boolean DEFAULT false NOT NULL,
    status public."FinanceWebhookStatus" DEFAULT 'received'::public."FinanceWebhookStatus" NOT NULL,
    payload jsonb NOT NULL,
    error_message text,
    processed_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);



--
-- Name: finance_approval_policies finance_approval_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_approval_policies
    ADD CONSTRAINT finance_approval_policies_pkey PRIMARY KEY (id);


--
-- Name: finance_approvals finance_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_approvals
    ADD CONSTRAINT finance_approvals_pkey PRIMARY KEY (id);


--
-- Name: finance_credit_note_items finance_credit_note_items_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_credit_note_items
    ADD CONSTRAINT finance_credit_note_items_pkey PRIMARY KEY (id);


--
-- Name: finance_credit_notes finance_credit_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_credit_notes
    ADD CONSTRAINT finance_credit_notes_pkey PRIMARY KEY (id);


--
-- Name: finance_documents finance_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_documents
    ADD CONSTRAINT finance_documents_pkey PRIMARY KEY (id);


--
-- Name: finance_expense_categories finance_expense_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_expense_categories
    ADD CONSTRAINT finance_expense_categories_pkey PRIMARY KEY (id);


--
-- Name: finance_expenses finance_expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_expenses
    ADD CONSTRAINT finance_expenses_pkey PRIMARY KEY (id);


--
-- Name: finance_gateway_connections finance_gateway_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_gateway_connections
    ADD CONSTRAINT finance_gateway_connections_pkey PRIMARY KEY (id);


--
-- Name: finance_invoice_events finance_invoice_events_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_invoice_events
    ADD CONSTRAINT finance_invoice_events_pkey PRIMARY KEY (id);


--
-- Name: finance_invoice_items finance_invoice_items_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_invoice_items
    ADD CONSTRAINT finance_invoice_items_pkey PRIMARY KEY (id);


--
-- Name: finance_invoice_revisions finance_invoice_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_invoice_revisions
    ADD CONSTRAINT finance_invoice_revisions_pkey PRIMARY KEY (id);


--
-- Name: finance_invoices finance_invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_invoices
    ADD CONSTRAINT finance_invoices_pkey PRIMARY KEY (id);


--
-- Name: finance_payments finance_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_payments
    ADD CONSTRAINT finance_payments_pkey PRIMARY KEY (id);


--
-- Name: finance_recurring_expenses finance_recurring_expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_recurring_expenses
    ADD CONSTRAINT finance_recurring_expenses_pkey PRIMARY KEY (id);


--
-- Name: finance_recurring_invoices finance_recurring_invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_recurring_invoices
    ADD CONSTRAINT finance_recurring_invoices_pkey PRIMARY KEY (id);


--
-- Name: finance_refunds finance_refunds_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_refunds
    ADD CONSTRAINT finance_refunds_pkey PRIMARY KEY (id);


--
-- Name: finance_reimbursements finance_reimbursements_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_reimbursements
    ADD CONSTRAINT finance_reimbursements_pkey PRIMARY KEY (id);


--
-- Name: finance_settings finance_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_settings
    ADD CONSTRAINT finance_settings_pkey PRIMARY KEY (organization_id);


--
-- Name: finance_tax_rates finance_tax_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_tax_rates
    ADD CONSTRAINT finance_tax_rates_pkey PRIMARY KEY (id);


--
-- Name: finance_transactions finance_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_transactions
    ADD CONSTRAINT finance_transactions_pkey PRIMARY KEY (id);


--
-- Name: finance_vendor_bill_payments finance_vendor_bill_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_vendor_bill_payments
    ADD CONSTRAINT finance_vendor_bill_payments_pkey PRIMARY KEY (id);


--
-- Name: finance_vendor_bills finance_vendor_bills_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_vendor_bills
    ADD CONSTRAINT finance_vendor_bills_pkey PRIMARY KEY (id);


--
-- Name: finance_vendors finance_vendors_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_vendors
    ADD CONSTRAINT finance_vendors_pkey PRIMARY KEY (id);


--
-- Name: finance_webhook_events finance_webhook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_webhook_events
    ADD CONSTRAINT finance_webhook_events_pkey PRIMARY KEY (id);


--
-- Name: finance_approval_policies_organization_id_workflow_type_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_approval_policies_organization_id_workflow_type_idx ON public.finance_approval_policies USING btree (organization_id, workflow_type);


--
-- Name: finance_approvals_organization_id_entity_type_entity_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_approvals_organization_id_entity_type_entity_id_idx ON public.finance_approvals USING btree (organization_id, entity_type, entity_id);


--
-- Name: finance_approvals_organization_id_status_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_approvals_organization_id_status_idx ON public.finance_approvals USING btree (organization_id, status);


--
-- Name: finance_credit_note_items_credit_note_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_credit_note_items_credit_note_id_idx ON public.finance_credit_note_items USING btree (credit_note_id);


--
-- Name: finance_credit_notes_organization_id_credit_note_number_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_credit_notes_organization_id_credit_note_number_key ON public.finance_credit_notes USING btree (organization_id, credit_note_number);


--
-- Name: finance_credit_notes_organization_id_invoice_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_credit_notes_organization_id_invoice_id_idx ON public.finance_credit_notes USING btree (organization_id, invoice_id);


--
-- Name: finance_documents_organization_id_kind_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_documents_organization_id_kind_idx ON public.finance_documents USING btree (organization_id, kind);


--
-- Name: finance_expense_categories_organization_id_name_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_expense_categories_organization_id_name_key ON public.finance_expense_categories USING btree (organization_id, name);


--
-- Name: finance_expenses_organization_id_expense_date_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_expenses_organization_id_expense_date_idx ON public.finance_expenses USING btree (organization_id, expense_date);


--
-- Name: finance_expenses_organization_id_expense_number_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_expenses_organization_id_expense_number_key ON public.finance_expenses USING btree (organization_id, expense_number);


--
-- Name: finance_expenses_organization_id_project_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_expenses_organization_id_project_id_idx ON public.finance_expenses USING btree (organization_id, project_id);


--
-- Name: finance_expenses_organization_id_status_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_expenses_organization_id_status_idx ON public.finance_expenses USING btree (organization_id, status);


--
-- Name: finance_expenses_organization_id_submitted_by_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_expenses_organization_id_submitted_by_idx ON public.finance_expenses USING btree (organization_id, submitted_by);


--
-- Name: finance_gateway_connections_organization_id_provider_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_gateway_connections_organization_id_provider_key ON public.finance_gateway_connections USING btree (organization_id, provider);


--
-- Name: finance_invoice_events_invoice_id_created_at_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_invoice_events_invoice_id_created_at_idx ON public.finance_invoice_events USING btree (invoice_id, created_at);


--
-- Name: finance_invoice_items_invoice_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_invoice_items_invoice_id_idx ON public.finance_invoice_items USING btree (invoice_id);


--
-- Name: finance_invoice_items_organization_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_invoice_items_organization_id_idx ON public.finance_invoice_items USING btree (organization_id);


--
-- Name: finance_invoice_revisions_invoice_id_revision_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_invoice_revisions_invoice_id_revision_key ON public.finance_invoice_revisions USING btree (invoice_id, revision);


--
-- Name: finance_invoice_revisions_organization_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_invoice_revisions_organization_id_idx ON public.finance_invoice_revisions USING btree (organization_id);


--
-- Name: finance_invoices_organization_id_client_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_invoices_organization_id_client_id_idx ON public.finance_invoices USING btree (organization_id, client_id);


--
-- Name: finance_invoices_organization_id_due_date_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_invoices_organization_id_due_date_idx ON public.finance_invoices USING btree (organization_id, due_date);


--
-- Name: finance_invoices_organization_id_invoice_number_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_invoices_organization_id_invoice_number_key ON public.finance_invoices USING btree (organization_id, invoice_number);


--
-- Name: finance_invoices_organization_id_issue_date_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_invoices_organization_id_issue_date_idx ON public.finance_invoices USING btree (organization_id, issue_date);


--
-- Name: finance_invoices_organization_id_project_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_invoices_organization_id_project_id_idx ON public.finance_invoices USING btree (organization_id, project_id);


--
-- Name: finance_invoices_organization_id_status_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_invoices_organization_id_status_idx ON public.finance_invoices USING btree (organization_id, status);


--
-- Name: finance_payments_organization_id_client_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_payments_organization_id_client_id_idx ON public.finance_payments USING btree (organization_id, client_id);


--
-- Name: finance_payments_organization_id_idempotency_key_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_payments_organization_id_idempotency_key_key ON public.finance_payments USING btree (organization_id, idempotency_key);


--
-- Name: finance_payments_organization_id_invoice_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_payments_organization_id_invoice_id_idx ON public.finance_payments USING btree (organization_id, invoice_id);


--
-- Name: finance_payments_organization_id_payment_date_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_payments_organization_id_payment_date_idx ON public.finance_payments USING btree (organization_id, payment_date);


--
-- Name: finance_payments_organization_id_receipt_number_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_payments_organization_id_receipt_number_key ON public.finance_payments USING btree (organization_id, receipt_number);


--
-- Name: finance_payments_organization_id_status_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_payments_organization_id_status_idx ON public.finance_payments USING btree (organization_id, status);


--
-- Name: finance_recurring_expenses_organization_id_status_next_run__idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_recurring_expenses_organization_id_status_next_run__idx ON public.finance_recurring_expenses USING btree (organization_id, status, next_run_date);


--
-- Name: finance_recurring_invoices_organization_id_status_next_bill_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_recurring_invoices_organization_id_status_next_bill_idx ON public.finance_recurring_invoices USING btree (organization_id, status, next_billing_date);


--
-- Name: finance_refunds_organization_id_processed_at_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_refunds_organization_id_processed_at_idx ON public.finance_refunds USING btree (organization_id, processed_at);


--
-- Name: finance_refunds_organization_id_status_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_refunds_organization_id_status_idx ON public.finance_refunds USING btree (organization_id, status);


--
-- Name: finance_refunds_payment_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_refunds_payment_id_idx ON public.finance_refunds USING btree (payment_id);


--
-- Name: finance_reimbursements_organization_id_reimbursement_number_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_reimbursements_organization_id_reimbursement_number_key ON public.finance_reimbursements USING btree (organization_id, reimbursement_number);


--
-- Name: finance_reimbursements_organization_id_status_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_reimbursements_organization_id_status_idx ON public.finance_reimbursements USING btree (organization_id, status);


--
-- Name: finance_tax_rates_organization_id_name_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_tax_rates_organization_id_name_key ON public.finance_tax_rates USING btree (organization_id, name);


--
-- Name: finance_transactions_organization_id_idempotency_key_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_transactions_organization_id_idempotency_key_key ON public.finance_transactions USING btree (organization_id, idempotency_key);


--
-- Name: finance_transactions_organization_id_status_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_transactions_organization_id_status_idx ON public.finance_transactions USING btree (organization_id, status);


--
-- Name: finance_vendor_bill_payments_bill_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_vendor_bill_payments_bill_id_idx ON public.finance_vendor_bill_payments USING btree (bill_id);


--
-- Name: finance_vendor_bills_organization_id_bill_number_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_vendor_bills_organization_id_bill_number_key ON public.finance_vendor_bills USING btree (organization_id, bill_number);


--
-- Name: finance_vendor_bills_organization_id_issue_date_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_vendor_bills_organization_id_issue_date_idx ON public.finance_vendor_bills USING btree (organization_id, issue_date);


--
-- Name: finance_vendor_bills_organization_id_status_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_vendor_bills_organization_id_status_idx ON public.finance_vendor_bills USING btree (organization_id, status);


--
-- Name: finance_vendor_bills_organization_id_vendor_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_vendor_bills_organization_id_vendor_id_idx ON public.finance_vendor_bills USING btree (organization_id, vendor_id);


--
-- Name: finance_vendors_organization_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_vendors_organization_id_idx ON public.finance_vendors USING btree (organization_id);


--
-- Name: finance_vendors_organization_id_name_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_vendors_organization_id_name_key ON public.finance_vendors USING btree (organization_id, name);


--
-- Name: finance_webhook_events_connection_id_event_id_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX finance_webhook_events_connection_id_event_id_key ON public.finance_webhook_events USING btree (connection_id, event_id);


--
-- Name: finance_webhook_events_organization_id_status_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX finance_webhook_events_organization_id_status_idx ON public.finance_webhook_events USING btree (organization_id, status);


--


--
-- Name: finance_approval_policies finance_approval_policies_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_approval_policies
    ADD CONSTRAINT finance_approval_policies_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_approvals finance_approvals_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_approvals
    ADD CONSTRAINT finance_approvals_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_credit_note_items finance_credit_note_items_credit_note_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_credit_note_items
    ADD CONSTRAINT finance_credit_note_items_credit_note_id_fkey FOREIGN KEY (credit_note_id) REFERENCES public.finance_credit_notes(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: finance_credit_note_items finance_credit_note_items_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_credit_note_items
    ADD CONSTRAINT finance_credit_note_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_credit_notes finance_credit_notes_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_credit_notes
    ADD CONSTRAINT finance_credit_notes_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.finance_invoices(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_credit_notes finance_credit_notes_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_credit_notes
    ADD CONSTRAINT finance_credit_notes_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_documents finance_documents_credit_note_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_documents
    ADD CONSTRAINT finance_documents_credit_note_id_fkey FOREIGN KEY (credit_note_id) REFERENCES public.finance_credit_notes(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: finance_documents finance_documents_expense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_documents
    ADD CONSTRAINT finance_documents_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES public.finance_expenses(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: finance_documents finance_documents_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_documents
    ADD CONSTRAINT finance_documents_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_documents finance_documents_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_documents
    ADD CONSTRAINT finance_documents_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.finance_payments(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: finance_documents finance_documents_reimbursement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_documents
    ADD CONSTRAINT finance_documents_reimbursement_id_fkey FOREIGN KEY (reimbursement_id) REFERENCES public.finance_reimbursements(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: finance_documents finance_documents_vendor_bill_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_documents
    ADD CONSTRAINT finance_documents_vendor_bill_id_fkey FOREIGN KEY (vendor_bill_id) REFERENCES public.finance_vendor_bills(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: finance_documents finance_documents_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_documents
    ADD CONSTRAINT finance_documents_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.finance_vendors(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: finance_expense_categories finance_expense_categories_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_expense_categories
    ADD CONSTRAINT finance_expense_categories_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_expenses finance_expenses_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_expenses
    ADD CONSTRAINT finance_expenses_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.finance_expense_categories(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_expenses finance_expenses_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_expenses
    ADD CONSTRAINT finance_expenses_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_expenses finance_expenses_reimbursement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_expenses
    ADD CONSTRAINT finance_expenses_reimbursement_id_fkey FOREIGN KEY (reimbursement_id) REFERENCES public.finance_reimbursements(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: finance_expenses finance_expenses_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_expenses
    ADD CONSTRAINT finance_expenses_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.finance_vendors(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: finance_gateway_connections finance_gateway_connections_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_gateway_connections
    ADD CONSTRAINT finance_gateway_connections_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_invoice_events finance_invoice_events_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_invoice_events
    ADD CONSTRAINT finance_invoice_events_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.finance_invoices(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: finance_invoice_events finance_invoice_events_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_invoice_events
    ADD CONSTRAINT finance_invoice_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_invoice_items finance_invoice_items_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_invoice_items
    ADD CONSTRAINT finance_invoice_items_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.finance_invoices(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: finance_invoice_items finance_invoice_items_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_invoice_items
    ADD CONSTRAINT finance_invoice_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_invoice_revisions finance_invoice_revisions_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_invoice_revisions
    ADD CONSTRAINT finance_invoice_revisions_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.finance_invoices(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: finance_invoice_revisions finance_invoice_revisions_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_invoice_revisions
    ADD CONSTRAINT finance_invoice_revisions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_invoices finance_invoices_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_invoices
    ADD CONSTRAINT finance_invoices_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_payments finance_payments_connection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_payments
    ADD CONSTRAINT finance_payments_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES public.finance_gateway_connections(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: finance_payments finance_payments_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_payments
    ADD CONSTRAINT finance_payments_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.finance_invoices(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_payments finance_payments_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_payments
    ADD CONSTRAINT finance_payments_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_recurring_expenses finance_recurring_expenses_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_recurring_expenses
    ADD CONSTRAINT finance_recurring_expenses_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_recurring_invoices finance_recurring_invoices_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_recurring_invoices
    ADD CONSTRAINT finance_recurring_invoices_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_refunds finance_refunds_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_refunds
    ADD CONSTRAINT finance_refunds_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_refunds finance_refunds_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_refunds
    ADD CONSTRAINT finance_refunds_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.finance_payments(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_reimbursements finance_reimbursements_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_reimbursements
    ADD CONSTRAINT finance_reimbursements_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_settings finance_settings_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_settings
    ADD CONSTRAINT finance_settings_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_tax_rates finance_tax_rates_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_tax_rates
    ADD CONSTRAINT finance_tax_rates_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_transactions finance_transactions_connection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_transactions
    ADD CONSTRAINT finance_transactions_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES public.finance_gateway_connections(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_transactions finance_transactions_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_transactions
    ADD CONSTRAINT finance_transactions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_vendor_bill_payments finance_vendor_bill_payments_bill_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_vendor_bill_payments
    ADD CONSTRAINT finance_vendor_bill_payments_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.finance_vendor_bills(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_vendor_bill_payments finance_vendor_bill_payments_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_vendor_bill_payments
    ADD CONSTRAINT finance_vendor_bill_payments_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_vendor_bills finance_vendor_bills_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_vendor_bills
    ADD CONSTRAINT finance_vendor_bills_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_vendor_bills finance_vendor_bills_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_vendor_bills
    ADD CONSTRAINT finance_vendor_bills_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.finance_vendors(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_vendors finance_vendors_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_vendors
    ADD CONSTRAINT finance_vendors_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_webhook_events finance_webhook_events_connection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_webhook_events
    ADD CONSTRAINT finance_webhook_events_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES public.finance_gateway_connections(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: finance_webhook_events finance_webhook_events_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.finance_webhook_events
    ADD CONSTRAINT finance_webhook_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT;
-- =============================================================================
-- ScaleOn OS Prompt 5A finance tenant hardening
-- =============================================================================
DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'finance_settings',
    'finance_tax_rates',
    'finance_invoices',
    'finance_invoice_items',
    'finance_invoice_revisions',
    'finance_invoice_events',
    'finance_payments',
    'finance_refunds',
    'finance_credit_notes',
    'finance_credit_note_items',
    'finance_approval_policies',
    'finance_approvals',
    'finance_expense_categories',
    'finance_expenses',
    'finance_reimbursements',
    'finance_recurring_expenses',
    'finance_recurring_invoices',
    'finance_vendors',
    'finance_vendor_bills',
    'finance_vendor_bill_payments',
    'finance_gateway_connections',
    'finance_transactions',
    'finance_webhook_events',
    'finance_documents'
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
