/**
 * Domain event catalog (v1). Kept in sync with docs/MODULE_DEPENDENCIES.md.
 * Naming: <domain>.<aggregate>.<past_tense_action>
 */
export const EVENT_TYPES = [
  // CRM & Sales
  'crm.lead.created',
  'crm.lead.assigned',
  'crm.lead.converted',
  'crm.company.created',
  'crm.company.updated',
  'crm.contact.created',
  'crm.deal.created',
  'crm.deal.stage_changed',
  'crm.deal.won',
  'crm.deal.lost',
  'crm.quotation.sent',
  'crm.quotation.approved',
  'crm.quotation.rejected',
  'crm.quotation.accepted',
  'crm.activity.created',
  'crm.activity.completed',
  'crm.activity.overdue',
  'crm.meeting.scheduled',
  'crm.meeting.completed',
  'crm.meeting.cancelled',
  // Client & Delivery
  'portal.comment.created',
  'delivery.onboarding.started',
  'delivery.onboarding.completed',
  'delivery.project.created',
  'delivery.project.status_changed',
  'delivery.project.completed',
  'delivery.task.created',
  'delivery.task.assigned',
  'delivery.task.completed',
  'delivery.time.submitted',
  'delivery.time.approved',
  'delivery.file.uploaded',
  'delivery.file.deleted',
  'delivery.approval.requested',
  'delivery.approval.resolved',
  // Marketing & Growth
  'marketing.campaign.created',
  'marketing.campaign.launched',
  'marketing.campaign.completed',
  'marketing.content.created',
  'marketing.content.approved',
  'marketing.content.published',
  'marketing.post.scheduled',
  'marketing.post.published',
  'marketing.post.failed',
  'marketing.email_campaign.sent',
  'marketing.email.bounced',
  'marketing.email.unsubscribed',
  'marketing.form.submitted',
  'marketing.landing_page.published',
  // HR & Workforce
  'hr.employee.created',
  'hr.employee.updated',
  'hr.employee.offboarded',
  'hr.attendance.clocked_in',
  'hr.attendance.clocked_out',
  'hr.attendance.regularized',
  'hr.leave.requested',
  'hr.leave.approved',
  'hr.leave.rejected',
  'hr.leave.cancelled',
  'hr.candidate.applied',
  'hr.candidate.stage_changed',
  'hr.offer.accepted',
  // Finance
  'finance.invoice.created',
  'finance.invoice.issued',
  'finance.invoice.paid',
  'finance.invoice.overdue',
  'finance.invoice.voided',
  'finance.payment.received',
  'finance.payment.allocated',
  'finance.payment.failed',
  'finance.payment.refunded',
  'finance.expense.submitted',
  'finance.expense.approved',
  'finance.expense.rejected',
  'finance.expense.reimbursed',
  'finance.budget.exceeded',
  // Communication & Collaboration
  'comm.channel.created',
  'comm.message.sent',
  'comm.mention.created',
  'comm.calendar.event_created',
  'comm.calendar.event_updated',
  'comm.calendar.event_cancelled',
  'comm.knowledge.page_published',
  // Analytics
  'analytics.report.generated',
  'analytics.export.completed',
  // Automation & Platform
  'automation.workflow.published',
  'automation.workflow_run.started',
  'automation.workflow_run.completed',
  'automation.workflow_run.failed',
  'integrations.connection.connected',
  'integrations.connection.disconnected',
  'integrations.connection.error',
  'integrations.sync.completed',
  'integrations.sync.failed',
  'documents.document.generated',
  'billing.subscription.changed',
  'billing.entitlement.changed',
  'billing.trial.expiring',
  'billing.usage.limit_reached',
  'platform.member.invited',
  'platform.member.joined',
  'platform.member.removed',
  'platform.role.changed',
  'platform.organization.settings_updated',
  'platform.tenant.created',
  'platform.tenant.suspended',
  // AI & Voice
  'ai.session.started',
  'ai.tool.executed',
  'ai.tool.confirmation_requested',
  'ai.usage.recorded',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export interface EventActor {
  type: 'user' | 'platform_admin' | 'system' | 'ai' | 'integration';
  userId?: string;
}

export interface EventEnvelope<TPayload = Record<string, unknown>> {
  eventId: string;
  eventType: EventType;
  eventVersion: number;
  organizationId: string | null;
  occurredAt: string;
  actor: EventActor;
  correlationId: string | null;
  causationId: string | null;
  payload: TPayload;
}
