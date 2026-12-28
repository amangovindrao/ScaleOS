import { daysFrom, plural } from './format';
import type { SampleWorld } from './sample-data';

export type StageId = 'proposed' | 'signed' | 'invoiced' | 'paid';

export interface StageItem {
  id: string;
  title: string;
  clientId: string;
  clientName: string;
  amount: number;
  /** Plain-words state, e.g. "Sent 3 days ago" or "3 days late". */
  detail: string;
  tone: 'neutral' | 'due' | 'overdue' | 'paid';
}

export interface Stage {
  id: StageId;
  label: string;
  /** One line that tells a first-time user what the block means. */
  meaning: string;
  amount: number;
  items: StageItem[];
}

const PAID_WINDOW_DAYS = 30;

function ago(days: number, verb: string): string {
  if (days === 0) return `${verb} today`;
  if (days === 1) return `${verb} yesterday`;
  return `${verb} ${days} days ago`;
}

/** Groups sample records into the four money path stages, newest first within each. */
export function moneyPathStages(world: SampleWorld, now: Date): Stage[] {
  const names = new Map(world.clients.map((client) => [client.id, client.name]));
  const nameOf = (id: string) => names.get(id) ?? 'Unknown client';

  const proposed: StageItem[] = world.proposals
    .filter((proposal) => proposal.status === 'sent')
    .sort((a, b) => b.sentOn.localeCompare(a.sentOn))
    .map((proposal) => {
      const days = -daysFrom(new Date(proposal.sentOn), now);
      return {
        id: proposal.id,
        title: proposal.title,
        clientId: proposal.clientId,
        clientName: nameOf(proposal.clientId),
        amount: proposal.amount,
        detail: days > 7 ? `No answer for ${days} days` : ago(days, 'Sent'),
        tone: days > 7 ? 'due' : 'neutral',
      };
    });

  const signed: StageItem[] = world.proposals
    .filter((proposal) => proposal.status === 'signed')
    .sort((a, b) => (b.signedOn ?? '').localeCompare(a.signedOn ?? ''))
    .map((proposal) => ({
      id: proposal.id,
      title: proposal.title,
      clientId: proposal.clientId,
      clientName: nameOf(proposal.clientId),
      amount: proposal.amount,
      detail: `${ago(-daysFrom(new Date(proposal.signedOn ?? proposal.sentOn), now), 'Signed')}, not invoiced yet`,
      tone: 'neutral',
    }));

  const invoiced: StageItem[] = world.invoices
    .filter((invoice) => invoice.status === 'due' || invoice.status === 'overdue')
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn))
    .map((invoice) => {
      const days = daysFrom(new Date(invoice.dueOn), now);
      const late = days < 0;
      return {
        id: invoice.id,
        title: invoice.number,
        clientId: invoice.clientId,
        clientName: nameOf(invoice.clientId),
        amount: invoice.amount,
        detail: late
          ? `${plural(-days, 'day')} late`
          : days === 0
            ? 'Due today'
            : `Due in ${plural(days, 'day')}`,
        tone: late ? 'overdue' : 'due',
      };
    });

  const paid: StageItem[] = world.invoices
    .filter((invoice) => invoice.status === 'paid' && invoice.paidOn)
    .filter((invoice) => -daysFrom(new Date(invoice.paidOn!), now) <= PAID_WINDOW_DAYS)
    .sort((a, b) => (b.paidOn ?? '').localeCompare(a.paidOn ?? ''))
    .map((invoice) => ({
      id: invoice.id,
      title: invoice.number,
      clientId: invoice.clientId,
      clientName: nameOf(invoice.clientId),
      amount: invoice.amount,
      detail: ago(-daysFrom(new Date(invoice.paidOn!), now), 'Paid'),
      tone: 'paid',
    }));

  const total = (items: StageItem[]) => items.reduce((sum, item) => sum + item.amount, 0);
  return [
    {
      id: 'proposed',
      label: 'Proposed',
      meaning: 'Waiting for a yes',
      amount: total(proposed),
      items: proposed,
    },
    {
      id: 'signed',
      label: 'Signed',
      meaning: 'Agreed, not billed yet',
      amount: total(signed),
      items: signed,
    },
    {
      id: 'invoiced',
      label: 'Invoiced',
      meaning: 'Waiting to be paid',
      amount: total(invoiced),
      items: invoiced,
    },
    {
      id: 'paid',
      label: 'Paid',
      meaning: `Last ${PAID_WINDOW_DAYS} days`,
      amount: total(paid),
      items: paid,
    },
  ];
}

/**
 * Block heights in px, linear to the largest amount so height honestly shows size.
 * Any non-zero amount gets at least `min` so it stays visible and clickable; zero stays flat.
 */
export function blockHeights(amounts: number[], max: number, min: number): number[] {
  const largest = Math.max(0, ...amounts.map((amount) => (Number.isFinite(amount) ? amount : 0)));
  return amounts.map((amount) => {
    if (!Number.isFinite(amount) || amount <= 0 || largest === 0) return 0;
    return Math.max(min, Math.round((amount / largest) * max));
  });
}

export interface AttentionItem {
  id: string;
  clientId: string;
  text: string;
  tone: 'overdue' | 'due';
}

/** Short, plain-words to-do list for the Today screen. Most urgent first. */
export function needsAttention(world: SampleWorld, now: Date): AttentionItem[] {
  const stages = moneyPathStages(world, now);
  const late = stages[2]!.items
    .filter((item) => item.tone === 'overdue')
    .sort((a, b) => b.amount - a.amount)
    .map<AttentionItem>((item) => ({
      id: `late-${item.id}`,
      clientId: item.clientId,
      text: `${item.clientName} is ${item.detail} paying ${item.title}`,
      tone: 'overdue',
    }));
  const waiting = stages[0]!.items
    .filter((item) => item.tone === 'due')
    .map<AttentionItem>((item) => ({
      id: `wait-${item.id}`,
      clientId: item.clientId,
      text: `${item.clientName} hasn’t answered “${item.title}”. A short follow-up helps.`,
      tone: 'due',
    }));
  return [...late, ...waiting];
}
