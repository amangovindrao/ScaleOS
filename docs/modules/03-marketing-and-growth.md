# Module Specifications — Marketing & Growth

Domain code: `marketing`. Delivery phase: **P3** (all modules).

---

### M14 — Marketing Campaigns (`marketing.campaigns`)

- **Purpose:** Plan, budget and measure marketing campaigns end to end.
- **Target users:** Marketing manager, account manager, agency owner.
- **Core features:** Campaign brief (objective, channel mix, audience, start/end, budget, goals/KPIs), status lifecycle (draft → planned → active → paused → completed), tasks and deliverables link, spend tracking, results capture (leads, revenue via CRM attribution), ROI summary, client link.
- **Data owned (logical):** `campaigns`, `campaign_channels`, `campaign_goals`, `campaign_results`.
- **Data consumed:** companies (M02), leads/deals (M01, M03), budgets (M26), content (M15), email campaigns (M17), social posts (M16), landing pages (M18).
- **API boundary:** `/api/v1/campaigns` CRUD, `/campaigns/:id/results`.
- **Permissions:** `marketing.campaigns.{read,create,update,delete}`.
- **Events published:** `marketing.campaign.created`, `marketing.campaign.launched`, `marketing.campaign.completed` (v1).
- **Events consumed:** `crm.lead.created` (attribution by campaign/source), `crm.deal.won` (revenue attribution), `marketing.email_campaign.sent`, `marketing.post.published`.
- **Dependencies:** M01, M03, M15, M16, M17, M18, M26, M29.
- **Failure cases:** completing campaign with unspent budget → allowed but warned/audited; deleted client → campaigns retained with inactive client flag; attribution race (lead event before campaign save) → idempotent upsert.
- **Testing requirements:** attribution math (ROI/ROAS, cost per lead), budget reconciliation, date-range boundaries, RLS.

---

### M15 — Content Management (`marketing.content`)

- **Purpose:** Plan, draft, review and publish content assets (blogs, creatives, scripts, copies).
- **Target users:** Content writers, designers, marketing manager, client reviewers.
- **Core features:** Content items with type, channel, owner, brief, due date, asset attachments (M12), version history, editorial workflow (draft → internal review → client review → approved → published/scheduled), comments, content calendar view, reuse/repurpose links.
- **Data owned (logical):** `content_items`, `content_versions`, `content_comments`, `content_reviews`.
- **Data consumed:** campaigns (M14), clients (M02), files (M12), approval engine (M13).
- **API boundary:** `/api/v1/content` CRUD + `POST /content/:id/publish`.
- **Permissions:** `marketing.content.{read,create,update,delete,approve}`.
- **Events published:** `marketing.content.created`, `marketing.content.approved`, `marketing.content.published` (v1).
- **Events consumed:** `delivery.approval.resolved` (advance workflow when approval subject is content).
- **Dependencies:** M13, M14, M12, M28, M33.
- **Failure cases:** publishing without approval when workflow requires it → 422; version conflict on concurrent edit → optimistic concurrency error 409; client deletion → content retained.
- **Testing requirements:** workflow state machine transitions, approval gating, version immutability, permission tests, RLS.

---

### M16 — Social Media Management (`marketing.social`)

- **Purpose:** Compose, schedule and track posts across connected social accounts.
- **Target users:** Social media managers, content team.
- **Core features:** Accounts connected via integration connectors (M31), post composer with per-platform variants, media attachments, calendar/queue, scheduling with timezone, publish via provider API or manual "publish now", status/result tracking, basic metrics capture (when provider API allows), approval before scheduling.
- **Data owned (logical):** `social_accounts_ref`, `social_posts`, `social_post_variants`, `social_publish_attempts`.
- **Data consumed:** integration connections (M31), files (M12), content (M15), campaigns (M14).
- **API boundary:** `/api/v1/social/posts` CRUD + `POST /social/posts/:id/publish`, `/social/accounts`.
- **Permissions:** `marketing.social.{read,create,update,delete}`.
- **Events published:** `marketing.post.scheduled`, `marketing.post.published`, `marketing.post.failed` (v1).
- **Events consumed:** `integrations.connection.disconnected` (pause scheduled posts for that account).
- **Dependencies:** M31, M12, M15, M17 (notifications), M30, worker scheduler.
- **Failure cases:** provider token expired → post failed with actionable status, retried after reconnect; duplicate publish on retry → idempotency key per post-variant; provider rate limit → backoff and reschedule.
- **Testing requirements:** scheduler timezone handling, retry idempotency, connector mock contract tests, RLS.

---

### M17 — Email & SMS Marketing (`marketing.email`)

- **Purpose:** Send branded bulk email/SMS to consented audiences and capture engagement.
- **Target users:** Marketing managers, campaign managers.
- **Core features:** Audience lists with consent status and unsubscribe, campaign composer (MJML/HTML templates with plain-text alternative), test send, throttled batch sending via job queue, bounce/complaint webhooks, open/click tracking (privacy-friendly, org-scoped tokens), SMS via provider connector, quiet hours and frequency caps.
- **Data owned (logical):** `audiences`, `audience_members`, `email_campaigns`, `email_sends`, `email_events`, `sms_campaigns`, `sms_sends`, `consents`.
- **Data consumed:** contacts/leads (M01, M02), integration connections (M31), files (M12).
- **API boundary:** `/api/v1/marketing/email-campaigns`, `/marketing/audiences`, public tracking pixel/click redirect and unsubscribe endpoints (signed tokens).
- **Permissions:** `marketing.email.{read,create,update,delete}`.
- **Events published:** `marketing.email_campaign.sent`, `marketing.email.bounced`, `marketing.email.unsubscribed` (v1).
- **Events consumed:** `crm.contact.created` (optional list sync), `finance.invoice.overdue` (optional dunning template).
- **Dependencies:** email provider adapter (SMTP/API), M31, worker, M28, M02, M01.
- **Failure cases:** provider throttling → chunked queue with backoff; unsubscribe always honoured even if queue retries; bounced address suppressed automatically; large audience → send record per recipient with status, job resumable; no double-send via unique `(campaign_id, recipient)`.
- **Testing requirements:** consent/unsubscribe enforcement, tracking token signature/expiry, template rendering escaping (XSS in emails), queue idempotency, RLS.

---

### M18 — Landing Pages, Forms & Funnels (`marketing.landing_pages`)

- **Purpose:** Publish simple hosted lead-capture pages and forms without external tools.
- **Target users:** Marketing managers, designers, clients (view published page).
- **Core features:** Page builder with safe block schema (heading, text, image, form, button, testimonial) — no arbitrary script injection; form fields, hidden campaign source, thank-you message, custom domain optional (later), publish/unpublish, view/submission counts; submissions create leads (M01) or intake records; spam protection (honeypot + rate limit + optional Turnstile-compatible captcha).
- **Data owned (logical):** `landing_pages`, `page_blocks`, `forms`, `form_fields`, `form_submissions`.
- **Data consumed:** files (M12), campaigns (M14), leads (M01).
- **API boundary:** `/api/v1/landing-pages` (internal) and public `/api/v1/public/pages/:slug` + `POST /api/v1/public/forms/:id/submit`.
- **Permissions:** `marketing.landing_pages.{read,create,update,delete}`.
- **Events published:** `marketing.form.submitted`, `marketing.landing_page.published` (v1).
- **Events consumed:** `crm.lead.converted` (stats only).
- **Dependencies:** M01, M12, M14, M28, public rate limiting.
- **Failure cases:** public form spam/flood → rate limit + honeypot; unpublished page → 404; form field schema change with existing submissions → store submission snapshot jsonb; XSS via submitted content → always escaped, never rendered raw.
- **Testing requirements:** public endpoint abuse/rate-limit tests, XSS escaping, block schema validation, RLS on internal endpoints, slug uniqueness.
