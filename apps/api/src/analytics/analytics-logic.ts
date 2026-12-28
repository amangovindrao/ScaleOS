// Business intelligence calculations (Prompt 5B): period resolution, growth,
// conversion, collection, churn and simple moving-average forecasting.
import { formatCents, startOfUtcDay, toCents } from '../finance/finance-logic';

export type PeriodPreset = 'today' | '7d' | '30d' | 'month' | 'quarter' | 'year' | 'custom';

export interface PeriodInput {
  preset?: string;
  from?: string;
  to?: string;
}

export interface ResolvedPeriod {
  preset: PeriodPreset;
  from: Date;
  to: Date;
  label: string;
}

const PRESETS: readonly PeriodPreset[] = ['today', '7d', '30d', 'month', 'quarter', 'year'];

function endOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999));
}

function parseIsoDate(value: string, field: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${field} must be YYYY-MM-DD`);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) throw new Error(`${field} is not a valid date`);
  return parsed;
}

export function resolvePeriod(input: PeriodInput = {}, now = new Date()): ResolvedPeriod {
  const today = startOfUtcDay(now);
  const presetRaw = (input.preset ?? 'month').toString().toLowerCase();
  if (presetRaw === 'custom') {
    if (!input.from || !input.to) throw new Error('Custom period requires from and to dates');
    const from = parseIsoDate(input.from, 'from');
    const to = endOfUtcDay(parseIsoDate(input.to, 'to'));
    if (to.getTime() < from.getTime()) throw new Error('Period end cannot be before start');
    return { preset: 'custom', from, to, label: `${input.from} to ${input.to}` };
  }
  if (!PRESETS.includes(presetRaw as PeriodPreset)) {
    throw new Error(`Unsupported period preset: ${presetRaw}`);
  }
  const preset = presetRaw as PeriodPreset;
  const to = endOfUtcDay(today);
  let from: Date;
  switch (preset) {
    case 'today':
      from = today;
      break;
    case '7d':
      from = new Date(today.getTime() - 6 * 86_400_000);
      break;
    case '30d':
      from = new Date(today.getTime() - 29 * 86_400_000);
      break;
    case 'month':
      from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
      break;
    case 'quarter': {
      const quarterStartMonth = Math.floor(today.getUTCMonth() / 3) * 3;
      from = new Date(Date.UTC(today.getUTCFullYear(), quarterStartMonth, 1));
      break;
    }
    case 'year':
      from = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
      break;
    default:
      from = today;
  }
  return { preset, from, to, label: preset };
}

/** Returns the immediately preceding period of equal length. */
export function previousPeriod(period: ResolvedPeriod): { from: Date; to: Date } {
  const span = period.to.getTime() - period.from.getTime() + 1;
  return {
    from: new Date(period.from.getTime() - span),
    to: new Date(period.from.getTime() - 1),
  };
}

export function growthPercent(current: string | number, previous: string | number): number | null {
  const prev = toCents(previous);
  const curr = toCents(current);
  if (prev === 0n) return curr === 0n ? 0 : null;
  const diff = Number(curr - prev);
  const ratio = (diff / Number(prev)) * 100;
  return Math.round(ratio * 100) / 100;
}

export function conversionRate(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 10_000) / 100;
}

export function collectionRate(invoiced: string | number, collected: string | number): number {
  const billed = toCents(invoiced);
  if (billed <= 0n) return 0;
  return Math.round((Number(toCents(collected)) / Number(billed)) * 10_000) / 100;
}

export function churnRate(clientsAtStart: number, churned: number): number {
  if (clientsAtStart <= 0) return 0;
  const safeChurned = Math.max(0, Math.min(churned, clientsAtStart));
  return Math.round((safeChurned / clientsAtStart) * 10_000) / 100;
}

/** Simple moving average of the last `window` monthly values, used as a next-month projection. */
export function movingAverageForecast(monthlyValues: readonly string[], window = 3): string {
  if (monthlyValues.length === 0) return '0.00';
  const recent = monthlyValues.slice(-window);
  const total = recent.reduce((sum, value) => sum + toCents(value), 0n);
  const average = Math.round(Number(total) / recent.length / 100) * 100;
  return formatCents(BigInt(Math.round(average)));
}

export interface TrendLead {
  direction: 'up' | 'down' | 'flat';
  changePercent: number;
}

export function compareSeries(current: string, previous: string): TrendLead {
  const change = growthPercent(current, previous);
  if (change === null) return { direction: toCents(current) > 0n ? 'up' : 'flat', changePercent: 100 };
  if (Math.abs(change) < 0.01) return { direction: 'flat', changePercent: 0 };
  return { direction: change > 0 ? 'up' : 'down', changePercent: change };
}

export function lastNMonthKeys(now: Date, count: number): string[] {
  if (!Number.isInteger(count) || count < 1 || count > 36) throw new Error('count must be between 1 and 36');
  const keys: string[] = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 1));
    keys.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}
