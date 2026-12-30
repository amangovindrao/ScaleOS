import { isOpenInvoice } from './flow';
import type { InvoiceRow, ProposalRow } from './flow-types';
import { daysFrom, parseDay, plural } from './format';
import { comparePaise, roundDiv, sumPaise, toPaise } from './money';

export type StageId = 'proposed' | 'signed' | 'invoiced' | 'paid';

export type PathProposal = Pick<
  ProposalRow,
  | 'id'
  | 'title'
  | 'status'
  | 'clientId'
  | 'client'
  | 'currency'
  | 'total'
  | 'sentAt'
  | 'acceptedAt'
  | 'createdAt'
>;
export type PathInvoice = Pick<
  InvoiceRow,
  | 'id'
  | 'invoiceNumber'
  | 'status'
  | 'clientId'
  | 'proposalId'
  | 'currency'
  | 'dueDate'
  | 'amountPaid'
  | 'balanceDue'
  | 'paidAt'
>;

/** `null` means the user can't read that kind of record. */
export interface MoneyPathInput {
  currency: string;
  proposals: readonly PathProposal[] | null;
  invoices: readonly PathInvoice[] | null;
  clientNames?: ReadonlyMap<string, string>;
}

export interface StageItem {
  id: string;
  title: string;
  href: string;
  clientName: string;
  /** Integer paise. */
  amount: bigint;
  /** Plain-words state, e.g. "Sent 3 days ago" or "3 days late". */
  detail: string;
  tone: 'neutral' | 'due' | 'overdue' | 'paid';
}

export interface Stage {
  id: StageId;
  label: string;
  /** One line that tells a first-time user what the block means. */
  meaning: string;
  amount: bigint;
  items: StageItem[];
  /** False when the user can't read the records behind this stage. */
  available: boolean;
}

const PAID_WINDOW_DAYS = 30;

function ago(days: number, verb: string): string {
  if (days <= 0) return `${verb} today`;
  if (days === 1) return `${verb} yesterday`;
  return `${verb} ${days} days ago`;
}

const daysSince = (value: string, now: Date) => -daysFrom(new Date(value), now);
const newestFirst = (a: string, b: string) => b.localeCompare(a);

export function isOverdue(invoice: Pick<PathInvoice, 'status' | 'dueDate'>, now: Date): boolean {
  return (
    isOpenInvoice(invoice.status) &&
    (invoice.status === 'overdue' || daysFrom(parseDay(invoice.dueDate), now) < 0)
  );
}

/** The status to show: an open invoice past its due date reads as overdue. */
export function invoiceDisplayStatus(
  invoice: Pick<PathInvoice, 'status' | 'dueDate'>,
  now: Date,
): string {
  return isOverdue(invoice, now) ? 'overdue' : invoice.status;
}

const WAITING = ['sent', 'viewed'];
const DEAD = ['cancelled', 'void'];

function relevant(input: MoneyPathInput) {
  const proposals = (input.proposals ?? []).filter(
    (p) => WAITING.includes(p.status) || p.status === 'accepted',
  );
  const invoices = (input.invoices ?? []).filter(
    (i) => isOpenInvoice(i.status) || i.status === 'paid',
  );
  return { proposals, invoices };
}

/** How many live records use another currency and so stay out of the totals. */
export function otherCurrencyCount(input: MoneyPathInput): number {
  const { proposals, invoices } = relevant(input);
  return [...proposals, ...invoices].filter((record) => record.currency !== input.currency).length;
}

/** Groups proposals and invoices into the four money path stages. */
export function moneyPathStages(input: MoneyPathInput, now: Date): Stage[] {
  const names = new Map(input.clientNames);
  for (const proposal of input.proposals ?? []) names.set(proposal.clientId, proposal.client.name);
  const live = relevant(input);
  const proposals = live.proposals.filter((p) => p.currency === input.currency);
  const invoices = live.invoices.filter((i) => i.currency === input.currency);
  const billed = new Set(
    (input.invoices ?? []).filter((i) => !DEAD.includes(i.status)).map((i) => i.proposalId),
  );

  const fromProposal = (p: PathProposal) => ({
    id: p.id,
    title: p.title,
    href: `/proposals/${p.id}`,
    clientName: p.client.name,
    amount: toPaise(p.total),
  });
  const fromInvoice = (i: PathInvoice) => ({
    id: i.id,
    title: i.invoiceNumber,
    href: `/money/${i.id}`,
    clientName: (i.clientId && names.get(i.clientId)) || 'A client',
  });

  const sentOn = (p: PathProposal) => p.sentAt ?? p.createdAt;
  const signedOn = (p: PathProposal) => p.acceptedAt ?? sentOn(p);

  const proposed = proposals
    .filter((p) => WAITING.includes(p.status))
    .sort((a, b) => newestFirst(sentOn(a), sentOn(b)))
    .map<StageItem>((p) => {
      const days = daysSince(sentOn(p), now);
      return {
        ...fromProposal(p),
        detail: days > 7 ? `No answer for ${days} days` : ago(days, 'Sent'),
        tone: days > 7 ? 'due' : 'neutral',
      };
    });

  const signed = proposals
    .filter((p) => p.status === 'accepted' && !billed.has(p.id))
    .sort((a, b) => newestFirst(signedOn(a), signedOn(b)))
    .map<StageItem>((p) => ({
      ...fromProposal(p),
      detail: `${ago(daysSince(signedOn(p), now), 'Signed')}${input.invoices ? ', not invoiced yet' : ''}`,
      tone: 'neutral',
    }));

  const invoiced = invoices
    .filter((i) => isOpenInvoice(i.status))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .map<StageItem>((i) => {
      const days = daysFrom(parseDay(i.dueDate), now);
      const late = isOverdue(i, now);
      return {
        ...fromInvoice(i),
        amount: toPaise(i.balanceDue),
        detail:
          days < 0
            ? `${plural(-days, 'day')} late`
            : late
              ? 'Overdue'
              : days === 0
                ? 'Due today'
                : `Due in ${plural(days, 'day')}`,
        tone: late ? 'overdue' : 'due',
      };
    });

  const paid = invoices
    .filter((i): i is PathInvoice & { paidAt: string } => i.status === 'paid' && Boolean(i.paidAt))
    .filter((i) => daysSince(i.paidAt, now) <= PAID_WINDOW_DAYS)
    .sort((a, b) => newestFirst(a.paidAt, b.paidAt))
    .map<StageItem>((i) => ({
      ...fromInvoice(i),
      amount: toPaise(i.amountPaid),
      detail: ago(daysSince(i.paidAt, now), 'Paid'),
      tone: 'paid',
    }));

  const stage = (
    id: StageId,
    label: string,
    meaning: string,
    items: StageItem[],
    source: unknown,
  ): Stage => ({
    id,
    label,
    meaning: source ? meaning : 'Not available to you',
    amount: sumPaise(items.map((item) => item.amount)),
    items,
    available: Boolean(source),
  });
  return [
    stage('proposed', 'Proposed', 'Waiting for a yes', proposed, input.proposals),
    stage(
      'signed',
      'Signed',
      input.invoices ? 'Agreed, not billed yet' : 'Agreed work',
      signed,
      input.proposals,
    ),
    stage('invoiced', 'Invoiced', 'Waiting to be paid', invoiced, input.invoices),
    stage('paid', 'Paid', `Last ${PAID_WINDOW_DAYS} days`, paid, input.invoices),
  ];
}

/** Money received on invoices settled in the last seven days. */
export function paidInLastWeek(input: MoneyPathInput, now: Date): bigint {
  return sumPaise(
    (input.invoices ?? [])
      .filter(
        (i) =>
          i.currency === input.currency &&
          i.status === 'paid' &&
          i.paidAt &&
          daysSince(i.paidAt, now) < 7,
      )
      .map((i) => i.amountPaid),
  );
}

/**
 * Block heights in px, linear to the largest amount so height honestly shows size.
 * Any non-zero amount gets at least `min` so it stays visible and clickable; zero stays flat.
 */
export function blockHeights(amounts: bigint[], max: number, min: number): number[] {
  const largest = amounts.reduce((top, amount) => (amount > top ? amount : top), 0n);
  return amounts.map((amount) => {
    if (amount <= 0n || largest === 0n) return 0;
    return Math.max(min, Number(roundDiv(amount * BigInt(max), largest)));
  });
}

export interface AttentionItem {
  id: string;
  href: string;
  text: string;
  tone: 'overdue' | 'due';
}

/** Short, plain-words to-do list for the Today screen. Most urgent first. */
export function needsAttention(stages: readonly Stage[]): AttentionItem[] {
  const items = (id: StageId) => stages.find((stage) => stage.id === id)?.items ?? [];
  const late = items('invoiced')
    .filter((item) => item.tone === 'overdue')
    .sort((a, b) => comparePaise(b.amount, a.amount))
    .map<AttentionItem>((item) => ({
      id: `late-${item.id}`,
      href: item.href,
      text: `${item.clientName} is ${item.detail.toLowerCase()} paying ${item.title}`,
      tone: 'overdue',
    }));
  const waiting = items('proposed')
    .filter((item) => item.tone === 'due')
    .map<AttentionItem>((item) => ({
      id: `wait-${item.id}`,
      href: item.href,
      text: `${item.clientName} hasn’t answered “${item.title}”. A short follow-up helps.`,
      tone: 'due',
    }));
  return [...late, ...waiting];
}

export interface ClientMoney {
  owed: bigint;
  overdue: bigint;
  paidLast12Months: bigint;
}

export function clientMoney(
  invoices: readonly PathInvoice[],
  clientId: string,
  currency: string,
  now: Date,
): ClientMoney {
  const money: ClientMoney = { owed: 0n, overdue: 0n, paidLast12Months: 0n };
  for (const invoice of invoices) {
    if (invoice.clientId !== clientId || invoice.currency !== currency) continue;
    if (isOpenInvoice(invoice.status)) {
      const due = toPaise(invoice.balanceDue);
      money.owed += due;
      if (isOverdue(invoice, now)) money.overdue += due;
    }
    if (invoice.status === 'paid' && invoice.paidAt && daysSince(invoice.paidAt, now) <= 365) {
      money.paidLast12Months += toPaise(invoice.amountPaid);
    }
  }
  return money;
}

/** The status a client's money is in, for list badges: overdue beats due. */
export function clientMoneyStatus(money: ClientMoney): 'overdue' | 'due' | null {
  if (money.overdue > 0n) return 'overdue';
  if (money.owed > 0n) return 'due';
  return null;
}
