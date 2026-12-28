export interface MoneyFormatOptions {
  currency: string;
  locale?: string;
  /** Short form for tight spaces, e.g. "$18.5K". Use the full form in accessible names. */
  compact?: boolean;
}

function safeCurrency(currency: string): string {
  return /^[A-Z]{3}$/.test(currency) ? currency : 'USD';
}

/** Formats an amount in major units (e.g. 1250.5 dollars). Whole amounts drop the decimals. */
export function formatMoney(
  amount: number,
  { currency, locale, compact = false }: MoneyFormatOptions,
): string {
  const value = Number.isFinite(amount) ? amount : 0;
  const whole = Number.isInteger(value);
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: safeCurrency(currency),
      notation: compact ? 'compact' : 'standard',
      maximumFractionDigits: compact ? 1 : whole ? 0 : 2,
      minimumFractionDigits: compact || whole ? 0 : 2,
    }).format(value);
  } catch {
    return `${safeCurrency(currency)} ${value.toFixed(whole ? 0 : 2)}`;
  }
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
