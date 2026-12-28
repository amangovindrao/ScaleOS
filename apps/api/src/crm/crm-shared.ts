import type { Prisma } from '@scaleon/database';
import { withTenant, type DatabaseClient, type TenantTransaction } from '@scaleon/database';
import { ForbiddenError, NotFoundError } from '@scaleon/shared';
import type { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';

export const LEAD_SOURCES = [
  'manual',
  'csv_import',
  'xlsx_import',
  'api_integration',
  'website_research',
  'lead_capture_form',
  'referral',
  'customer_referral',
  'campaign',
  'inbound_enquiry',
  'other',
] as const;

export const PROSPECT_STAGES = [
  'discovered',
  'details_verified',
  'qualified',
  'assigned',
  'outreach_started',
  'response_received',
  'followup_scheduled',
  'meeting_booked',
  'converted',
  'disqualified',
] as const;

export const OUTREACH_OUTCOMES = [
  'connected',
  'no_answer',
  'left_voicemail',
  'callback_requested',
  'interested',
  'not_interested',
  'meeting_booked',
  'proposal_requested',
  'wrong_number',
  'message_sent',
  'reply_received',
  'no_response',
  'completed',
  'other',
] as const;

export const TARGET_METRICS = [
  'leads_created',
  'leads_qualified',
  'outreach_logged',
  'followups_completed',
  'meetings_booked',
  'leads_converted',
] as const;

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/**
 * Documented conversion rule: a lead is counted as converted only when it has
 * been qualified (qualifiedAt set) and at least one outreach attempt has been
 * recorded. Entering a won stage without meeting both requirements is rejected.
 */
export const CONVERSION_REQUIREMENTS = {
  requiresQualified: true,
  requiresOutreach: true,
} as const;

export const DEFAULT_PIPELINE_STAGES: ReadonlyArray<{
  key: string;
  name: string;
  color: string;
  sortOrder: number;
  isWon: boolean;
  isLost: boolean;
}> = [
  { key: 'new_lead', name: 'New Lead', color: '#64748b', sortOrder: 10, isWon: false, isLost: false },
  { key: 'researching', name: 'Researching', color: '#0ea5e9', sortOrder: 20, isWon: false, isLost: false },
  { key: 'qualified', name: 'Qualified', color: '#6366f1', sortOrder: 30, isWon: false, isLost: false },
  { key: 'assigned', name: 'Assigned', color: '#8b5cf6', sortOrder: 40, isWon: false, isLost: false },
  { key: 'contacted', name: 'Contacted', color: '#f59e0b', sortOrder: 50, isWon: false, isLost: false },
  { key: 'responded', name: 'Responded', color: '#f97316', sortOrder: 60, isWon: false, isLost: false },
  { key: 'interested', name: 'Interested', color: '#22c55e', sortOrder: 70, isWon: false, isLost: false },
  { key: 'meeting_scheduled', name: 'Meeting Scheduled', color: '#14b8a6', sortOrder: 80, isWon: false, isLost: false },
  { key: 'proposal_sent', name: 'Proposal Sent', color: '#3b82f6', sortOrder: 90, isWon: false, isLost: false },
  { key: 'negotiation', name: 'Negotiation', color: '#a855f7', sortOrder: 100, isWon: false, isLost: false },
  { key: 'won', name: 'Won', color: '#16a34a', sortOrder: 110, isWon: true, isLost: false },
  { key: 'lost', name: 'Lost', color: '#dc2626', sortOrder: 120, isWon: false, isLost: true },
  { key: 'not_interested', name: 'Not Interested', color: '#ef4444', sortOrder: 130, isWon: false, isLost: true },
  { key: 'unreachable', name: 'Unreachable', color: '#78716c', sortOrder: 140, isWon: false, isLost: true },
];

export const DEFAULT_OUTREACH_TEMPLATES: ReadonlyArray<{
  name: string;
  category: string;
  channel: 'email' | 'whatsapp' | 'phone';
  subject: string | null;
  body: string;
}> = [
  {
    name: 'First introduction',
    category: 'first_introduction',
    channel: 'email',
    subject: 'Quick introduction — {{organization.name}}',
    body: 'Hi {{lead.contactPerson}},\n\nI am {{user.firstName}} from {{organization.name}}. We help businesses like {{lead.companyName}} with {{lead.requiredServices}}.\n\nWould you be open to a short call this week to see if there is a fit?\n\nBest regards,\n{{user.firstName}}',
  },
  {
    name: 'Service pitch',
    category: 'service_pitch',
    channel: 'email',
    subject: 'Growing {{lead.companyName}} with {{organization.name}}',
    body: 'Hi {{lead.contactPerson}},\n\nThanks for your interest in {{lead.requiredServices}}. We have delivered similar work for teams in {{lead.industry}} and can share a tailored plan for {{lead.companyName}}.\n\nShall I send over a short proposal outline?\n\n{{user.firstName}}, {{organization.name}}',
  },
  {
    name: 'Follow-up',
    category: 'follow_up',
    channel: 'email',
    subject: 'Following up on our conversation',
    body: 'Hi {{lead.contactPerson}},\n\nI wanted to follow up on my previous note about {{lead.companyName}}. Is now still a good time to connect?\n\nBest regards,\n{{user.firstName}}',
  },
  {
    name: 'Meeting request',
    category: 'meeting_request',
    channel: 'email',
    subject: '30 minutes to discuss {{lead.companyName}}',
    body: 'Hi {{lead.contactPerson}},\n\nWould a 30-minute call work this week to walk through how {{organization.name}} can support {{lead.companyName}}?\n\nLet me know a time that suits you and I will send an invite.\n\n{{user.firstName}}',
  },
  {
    name: 'Proposal follow-up',
    category: 'proposal_follow_up',
    channel: 'email',
    subject: 'Any questions on the proposal?',
    body: 'Hi {{lead.contactPerson}},\n\nI hope the proposal reached you. Do you have any questions about the scope, timeline or pricing for {{lead.companyName}}?\n\nHappy to jump on a call to walk through it.\n\n{{user.firstName}}',
  },
  {
    name: 'Re-engagement',
    category: 're_engagement',
    channel: 'email',
    subject: 'Checking back in — {{lead.companyName}}',
    body: 'Hi {{lead.contactPerson}},\n\nIt has been a while since we last spoke about {{lead.requiredServices}}. If the timing is better now, I would be glad to pick the conversation back up.\n\n{{user.firstName}}, {{organization.name}}',
  },
];

export function requireOrganizationId(auth: AuthContext): string {
  if (!auth.organizationId) {
    throw new ForbiddenError('An active organization is required for this action');
  }
  return auth.organizationId;
}

export function hasPermission(auth: AuthContext, permission: string): boolean {
  return auth.permissions.includes(permission);
}

export function canManageLeads(auth: AuthContext): boolean {
  return hasPermission(auth, 'crm.leads.manage');
}

export function canSeeBudget(auth: AuthContext): boolean {
  return canManageLeads(auth);
}

export function canAssignLeads(auth: AuthContext): boolean {
  return canManageLeads(auth) || hasPermission(auth, 'crm.leads.assign');
}

export function leadVisibilityWhere(auth: AuthContext): Prisma.LeadWhereInput {
  if (canManageLeads(auth)) {
    return {};
  }
  return {
    OR: [
      { assignedToUserId: auth.user.id },
      { ownerUserId: auth.user.id },
      { createdBy: auth.user.id },
      { discoveredBy: auth.user.id },
    ],
  };
}

export interface LeadOwnership {
  assignedToUserId: string | null;
  ownerUserId: string | null;
  createdBy: string | null;
  discoveredBy: string | null;
}

export function assertLeadAccess(auth: AuthContext, lead: LeadOwnership): void {
  if (canManageLeads(auth)) {
    return;
  }
  const userId = auth.user.id;
  const visible =
    lead.assignedToUserId === userId ||
    lead.ownerUserId === userId ||
    lead.createdBy === userId ||
    lead.discoveredBy === userId;
  if (!visible) {
    throw new NotFoundError('Lead not found');
  }
}

export function normalizeEmail(value: string | null | undefined): string | null {
  const normalized = value?.trim().toLowerCase();
  return normalized ? normalized : null;
}

export function normalizePhone(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const digits = value.replace(/\D/g, '');
  return digits.length >= 6 ? digits : null;
}

export function normalizeDomain(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  let candidate = value.trim().toLowerCase();
  if (!candidate) {
    return null;
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const host = new URL(candidate).hostname.replace(/^www\./, '');
    return host.includes('.') ? host : null;
  } catch {
    return null;
  }
}

export function cleanTags(tags: readonly string[] | undefined): string[] {
  if (!tags) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().slice(0, 40);
    if (!tag) {
      continue;
    }
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(tag);
    }
    if (result.length >= 30) {
      break;
    }
  }
  return result;
}

export function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

export function endOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(23, 59, 59, 999);
  return copy;
}

export function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

export function startOfWeek(date: Date): Date {
  const copy = startOfDay(date);
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

export interface ActivityInput {
  organizationId: string;
  leadId: string;
  type:
    | 'lead_created'
    | 'lead_updated'
    | 'status_change'
    | 'assignment_change'
    | 'phone_call'
    | 'email'
    | 'whatsapp'
    | 'meeting'
    | 'follow_up'
    | 'note'
    | 'internal_comment'
    | 'proposal'
    | 'attachment'
    | 'ai_summary'
    | 'outreach'
    | 'prospecting_stage_change'
    | 'merge'
    | 'import';
  title: string;
  description?: string | null;
  actorUserId?: string | null;
  actorType?: 'user' | 'platform_admin' | 'system' | 'ai' | 'integration';
  channel?: 'phone' | 'email' | 'whatsapp' | 'meeting' | 'other' | null;
  direction?: string | null;
  outcome?: string | null;
  occurredAt?: Date;
  followUpId?: string | null;
  outreachId?: string | null;
  metadata?: Prisma.InputJsonValue | null;
}

export async function recordActivity(
  tx: TenantTransaction,
  input: ActivityInput,
): Promise<{ id: string }> {
  return tx.leadActivity.create({
    data: {
      organizationId: input.organizationId,
      leadId: input.leadId,
      type: input.type,
      title: input.title.slice(0, 200),
      description: input.description ?? null,
      actorUserId: input.actorUserId ?? null,
      actorType: input.actorType ?? 'user',
      channel: input.channel ?? null,
      direction: input.direction ?? null,
      outcome: input.outcome ?? null,
      occurredAt: input.occurredAt ?? new Date(),
      followUpId: input.followUpId ?? null,
      outreachId: input.outreachId ?? null,
      metadata: input.metadata ?? undefined,
    },
    select: { id: true },
  });
}

export async function emitOutboxEvent(
  tx: TenantTransaction,
  input: {
    organizationId: string;
    eventType: string;
    aggregateType: string;
    aggregateId: string;
    payload: Prisma.InputJsonValue;
  },
): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      organizationId: input.organizationId,
      eventType: input.eventType,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      payload: input.payload,
    },
  });
}

export async function recordAudit(
  audit: AuditService,
  tx: TenantTransaction,
  auth: AuthContext,
  meta: RequestMeta | undefined,
  input: {
    action: string;
    resourceType: string;
    resourceId?: string | null;
    beforeState?: unknown;
    afterState?: unknown;
    metadata?: unknown;
  },
): Promise<void> {
  await audit.record(tx, {
    organizationId: auth.organizationId,
    actorType: 'user',
    actorUserId: auth.user.id,
    actorIp: meta?.ip ?? null,
    actorUserAgent: meta?.userAgent ?? null,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId ?? null,
    beforeState: input.beforeState,
    afterState: input.afterState,
    metadata: input.metadata,
    requestId: meta?.requestId ?? null,
  });
}

export async function ensureDefaultPipelineStages(
  tx: TenantTransaction,
  organizationId: string,
): Promise<void> {
  const count = await tx.pipelineStage.count({ where: { organizationId } });
  if (count > 0) {
    return;
  }
  await tx.pipelineStage.createMany({
    data: DEFAULT_PIPELINE_STAGES.map((stage) => ({
      organizationId,
      key: stage.key,
      name: stage.name,
      color: stage.color,
      sortOrder: stage.sortOrder,
      isWon: stage.isWon,
      isLost: stage.isLost,
      isSystem: true,
    })),
    skipDuplicates: true,
  });
}

export async function ensureDefaultTemplates(
  tx: TenantTransaction,
  organizationId: string,
  createdBy: string,
): Promise<void> {
  const count = await tx.outreachTemplate.count({ where: { organizationId } });
  if (count > 0) {
    return;
  }
  await tx.outreachTemplate.createMany({
    data: DEFAULT_OUTREACH_TEMPLATES.map((template) => ({
      organizationId,
      name: template.name,
      category: template.category as never,
      channel: template.channel,
      subject: template.subject,
      body: template.body,
      variables: extractTemplateVariables(`${template.subject ?? ''} ${template.body}`),
      isSystem: true,
      createdBy,
    })),
  });
}

export function extractTemplateVariables(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)) {
    if (match[1]) {
      found.add(match[1]);
    }
  }
  return [...found].sort();
}

export function renderTemplateText(text: string, variables: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (full, key: string) =>
    Object.prototype.hasOwnProperty.call(variables, key) ? variables[key] ?? '' : full,
  );
}

export function parsePagination(page: number, pageSize: number): { skip: number; take: number } {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

export function paginated<T>(
  items: T[],
  total: number,
  page: number,
  pageSize: number,
): { items: T[]; page: number; pageSize: number; total: number; totalPages: number } {
  return {
    items,
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function withCrmTenant<T>(
  db: DatabaseClient,
  auth: AuthContext,
  fn: (tx: TenantTransaction, organizationId: string) => Promise<T>,
): Promise<T> {
  const organizationId = requireOrganizationId(auth);
  return withTenant(db, organizationId, (tx) => fn(tx, organizationId));
}

export function userDisplayName(user: {
  email?: string | null;
  profile?: { firstName?: string | null; lastName?: string | null } | null;
}): string {
  const first = user.profile?.firstName?.trim() ?? '';
  const last = user.profile?.lastName?.trim() ?? '';
  const full = `${first} ${last}`.trim();
  return full || user.email || 'Unknown user';
}

export async function getUserDisplayNames(
  tx: TenantTransaction,
  userIds: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  const map = new Map<string, string>();
  if (ids.length === 0) {
    return map;
  }
  const users = await tx.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } },
  });
  for (const user of users) {
    map.set(user.id, userDisplayName(user));
  }
  return map;
}

export function serializeBudget(
  value: Prisma.Decimal | number | string | null | undefined,
  allowed: boolean,
): { estimatedBudget: string | null; budgetRestricted: boolean } {
  if (!allowed) {
    return { estimatedBudget: null, budgetRestricted: true };
  }
  if (value === null || value === undefined) {
    return { estimatedBudget: null, budgetRestricted: false };
  }
  return { estimatedBudget: String(value), budgetRestricted: false };
}

export function toIso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}
