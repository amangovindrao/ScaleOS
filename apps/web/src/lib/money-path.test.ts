import { describe, expect, it } from 'vitest';
import type { PathInvoice, PathProposal } from './money-path';
import {
  blockHeights,
  clientMoney,
  clientMoneyStatus,
  moneyPathStages,
  needsAttention,
} from './money-path';

const now = new Date(2026, 0, 14, 9, 0);
const iso = (day: number) => new Date(Date.UTC(2026, 0, day)).toISOString();

const proposals: PathProposal[] = [
  {
    id: 'p1',
    title: 'Member app redesign',
    status: 'sent',
    clientId: 'atlas',
    client: { id: 'atlas', name: 'Atlas Fitness' },
    currency: 'INR',
    total: '4500',
    sentAt: iso(5),
    acceptedAt: null,
    createdAt: iso(5),
  },
  {
    id: 'p2',
    title: 'Film titles',
    status: 'accepted',
    clientId: 'monsoon',
    client: { id: 'monsoon', name: 'Monsoon Films' },
    currency: 'INR',
    total: '5000',
    sentAt: iso(2),
    acceptedAt: iso(8),
    createdAt: iso(2),
  },
];

const invoices: PathInvoice[] = [
  {
    id: 'i1',
    invoiceNumber: 'INV-011',
    status: 'issued',
    clientId: 'monsoon',
    proposalId: null,
    currency: 'INR',
    dueDate: iso(2),
    amountPaid: '0',
    balanceDue: '2200',
    paidAt: null,
  },
  {
    id: 'i2',
    invoiceNumber: 'INV-013',
    status: 'issued',
    clientId: 'lumen',
    proposalId: null,
    currency: 'INR',
    dueDate: iso(11),
    amountPaid: '0',
    balanceDue: '1800',
    paidAt: null,
  },
  {
    id: 'i3',
    invoiceNumber: 'INV-001',
    status: 'paid',
    clientId: 'northwind',
    proposalId: null,
    currency: 'INR',
    dueDate: iso(1),
    amountPaid: '900',
    balanceDue: '0',
    paidAt: iso(12),
  },
];

const input = {
  currency: 'INR',
  proposals,
  invoices,
  clientNames: new Map([
    ['lumen', 'Lumen & Co'],
    ['monsoon', 'Monsoon Films'],
  ]),
};

describe('moneyPathStages', () => {
  const stages = moneyPathStages(input, now);

  it('has the four stages in order', () => {
    expect(stages.map((stage) => stage.label)).toEqual(['Proposed', 'Signed', 'Invoiced', 'Paid']);
  });

  it('sums each stage from its items', () => {
    expect(stages.map((stage) => stage.amount)).toEqual([450000n, 500000n, 400000n, 90000n]);
    expect(stages.map((stage) => stage.items.length)).toEqual([1, 1, 2, 1]);
  });

  it('describes invoices in plain words, soonest due first', () => {
    expect(stages[2]!.items.map((item) => [item.title, item.detail, item.tone])).toEqual([
      ['INV-011', '12 days late', 'overdue'],
      ['INV-013', '3 days late', 'overdue'],
    ]);
  });

  it('flags proposals waiting more than a week', () => {
    expect(stages[0]!.items[0]!.detail).toBe('No answer for 9 days');
  });

  it('hides a stage when its records are unavailable', () => {
    const hidden = moneyPathStages({ ...input, invoices: null }, now);
    expect(hidden[2]!.available).toBe(false);
    expect(hidden[2]!.meaning).toBe('Not available to you');
  });
});

describe('blockHeights', () => {
  it('scales linearly to the largest amount', () => {
    expect(blockHeights([1850000n, 1200000n, 940000n, 620000n], 180, 14)).toEqual([
      180, 117, 91, 60,
    ]);
  });

  it('keeps small non-zero amounts visible and zero flat', () => {
    expect(blockHeights([100000n, 100n, 0n], 180, 14)).toEqual([180, 14, 0]);
  });
});

describe('clientMoney', () => {
  it('adds owed and overdue', () => {
    expect(clientMoney(invoices, 'lumen', 'INR', now)).toEqual({
      owed: 180000n,
      overdue: 180000n,
      paidLast12Months: 0n,
    });
  });

  it('picks the most urgent status', () => {
    expect(clientMoneyStatus({ owed: 180000n, overdue: 180000n, paidLast12Months: 0n })).toBe(
      'overdue',
    );
    expect(clientMoneyStatus({ owed: 240000n, overdue: 0n, paidLast12Months: 0n })).toBe('due');
    expect(clientMoneyStatus({ owed: 0n, overdue: 0n, paidLast12Months: 10n })).toBeNull();
  });
});

describe('needsAttention', () => {
  it('lists late payers by amount, then unanswered proposals', () => {
    expect(needsAttention(moneyPathStages(input, now)).map((item) => item.text)).toEqual([
      'Monsoon Films is 12 days late paying INV-011',
      'Lumen & Co is 3 days late paying INV-013',
      'Atlas Fitness hasn’t answered “Member app redesign”. A short follow-up helps.',
    ]);
  });
});
