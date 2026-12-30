import { fromPaise, toPaise, type MoneyValue } from './money';

export interface MoneyFormatOptions {
  currency: string;
  locale?: string;
  /** Short form for tight spaces, e.g. "$18.5K". Use the full form in accessible names. */
  compact?: boolean;
}

function safeCurrency(currency: string): string {
  return /^[A-Z]{3}$/.test(currency) ? currency : 'USD';
}

/**
 * Formats a decimal string ("1250.5") or integer paise. The decimal string goes to Intl as text,
 * so no float is involved. Whole amounts drop the decimals.
 */
export function formatMoney(
  amount: MoneyValue | null | undefined,
  { currency, locale, compact = false }: MoneyFormatOptions,
): string {
  const paise = toPaise(amount);
  const value = fromPaise(paise);
  const whole = paise % 100n === 0n;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: safeCurrency(currency),
      notation: compact ? 'compact' : 'standard',
      maximumFractionDigits: compact ? 1 : whole ? 0 : 2,
      minimumFractionDigits: compact || whole ? 0 : 2,
    }).format(value as Intl.StringNumericLiteral);
  } catch {
    return `${safeCurrency(currency)} ${whole ? value.slice(0, -3) : value}`;
  }
}

/** "YYYY-MM-DD" of a date-only API value, which arrives as UTC midnight. */
export function dayKey(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : '';
}

/** The local calendar date as "YYYY-MM-DD". */
export function localDayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A date-only API value as local midnight, so it never shifts a day across time zones. */
export function parseDay(value: string): Date {
  const [year = 0, month = 1, day = 1] = dayKey(value).split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function formatDay(value: string | null | undefined, locale?: string): string {
  return value ? formatShortDate(parseDay(value), locale) : '—';
}

/** 90 -> "1h 30m". */
export function formatMinutes(minutes: number): string {
  const safe = Math.max(0, Math.trunc(minutes));
  const hours = Math.floor(safe / 60);
  const rest = safe % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

const DAY_MS = 86_400_000;

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Whole calendar days from `now` to `date` (negative when in the past). */
export function daysFrom(date: Date, now: Date): number {
  return Math.round((startOfDay(date) - startOfDay(now)) / DAY_MS);
}

/** "today", "tomorrow", "in 4 days", "yesterday", "3 days ago". */
export function relativeDay(date: Date, now: Date): string {
  const days = daysFrom(date, now);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

export function formatShortDate(value: string | Date, locale?: string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function greeting(now: Date): string {
  const hour = now.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : '';
  return `${first}${last}`.toUpperCase();
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "just now", "5 minutes ago", "3 hours ago", "yesterday", "6 days ago", then a short date. */
export function timeAgo(date: Date, now: Date, locale?: string): string {
  const minutes = Math.round((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${plural(hours, 'hour')} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return formatShortDate(date, locale);
}

/** Turns an audit action key such as "member.invited" into "Member invited". */
export function describeAuditAction(action: string): string {
  const words = action.split(/[._]/).filter(Boolean).join(' ').trim();
  if (!words) return 'Something changed';
  return words.charAt(0).toUpperCase() + words.slice(1);
}
