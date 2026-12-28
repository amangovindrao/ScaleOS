// Pure project/task rules shared by services and unit tests.

export const TASK_STATUSES = [
  'backlog',
  'todo',
  'in_progress',
  'under_review',
  'changes_requested',
  'blocked',
  'completed',
  'cancelled',
] as const;
export type TaskStatusValue = (typeof TASK_STATUSES)[number];

const TASK_TRANSITIONS: Record<TaskStatusValue, readonly TaskStatusValue[]> = {
  backlog: ['todo', 'in_progress', 'blocked', 'cancelled'],
  todo: ['backlog', 'in_progress', 'blocked', 'cancelled'],
  in_progress: ['todo', 'under_review', 'blocked', 'completed', 'cancelled'],
  under_review: ['in_progress', 'changes_requested', 'completed', 'cancelled'],
  changes_requested: ['in_progress', 'under_review', 'blocked', 'cancelled'],
  blocked: ['todo', 'in_progress', 'cancelled'],
  completed: ['in_progress'],
  cancelled: ['backlog', 'todo'],
};

export function allowedTaskTransitions(from: TaskStatusValue): readonly TaskStatusValue[] {
  return TASK_TRANSITIONS[from];
}

export function canTransitionTask(from: TaskStatusValue, to: TaskStatusValue): boolean {
  return from === to || TASK_TRANSITIONS[from].includes(to);
}

export function isTerminalTaskStatus(status: TaskStatusValue): boolean {
  return status === 'completed' || status === 'cancelled';
}

export interface DependencyEdge {
  taskId: string;
  dependsOnTaskId: string;
}

/**
 * Returns true when adding `newEdge` (task depends on dependsOn) would create a
 * cycle in the dependency graph. Edges only count as blocking constraints.
 */
export function wouldCreateDependencyCycle(
  existing: ReadonlyArray<DependencyEdge>,
  newEdge: DependencyEdge,
): boolean {
  if (newEdge.taskId === newEdge.dependsOnTaskId) {
    return true;
  }
  const adjacency = new Map<string, string[]>();
  for (const edge of existing) {
    const list = adjacency.get(edge.taskId) ?? [];
    list.push(edge.dependsOnTaskId);
    adjacency.set(edge.taskId, list);
  }
  const target = newEdge.taskId;
  const stack = [newEdge.dependsOnTaskId];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || seen.has(current)) {
      continue;
    }
    if (current === target) {
      return true;
    }
    seen.add(current);
    for (const next of adjacency.get(current) ?? []) {
      stack.push(next);
    }
  }
  return false;
}

export interface TaskProgressInput {
  status: TaskStatusValue;
  subtasks: ReadonlyArray<{ status: TaskStatusValue; isRequired?: boolean }>;
  checklist: ReadonlyArray<{ isCompleted: boolean; isRequired?: boolean }>;
  pendingReviews: number;
}

export interface TaskProgressResult {
  percent: number;
  completeEligible: boolean;
  blockingReasons: string[];
}

export function computeTaskProgress(input: TaskProgressInput): TaskProgressResult {
  const requiredSubtasks = input.subtasks.filter((subtask) => subtask.isRequired !== false);
  const requiredChecklist = input.checklist.filter((item) => item.isRequired !== false);
  const doneSubtasks = requiredSubtasks.filter((subtask) => subtask.status === 'completed').length;
  const doneChecklist = requiredChecklist.filter((item) => item.isCompleted).length;
  const total = requiredSubtasks.length + requiredChecklist.length;
  const done = doneSubtasks + doneChecklist;
  const percent = total === 0 ? (isTerminalTaskStatus(input.status) ? 100 : 0) : Math.round((done / total) * 100);

  const blockingReasons: string[] = [];
  if (doneSubtasks < requiredSubtasks.length) {
    blockingReasons.push('Required subtasks are not complete');
  }
  if (doneChecklist < requiredChecklist.length) {
    blockingReasons.push('Required checklist items are not complete');
  }
  if (input.pendingReviews > 0) {
    blockingReasons.push('A review decision is still pending');
  }
  return { percent, completeEligible: blockingReasons.length === 0, blockingReasons };
}

export interface ProjectProgressTask {
  status: TaskStatusValue;
  parentTaskId?: string | null;
}

export interface ProjectProgressMilestone {
  status: 'planned' | 'in_progress' | 'completed' | 'delayed' | 'cancelled';
}

export function computeProjectProgress(
  tasks: ReadonlyArray<ProjectProgressTask>,
  milestones: ReadonlyArray<ProjectProgressMilestone>,
): { percent: number; completedTasks: number; totalTasks: number; completedMilestones: number; totalMilestones: number } {
  const countable = tasks.filter((task) => task.status !== 'cancelled');
  const completedTasks = countable.filter((task) => task.status === 'completed').length;
  const countableMilestones = milestones.filter((milestone) => milestone.status !== 'cancelled');
  const completedMilestones = countableMilestones.filter((milestone) => milestone.status === 'completed').length;
  const totalUnits = countable.length + countableMilestones.length;
  const completedUnits = completedTasks + completedMilestones;
  const percent = totalUnits === 0 ? 0 : Math.round((completedUnits / totalUnits) * 100);
  return {
    percent,
    completedTasks,
    totalTasks: countable.length,
    completedMilestones,
    totalMilestones: countableMilestones.length,
  };
}

export function intervalsOverlap(
  a: { start: Date; end: Date },
  b: { start: Date; end: Date },
): boolean {
  return a.start < b.end && b.start < a.end;
}

export function calculateDurationMinutes(start: Date, end: Date, breakMinutes = 0): number {
  const raw = Math.floor((end.getTime() - start.getTime()) / 60_000);
  if (raw < 0) {
    throw new Error('End time must be after start time');
  }
  const safeBreak = Number.isFinite(breakMinutes) && breakMinutes > 0 ? Math.floor(breakMinutes) : 0;
  return Math.max(0, raw - safeBreak);
}

export interface TimesheetEntry {
  projectId: string;
  taskId: string | null;
  userId: string;
  durationMinutes: number;
  billable: boolean;
  status: 'draft' | 'submitted' | 'approved' | 'rejected';
}

export interface TimesheetSummary {
  totalMinutes: number;
  billableMinutes: number;
  approvedMinutes: number;
  pendingMinutes: number;
  byProject: Record<string, number>;
  byUser: Record<string, number>;
}

export function summarizeTimesheet(entries: ReadonlyArray<TimesheetEntry>): TimesheetSummary {
  const summary: TimesheetSummary = {
    totalMinutes: 0,
    billableMinutes: 0,
    approvedMinutes: 0,
    pendingMinutes: 0,
    byProject: {},
    byUser: {},
  };
  for (const entry of entries) {
    const minutes = Math.max(0, entry.durationMinutes);
    summary.totalMinutes += minutes;
    if (entry.billable) summary.billableMinutes += minutes;
    if (entry.status === 'approved') summary.approvedMinutes += minutes;
    if (entry.status === 'submitted') summary.pendingMinutes += minutes;
    summary.byProject[entry.projectId] = (summary.byProject[entry.projectId] ?? 0) + minutes;
    summary.byUser[entry.userId] = (summary.byUser[entry.userId] ?? 0) + minutes;
  }
  return summary;
}

export function nextFollowUpDueAt(dueAt: Date, recurrence: 'none' | 'daily' | 'weekly' | 'biweekly' | 'monthly'): Date | null {
  if (recurrence === 'none') {
    return null;
  }
  const next = new Date(dueAt.getTime());
  if (recurrence === 'monthly') {
    next.setUTCMonth(next.getUTCMonth() + 1);
    return next;
  }
  const days = recurrence === 'daily' ? 1 : recurrence === 'weekly' ? 7 : 14;
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export interface TemplateItemInput {
  id?: string;
  parentId?: string | null;
  kind: 'task' | 'milestone' | 'deliverable';
  title: string;
  offsetDays: number;
  durationDays: number;
  sortOrder: number;
}

export interface InstantiatedTemplateItem {
  sourceId: string | null;
  parentSourceId: string | null;
  kind: 'task' | 'milestone' | 'deliverable';
  title: string;
  startDate: Date;
  dueDate: Date;
  sortOrder: number;
}

export function addDays(date: Date, days: number): Date {
  const result = new Date(date.getTime());
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

export function instantiateTemplateItems(
  items: ReadonlyArray<TemplateItemInput>,
  projectStart: Date,
): InstantiatedTemplateItem[] {
  const ordered = [...items].sort((a, b) => a.sortOrder - b.sortOrder);
  return ordered.map((item) => {
    const startDate = addDays(projectStart, Math.max(0, item.offsetDays));
    const dueDate = addDays(startDate, Math.max(0, item.durationDays));
    return {
      sourceId: item.id ?? null,
      parentSourceId: item.parentId ?? null,
      kind: item.kind,
      title: item.title,
      startDate,
      dueDate,
      sortOrder: item.sortOrder,
    };
  });
}
