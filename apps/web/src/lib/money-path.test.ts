import { describe, expect, it } from 'vitest';
import { blockHeights, moneyPathStages, needsAttention } from './money-path';
import { buildSampleWorld, clientMoney, clientMoneyStatus, emptyWorld } from './sample-data';

const now = new Date(2026, 0, 14, 9, 0);
const world = buildSampleWorld(now);

describe('moneyPathStages', () => {
  const stages = moneyPathStages(world, now);

  it('has the four stages in order', () => {
    expect(stages.map((stage) => stage.label)).toEqual(['Proposed', 'Signed', 'Invoiced', 'Paid']);
  });

  it('sums each stage from its items', () => {
    expect(stages.map((stage) => stage.amount)).toEqual([18500, 12000, 9400, 6200]);
    expect(stages.map((stage) => stage.items.length)).toEqual([4, 3, 5, 7]);
    for (const stage of stages) {
      expect(stage.items.reduce((sum, item) => sum + item.amount, 0)).toBe(stage.amount);
    }
  });

  it('describes invoices in plain words, soonest due first', () => {
    const invoiced = stages[2]!.items.map((item) => [item.title, item.detail, item.tone]);
    expect(invoiced).toEqual([
      ['INV-011', '12 days late', 'overdue'],
      ['INV-013', '3 days late', 'overdue'],
      ['INV-014', 'Due in 4 days', 'due'],
      ['INV-012', 'Due in 9 days', 'due'],
      ['INV-015', 'Due in 14 days', 'due'],
    ]);
  });

  it('flags proposals waiting more than a week', () => {
    const atlas = stages[0]!.items.find((item) => item.clientId === 'atlas')!;
    expect(atlas.detail).toBe('No answer for 9 days');
    expect(atlas.tone).toBe('due');
  });

  it('only counts payments from the last 30 days as Paid', () => {
    expect(stages[3]!.items.map((item) => item.title)).not.toContain('INV-003');
  });

  it('is empty for an empty world', () => {
    expect(moneyPathStages(emptyWorld(), now).map((stage) => stage.amount)).toEqual([0, 0, 0, 0]);
  });
});

describe('blockHeights', () => {
  it('scales linearly to the largest amount', () => {
    expect(blockHeights([18500, 12000, 9400, 6200], 180, 14)).toEqual([180, 117, 91, 60]);
  });

  it('keeps small non-zero amounts visible and zero flat', () => {
    expect(blockHeights([100000, 100, 0], 180, 14)).toEqual([180, 14, 0]);
  });

  it('is all zero when there is no money', () => {
    expect(blockHeights([0, 0, 0, 0], 180, 14)).toEqual([0, 0, 0, 0]);
  });

  it('treats bad input as zero', () => {
    expect(blockHeights([Number.NaN, -5, 50], 100, 10)).toEqual([0, 0, 100]);
  });
});

describe('clientMoney', () => {
  it('adds owed, overdue and the last 12 months of payments', () => {
    expect(clientMoney(world, 'northwind', now)).toEqual({
      owed: 2400,
      overdue: 0,
      paidLast12Months: 6600,
    });
    expect(clientMoney(world, 'lumen', now)).toEqual({
      owed: 1800,
      overdue: 1800,
      paidLast12Months: 1200,
    });
  });

  it('picks the most urgent status', () => {
    expect(clientMoneyStatus({ owed: 1800, overdue: 1800, paidLast12Months: 0 })).toBe('overdue');
    expect(clientMoneyStatus({ owed: 2400, overdue: 0, paidLast12Months: 0 })).toBe('due');
    expect(clientMoneyStatus({ owed: 0, overdue: 0, paidLast12Months: 10 })).toBeNull();
  });
});

describe('needsAttention', () => {
  it('lists late payers by amount, then unanswered proposals', () => {
    expect(needsAttention(world, now).map((item) => item.text)).toEqual([
      'Lumen & Co is 3 days late paying INV-013',
      'Monsoon Films is 12 days late paying INV-011',
      'Atlas Fitness hasn’t answered “Member app redesign”. A short follow-up helps.',
    ]);
  });
});
