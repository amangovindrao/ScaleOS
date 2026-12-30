import type { FeatureKind } from './types';

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  );
}

export function formatSetting(kind: FeatureKind, enabled: boolean, limit: number | null): string {
  if (kind === 'flag') return enabled ? 'On' : 'Off';
  if (!enabled || limit === null) return 'Unlimited';
  return limit.toLocaleString();
}

/** Empty means unlimited. Returns undefined when the text is not a valid limit. */
export function parseLimit(value: string): number | null | undefined {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (!/^\d{1,10}$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return parsed <= 1_000_000_000 ? parsed : undefined;
}

export function groupByCategory<T extends { category: string; kind: FeatureKind }>(
  items: T[],
): Array<[string, T[]]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const name = item.kind === 'limit' ? 'Limits' : item.category;
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  return [...groups.entries()];
}

const ACRONYMS: Record<string, string> = { ai: 'AI', crm: 'CRM', hr: 'HR' };

export function humanize(value: string): string {
  const acronym = ACRONYMS[value];
  if (acronym) return acronym;
  const text = value.replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
