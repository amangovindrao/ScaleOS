# Module Specifications — Finance

Domain code: `finance`. Delivery phase: **P4** (all modules).
Money policy: amounts stored as `numeric(18,4)` in transaction currency with ISO-4217 `currency`; all arithmetic in application code uses a decimal library (no floats); rounding per line half-up, document totals from rounded lines. Statutory tax rates are data entered by the organization; ScaleOn OS does not provide tax advice.

---

### M23 — Invoices & Business Quotations (`finance.invoices`)

- **Purpose:** Bill clients for projects, time, retainers and products; track receivables status.
- **Target users:** Finance administrators, account managers, owners; clients (portal view).
- **Core features:** Invoice from scratch, from quotation (M04), from unbilled time entries (M11) or milestones; line items, discounts, tax rates, currency, due dates and payment terms, invoice numbering per organization (gapless sequence within a fiscal year), draft → issued → partially paid → paid → overdue → void/cancelled, credit notes, recurring invoices, PDF generation (M33), email send (M17 provider), portal visibility, aging report (M29).
- **Data owned (logical):** `invoice_sequences`, `invoices`, `invoice_items`, `invoice_payments_alloc`, `credit_notes`, `recurring_invoice_schedules`.
- **Data consumed:** companies/contacts (M02), projects/time (M09, M11), quotations (M04), payments (M24), files (M12), tax rates (org settings).
- **API boundary:** `/api/v1/finance/invoices` CRUD, `POST /invoices/:id/issue`, `/void`, `/send`, `GET /invoices/:id/pdf`.
- **Permissions:** `finance.invoices.{read,create,update,delete,approve,export}`.
- **Events published:** `finance.invoice.created`, `finance.invoice.issued`, `finance.invoice.paid`, `finance.invoice.overdue`, `finance.invoice.voided` (v1).
- **Events consumed:** `finance.payment.received` (allocation → status update), `crm.deal.won` (optional draft), scheduler (overdue detection).
- **Dependencies:** M02, M04, M09, M11, M24, M33, M29, M28, M07.
- **Failure cases:** issuing without required fields → 422; number gaps/duplicates → sequence row locked in transaction; editing an issued invoice → only credit note / void (immutability); currency mismatch on payment allocation → rejected; PDF/job failure does not block issuing.
- **Testing requirements:** money math incl. discounts/taxes/rounding, gapless numbering under concurrency, state transitions, immutability after issue, overdue date boundaries in org timezone, RLS.

---

### M24 — Payments & Collections (`finance.payments`)

- **Purpose:** Record incoming client payments, allocate them to invoices and chase overdue receivables.
- **Target users:** Finance administrators, account managers.
- **Core features:** Manual payment entry (bank transfer, UPI, cash, cheque, card reference), payment allocation across multiple invoices (partial allowed), unallocated credit, refunds, overdue reminders schedule with templates (email/portal notification), dunning escalation, collection activity log, optional payment-gateway connector (M31) with signature-verified webhooks.
- **Data owned (logical):** `payments`, `payment_allocations`, `refunds`, `collection_reminders`, `payment_gateway_events`.
- **Data consumed:** invoices (M23), companies (M02), integration connections (M31), email adapter.
- **API boundary:** `/api/v1/finance/payments` CRUD, `POST /payments/:id/allocations`, `/finance/invoices/:id/remind`, webhook `POST /api/v1/webhooks/payments/:providerKey`.
- **Permissions:** `finance.payments.{read,create,update}` (`update` covers void/reverse with audit; no hard delete).
- **Events published:** `finance.payment.received`, `finance.payment.allocated`, `finance.payment.failed`, `finance.payment.refunded` (v1).
- **Events consumed:** `finance.invoice.issued` (schedule reminders if terms configured), gateway webhook → payment event.
- **Dependencies:** M23, M31, M17, M28, M29.
- **Failure cases:** over-allocation → 422 (sum of allocations ≤ remaining); duplicate gateway webhook → idempotent by provider event id; reversal of allocated payment requires unallocation first (transaction); reminders never duplicate per `(invoice_id, reminder_step)`.
- **Testing requirements:** allocation invariants (outstanding never negative), webhook signature + idempotency, reminder scheduling dedupe, RLS.

---

### M25 — Expense Management (`finance.expenses`)

- **Purpose:** Capture, approve and reimburse employee and project expenses.
- **Target users:** Employees, managers, finance administrators.
- **Core features:** Expense claims with line items (category, date, amount, currency, merchant, payment method), receipt attachments (M12), project/client/campaign allocation, mileage/per-diem optional, policy flags (limit per category, receipt required above threshold), approval workflow (M13), reimbursement tracking (paid with reference), corporate card statement import (CSV) optional.
- **Data owned (logical):** `expense_categories`, `expense_reports`, `expense_items`, `expense_policies`, `reimbursements`.
- **Data consumed:** employees (M19), projects (M09), campaigns (M14), approvals (M13), files (M12).
- **API boundary:** `/api/v1/finance/expenses` CRUD + `POST /expenses/:id/submit|reimburse`.
- **Permissions:** `finance.expenses.{read,create,update,delete,approve}`.
- **Events published:** `finance.expense.submitted`, `finance.expense.approved`, `finance.expense.rejected`, `finance.expense.reimbursed` (v1).
- **Events consumed:** `delivery.approval.resolved` (approval outcome), `hr.employee.offboarded` (block new claims).
- **Dependencies:** M13, M19, M09, M12, M26, M29.
- **Failure cases:** editing submitted report → withdraw/reopen only before first approval; policy violation override requires approver with reason (audited); receipt missing → blocked when policy requires it; multi-currency conversion uses org-configured rate table snapshot at submission.
- **Testing requirements:** policy evaluation table tests, approval state machine, reimbursement totals, attachment access, RLS.

---

### M26 — Budgeting & Profitability (`finance.budgets`)

- **Purpose:** Give leadership project, department and client profitability and budget control.
- **Target users:** Agency owner, finance administrator, project managers (own projects).
- **Core features:** Project budgets (hours + amount) with burn tracking from time entries and expenses; department budgets by period; client profitability (revenue from paid/issued invoices minus cost: time cost rate × hours + expenses); utilization inputs; budget thresholds with alerts (80%/100%); forecasts; variance reports; export (M29).
- **Data owned (logical):** `budgets`, `budget_lines`, `cost_rates`, `budget_alerts`.
- **Data consumed:** projects (M09), time (M11), expenses (M25), invoices/payments (M23, M24), employees (M19 cost rate), campaigns (M14).
- **API boundary:** `/api/v1/finance/budgets`, `/finance/profitability`.
- **Permissions:** `finance.budgets.{read,create,update,delete}` (project managers read own-project budgets via scoping; cost rates restricted by `finance.budgets.rates.manage` folded into update).
- **Events published:** `finance.budget.exceeded` (v1).
- **Events consumed:** `delivery.time.approved`, `finance.expense.approved`, `finance.invoice.issued`, `finance.payment.received`, `delivery.project.created`.
- **Dependencies:** M09, M11, M23, M24, M25, M29.
- **Failure cases:** stale aggregation after missed event → nightly reconciliation job recomputes from source data; rate change does not retroactively change approved historical cost (snapshot on entry/period); division by zero in margin → null-safe; currency mixing → group in org currency with stored rates.
- **Testing requirements:** burn and margin math with fixtures, threshold alert dedupe, reconciliation job, permission scoping, RLS.


## Implementation status (Prompt 5A)

- Data model: `database/schema/finance.prisma` — settings, tax rates, invoices/items/revisions/events, payments, refunds, credit notes, approval policies and approvals, expense categories/expenses/reimbursements/recurring expenses, recurring invoices, vendors/vendor bills/vendor bill payments, gateway connections, gateway transactions, webhook events and finance documents. All tables are tenant-scoped through `organization_id`.
- API module: `apps/api/src/finance/` (`finance-logic.ts`, `finance-shared.ts`, `billing.service.ts`, `expenses.service.ts`, `reports.service.ts`, `gateways.service.ts`, `finance.controller.ts`, `expenses.controller.ts`). Routes live under `/api/v1/finance/*`.
- Money math: integer-cent BigInt calculations in `finance-logic.ts` (line gross/discount/net/tax/total, exclusive and inclusive tax, document numbering with financial-year tokens, due dates, balance and status derivation, aging buckets, recurring dates, expense transitions, approval levels, HMAC webhook verification).
- Invoices: draft → pending approval → issued → partially paid → paid / overdue, with cancel and void, revision snapshots, append-only invoice events and payment/credit-note driven balance recalculation.
- Payments and refunds: manual payments with outstanding-balance checks, refund request → approve/reject → process (payment status and invoice balance updated). Gateway payments are recorded only from signature-verified webhooks, idempotent per (connection, event id) and per provider transaction id.
- Gateways: per-organization provider connections (`razorpay`, `stripe`, `payu`, `phonepe`, `generic`) with credentials encrypted via `CredentialCryptoService`; payment order creation is implemented for Razorpay and Stripe; raw card data is never stored.
- Expenses, reimbursements, vendors, bills and recurring invoices: full status workflows, independent-approver enforcement, self-approval blocks, and scheduled recurring invoice generation (`POST /finance/recurring-invoices/generate-due`).
- Reports: dashboard, aging, monthly revenue, client statement, project profitability, expense summary and tax summary.
- Permissions: finance resources expanded in `packages/permissions` (`invoices`, `payments`, `refunds`, `credit_notes`, `expenses`, `reimbursements`, `vendors`, `vendor_bills`, `recurring_invoices`, `gateways`, `settings`, `reports`, `budgets`).

### Open items

- SQL migration for `finance.prisma` is not generated yet (the Prisma diff CLI produced no output in this environment); generate with `SHADOW_DATABASE_URL` set and apply with `prisma migrate deploy`.
- Bulk reminders/scheduled overdue transition, PDF document rendering, and provider adapters for PayU/PhonePe payment collection are not implemented; those providers work for webhook verification only.
- Finance web UI pages are not built yet.
