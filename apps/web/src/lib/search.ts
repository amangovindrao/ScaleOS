import type { Client, InvoiceRow, ProjectRow, ProposalRow } from './flow-types';

export type SearchGroup = 'Pages' | 'Create' | 'Clients' | 'Records';

export interface SearchItem {
  id: string;
  label: string;
  group: SearchGroup;
  href?: string;
  hint?: string;
  keywords?: string[];
}

const GROUP_ORDER: Record<SearchGroup, number> = { Clients: 0, Records: 1, Pages: 2, Create: 3 };

const present = (values: Array<string | null | undefined>) =>
  values.filter((value): value is string => Boolean(value));

/** Turns API records into search entries. */
export function recordSearchItems(records: {
  clients?: readonly Client[];
  proposals?: readonly ProposalRow[];
  projects?: readonly ProjectRow[];
  invoices?: readonly InvoiceRow[];
}): SearchItem[] {
  return [
    ...(records.clients ?? []).map((client): SearchItem => ({
      id: `client-${client.id}`,
      label: client.name,
      group: 'Clients',
      href: `/clients/${client.id}`,
      hint: client.contactName ?? client.email ?? undefined,
      keywords: present([client.contactName, client.email, client.industry]),
    })),
    ...(records.proposals ?? []).map((proposal): SearchItem => ({
      id: `proposal-${proposal.id}`,
      label: proposal.title,
      group: 'Records',
      href: `/proposals/${proposal.id}`,
      hint: `Proposal ${proposal.number}`,
      keywords: [proposal.number, proposal.client.name],
    })),
    ...(records.projects ?? []).map((project): SearchItem => ({
      id: `project-${project.id}`,
      label: project.name,
      group: 'Records',
      href: `/projects/${project.id}`,
      hint: `Project ${project.code}`,
      keywords: [project.code],
    })),
    ...(records.invoices ?? []).map((invoice): SearchItem => ({
      id: `invoice-${invoice.id}`,
      label: invoice.invoiceNumber,
      group: 'Records',
      href: `/money/${invoice.id}`,
      hint: 'Invoice',
    })),
  ];
}

function normalise(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/** 0 means no match. Higher is better. */
export function scoreItem(item: SearchItem, query: string): number {
  const q = normalise(query);
  if (!q) return 1;
  const label = normalise(item.label);
  if (label === q) return 100;
  if (label.startsWith(q)) return 80;
  if (label.split(/[\s&/-]+/).some((word) => word.startsWith(q))) return 60;
  if (label.includes(q)) return 40;
  const keywords = (item.keywords ?? []).map(normalise);
  if (keywords.some((word) => word.startsWith(q))) return 30;
  if (keywords.some((word) => word.includes(q))) return 20;
  if (item.hint && normalise(item.hint).includes(q)) return 10;
  return 0;
}

/** Ranks items for the search dialog. An empty query lists pages first as suggestions. */
export function searchItems(items: SearchItem[], query: string, limit = 12): SearchItem[] {
  const q = normalise(query);
  return items
    .map((item, index) => ({ item, index, score: scoreItem(item, q) }))
    .filter((entry) => entry.score > 0)
    .filter((entry) => q || entry.item.group === 'Pages')
    .sort((a, b) => {
      if (!q) return a.index - b.index;
      if (b.score !== a.score) return b.score - a.score;
      if (GROUP_ORDER[a.item.group] !== GROUP_ORDER[b.item.group]) {
        return GROUP_ORDER[a.item.group] - GROUP_ORDER[b.item.group];
      }
      return a.item.label.localeCompare(b.item.label);
    })
    .slice(0, limit)
    .map((entry) => entry.item);
}
