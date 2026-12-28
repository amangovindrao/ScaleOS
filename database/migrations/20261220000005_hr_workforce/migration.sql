-- ScaleOn OS — Phase 4: HR, recruitment, employees, interns, attendance, leave,
-- performance, training, certificates and announcements.
-- DDL matches database/schema/hr.prisma; tenant hardening appended below.

CREATE TYPE employment_type AS ENUM ('full_time', 'part_time', 'contract', 'intern', 'probation', 'consultant');
CREATE TYPE employment_status AS ENUM ('onboarding', 'active', 'on_hold', 'notice_period', 'offboarded', 'archived');
CREATE TYPE work_mode AS ENUM ('office', 'remote', 'hybrid');
CREATE TYPE intern_status AS ENUM ('applied', 'selected', 'offer_sent', 'accepted', 'onboarding', 'active', 'on_hold', 'completed', 'terminated', 'withdrawn');
CREATE TYPE recruitment_stage AS ENUM ('application_received', 'screening', 'shortlisted', 'interview_scheduled', 'interviewed', 'selected', 'rejected', 'offer_sent', 'offer_accepted', 'offer_declined', 'joined', 'withdrawn');
CREATE TYPE interview_status AS ENUM ('scheduled', 'completed', 'cancelled', 'no_show');
CREATE TYPE offer_status AS ENUM ('draft', 'sent', 'accepted', 'declined', 'expired', 'withdrawn');
CREATE TYPE attendance_status AS ENUM ('present', 'late', 'early_departure', 'half_day', 'absent', 'on_leave', 'holiday', 'weekly_off', 'missing');
CREATE TYPE attendance_source AS ENUM ('self_check_in', 'hr_manual', 'biometric', 'integration');
CREATE TYPE leave_category AS ENUM ('casual', 'sick', 'earned', 'unpaid', 'comp_off', 'custom');
CREATE TYPE leave_request_status AS ENUM ('draft', 'pending_manager', 'pending_hr', 'approved', 'rejected', 'cancelled', 'withdrawal_requested');
CREATE TYPE performance_cycle_status AS ENUM ('draft', 'active', 'completed');
CREATE TYPE review_type AS ENUM ('self', 'manager', 'mentor', 'peer');
CREATE TYPE review_status AS ENUM ('pending', 'in_progress', 'submitted', 'completed');
CREATE TYPE training_status AS ENUM ('not_started', 'in_progress', 'completed');
CREATE TYPE certificate_type AS ENUM ('offer_letter', 'joining_letter', 'internship_agreement', 'experience_letter', 'completion_certificate', 'custom');
CREATE TYPE certificate_status AS ENUM ('issued', 'revoked');
CREATE TYPE announcement_audience AS ENUM ('organization', 'department', 'team', 'interns', 'employees', 'user');
CREATE TYPE checklist_status AS ENUM ('pending', 'in_progress', 'completed', 'cancelled');
CREATE TYPE hr_document_status AS ENUM ('active', 'expired', 'superseded', 'deleted');

CREATE TABLE "hr_settings" (
    "organization_id" UUID NOT NULL,
    "employee_code_prefix" VARCHAR(20) NOT NULL DEFAULT 'EMP',
    "intern_code_prefix" VARCHAR(20) NOT NULL DEFAULT 'INT',
    "certificate_prefix" VARCHAR(20) NOT NULL DEFAULT 'CERT',
    "show_birthdays" BOOLEAN NOT NULL DEFAULT false,
    "show_anniversaries" BOOLEAN NOT NULL DEFAULT false,
    "hide_compensation_without_permission" BOOLEAN NOT NULL DEFAULT true,
    "require_final_evaluation_for_certificate" BOOLEAN NOT NULL DEFAULT true,
    "require_training_completion_for_certificate" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_settings_pkey" PRIMARY KEY ("organization_id")
);

CREATE TABLE "employees" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID,
    "employee_code" VARCHAR(40) NOT NULL,
    "first_name" VARCHAR(120) NOT NULL,
    "last_name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(320),
    "phone" VARCHAR(40),
    "designation" VARCHAR(140),
    "department_id" UUID,
    "team_id" UUID,
    "manager_id" UUID,
    "mentor_id" UUID,
    "employment_type" "employment_type" NOT NULL DEFAULT 'full_time',
    "status" "employment_status" NOT NULL DEFAULT 'onboarding',
    "join_date" DATE NOT NULL,
    "probation_end_date" DATE,
    "confirmation_date" DATE,
    "end_date" DATE,
    "work_location" VARCHAR(160),
    "work_mode" "work_mode" NOT NULL DEFAULT 'office',
    "date_of_birth" DATE,
    "skills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "qualifications" JSONB NOT NULL DEFAULT '[]',
    "experience" JSONB NOT NULL DEFAULT '[]',
    "compensation" JSONB,
    "responsibilities" TEXT,
    "profile_photo_url" VARCHAR(500),
    "notice_date" DATE,
    "departure_reason" TEXT,
    "created_by" UUID,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "employment_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "change_type" VARCHAR(60) NOT NULL,
    "effective_date" DATE NOT NULL,
    "previous_value" JSONB,
    "new_value" JSONB,
    "notes" TEXT,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "employment_history_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "internship_programs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(180) NOT NULL,
    "batch_code" VARCHAR(60) NOT NULL,
    "department_id" UUID,
    "description" TEXT,
    "roles" JSONB NOT NULL DEFAULT '[]',
    "openings" INTEGER NOT NULL DEFAULT 0,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "duration_weeks" INTEGER,
    "training_schedule" JSONB NOT NULL DEFAULT '[]',
    "evaluation_criteria" JSONB NOT NULL DEFAULT '[]',
    "completion_requirements" JSONB NOT NULL DEFAULT '{}',
    "certificate_eligibility" JSONB NOT NULL DEFAULT '{}',
    "status" VARCHAR(30) NOT NULL DEFAULT 'draft',
    "created_by" UUID,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "internship_programs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "interns" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID,
    "intern_code" VARCHAR(40) NOT NULL,
    "program_id" UUID,
    "first_name" VARCHAR(120) NOT NULL,
    "last_name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(320),
    "phone" VARCHAR(40),
    "college" VARCHAR(200),
    "course" VARCHAR(160),
    "specialization" VARCHAR(160),
    "internship_role" VARCHAR(140),
    "department_id" UUID,
    "team_id" UUID,
    "mentor_id" UUID,
    "manager_id" UUID,
    "start_date" DATE,
    "end_date" DATE,
    "status" "intern_status" NOT NULL DEFAULT 'applied',
    "profile_photo_url" VARCHAR(500),
    "completion_date" DATE,
    "termination_reason" TEXT,
    "created_by" UUID,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "interns_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "job_openings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "description" TEXT,
    "department_id" UUID,
    "hiring_manager_id" UUID,
    "employment_type" "employment_type" NOT NULL DEFAULT 'full_time',
    "work_mode" "work_mode" NOT NULL DEFAULT 'office',
    "location" VARCHAR(160),
    "required_skills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "openings_count" INTEGER NOT NULL DEFAULT 1,
    "salary_range" JSONB,
    "status" VARCHAR(20) NOT NULL DEFAULT 'open',
    "application_deadline" DATE,
    "form_config" JSONB NOT NULL DEFAULT '{}',
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "job_openings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "career_portal_keys" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "key_prefix" VARCHAR(12) NOT NULL,
    "key_hash" VARCHAR(128) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_used_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    CONSTRAINT "career_portal_keys_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "candidates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "job_opening_id" UUID NOT NULL,
    "first_name" VARCHAR(120) NOT NULL,
    "last_name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "phone" VARCHAR(40),
    "location" VARCHAR(160),
    "resume_file_id" UUID,
    "source" VARCHAR(60) NOT NULL DEFAULT 'direct',
    "current_company" VARCHAR(180),
    "experience_years" DECIMAL(4,1),
    "skills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "notes" TEXT,
    "stage" "recruitment_stage" NOT NULL DEFAULT 'application_received',
    "rating" INTEGER,
    "rejection_reason" TEXT,
    "hired_employee_id" UUID,
    "consent_given_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "candidates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "candidate_stage_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "candidate_id" UUID NOT NULL,
    "from_stage" "recruitment_stage",
    "to_stage" "recruitment_stage" NOT NULL,
    "notes" TEXT,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "candidate_stage_history_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "interview_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "role_category" VARCHAR(120),
    "criteria" JSONB NOT NULL DEFAULT '[]',
    "questions" JSONB NOT NULL DEFAULT '[]',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "interview_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "interviews" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "candidate_id" UUID NOT NULL,
    "template_id" UUID,
    "interviewer_id" UUID NOT NULL,
    "scheduled_at" TIMESTAMPTZ(6) NOT NULL,
    "duration_minutes" INTEGER NOT NULL DEFAULT 30,
    "mode" VARCHAR(20) NOT NULL DEFAULT 'video',
    "meeting_link" VARCHAR(500),
    "status" "interview_status" NOT NULL DEFAULT 'scheduled',
    "feedback" JSONB,
    "score" DECIMAL(5,2),
    "recommendation" VARCHAR(30),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "interviews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "offers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "candidate_id" UUID NOT NULL,
    "position" VARCHAR(160) NOT NULL,
    "employment_type" "employment_type" NOT NULL DEFAULT 'full_time',
    "compensation" JSONB NOT NULL DEFAULT '{}',
    "start_date" DATE,
    "status" "offer_status" NOT NULL DEFAULT 'draft',
    "document_file_id" UUID,
    "sent_at" TIMESTAMPTZ(6),
    "responded_at" TIMESTAMPTZ(6),
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "attendance_settings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "work_days" INTEGER[] NOT NULL DEFAULT ARRAY[1,2,3,4,5],
    "shift_start" VARCHAR(5) NOT NULL DEFAULT '09:00',
    "shift_end" VARCHAR(5) NOT NULL DEFAULT '18:00',
    "grace_minutes" INTEGER NOT NULL DEFAULT 10,
    "half_day_minutes" INTEGER NOT NULL DEFAULT 240,
    "full_day_minutes" INTEGER NOT NULL DEFAULT 480,
    "allow_self_check_in" BOOLEAN NOT NULL DEFAULT true,
    "allow_remote" BOOLEAN NOT NULL DEFAULT true,
    "leave_approval_levels" INTEGER NOT NULL DEFAULT 2,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "attendance_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "shifts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "start_time" VARCHAR(5) NOT NULL,
    "end_time" VARCHAR(5) NOT NULL,
    "department_id" UUID,
    "grace_minutes" INTEGER NOT NULL DEFAULT 10,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "holidays" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "date" DATE NOT NULL,
    "is_optional" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "attendance_records" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID,
    "intern_id" UUID,
    "work_date" DATE NOT NULL,
    "check_in_at" TIMESTAMPTZ(6),
    "check_out_at" TIMESTAMPTZ(6),
    "break_minutes" INTEGER NOT NULL DEFAULT 0,
    "worked_minutes" INTEGER NOT NULL DEFAULT 0,
    "status" "attendance_status" NOT NULL DEFAULT 'missing',
    "source" "attendance_source" NOT NULL DEFAULT 'self_check_in',
    "is_late" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "recorded_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "attendance_corrections" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "attendance_record_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "requested_check_in" TIMESTAMPTZ(6),
    "requested_check_out" TIMESTAMPTZ(6),
    "reason" TEXT NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "review_notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "attendance_corrections_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "leave_types" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "category" "leave_category" NOT NULL DEFAULT 'casual',
    "annual_allowance" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "is_paid" BOOLEAN NOT NULL DEFAULT true,
    "requires_document" BOOLEAN NOT NULL DEFAULT false,
    "max_carry_forward" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "allow_half_day" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "leave_balances" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID,
    "intern_id" UUID,
    "leave_type_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "entitled_days" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "used_days" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "pending_days" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "leave_balances_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "leave_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID,
    "intern_id" UUID,
    "leave_type_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "half_day_start" BOOLEAN NOT NULL DEFAULT false,
    "half_day_end" BOOLEAN NOT NULL DEFAULT false,
    "total_days" DECIMAL(5,1) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "leave_request_status" NOT NULL DEFAULT 'pending_manager',
    "document_file_id" UUID,
    "manager_approved_by" UUID,
    "manager_approved_at" TIMESTAMPTZ(6),
    "hr_approved_by" UUID,
    "hr_approved_at" TIMESTAMPTZ(6),
    "rejected_by" UUID,
    "rejected_at" TIMESTAMPTZ(6),
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "employment_documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID,
    "intern_id" UUID,
    "document_type" VARCHAR(80) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "file_id" UUID,
    "status" "hr_document_status" NOT NULL DEFAULT 'active',
    "visible_to_subject" BOOLEAN NOT NULL DEFAULT false,
    "expires_at" DATE,
    "notes" TEXT,
    "uploaded_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "employment_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_access_logs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "document_access_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "performance_cycles" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "period_type" VARCHAR(30) NOT NULL DEFAULT 'quarterly',
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "performance_cycle_status" NOT NULL DEFAULT 'draft',
    "department_id" UUID,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "performance_cycles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "evaluation_criteria" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "cycle_id" UUID,
    "name" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "weight" DECIMAL(5,2) NOT NULL DEFAULT 1,
    "max_score" INTEGER NOT NULL DEFAULT 5,
    "applies_to" VARCHAR(20) NOT NULL DEFAULT 'employee',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "evaluation_criteria_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "performance_reviews" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "cycle_id" UUID NOT NULL,
    "employee_id" UUID,
    "intern_id" UUID,
    "reviewer_user_id" UUID,
    "review_type" "review_type" NOT NULL,
    "status" "review_status" NOT NULL DEFAULT 'pending',
    "scores" JSONB NOT NULL DEFAULT '{}',
    "overall_score" DECIMAL(5,2),
    "strengths" TEXT,
    "improvements" TEXT,
    "goals" JSONB NOT NULL DEFAULT '[]',
    "submitted_at" TIMESTAMPTZ(6),
    "acknowledged_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "performance_reviews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "training_modules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "program_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "resource_url" VARCHAR(500),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_required" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "training_modules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "training_progress" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "intern_id" UUID NOT NULL,
    "module_id" UUID NOT NULL,
    "status" "training_status" NOT NULL DEFAULT 'not_started',
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "feedback" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "training_progress_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "intern_weekly_reports" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "intern_id" UUID NOT NULL,
    "week_start" DATE NOT NULL,
    "week_end" DATE NOT NULL,
    "summary" TEXT NOT NULL,
    "blockers" TEXT,
    "hours_worked" DECIMAL(5,1),
    "status" VARCHAR(20) NOT NULL DEFAULT 'submitted',
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "mentor_feedback" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "intern_weekly_reports_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "intern_evaluations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "intern_id" UUID NOT NULL,
    "evaluation_type" VARCHAR(20) NOT NULL,
    "scores" JSONB NOT NULL DEFAULT '{}',
    "overall_score" DECIMAL(5,2),
    "strengths" TEXT,
    "improvements" TEXT,
    "comments" TEXT,
    "status" VARCHAR(20) NOT NULL DEFAULT 'submitted',
    "evaluator_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "intern_evaluations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "certificate_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "type" "certificate_type" NOT NULL DEFAULT 'completion_certificate',
    "body_template" TEXT NOT NULL,
    "signatory_name" VARCHAR(160),
    "signatory_title" VARCHAR(160),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "certificate_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "certificates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "intern_id" UUID NOT NULL,
    "template_id" UUID,
    "certificate_type" "certificate_type" NOT NULL DEFAULT 'completion_certificate',
    "certificate_number" VARCHAR(60) NOT NULL,
    "verification_code" VARCHAR(40) NOT NULL,
    "status" "certificate_status" NOT NULL DEFAULT 'issued',
    "snapshot" JSONB NOT NULL DEFAULT '{}',
    "document_file_id" UUID,
    "issued_by" UUID,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_by" UUID,
    "revoked_at" TIMESTAMPTZ(6),
    "revocation_reason" TEXT,
    CONSTRAINT "certificates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "announcements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "audience_type" "announcement_audience" NOT NULL DEFAULT 'organization',
    "audience_id" UUID,
    "requires_ack" BOOLEAN NOT NULL DEFAULT false,
    "is_mandatory" BOOLEAN NOT NULL DEFAULT false,
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "published_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "announcement_acknowledgements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "announcement_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "acknowledged_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "announcement_acknowledgements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hr_checklists" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "subject_type" VARCHAR(20) NOT NULL,
    "employee_id" UUID,
    "intern_id" UUID,
    "kind" VARCHAR(20) NOT NULL,
    "status" "checklist_status" NOT NULL DEFAULT 'pending',
    "due_date" DATE,
    "completed_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_checklists_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hr_checklist_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "checklist_id" UUID NOT NULL,
    "title" VARCHAR(240) NOT NULL,
    "description" TEXT,
    "category" VARCHAR(40) NOT NULL DEFAULT 'general',
    "assignee_role" VARCHAR(60),
    "is_required" BOOLEAN NOT NULL DEFAULT true,
    "status" "checklist_status" NOT NULL DEFAULT 'pending',
    "completed_by" UUID,
    "completed_at" TIMESTAMPTZ(6),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hr_checklist_items_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE UNIQUE INDEX "hr_settings_organization_id_key" ON "hr_settings"("organization_id");
CREATE UNIQUE INDEX "employees_organization_id_employee_code_idx" ON "employees"("organization_id", "employee_code");
CREATE UNIQUE INDEX "employees_user_id_key" ON "employees"("user_id");
CREATE INDEX "employees_organization_id_status_archived_at_idx" ON "employees"("organization_id", "status", "archived_at");
CREATE INDEX "employees_organization_id_department_id_idx" ON "employees"("organization_id", "department_id");
CREATE INDEX "employees_organization_id_manager_id_idx" ON "employees"("organization_id", "manager_id");
CREATE INDEX "employees_organization_id_email_idx" ON "employees"("organization_id", "email");
CREATE INDEX "employment_history_organization_id_employee_id_effective_date_idx" ON "employment_history"("organization_id", "employee_id", "effective_date" DESC);
CREATE UNIQUE INDEX "internship_programs_organization_id_batch_code_idx" ON "internship_programs"("organization_id", "batch_code");
CREATE INDEX "internship_programs_organization_id_status_idx" ON "internship_programs"("organization_id", "status");
CREATE UNIQUE INDEX "interns_organization_id_intern_code_idx" ON "interns"("organization_id", "intern_code");
CREATE UNIQUE INDEX "interns_user_id_key" ON "interns"("user_id");
CREATE INDEX "interns_organization_id_status_archived_at_idx" ON "interns"("organization_id", "status", "archived_at");
CREATE INDEX "interns_organization_id_program_id_idx" ON "interns"("organization_id", "program_id");
CREATE INDEX "interns_organization_id_mentor_id_idx" ON "interns"("organization_id", "mentor_id");
CREATE INDEX "interns_organization_id_department_id_idx" ON "interns"("organization_id", "department_id");
CREATE INDEX "job_openings_organization_id_status_idx" ON "job_openings"("organization_id", "status");
CREATE UNIQUE INDEX "career_portal_keys_key_hash_key" ON "career_portal_keys"("key_hash");
CREATE INDEX "career_portal_keys_organization_id_is_active_idx" ON "career_portal_keys"("organization_id", "is_active");
CREATE INDEX "candidates_organization_id_job_opening_id_stage_idx" ON "candidates"("organization_id", "job_opening_id", "stage");
CREATE INDEX "candidates_organization_id_email_idx" ON "candidates"("organization_id", "email");
CREATE INDEX "candidate_stage_history_organization_id_candidate_id_created_at_idx" ON "candidate_stage_history"("organization_id", "candidate_id", "created_at");
CREATE INDEX "interview_templates_organization_id_is_active_idx" ON "interview_templates"("organization_id", "is_active");
CREATE INDEX "interviews_organization_id_candidate_id_idx" ON "interviews"("organization_id", "candidate_id");
CREATE INDEX "interviews_organization_id_interviewer_id_scheduled_at_idx" ON "interviews"("organization_id", "interviewer_id", "scheduled_at");
CREATE INDEX "offers_organization_id_candidate_id_idx" ON "offers"("organization_id", "candidate_id");
CREATE UNIQUE INDEX "attendance_settings_organization_id_key" ON "attendance_settings"("organization_id");
CREATE INDEX "shifts_organization_id_is_active_idx" ON "shifts"("organization_id", "is_active");
CREATE UNIQUE INDEX "holidays_organization_id_date_key" ON "holidays"("organization_id", "date");
CREATE UNIQUE INDEX "attendance_records_organization_id_employee_id_work_date_key" ON "attendance_records"("organization_id", "employee_id", "work_date");
CREATE UNIQUE INDEX "attendance_records_organization_id_intern_id_work_date_key" ON "attendance_records"("organization_id", "intern_id", "work_date");
CREATE INDEX "attendance_records_organization_id_work_date_status_idx" ON "attendance_records"("organization_id", "work_date", "status");
CREATE INDEX "attendance_corrections_organization_id_status_idx" ON "attendance_corrections"("organization_id", "status");
CREATE UNIQUE INDEX "leave_types_organization_id_name_key" ON "leave_types"("organization_id", "name");
CREATE UNIQUE INDEX "leave_balances_organization_id_employee_id_leave_type_id_year_key" ON "leave_balances"("organization_id", "employee_id", "leave_type_id", "year");
CREATE UNIQUE INDEX "leave_balances_organization_id_intern_id_leave_type_id_year_key" ON "leave_balances"("organization_id", "intern_id", "leave_type_id", "year");
CREATE INDEX "leave_balances_organization_id_year_idx" ON "leave_balances"("organization_id", "year");
CREATE INDEX "leave_requests_organization_id_status_start_date_idx" ON "leave_requests"("organization_id", "status", "start_date");
CREATE INDEX "leave_requests_organization_id_employee_id_idx" ON "leave_requests"("organization_id", "employee_id");
CREATE INDEX "leave_requests_organization_id_intern_id_idx" ON "leave_requests"("organization_id", "intern_id");
CREATE INDEX "employment_documents_organization_id_employee_id_idx" ON "employment_documents"("organization_id", "employee_id");
CREATE INDEX "employment_documents_organization_id_intern_id_idx" ON "employment_documents"("organization_id", "intern_id");
CREATE INDEX "employment_documents_organization_id_expires_at_idx" ON "employment_documents"("organization_id", "expires_at");
CREATE INDEX "document_access_logs_organization_id_document_id_created_at_idx" ON "document_access_logs"("organization_id", "document_id", "created_at");
CREATE INDEX "performance_cycles_organization_id_status_idx" ON "performance_cycles"("organization_id", "status");
CREATE INDEX "evaluation_criteria_organization_id_cycle_id_idx" ON "evaluation_criteria"("organization_id", "cycle_id");
CREATE UNIQUE INDEX "performance_reviews_organization_id_cycle_id_employee_id_intern_id_review_type_key" ON "performance_reviews"("organization_id", "cycle_id", "employee_id", "intern_id", "review_type");
CREATE INDEX "performance_reviews_organization_id_cycle_id_status_idx" ON "performance_reviews"("organization_id", "cycle_id", "status");
CREATE INDEX "training_modules_organization_id_program_id_sort_order_idx" ON "training_modules"("organization_id", "program_id", "sort_order");
CREATE UNIQUE INDEX "training_progress_organization_id_intern_id_module_id_key" ON "training_progress"("organization_id", "intern_id", "module_id");
CREATE UNIQUE INDEX "intern_weekly_reports_organization_id_intern_id_week_start_key" ON "intern_weekly_reports"("organization_id", "intern_id", "week_start");
CREATE INDEX "intern_weekly_reports_organization_id_status_idx" ON "intern_weekly_reports"("organization_id", "status");
CREATE INDEX "intern_evaluations_organization_id_intern_id_evaluation_type_idx" ON "intern_evaluations"("organization_id", "intern_id", "evaluation_type");
CREATE INDEX "certificate_templates_organization_id_is_active_idx" ON "certificate_templates"("organization_id", "is_active");
CREATE UNIQUE INDEX "certificates_certificate_number_key" ON "certificates"("certificate_number");
CREATE UNIQUE INDEX "certificates_verification_code_key" ON "certificates"("verification_code");
CREATE INDEX "certificates_organization_id_intern_id_idx" ON "certificates"("organization_id", "intern_id");
CREATE INDEX "announcements_organization_id_published_at_idx" ON "announcements"("organization_id", "published_at" DESC);
CREATE UNIQUE INDEX "announcement_acknowledgements_announcement_id_user_id_key" ON "announcement_acknowledgements"("announcement_id", "user_id");
CREATE INDEX "hr_checklists_organization_id_employee_id_idx" ON "hr_checklists"("organization_id", "employee_id");
CREATE INDEX "hr_checklists_organization_id_intern_id_idx" ON "hr_checklists"("organization_id", "intern_id");
CREATE INDEX "hr_checklist_items_organization_id_checklist_id_sort_order_idx" ON "hr_checklist_items"("organization_id", "checklist_id", "sort_order");

-- Foreign keys
ALTER TABLE "employees" ADD CONSTRAINT "employees_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employment_history" ADD CONSTRAINT "employment_history_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employment_history" ADD CONSTRAINT "employment_history_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "internship_programs" ADD CONSTRAINT "internship_programs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "interns" ADD CONSTRAINT "interns_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "interns" ADD CONSTRAINT "interns_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "internship_programs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "job_openings" ADD CONSTRAINT "job_openings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_job_opening_id_fkey" FOREIGN KEY ("job_opening_id") REFERENCES "job_openings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "candidate_stage_history" ADD CONSTRAINT "candidate_stage_history_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "candidate_stage_history" ADD CONSTRAINT "candidate_stage_history_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offers" ADD CONSTRAINT "offers_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "offers" ADD CONSTRAINT "offers_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "attendance_settings" ADD CONSTRAINT "attendance_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_attendance_record_id_fkey" FOREIGN KEY ("attendance_record_id") REFERENCES "attendance_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employment_documents" ADD CONSTRAINT "employment_documents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "document_access_logs" ADD CONSTRAINT "document_access_logs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "document_access_logs" ADD CONSTRAINT "document_access_logs_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "employment_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "performance_cycles" ADD CONSTRAINT "performance_cycles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "evaluation_criteria" ADD CONSTRAINT "evaluation_criteria_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "performance_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_modules" ADD CONSTRAINT "training_modules_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "training_modules" ADD CONSTRAINT "training_modules_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "internship_programs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_progress" ADD CONSTRAINT "training_progress_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "training_progress" ADD CONSTRAINT "training_progress_intern_id_fkey" FOREIGN KEY ("intern_id") REFERENCES "interns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_progress" ADD CONSTRAINT "training_progress_module_id_fkey" FOREIGN KEY ("module_id") REFERENCES "training_modules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "intern_weekly_reports" ADD CONSTRAINT "intern_weekly_reports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "intern_weekly_reports" ADD CONSTRAINT "intern_weekly_reports_intern_id_fkey" FOREIGN KEY ("intern_id") REFERENCES "interns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "intern_evaluations" ADD CONSTRAINT "intern_evaluations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "intern_evaluations" ADD CONSTRAINT "intern_evaluations_intern_id_fkey" FOREIGN KEY ("intern_id") REFERENCES "interns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "certificate_templates" ADD CONSTRAINT "certificate_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_intern_id_fkey" FOREIGN KEY ("intern_id") REFERENCES "interns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "announcement_acknowledgements" ADD CONSTRAINT "announcement_acknowledgements_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "announcement_acknowledgements" ADD CONSTRAINT "announcement_acknowledgements_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "announcements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hr_checklists" ADD CONSTRAINT "hr_checklists_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "hr_checklist_items" ADD CONSTRAINT "hr_checklist_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "hr_checklist_items" ADD CONSTRAINT "hr_checklist_items_checklist_id_fkey" FOREIGN KEY ("checklist_id") REFERENCES "hr_checklists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- ScaleOn OS Phase 4 tenant hardening
-- =============================================================================
DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'hr_settings',
    'employees',
    'employment_history',
    'internship_programs',
    'interns',
    'job_openings',
    'career_portal_keys',
    'candidates',
    'candidate_stage_history',
    'interview_templates',
    'interviews',
    'offers',
    'attendance_settings',
    'shifts',
    'holidays',
    'attendance_records',
    'attendance_corrections',
    'leave_types',
    'leave_balances',
    'leave_requests',
    'employment_documents',
    'document_access_logs',
    'performance_cycles',
    'evaluation_criteria',
    'performance_reviews',
    'training_modules',
    'training_progress',
    'intern_weekly_reports',
    'intern_evaluations',
    'certificate_templates',
    'certificates',
    'announcements',
    'announcement_acknowledgements',
    'hr_checklists',
    'hr_checklist_items'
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

-- Attendance must belong to exactly one employee or intern.
ALTER TABLE "attendance_records"
  ADD CONSTRAINT "attendance_records_subject_exactly_one"
  CHECK (((employee_id IS NOT NULL)::int + (intern_id IS NOT NULL)::int) = 1);

ALTER TABLE "leave_requests"
  ADD CONSTRAINT "leave_requests_subject_exactly_one"
  CHECK (((employee_id IS NOT NULL)::int + (intern_id IS NOT NULL)::int) = 1);
ALTER TABLE "leave_requests"
  ADD CONSTRAINT "leave_requests_date_order"
  CHECK (end_date >= start_date);
ALTER TABLE "leave_requests"
  ADD CONSTRAINT "leave_requests_total_days_positive"
  CHECK (total_days > 0);

ALTER TABLE "leave_balances"
  ADD CONSTRAINT "leave_balances_subject_exactly_one"
  CHECK (((employee_id IS NOT NULL)::int + (intern_id IS NOT NULL)::int) = 1);
ALTER TABLE "leave_balances"
  ADD CONSTRAINT "leave_balances_non_negative"
  CHECK (entitled_days >= 0 AND used_days >= 0 AND pending_days >= 0);

ALTER TABLE "hr_settings"
  ADD CONSTRAINT "hr_settings_org_fk"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
