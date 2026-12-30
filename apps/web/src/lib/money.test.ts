import { describe, expect, it } from 'vitest';
import { documentTotals, fromPaise, lineTotals, percentOf, priceOfMinutes, toPaise } from './money';

describe('money', () => {
  it('converts decimal strings to paise without floats', () => {
    expect(toPaise('250.5')).toBe(25050n);
    expect(toPaise('10000')).toBe(1000000n);
    expect(fromPaise(25050n)).toBe('250.50');
  });

  it('computes line totals in paise', () => {
    expect(lineTotals({ quantity: '1.5', unitPrice: '1000.00', taxRate: '18' })).toEqual({
      gross: 150000n,
      discount: 0n,
      net: 150000n,
      tax: 27000n,
      total: 177000n,
    });
  });

  it('sums a document and takes a percentage', () => {
    const totals = documentTotals([
      { quantity: '1', unitPrice: '10000.00' },
      { quantity: '1', unitPrice: '2000.00' },
    ]);
    expect(totals.total).toBe(1200000n);
    expect(percentOf(totals.total, '50')).toBe(600000n);
  });

  it('prices minutes from an hourly rate', () => {
    expect(priceOfMinutes('1000.00', 90)).toBe(150000n);
  });
});
