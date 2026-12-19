# Module Specifications — Communication & Collaboration

Domain codes: `comm` (M27, M28, M32, M34). Delivery phase: **P3** (M27, M28, M32, M34); real-time transport hardened in P5.

---

### M27 — Internal Communication / Chat (`comm.inbox`)

- **Purpose:** Give teams project, department and direct-message conversations without leaving ScaleOn OS.
- **Target users:** All internal members (client users only in portal-scoped threads when enabled).
- **Core features:** Channels (department, project, team auto-created), direct messages, threads/replies, mentions (`@user`, `@channel`), attachments (M12), read/unread state and unread badges, message search (PostgreSQL full-text initially), edit/delete own messages (soft-delete tombstone), presence and real-time delivery via WebSocket/SSE with reconnect catch-up by cursor.
- **Data owned (logical):** `chat_channels`, `chat_channel_members`, `chat_messages`, `chat_read_receipts`, `chat_mentions`.
- **Data consumed:** users (M36), files (M12), projects (M09).
- **API boundary:** `/api/v1/comm/channels`, `/comm/channels/:id/messages` (cursor pagination), WebSocket namespace `/ws/chat`.
- **Permissions:** `comm.inbox.{read,create}` + channel membership/visibility rules (private channels, project channels respect project membership).
- **Events published:** `comm.message.sent`, `comm.channel.created`, `comm.mention.created` (v1).
- **Events consumed:** `delivery.project.created` (create project channel), `platform.member.removed` (remove from channels).
- **Dependencies:** M28 (notifications for mentions), M12, M36, real-time gateway, M38 (assistant summaries later).
- **Failure cases:** WebSocket disconnect → client resumes from last message cursor; duplicate client send (retry) → client-generated `idempotency_key` unique per channel; message posted to channel user was removed from → 403; cross-tenant channel id → 404; message flooding → rate limit. No message content is ever logged.
- **Testing requirements:** channel visibility/membership authorization matrix, pagination stability, idempotent send, WebSocket reconnect catch-up, RLS.

---

### M28 — Notifications (`comm.notifications`)

- **Purpose:** Deliver in-app (and optionally email) notifications for mentions, assignments, approvals, reminders and system events.
- **Target users:** All users.
- **Core features:** Notification inbox with unread count, notification preferences per category/channel (in-app, email digest/instant), template registry with safe interpolation, fan-out to users/roles on events, dedupe/coalescing window, mark read/archive, retention cleanup, real-time unread badge (SSE/WebSocket).
- **Data owned (logical):** `notifications`, `notification_preferences`, `notification_templates`.
- **Data consumed:** all domain events via subscription; users (M36).
- **API boundary:** `/api/v1/notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all`, `GET /notifications/unread-count`.
- **Permissions:** `comm.notifications.read` (self-only; cannot read another user's notifications).
- **Events published:** none to domain consumers (delivery side effect); emits `comm.notification.created` internally for real-time push.
- **Events consumed:** subscribes to assign/mention/approval/reminder/overdue/payment job events across modules (explicit allowlist).
- **Dependencies:** M36, email adapter, M17 (provider config), M12, worker.
- **Failure cases:** notification consumer failure retries via queue; duplicate delivery deduped by `dedupe_key`; email provider down → in-app still created, email marked failed in job; user with preferences off → still respects security-critical notifications (cannot opt out of security alerts); deleted recipient → skipped.
- **Testing requirements:** preference matrix, fan-out target resolution (role → users), dedupe window, self-only authorization, template escaping, RLS.

---

### M32 — Calendar & Scheduling (`comm.calendar`)

- **Purpose:** One internal calendar for events, meetings, deadlines, leave and resource bookings.
- **Target users:** All internal members.
- **Core features:** Personal and shared calendars, event CRUD with attendees and RSVP, all-day events, recurrence rules (RFC 5545 subset), reminders, ICS export/subscription feed (signed per-user token), visibility (private/busy-only/public within org), conflict detection, resource/room booking optional, external calendar sync via connectors (M31).
- **Data owned (logical):** `calendar_events`, `calendar_attendees`, `calendar_reminders`, `calendar_resources`, `calendar_sync_links`, `calendar_external_event_links`.
- **Data consumed:** users (M36), meetings (M06), leave (M21, shown as busy), project milestones (M09 deadlines).
- **API boundary:** `/api/v1/comm/calendar/events`, `/comm/calendar/feed/:token.ics` (signed), `/ws/calendar` optional.
- **Permissions:** `comm.calendar.{read,create,update,delete}` (+ self-scoping; private events visible only to owner/attendees).
- **Events published:** `comm.calendar.event_created`, `comm.calendar.event_updated`, `comm.calendar.event_cancelled` (v1).
- **Events consumed:** `crm.meeting.scheduled|cancelled`, `hr.leave.approved`, `delivery.task.completed` (optional), external sync webhooks.
- **Dependencies:** M06, M21, M28, M31, worker scheduler (reminders, sync).
- **Failure cases:** recurrence expansion limits (max instances per query window, e.g., 2 years) to prevent runaway; DST handling with IANA timezone ids stored with event; external sync loops → skip events originating from the same connection via `external_event_links`; ICS token revocation via `platform.security.manage`.
- **Testing requirements:** recurrence expansion, DST/timezone cases, private event visibility, ICS feed token auth/revocation, sync loop prevention, RLS.

---

### M34 — Team Collaboration & Knowledge Base (`comm.knowledge`)

- **Purpose:** Shared internal wiki, SOPs and templates so know-how is not lost when people leave.
- **Target users:** All members; authors/editors per space.
- **Core features:** Spaces (department/team/public), nested pages, rich-text editor with safe markdown/HTML subset, page history and restore, comments, page-level permissions (space membership + role), templates, search (PostgreSQL full-text), linking to entities, "publish to client portal" flag (exposes selected page read-only to linked client users), stale-content review reminders.
- **Data owned (logical):** `kb_spaces`, `kb_space_members`, `kb_pages`, `kb_page_versions`, `kb_page_comments`.
- **Data consumed:** users (M36), files (M12).
- **API boundary:** `/api/v1/comm/knowledge/spaces`, `/comm/knowledge/pages` (+ search endpoint).
- **Permissions:** `comm.knowledge.{read,create,update,delete}` (+ space membership for private spaces).
- **Events published:** `comm.knowledge.page_published` (v1).
- **Events consumed:** `platform.member.removed` (retain authored pages, reassign owner prompt).
- **Dependencies:** M36, M12, M28, M38 (assistant retrieval source).
- **Failure cases:** concurrent edit conflict → optimistic concurrency with 409 and merge UI; XSS via pasted HTML → server-side sanitization allowlist; version history unbounded → retention policy keeps last N + monthly snapshots; private space leak via search → search query scoped by same membership predicate.
- **Testing requirements:** sanitization (XSS payload suite), space/page permission matrix, version restore, search scoping, RLS.
