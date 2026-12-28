// Pure HR rules shared by services and unit tests.

export interface AttendanceSettingsInput {
  workDays: ReadonlyArray<number>;
  shiftStart: string;
  shiftEnd: string;
  graceMinutes: number;
  halfDayMinutes: number;
  fullDayMinutes: number;
}

export interface AttendanceEvaluation {
  status: 'present' | 'late' | 'early_departure' | 'half_day' | 'absent' | 'on_leave' | 'holiday' | 'weekly_off' | 'missing';
  workedMinutes: number;
  isLate: boolean;
  lateMinutes: number;
}

export function parseClock(time: string): { hours: number; minutes: number } {
  const [hoursText, minutesText] = time.split(':');
  const hours = Number.parseInt(hoursText ?? '', 10);
  const minutes = Number.parseInt(minutesText ?? '', 10);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`Invalid time value: ${time}`);
  }
  return { hours, minutes };
}

export function utcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function dayOfWeekUtc(dateKey: string): number {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  return date.getUTCDay();
}

export function evaluateAttendance(input: {
  workDate: string;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  breakMinutes?: number;
  settings: AttendanceSettingsInput;
  isHoliday?: boolean;
  isWeeklyOff?: boolean;
  onLeave?: boolean;
}): AttendanceEvaluation {
  const dow = dayOfWeekUtc(input.workDate);
  const isWorkingDay = input.settings.workDays.includes(dow);
  if (input.isHoliday) {
    return { status: 'holiday', workedMinutes: 0, isLate: false, lateMinutes: 0 };
  }
  if (input.onLeave) {
    return { status: 'on_leave', workedMinutes: 0, isLate: false, lateMinutes: 0 };
  }
  if (!isWorkingDay || input.isWeeklyOff) {
    return { status: 'weekly_off', workedMinutes: 0, isLate: false, lateMinutes: 0 };
  }
  if (!input.checkInAt) {
    return { status: 'missing', workedMinutes: 0, isLate: false, lateMinutes: 0 };
  }
  const shiftStart = parseClock(input.settings.shiftStart);
  const shiftEnd = parseClock(input.settings.shiftEnd);
  const dayStart = new Date(`${input.workDate}T00:00:00.000Z`);
  const scheduledStart = new Date(dayStart.getTime() + (shiftStart.hours * 60 + shiftStart.minutes) * 60_000);
  const scheduledEnd = new Date(dayStart.getTime() + (shiftEnd.hours * 60 + shiftEnd.minutes) * 60_000);
  const lateMinutes = Math.max(
    0,
    Math.floor((input.checkInAt.getTime() - scheduledStart.getTime()) / 60_000),
  );
  const isLate = lateMinutes > input.settings.graceMinutes;

  if (!input.checkOutAt) {
    return { status: isLate ? 'late' : 'present', workedMinutes: 0, isLate, lateMinutes: isLate ? lateMinutes : 0 };
  }
  const breakMinutes = Math.max(0, input.breakMinutes ?? 0);
  const rawWorked = Math.floor((input.checkOutAt.getTime() - input.checkInAt.getTime()) / 60_000);
  const workedMinutes = Math.max(0, rawWorked - breakMinutes);
  let status: AttendanceEvaluation['status'];
  if (workedMinutes < input.settings.halfDayMinutes) {
    status = 'half_day';
  } else if (workedMinutes < input.settings.fullDayMinutes) {
    status = input.checkOutAt.getTime() < scheduledEnd.getTime() ? 'early_departure' : 'half_day';
  } else {
    status = isLate ? 'late' : 'present';
  }
  return { status, workedMinutes, isLate, lateMinutes: isLate ? lateMinutes : 0 };
}

export interface LeaveCalculatorInput {
  startDate: string;
  endDate: string;
  halfDayStart?: boolean;
  halfDayEnd?: boolean;
  workDays: ReadonlyArray<number>;
  holidays?: ReadonlyArray<string>;
}

export function calculateLeaveDays(input: LeaveCalculatorInput): number {
  const start = new Date(`${input.startDate}T00:00:00.000Z`);
  const end = new Date(`${input.endDate}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error('Invalid leave dates');
  }
  if (end.getTime() < start.getTime()) {
    throw new Error('Leave end date must be on or after the start date');
  }
  const holidays = new Set(input.holidays ?? []);
  let days = 0;
  const cursor = new Date(start.getTime());
  while (cursor.getTime() <= end.getTime()) {
    const key = utcDateKey(cursor);
    const workingDay = input.workDays.includes(cursor.getUTCDay());
    if (workingDay && !holidays.has(key)) {
      days += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  if (input.halfDayStart) days -= 0.5;
  if (input.halfDayEnd) days -= 0.5;
  // A single-day request cannot have both halves deducted independently.
  if (input.startDate === input.endDate && input.halfDayStart && input.halfDayEnd) {
    days += 0.5;
  }
  return Math.max(0, Math.round(days * 10) / 10);
}

export interface LeaveBalanceSnapshot {
  entitledDays: number;
  usedDays: number;
  pendingDays: number;
}

export function availableLeaveDays(balance: LeaveBalanceSnapshot): number {
  return Math.round((balance.entitledDays - balance.usedDays - balance.pendingDays) * 10) / 10;
}

export function canApplyForLeave(balance: LeaveBalanceSnapshot, requestedDays: number): boolean {
  if (requestedDays <= 0) return false;
  return availableLeaveDays(balance) >= requestedDays;
}

export function applyApprovalToBalance(
  balance: LeaveBalanceSnapshot,
  days: number,
): LeaveBalanceSnapshot {
  const pendingDays = Math.max(0, Math.round((balance.pendingDays - days) * 10) / 10);
  const usedDays = Math.round((balance.usedDays + days) * 10) / 10;
  return { ...balance, pendingDays, usedDays };
}

export function applyRejectionToBalance(
  balance: LeaveBalanceSnapshot,
  days: number,
): LeaveBalanceSnapshot {
  return { ...balance, pendingDays: Math.max(0, Math.round((balance.pendingDays - days) * 10) / 10) };
}

export const INTERN_STATUSES = [
  'applied',
  'selected',
  'offer_sent',
  'accepted',
  'onboarding',
  'active',
  'on_hold',
  'completed',
  'terminated',
  'withdrawn',
] as const;
export type InternStatusValue = (typeof INTERN_STATUSES)[number];

const INTERN_TRANSITIONS: Record<InternStatusValue, readonly InternStatusValue[]> = {
  applied: ['selected', 'withdrawn'],
  selected: ['offer_sent', 'withdrawn'],
  offer_sent: ['accepted', 'withdrawn'],
  accepted: ['onboarding', 'withdrawn'],
  onboarding: ['active', 'withdrawn', 'terminated'],
  active: ['on_hold', 'completed', 'terminated'],
  on_hold: ['active', 'terminated', 'completed'],
  completed: [],
  terminated: [],
  withdrawn: [],
};

export function canTransitionIntern(from: InternStatusValue, to: InternStatusValue): boolean {
  return INTERN_TRANSITIONS[from].includes(to);
}

export function allowedInternTransitions(from: InternStatusValue): readonly InternStatusValue[] {
  return INTERN_TRANSITIONS[from];
}

export const RECRUITMENT_STAGES = [
  'application_received',
  'screening',
  'shortlisted',
  'interview_scheduled',
  'interviewed',
  'selected',
  'rejected',
  'offer_sent',
  'offer_accepted',
  'offer_declined',
  'joined',
  'withdrawn',
] as const;
export type RecruitmentStageValue = (typeof RECRUITMENT_STAGES)[number];

const RECRUITMENT_TRANSITIONS: Record<RecruitmentStageValue, readonly RecruitmentStageValue[]> = {
  application_received: ['screening', 'shortlisted', 'rejected', 'withdrawn'],
  screening: ['shortlisted', 'rejected', 'withdrawn'],
  shortlisted: ['interview_scheduled', 'rejected', 'withdrawn'],
  interview_scheduled: ['interviewed', 'rejected', 'withdrawn'],
  interviewed: ['selected', 'rejected', 'withdrawn'],
  selected: ['offer_sent', 'rejected', 'withdrawn'],
  rejected: ['screening'],
  offer_sent: ['offer_accepted', 'offer_declined', 'withdrawn'],
  offer_accepted: ['joined', 'withdrawn'],
  offer_declined: ['selected', 'rejected'],
  joined: [],
  withdrawn: [],
};

export function canTransitionCandidate(from: RecruitmentStageValue, to: RecruitmentStageValue): boolean {
  return RECRUITMENT_TRANSITIONS[from].includes(to);
}

export function allowedCandidateTransitions(from: RecruitmentStageValue): readonly RecruitmentStageValue[] {
  return RECRUITMENT_TRANSITIONS[from];
}

export interface EvaluationCriterionInput {
  id: string;
  weight: number;
  maxScore: number;
}

export function computeWeightedScore(
  scores: Record<string, number>,
  criteria: ReadonlyArray<EvaluationCriterionInput>,
): { overall: number; percent: number } {
  let weightSum = 0;
  let weightedSum = 0;
  for (const criterion of criteria) {
    const raw = scores[criterion.id] ?? 0;
    const max = criterion.maxScore > 0 ? criterion.maxScore : 5;
    const clamped = Math.min(Math.max(raw, 0), max);
    const weight = criterion.weight > 0 ? criterion.weight : 1;
    weightedSum += (clamped / max) * 5 * weight;
    weightSum += weight;
  }
  if (weightSum === 0) return { overall: 0, percent: 0 };
  const overall = Math.round((weightedSum / weightSum) * 100) / 100;
  return { overall, percent: Math.round((overall / 5) * 100) };
}

export interface CertificateEligibilityInput {
  internStatus: InternStatusValue;
  trainingModulesTotal: number;
  trainingModulesCompleted: number;
  hasFinalEvaluation: boolean;
  finalScore: number | null;
  minimumFinalScore: number;
  requireFinalEvaluation: boolean;
  requireTrainingCompletion: boolean;
  endDatePassed: boolean;
  requireEndDatePassed: boolean;
}

export function evaluateCertificateEligibility(input: CertificateEligibilityInput): {
  eligible: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  if (input.internStatus !== 'completed' && input.internStatus !== 'active' && input.internStatus !== 'on_hold') {
    reasons.push('Intern is not in an eligible status');
  }
  if (input.requireTrainingCompletion) {
    if (input.trainingModulesTotal > 0 && input.trainingModulesCompleted < input.trainingModulesTotal) {
      reasons.push(`Training incomplete (${input.trainingModulesCompleted}/${input.trainingModulesTotal} modules)`);
    }
  }
  if (input.requireFinalEvaluation) {
    if (!input.hasFinalEvaluation) {
      reasons.push('Final evaluation is missing');
    } else if (input.minimumFinalScore > 0 && (input.finalScore ?? 0) < input.minimumFinalScore) {
      reasons.push(`Final evaluation score below ${input.minimumFinalScore}`);
    }
  }
  if (input.requireEndDatePassed && !input.endDatePassed) {
    reasons.push('Internship end date has not passed');
  }
  return { eligible: reasons.length === 0, reasons };
}

export function nextSequentialCode(prefix: string, existingCodes: ReadonlyArray<string>, width = 4): string {
  const base = `${prefix}-`;
  let max = 0;
  for (const code of existingCodes) {
    if (!code.startsWith(base)) continue;
    const value = Number.parseInt(code.slice(base.length), 10);
    if (Number.isFinite(value) && value > max) max = value;
  }
  return `${base}${String(max + 1).padStart(width, '0')}`;
}
