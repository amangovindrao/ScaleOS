import type { Prisma, TaskStatus, TenantTransaction } from '@scaleos/database';
import { withTenant } from '@scaleos/database';
import { ForbiddenError, NotFoundError, ValidationError } from '@scaleos/shared';
import type { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { recordAudit, emitOutboxEvent } from '../crm/crm-shared';

export { recordAudit, emitOutboxEvent };

export const DEFAULT_PROJECT_STATUSES = [
  { key: 'planning', name: 'Planning', color: '#64748b', sortOrder: 10, isDefault: true, isTerminal: false },
  { key: 'not_started', name: 'Not started', color: '#94a3b8', sortOrder: 20, isDefault: false, isTerminal: false },
  { key: 'active', name: 'Active', color: '#3b82f6', sortOrder: 30, isDefault: false, isTerminal: false },
  { key: 'on_hold', name: 'On hold', color: '#f59e0b', sortOrder: 40, isDefault: false, isTerminal: false },
  { key: 'at_risk', name: 'At risk', color: '#ef4444', sortOrder: 50, isDefault: false, isTerminal: false },
  { key: 'completed', name: 'Completed', color: '#16a34a', sortOrder: 60, isDefault: false, isTerminal: true },
  { key: 'cancelled', name: 'Cancelled', color: '#78716c', sortOrder: 70, isDefault: false, isTerminal: true },
  { key: 'archived', name: 'Archived', color: '#475569', sortOrder: 80, isDefault: false, isTerminal: true },
] as const;

export const DEFAULT_TASK_STATUSES = [
  { key: 'backlog', name: 'Backlog', color: '#64748b', category: 'todo', sortOrder: 10, isDefault: true },
  { key: 'todo', name: 'To do', color: '#94a3b8', category: 'todo', sortOrder: 20, isDefault: false },
  { key: 'in_progress', name: 'In progress', color: '#3b82f6', category: 'in_progress', sortOrder: 30, isDefault: false },
  { key: 'under_review', name: 'Under review', color: '#8b5cf6', category: 'in_review', sortOrder: 40, isDefault: false },
  { key: 'changes_requested', name: 'Changes requested', color: '#f97316', category: 'in_progress', sortOrder: 50, isDefault: false },
  { key: 'blocked', name: 'Blocked', color: '#ef4444', category: 'blocked', sortOrder: 60, isDefault: false },
  { key: 'completed', name: 'Completed', color: '#16a34a', category: 'done', sortOrder: 70, isDefault: false },
  { key: 'cancelled', name: 'Cancelled', color: '#78716c', category: 'cancelled', sortOrder: 80, isDefault: false },
] as const;

export function requireOrganizationId(auth: AuthContext): string {
  if (!auth.organizationId) {
    throw new ForbiddenError('An active organization is required for this action');
  }
  return auth.organizationId;
}

export function hasPermission(auth: AuthContext, permission: string): boolean {
  return auth.permissions.includes(permission);
}

export function canManageProjects(auth: AuthContext): boolean {
  return hasPermission(auth, 'delivery.projects.update') || hasPermission(auth, 'delivery.projects.manage');
}

export function canAssignTasks(auth: AuthContext): boolean {
  return (
    hasPermission(auth, 'delivery.tasks.assign') ||
    hasPermission(auth, 'delivery.projects.update') ||
    hasPermission(auth, 'delivery.projects.manage')
  );
}

export function canApproveDeliverables(auth: AuthContext): boolean {
  return hasPermission(auth, 'delivery.deliverables.approve') || canManageProjects(auth);
}

export function canApproveTime(auth: AuthContext): boolean {
  return hasPermission(auth, 'delivery.time.approve') || canManageProjects(auth);
}

export async function withDeliveryTenant<T>(
  db: Parameters<typeof withTenant>[0],
  auth: AuthContext,
  fn: (tx: TenantTransaction, organizationId: string) => Promise<T>,
): Promise<T> {
  const organizationId = requireOrganizationId(auth);
  return withTenant(db, organizationId, (tx) => fn(tx, organizationId));
}

export function cleanTags(tags: ReadonlyArray<string> | undefined | null): string[] {
  if (!tags) return [];
  return [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))].slice(0, 30);
}

export function parseOptionalDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError('Invalid date value');
  }
  return date;
}

export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function parseDateOnly(value: string): Date {
  const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError('Invalid date value');
  }
  return date;
}

export function projectAccessWhere(auth: AuthContext): Prisma.ProjectWhereInput {
  if (canManageProjects(auth)) {
    return {};
  }
  const userId = auth.user.id;
  return {
    OR: [
      { managerUserId: userId },
      { createdBy: userId },
      { members: { some: { userId } } },
      { tasks: { some: { OR: [{ assigneeUserId: userId }, { ownerUserId: userId }, { assignees: { some: { userId } } }] } } },
    ],
  };
}

export function taskAccessWhere(auth: AuthContext): Prisma.TaskWhereInput {
  if (canManageProjects(auth)) {
    return {};
  }
  const userId = auth.user.id;
  return {
    OR: [
      { assigneeUserId: userId },
      { ownerUserId: userId },
      { createdBy: userId },
      { assignees: { some: { userId } } },
      { project: projectAccessWhere(auth) },
    ],
  };
}

export async function ensureProjectStatuses(tx: TenantTransaction, organizationId: string): Promise<void> {
  const count = await tx.projectStatusConfig.count({ where: { organizationId } });
  if (count > 0) return;
  await tx.projectStatusConfig.createMany({
    data: DEFAULT_PROJECT_STATUSES.map((status) => ({ organizationId, ...status })),
    skipDuplicates: true,
  });
}

export async function ensureTaskStatuses(tx: TenantTransaction, organizationId: string): Promise<void> {
  const count = await tx.taskStatusConfig.count({ where: { organizationId } });
  if (count > 0) return;
  await tx.taskStatusConfig.createMany({
    data: DEFAULT_TASK_STATUSES.map((status) => ({ organizationId, ...status })),
    skipDuplicates: true,
  });
}

export async function nextProjectCode(
  tx: TenantTransaction,
  organizationId: string,
  name: string,
  now = new Date(),
): Promise<string> {
  const year = now.getUTCFullYear();
  const prefixFromName = name
    .trim()
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .join('')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4) || 'PRJ';
  const base = `${prefixFromName}-${year}-`;
  const existing = await tx.project.findMany({
    where: { organizationId, code: { startsWith: base } },
    select: { code: true },
  });
  let max = 0;
  for (const row of existing) {
    const suffix = Number.parseInt(row.code.slice(base.length), 10);
    if (Number.isFinite(suffix) && suffix > max) max = suffix;
  }
  return `${base}${String(max + 1).padStart(4, '0')}`;
}

export async function assertProjectVisible(
  tx: TenantTransaction,
  auth: AuthContext,
  projectId: string,
  organizationId: string,
): Promise<void> {
  const project = await tx.project.findFirst({
    where: { id: projectId, organizationId, ...projectAccessWhere(auth) },
    select: { id: true },
  });
  if (!project) {
    throw new NotFoundError('Project not found');
  }
}

export async function assertTaskVisible(
  tx: TenantTransaction,
  auth: AuthContext,
  taskId: string,
  organizationId: string,
): Promise<{ id: string; projectId: string | null; assigneeUserId: string | null; ownerUserId: string | null; createdBy: string | null; reviewerUserId: string | null; title: string; status: TaskStatus }> {
  const task = await tx.task.findFirst({
    where: { id: taskId, organizationId, ...taskAccessWhere(auth) },
    select: { id: true, projectId: true, assigneeUserId: true, ownerUserId: true, createdBy: true, reviewerUserId: true, title: true, status: true },
  });
  if (!task) {
    throw new NotFoundError('Task not found');
  }
  return task;
}

export function assertCanEditTask(
  auth: AuthContext,
  task: { assigneeUserId: string | null; ownerUserId: string | null; createdBy: string | null },
): void {
  if (canAssignTasks(auth)) return;
  const userId = auth.user.id;
  if (task.assigneeUserId === userId || task.ownerUserId === userId || task.createdBy === userId) return;
  throw new ForbiddenError('You do not have permission to update this task');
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

export async function dispatchWorkflowEvents(
  tx: TenantTransaction,
  organizationId: string,
  input: {
    eventType: string;
    entityType: string;
    entityId: string;
    eventKey: string;
  },
): Promise<void> {
  const rules = await tx.workflowRule.findMany({
    where: { organizationId, eventType: input.eventType, isActive: true },
    select: { id: true },
  });
  if (rules.length === 0) return;
  await tx.workflowRun.createMany({
    data: rules.map((rule) => ({
      organizationId,
      ruleId: rule.id,
      eventType: input.eventType,
      eventKey: input.eventKey,
      entityType: input.entityType,
      entityId: input.entityId,
    })),
    skipDuplicates: true,
  });
}

export function auditResource(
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
  return recordAudit(audit, tx, auth, meta, input);
}
