# Module Specifications — HR & Workforce

Domain code: `hr`. Delivery phase: **P4** (all modules).

---

### M19 — Employee Management (`hr.employees`)

- **Purpose:** Maintain the employee directory, employment records and org structure.
- **Target users:** HR administrators, managers, all members (directory view).
- **Core features:** Employee record linked 1:1 to a user membership (employee code, designation, department, team, reporting manager, employment type, joining/exit dates, compensation summary restricted by permission), document store (M12), onboarding/offboarding checklists, org chart view, status lifecycle (active, probation, notice, exited), transfer/promotion history.
- **Data owned (logical):** `employees`, `employment_history`, `employee_documents`, `employee_checklists`.
- **Data consumed:** users/memberships (M36), departments/teams, files (M12), documents (M33).
- **API boundary:** `/api/v1/hr/employees` CRUD + `/hr/employees/:id/offboard`.
- **Permissions:** `hr.employees.{read,create,update,delete}` (sensitive fields additionally require `hr.employees.compensation.read`).
- **Events published:** `hr.employee.created`, `hr.employee.updated`, `hr.employee.offboarded` (v1).
- **Events consumed:** `platform.member.joined` (link new member → employee record draft), `platform.member.removed` (offboarding trigger).
- **Dependencies:** M36, M12, M20, M21, M28, M33.
- **Failure cases:** duplicate employee code → unique constraint; offboarding with pending tasks → checklist with reassignment reminder; compensation access leaks via list endpoints → field-level filtering tested; deletion never hard-deletes (soft delete + audit).
- **Testing requirements:** field-level authorization for compensation, org-chart consistency (manager loops rejected), offboarding events, RLS.

---

### M20 — Attendance Management (`hr.attendance`)

- **Purpose:** Track daily attendance, work hours and regularisation.
- **Target users:** Employees (self), managers, HR.
- **Core features:** Clock in/out (web/mobile), optional geolocation/IP policy flags, daily summary and break time, shifts and weekly offs (organization-configured), late/early/half-day computation in org timezone, regularization requests and approvals, monthly attendance register, overtime summary, export.
- **Data owned (logical):** `attendance_shifts`, `attendance_records`, `attendance_punches`, `attendance_regularization_requests`, `holidays`.
- **Data consumed:** employees (M19), leave (M21 — approved leave marks day as on-leave), org settings (M36 timezone).
- **API boundary:** `/api/v1/hr/attendance/clock-in|clock-out`, `/hr/attendance/records`, `/hr/attendance/regularization`.
- **Permissions:** `hr.attendance.{read,create,update}` (+ `hr.attendance.approve` for regularisation).
- **Events published:** `hr.attendance.clocked_in`, `hr.attendance.clocked_out`, `hr.attendance.regularized` (v1).
- **Events consumed:** `hr.leave.approved` (mark on-leave), `hr.employee.offboarded`.
- **Dependencies:** M19, M21, M36, M29.
- **Failure cases:** duplicate clock-in → returns existing open session or 409 per policy; clock-out without clock-in → 422; midnight-crossing shift attributed to shift date, not UTC date; timezone DST-safe computation; manual edits require approval and are audited.
- **Testing requirements:** shift/date boundary cases around midnight and timezone, late/half-day calculation table-driven tests, regularisation approval permissions, RLS.

---

### M21 — Leave Management (`hr.leave`)

- **Purpose:** Manage leave types, balances, requests and approvals.
- **Target users:** Employees, managers, HR.
- **Core features:** Leave types (paid, sick, unpaid, comp-off) with accrual rules (annual grant, monthly accrual), balance ledger, holiday calendar aware date counting (half-days), request with reason and optional document, approval chain via approval engine, cancellation/revocation, team leave calendar, carry-forward/encashment rules (configured per policy), accrual job.
- **Data owned (logical):** `leave_types`, `leave_policies`, `leave_balances`, `leave_ledger`, `leave_requests`.
- **Data consumed:** employees (M19), holidays (M20), approvals (M13), users (M36).
- **API boundary:** `/api/v1/hr/leaves`, `/hr/leave-types`, `/hr/leave-balances`.
- **Permissions:** `hr.leave.{read,create,update,approve}` (`read` self-scoped for employees; approvers see their reports).
- **Events published:** `hr.leave.requested`, `hr.leave.approved`, `hr.leave.rejected`, `hr.leave.cancelled` (v1).
- **Events consumed:** `hr.attendance.regularized` (optional comp-off credit), `hr.employee.offboarded` (close balances).
- **Dependencies:** M13, M19, M20, M28, worker scheduler (accrual), M29.
- **Failure cases:** insufficient balance → 422 with available balance (negative-balance policy if configured); overlapping leave request → 409; cancellation after approval restores ledger atomically; concurrent requests double-spend balance → lock balance row / check constraint within transaction.
- **Testing requirements:** balance ledger invariant (sum of ledger = balance), overlap detection, holiday/weekly-off exclusion, concurrency double-spend, approval permissions, RLS.

---

### M22 — Recruitment Management (`hr.recruitment`)

- **Purpose:** Manage job openings, candidates, interviews and offers.
- **Target users:** HR, hiring managers, interviewers.
- **Core features:** Requisitions/openings (department, location, type, budget), public or tokenized application form, candidate pipeline stages, resume upload (M12), interview scheduling (M06), scorecards and feedback, offer approval and release, candidate communication templates, rejection reasons, conversion to employee (M19) upon joining.
- **Data owned (logical):** `job_openings`, `candidates`, `applications`, `candidate_stage_history`, `interviews`, `interview_feedback`, `offers`.
- **Data consumed:** employees/departments (M19), meetings (M06), approvals (M13), files (M12), documents (M33), email (M17 provider adapter).
- **API boundary:** `/api/v1/hr/recruitment/openings`, `/candidates`, `/applications`, `/interviews`, public `POST /api/v1/public/careers/:openingToken/apply`.
- **Permissions:** `hr.recruitment.{read,create,update,delete}` (+ `hr.recruitment.offer.approve` via M13).
- **Events published:** `hr.candidate.applied`, `hr.candidate.stage_changed`, `hr.offer.accepted` (v1).
- **Events consumed:** `hr.offer.accepted` → M19 creates employee draft (when joining date arrives).
- **Dependencies:** M19, M06, M13, M12, M33, M28.
- **Failure cases:** public application spam/oversize files → rate limit + size/type validation; candidate consent and retention — purge job after configured retention; duplicate candidate by email per opening → 409 or merge; interview double-booking → conflict handling.
- **Testing requirements:** stage machine, public endpoint validation/abuse, retention purge job, PII access permissions, RLS.
