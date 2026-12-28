import { describe, expect, it } from 'vitest';
import {
  applyApprovalToBalance,
  applyRejectionToBalance,
  availableLeaveDays,
  calculateLeaveDays,
  canApplyForLeave,
  canTransitionCandidate,
  canTransitionIntern,
  computeWeightedScore,
  evaluateAttendance,
  evaluateCertificateEligibility,
  nextSequentialCode,
  parseClock,
} from '../src/hr/hr-logic';

const settings = {
  workDays: [1, 2, 3, 4, 5],
  shiftStart: '09:00',
  shiftEnd: '18:00',
  graceMinutes: 10,
  halfDayMinutes: 240,
  fullDayMinutes: 480,
};

describe('clock and attendance rules', () => {
  it('parses valid clock values and rejects invalid ones', () => {
    expect(parseClock('09:30')).toEqual({ hours: 9, minutes: 30 });
    expect(() => parseClock('24:00')).toThrow();
  });

  it('short-circuits holidays, leave and weekly offs', () => {
    const base = { workDate: '2026-12-21', checkInAt: new Date('2026-12-21T09:00:00Z'), checkOutAt: null, settings };
    expect(evaluateAttendance({ ...base, isHoliday: true }).status).toBe('holiday');
    expect(evaluateAttendance({ ...base, onLeave: true }).status).toBe('on_leave');
    expect(evaluateAttendance({ ...base, workDate: '2026-12-20' }).status).toBe('weekly_off');
    expect(evaluateAttendance({ ...base, checkInAt: null }).status).toBe('missing');
  });

  it('flags late arrivals beyond the grace period', () => {
    const withinGrace = evaluateAttendance({
      workDate: '2026-12-21',
      checkInAt: new Date('2026-12-21T09:10:00Z'),
      checkOutAt: null,
      settings,
    });
    expect(withinGrace.isLate).toBe(false);
    expect(withinGrace.status).toBe('present');

    const late = evaluateAttendance({
      workDate: '2026-12-21',
      checkInAt: new Date('2026-12-21T09:25:00Z'),
      checkOutAt: null,
      settings,
    });
    expect(late.isLate).toBe(true);
    expect(late.lateMinutes).toBe(25);
    expect(late.status).toBe('late');
  });

  it('classifies full day, early departure and half day from worked minutes', () => {
    const full = evaluateAttendance({
      workDate: '2026-12-21',
      checkInAt: new Date('2026-12-21T09:00:00Z'),
      checkOutAt: new Date('2026-12-21T18:00:00Z'),
      breakMinutes: 60,
      settings,
    });
    expect(full.workedMinutes).toBe(480);
    expect(full.status).toBe('present');

    const early = evaluateAttendance({
      workDate: '2026-12-21',
      checkInAt: new Date('2026-12-21T09:00:00Z'),
      checkOutAt: new Date('2026-12-21T14:00:00Z'),
      settings,
    });
    expect(early.workedMinutes).toBe(300);
    expect(early.status).toBe('early_departure');

    const half = evaluateAttendance({
      workDate: '2026-12-21',
      checkInAt: new Date('2026-12-21T09:00:00Z'),
      checkOutAt: new Date('2026-12-21T12:00:00Z'),
      settings,
    });
    expect(half.status).toBe('half_day');
  });
});

describe('leave calculations', () => {
  it('counts working days, excludes holidays and handles half days', () => {
    expect(
      calculateLeaveDays({ startDate: '2026-12-21', endDate: '2026-12-27', workDays: settings.workDays }),
    ).toBe(5);
    expect(
      calculateLeaveDays({
        startDate: '2026-12-21',
        endDate: '2026-12-25',
        workDays: settings.workDays,
        holidays: ['2026-12-25'],
      }),
    ).toBe(4);
    expect(
      calculateLeaveDays({ startDate: '2026-12-21', endDate: '2026-12-22', workDays: settings.workDays, halfDayStart: true }),
    ).toBe(1.5);
    expect(
      calculateLeaveDays({
        startDate: '2026-12-21',
        endDate: '2026-12-21',
        workDays: settings.workDays,
        halfDayStart: true,
        halfDayEnd: true,
      }),
    ).toBe(0.5);
    expect(() =>
      calculateLeaveDays({ startDate: '2026-12-25', endDate: '2026-12-21', workDays: settings.workDays }),
    ).toThrow();
  });

  it('tracks available, pending and approved balances', () => {
    const balance = { entitledDays: 12, usedDays: 2, pendingDays: 1.5 };
    expect(availableLeaveDays(balance)).toBe(8.5);
    expect(canApplyForLeave(balance, 8.5)).toBe(true);
    expect(canApplyForLeave(balance, 9)).toBe(false);
    expect(canApplyForLeave(balance, 0)).toBe(false);

    const approved = applyApprovalToBalance(balance, 1.5);
    expect(approved).toEqual({ entitledDays: 12, usedDays: 3.5, pendingDays: 0 });
    const rejected = applyRejectionToBalance(balance, 1.5);
    expect(rejected.pendingDays).toBe(0);
  });
});

describe('intern and candidate transitions', () => {
  it('enforces the intern lifecycle', () => {
    expect(canTransitionIntern('onboarding', 'active')).toBe(true);
    expect(canTransitionIntern('active', 'completed')).toBe(true);
    expect(canTransitionIntern('completed', 'active')).toBe(false);
    expect(canTransitionIntern('applied', 'active')).toBe(false);
  });

  it('enforces the recruitment pipeline', () => {
    expect(canTransitionCandidate('interviewed', 'selected')).toBe(true);
    expect(canTransitionCandidate('shortlisted', 'offer_sent')).toBe(false);
    expect(canTransitionCandidate('offer_sent', 'offer_accepted')).toBe(true);
    expect(canTransitionCandidate('joined', 'rejected')).toBe(false);
  });
});

describe('performance scoring and certificates', () => {
  it('computes a weighted score normalised to 5', () => {
    const result = computeWeightedScore({ a: 4, b: 8 }, [
      { id: 'a', weight: 2, maxScore: 5 },
      { id: 'b', weight: 1, maxScore: 10 },
    ]);
    expect(result.overall).toBe(4);
    expect(result.percent).toBe(80);

    const clamped = computeWeightedScore({ a: 99 }, [{ id: 'a', weight: 1, maxScore: 5 }]);
    expect(clamped.overall).toBe(5);
    expect(computeWeightedScore({}, [])).toEqual({ overall: 0, percent: 0 });
  });

  it('lists every blocking reason for certificate eligibility', () => {
    const blocked = evaluateCertificateEligibility({
      internStatus: 'active',
      trainingModulesTotal: 4,
      trainingModulesCompleted: 2,
      hasFinalEvaluation: true,
      finalScore: 3,
      minimumFinalScore: 3.5,
      requireFinalEvaluation: true,
      requireTrainingCompletion: true,
      endDatePassed: false,
      requireEndDatePassed: true,
    });
    expect(blocked.eligible).toBe(false);
    expect(blocked.reasons).toHaveLength(3);

    const eligible = evaluateCertificateEligibility({
      internStatus: 'completed',
      trainingModulesTotal: 4,
      trainingModulesCompleted: 4,
      hasFinalEvaluation: true,
      finalScore: 4,
      minimumFinalScore: 3.5,
      requireFinalEvaluation: true,
      requireTrainingCompletion: true,
      endDatePassed: true,
      requireEndDatePassed: true,
    });
    expect(eligible).toEqual({ eligible: true, reasons: [] });
  });

  it('generates the next sequential code', () => {
    expect(nextSequentialCode('EMP', ['EMP-0001', 'EMP-0007', 'INT-0099'])).toBe('EMP-0008');
    expect(nextSequentialCode('INT', [])).toBe('INT-0001');
  });
});
