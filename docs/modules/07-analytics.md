# Module Specifications — Analytics

Domain code: `analytics`. Delivery phase: **P4**.

---

### M29 — Reporting & Business Intelligence (`analytics.reports`)

- **Purpose:** Turn operational data into trustworthy dashboards, scheduled reports and exports without hand-built spreadsheets.
- **Target users:** Agency owner, department heads, managers (scoped dashboards), finance.
- **Core features:**
  - Curated, permission-filtered report definitions (sales pipeline & forecast, revenue & collections, project profitability & utilisation, marketing ROI, HR headcount/attendance/leave, client health).
  - Dashboard widgets from a safe metric registry (no arbitrary SQL from users) with date-range and org-timezone filters.
  - Row-level filtering: a report shows only data the viewer can read (e.g., project manager sees own projects; employee sees no financials).
  - Scheduled reports (daily/weekly/monthly) delivered by email or in-app; async export to CSV/XLSX stored as a file (M12) with signed download link.
  - Materialised read models (summary tables updated by events + nightly reconciliation) for heavy aggregates; live queries for small/simple views.
- **Data owned (logical):** `report_definitions`, `dashboards`, `dashboard_widgets`, `report_schedules`, `report_runs`, `metric_snapshots` (read models).
- **Data consumed:** orders/revenue data via events and read-only service queries from M01, M03, M09, M11, M14, M19, M20, M21, M23, M24, M25, M26.
- **API boundary:** `/api/v1/analytics/dashboards`, `/analytics/reports/:key`, `/analytics/exports`, `POST /analytics/reports/:key/run`.
- **Permissions:** `analytics.reports.{read,create,update,delete,export}` (read results are always intersected with the viewer's domain permissions).
- **Events published:** `analytics.report.generated`, `analytics.export.completed` (v1).
- **Events consumed:** domain events needed to maintain read models: `crm.deal.*`, `delivery.project.*`, `delivery.time.approved`, `finance.invoice.*`, `finance.payment.*`, `finance.expense.*`, `hr.leave.approved`, `marketing.campaign.*`.
- **Dependencies:** all transactional modules; worker (aggregation + export); M12 (files); M28.
- **Failure cases:** read model lag → show "as of" timestamp; reconciliation drift → nightly job recomputes and alerts on mismatch; export too large → capped rows / background job with progress and expiry; viewer lacking underlying permission → metric returns 403/omitted with explanation, never leaked totals; report query timeout → statement timeout + 504 envelope; timezone boundaries wrong around midnight → all aggregates use org-configured timezone.
- **Testing requirements:** metric definitions unit-tested with fixture datasets (known expected values), permission-filtering tests per role, read-model reconciliation test, export expiry, date-range/timezone edge cases, RLS.
- **Performance requirement:** dashboard endpoints p95 < 500 ms using read models; no unbounded table scans (every report query covered by index review).
