import { describe, expect, it } from 'vitest';
import {
  daysFrom,
  describeAuditAction,
  formatMoney,
  greeting,
  initials,
  plural,
  relativeDay,
  timeAgo,
} from './format';

describe('formatMoney', () => {
  it('formats whole amounts without decimals', () => {
    expect(formatMoney('18500', { currency: 'USD', locale: 'en-US' })).toBe('$18,500');
  });

  it('keeps cents when present', () => {
    expect(formatMoney('1250.5', { currency: 'USD', locale: 'en-US' })).toBe('$1,250.50');
    expect(formatMoney(125050n, { currency: 'USD', locale: 'en-US' })).toBe('$1,250.50');
  });

  it('keeps amounts beyond float precision exact', () => {
    expect(formatMoney('90071992547409.93', { currency: 'USD', locale: 'en-US' })).toBe(
      '$90,071,992,547,409.93',
    );
  });

  it('uses Indian grouping and the rupee sign for INR in en-IN', () => {
    expect(formatMoney('185000', { currency: 'INR', locale: 'en-IN' })).toBe('₹1,85,000');
  });

  it('has a compact form for tight spaces', () => {
    expect(formatMoney('18500', { currency: 'USD', locale: 'en-US', compact: true })).toBe(
      '$18.5K',
    );
  });

  it('falls back to USD for an invalid code and treats malformed input as zero', () => {
    expect(formatMoney('abc', { currency: 'usd!', locale: 'en-US' })).toBe('$0');
  });
});

describe('dates', () => {
  const now = new Date(2026, 0, 14, 9, 30);

  it('counts calendar days, not 24h blocks', () => {
    expect(daysFrom(new Date(2026, 0, 15, 0, 5), now)).toBe(1);
    expect(daysFrom(new Date(2026, 0, 11, 23, 0), now)).toBe(-3);
  });

  it('describes days in plain words', () => {
    expect(relativeDay(new Date(2026, 0, 14), now)).toBe('today');
    expect(relativeDay(new Date(2026, 0, 15), now)).toBe('tomorrow');
    expect(relativeDay(new Date(2026, 0, 13), now)).toBe('yesterday');
    expect(relativeDay(new Date(2026, 0, 18), now)).toBe('in 4 days');
    expect(relativeDay(new Date(2026, 0, 11), now)).toBe('3 days ago');
  });

  it('greets by time of day', () => {
    expect(greeting(new Date(2026, 0, 14, 8))).toBe('Good morning');
    expect(greeting(new Date(2026, 0, 14, 13))).toBe('Good afternoon');
    expect(greeting(new Date(2026, 0, 14, 20))).toBe('Good evening');
  });
});

describe('text helpers', () => {
  it('builds initials', () => {
    expect(initials('Asha Kapoor')).toBe('AK');
    expect(initials('Northwind')).toBe('N');
    expect(initials('  ')).toBe('?');
  });

  it('pluralises', () => {
    expect(plural(1, 'item')).toBe('1 item');
    expect(plural(3, 'item')).toBe('3 items');
  });

  it('describes audit actions in plain words', () => {
    expect(describeAuditAction('member.invited')).toBe('Member invited');
    expect(describeAuditAction('organization.settings_updated')).toBe(
      'Organization settings updated',
    );
    expect(describeAuditAction('')).toBe('Something changed');
  });
});

describe('timeAgo', () => {
  const now = new Date(2026, 0, 14, 12, 0);
  const minus = (ms: number) => new Date(now.getTime() - ms);

  it('uses plain relative words', () => {
    expect(timeAgo(minus(20_000), now)).toBe('just now');
    expect(timeAgo(minus(5 * 60_000), now)).toBe('5 minutes ago');
    expect(timeAgo(minus(60 * 60_000), now)).toBe('1 hour ago');
    expect(timeAgo(minus(26 * 3_600_000), now)).toBe('yesterday');
    expect(timeAgo(minus(6 * 86_400_000), now)).toBe('6 days ago');
  });

  it('falls back to a date after a month', () => {
    expect(timeAgo(new Date(2025, 10, 2), now, 'en-GB')).toBe('2 Nov 2025');
  });
});
