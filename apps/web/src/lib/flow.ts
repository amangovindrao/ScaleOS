import { ApiClientError, api, buildQuery } from './api';
import type { DataPage, ItemsPage, LinkScope, TaxRule, TimeEntry } from './flow-types';
import { dayKey } from './format';

/** Permission and feature each area needs. The API enforces the same pairs. */
export const AREAS = {
  clients: { permission: 'crm.companies.read', feature: 'crm.basic' },
  leads: { permission: 'crm.leads.read', feature: 'crm.basic' },
  services: { permission: 'crm.services.read', feature: 'sales.service_catalog' },
  proposals: { permission: 'crm.quotations.read', feature: 'sales.proposals_contracts' },
  contracts: { permission: 'crm.contracts.read', feature: 'sales.proposals_contracts' },
  projects: { permission: 'delivery.projects.read', feature: 'delivery.projects' },
  tasks: { permission: 'delivery.tasks.read', feature: 'delivery.projects' },
  time: { permission: 'delivery.time.read', feature: 'delivery.projects' },
  changeOrders: { permission: 'delivery.projects.update', feature: 'delivery.change_orders' },
  invoices: { permission: 'finance.invoices.read', feature: 'finance.invoicing' },
  tax: { permission: 'finance.invoices.read', feature: 'finance.gst_tds' },
  gateways: { permission: 'finance.gateways.read', feature: 'finance.invoicing' },
} as const;

export type Area = keyof typeof AREAS;

export const LINK_SCOPES: Record<LinkScope, { label: string; read: string; manage: string }> = {
  proposal: { label: 'Proposal', read: 'crm.quotations.read', manage: 'crm.quotations.share' },
  contract: { label: 'Contract', read: 'crm.contracts.read', manage: 'crm.contracts.update' },
  change_order: {
    label: 'Change request',
    read: 'delivery.projects.update',
    manage: 'delivery.projects.update',
  },
  invoice: { label: 'Invoice', read: 'finance.invoices.read', manage: 'finance.invoices.send' },
};

export const LINK_READ_PERMISSIONS = Object.values(LINK_SCOPES).map((scope) => scope.read);

export const PAYMENT_METHODS = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'upi', label: 'UPI' },
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
  { value: 'other', label: 'Other' },
];

/** Same transitions the API allows. */
export const TASK_TRANSITIONS: Record<string, readonly string[]> = {
  backlog: ['todo', 'in_progress', 'blocked', 'cancelled'],
  todo: ['backlog', 'in_progress', 'blocked', 'cancelled'],
  in_progress: ['todo', 'under_review', 'blocked', 'completed', 'cancelled'],
  under_review: ['in_progress', 'changes_requested', 'completed', 'cancelled'],
  changes_requested: ['in_progress', 'under_review', 'blocked', 'cancelled'],
  blocked: ['todo', 'in_progress', 'cancelled'],
  completed: ['in_progress'],
  cancelled: ['backlog', 'todo'],
};

export const OPEN_INVOICE = ['issued', 'partially_paid', 'overdue'];
export const isOpenInvoice = (status: string) => OPEN_INVOICE.includes(status);

export const isRunningTimer = (entry: Pick<TimeEntry, 'source' | 'endedAt'>) =>
  entry.source === 'timer' && !entry.endedAt;

/** "partially_paid" -> "Partially paid". */
export function humanize(value: string): string {
  const words = value.replace(/[_.]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const pdfHref = (path: string) => `/api/v1${path}`;

export const post = <T = unknown>(path: string, body: unknown = {}) =>
  api<T>(path, { method: 'POST', body });
export const patch = <T = unknown>(path: string, body: unknown) =>
  api<T>(path, { method: 'PATCH', body });
export const remove = (path: string) => api<unknown>(path, { method: 'DELETE' });

/** Blank optional text becomes null, which both API families accept. */
export const orNull = (value: string) => value.trim() || null;

/** Reads every page of a list, up to `maxPages`. */
export async function fetchAll<T>(
  path: string,
  params: Record<string, string | number | undefined> = {},
  {
    pageSize = 100,
    maxPages = 5,
    signal,
  }: { pageSize?: number; maxPages?: number; signal?: AbortSignal } = {},
): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const result = await api<ItemsPage<T> | DataPage<T>>(
      `${path}${buildQuery({ ...params, page, pageSize })}`,
      { signal },
    );
    const rows = 'items' in result ? result.items : result.data;
    all.push(...rows);
    if (rows.length === 0 || all.length >= result.total) break;
  }
  return all;
}

/** Optional data: a refusal from the API (no permission or feature) counts as "not available". */
export async function optional<T>(allowed: boolean, load: () => Promise<T>): Promise<T | null> {
  if (!allowed) return null;
  try {
    return await load();
  } catch (error) {
    if (error instanceof ApiClientError && (error.status === 403 || error.status === 404))
      return null;
    throw error;
  }
}

/** Rules of one kind in effect on a day, one per key. */
export function effectiveRules(
  rules: readonly TaxRule[],
  kind: TaxRule['kind'],
  day: string,
): TaxRule[] {
  const byKey = new Map<string, TaxRule>();
  for (const rule of rules) {
    if (rule.kind !== kind) continue;
    const from = dayKey(rule.effectiveFrom);
    if (from > day || (rule.effectiveTo && dayKey(rule.effectiveTo) < day)) continue;
    const seen = byKey.get(rule.ruleKey);
    if (!seen || dayKey(seen.effectiveFrom) < from) byKey.set(rule.ruleKey, rule);
  }
  return [...byKey.values()];
}

/** "-3, 0, 7" -> [-3, 0, 7], or null when it breaks the API's limits. */
export function parseOffsets(value: string): number[] | null {
  const parts = value.split(/[,\s]+/).filter(Boolean);
  if (parts.length === 0 || parts.some((part) => !/^-?\d{1,2}$/.test(part))) return null;
  const offsets = [...new Set(parts.map(Number))].sort((a, b) => a - b);
  if (offsets.length > 8 || offsets.some((n) => n < -30 || n > 90)) return null;
  return offsets;
}

/** Hours and minutes typed by a person -> whole minutes between 1 and 1440. */
export function parseDuration(hours: string, minutes: string): number | null {
  const h = hours.trim() || '0';
  const m = minutes.trim() || '0';
  if (!/^\d{1,2}$/.test(h) || !/^\d{1,4}$/.test(m)) return null;
  const total = Number(h) * 60 + Number(m);
  return total >= 1 && total <= 1440 ? total : null;
}
