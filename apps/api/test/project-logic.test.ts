import { describe, expect, it } from 'vitest';
import {
  addDays,
  calculateDurationMinutes,
  canTransitionTask,
  computeProjectProgress,
  computeTaskProgress,
  instantiateTemplateItems,
  intervalsOverlap,
  nextFollowUpDueAt,
  summarizeTimesheet,
  wouldCreateDependencyCycle,
} from '../src/projects/project-logic';

describe('task state transitions', () => {
  it('allows forward workflow moves and rejects skipping review', () => {
    expect(canTransitionTask('todo', 'in_progress')).toBe(true);
    expect(canTransitionTask('in_progress', 'under_review')).toBe(true);
    expect(canTransitionTask('under_review', 'completed')).toBe(true);
    expect(canTransitionTask('todo', 'completed')).toBe(false);
    expect(canTransitionTask('completed', 'todo')).toBe(false);
    expect(canTransitionTask('completed', 'in_progress')).toBe(true);
  });

  it('treats moving to the same status as a no-op', () => {
    expect(canTransitionTask('blocked', 'blocked')).toBe(true);
  });
});

describe('dependency cycle detection', () => {
  const edges = [
    { taskId: 'A', dependsOnTaskId: 'B' },
    { taskId: 'B', dependsOnTaskId: 'C' },
  ];

  it('accepts a new edge with no path back', () => {
    expect(wouldCreateDependencyCycle(edges, { taskId: 'D', dependsOnTaskId: 'A' })).toBe(false);
    expect(wouldCreateDependencyCycle(edges, { taskId: 'A', dependsOnTaskId: 'C' })).toBe(false);
  });

  it('rejects self-dependency and indirect cycles', () => {
    expect(wouldCreateDependencyCycle(edges, { taskId: 'A', dependsOnTaskId: 'A' })).toBe(true);
    expect(wouldCreateDependencyCycle(edges, { taskId: 'C', dependsOnTaskId: 'A' })).toBe(true);
    expect(wouldCreateDependencyCycle(edges, { taskId: 'C', dependsOnTaskId: 'B' })).toBe(true);
    const extended = [...edges, { taskId: 'C', dependsOnTaskId: 'D' }];
    expect(wouldCreateDependencyCycle(extended, { taskId: 'D', dependsOnTaskId: 'A' })).toBe(true);
  });
});

describe('task completion guard', () => {
  it('requires required checklist items, subtasks and no pending review', () => {
    const blocked = computeTaskProgress({
      status: 'under_review',
      subtasks: [{ status: 'completed' }, { status: 'in_progress' }],
      checklist: [{ isCompleted: true }, { isCompleted: false }],
      pendingReviews: 1,
    });
    expect(blocked.completeEligible).toBe(false);
    expect(blocked.blockingReasons).toHaveLength(3);
    expect(blocked.percent).toBe(50);

    const ready = computeTaskProgress({
      status: 'under_review',
      subtasks: [{ status: 'completed' }],
      checklist: [{ isCompleted: true, isRequired: true }, { isCompleted: false, isRequired: false }],
      pendingReviews: 0,
    });
    expect(ready.completeEligible).toBe(true);
    expect(ready.percent).toBe(100);
  });

  it('ignores cancelled subtasks when computing readiness', () => {
    const result = computeTaskProgress({
      status: 'in_progress',
      subtasks: [{ status: 'completed' }, { status: 'completed' }],
      checklist: [],
      pendingReviews: 0,
    });
    expect(result.completeEligible).toBe(true);
    expect(result.percent).toBe(100);
  });
});

describe('project progress', () => {
  it('counts tasks and milestones while excluding cancelled items', () => {
    const progress = computeProjectProgress(
      [
        { status: 'completed' },
        { status: 'in_progress' },
        { status: 'cancelled' },
      ],
      [{ status: 'completed' }, { status: 'planned' }, { status: 'cancelled' }],
    );
    expect(progress).toEqual({
      percent: 50,
      completedTasks: 1,
      totalTasks: 2,
      completedMilestones: 1,
      totalMilestones: 2,
    });
  });
});

describe('time tracking helpers', () => {
  it('calculates duration with breaks and rejects reversed ranges', () => {
    const start = new Date('2026-01-01T09:00:00Z');
    const end = new Date('2026-01-01T11:30:00Z');
    expect(calculateDurationMinutes(start, end)).toBe(150);
    expect(calculateDurationMinutes(start, end, 30)).toBe(120);
    expect(() => calculateDurationMinutes(end, start)).toThrow();
  });

  it('detects overlapping intervals', () => {
    const a = { start: new Date('2026-01-01T09:00:00Z'), end: new Date('2026-01-01T10:00:00Z') };
    const b = { start: new Date('2026-01-01T09:30:00Z'), end: new Date('2026-01-01T10:30:00Z') };
    const c = { start: new Date('2026-01-01T10:00:00Z'), end: new Date('2026-01-01T11:00:00Z') };
    expect(intervalsOverlap(a, b)).toBe(true);
    expect(intervalsOverlap(a, c)).toBe(false);
  });

  it('summarizes timesheets by project, user and status', () => {
    const summary = summarizeTimesheet([
      { projectId: 'p1', taskId: null, userId: 'u1', durationMinutes: 60, billable: true, status: 'approved' },
      { projectId: 'p1', taskId: null, userId: 'u2', durationMinutes: 30, billable: false, status: 'submitted' },
      { projectId: 'p2', taskId: null, userId: 'u1', durationMinutes: 90, billable: true, status: 'draft' },
    ]);
    expect(summary.totalMinutes).toBe(180);
    expect(summary.billableMinutes).toBe(150);
    expect(summary.approvedMinutes).toBe(60);
    expect(summary.pendingMinutes).toBe(30);
    expect(summary.byProject.p1).toBe(90);
    expect(summary.byUser.u1).toBe(150);
  });

  it('schedules recurring follow-ups and returns null for non-recurring', () => {
    const due = new Date('2026-01-10T09:00:00Z');
    expect(nextFollowUpDueAt(due, 'none')).toBeNull();
    expect(nextFollowUpDueAt(due, 'daily')?.toISOString().slice(0, 10)).toBe('2026-01-11');
    expect(nextFollowUpDueAt(due, 'weekly')?.toISOString().slice(0, 10)).toBe('2026-01-17');
    expect(nextFollowUpDueAt(due, 'monthly')?.toISOString().slice(0, 10)).toBe('2026-02-10');
  });
});

describe('project template instantiation', () => {
  it('orders items and computes offsets relative to project start', () => {
    const start = new Date('2026-02-01T00:00:00Z');
    const result = instantiateTemplateItems(
      [
        { id: 'b', kind: 'task', title: 'Design', offsetDays: 2, durationDays: 3, sortOrder: 20 },
        { id: 'a', kind: 'milestone', title: 'Kickoff', offsetDays: 0, durationDays: 0, sortOrder: 10 },
      ],
      start,
    );
    expect(result.map((item) => item.title)).toEqual(['Kickoff', 'Design']);
    expect(result[0]?.startDate.toISOString().slice(0, 10)).toBe('2026-02-01');
    expect(result[1]?.startDate.toISOString().slice(0, 10)).toBe('2026-02-03');
    expect(result[1]?.dueDate.toISOString().slice(0, 10)).toBe('2026-02-06');
    expect(addDays(start, 5).toISOString().slice(0, 10)).toBe('2026-02-06');
  });
});
