import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  agingBucketKey,
  canTransitionInvoice,
  computeDueDate,
  computeInvoiceTotals,
  computeLineTotals,
  daysOverdue,
  expenseStatusAfterAction,
  financialYearLabel,
  formatCents,
  formatDocumentNumber,
  invoiceBalance,
  invoiceStatusFromBalance,
  nextRecurringDate,
  parseAgingBuckets,
  percentageOf,
  refundableAmount,
  requiredApprovalLevels,
  sumAmounts,
  toCents,
  verifyGatewayWebhookSignature,
} from '../src/finance/finance-logic';
import {
  churnRate,
  collectionRate,
  compareSeries,
  conversionRate,
  growthPercent,
  lastNMonthKeys,
  movingAverageForecast,
  previousPeriod,
  resolvePeriod,
} from '../src/analytics/analytics-logic';
import {
  AI_TOOLS,
  authorizeTool,
  buildDeterministicAnswer,
  detectLanguage,
  extractPeriod,
  hasPermission,
  matchIntent,
} from '../src/ai/ai-logic';

describe('finance money math', () => {
  it('converts and formats minor units exactly', () => {
    expect(toCents('1234.56')).toBe(123456n);
    expect(toCents(19.99)).toBe(1999n);
    expect(formatCents(1999n)).toBe('19.99');
    expect(formatCents(-50n)).toBe('-0.50');
    expect(sumAmounts(['0.10', '0.20'])).toBe('0.30');
    expect(percentageOf('25', '200')).toBe(12.5);
    expect(percentageOf('1', '0')).toBe(0);
  });

  it('computes exclusive and inclusive tax lines', () => {
    const exclusive = computeLineTotals({ quantity: 2, unitPrice: '100', discountPercent: '10', taxRatePercent: '18' });
    expect(exclusive).toEqual({
      grossAmount: '200.00',
      discountAmount: '20.00',
      netAmount: '180.00',
      taxAmount: '32.40',
      totalAmount: '212.40',
    });
    const inclusive = computeLineTotals({ quantity: 1, unitPrice: '118', taxRatePercent: '18', taxInclusive: true });
    expect(inclusive.netAmount).toBe('100.00');
    expect(inclusive.taxAmount).toBe('18.00');
    expect(inclusive.totalAmount).toBe('118.00');
  });

  it('aggregates invoice totals across lines', () => {
    const totals = computeInvoiceTotals([
      { quantity: 1, unitPrice: '100', taxRatePercent: '10' },
      { quantity: 3, unitPrice: '50', taxRatePercent: '10' },
    ]);
    expect(totals).toEqual({ subtotal: '250.00', discountTotal: '0.00', taxTotal: '25.00', total: '275.00' });
  });

  it('rejects invalid line inputs', () => {
    expect(() => computeLineTotals({ quantity: 0, unitPrice: '10' })).toThrow('Quantity');
    expect(() => computeLineTotals({ quantity: 1, unitPrice: '-1' })).toThrow('negative');
    expect(() => computeLineTotals({ quantity: 1, unitPrice: '10', discountPercent: '101' })).toThrow('Discount');
  });

  it('computes balances and derived invoice status', () => {
    expect(invoiceBalance({ total: '100.00', amountPaid: '40.00' })).toEqual({ balanceDue: '60.00', settled: false });
    expect(invoiceBalance({ total: '100.00', amountPaid: '120.00' })).toEqual({ balanceDue: '0.00', settled: true });
    expect(refundableAmount('100.00', '30.00')).toBe('70.00');
    expect(refundableAmount('100.00', '130.00')).toBe('0.00');
    const now = new Date('2026-06-15T10:00:00Z');
    expect(
      invoiceStatusFromBalance({ total: '100', amountPaid: '100', dueDate: new Date('2026-06-01T00:00:00Z'), now }),
    ).toBe('paid');
    expect(
      invoiceStatusFromBalance({ total: '100', amountPaid: '20', dueDate: new Date('2026-06-01T00:00:00Z'), now }),
    ).toBe('partially_paid');
    expect(
      invoiceStatusFromBalance({ total: '100', amountPaid: '0', dueDate: new Date('2026-06-01T00:00:00Z'), now }),
    ).toBe('overdue');
    expect(
      invoiceStatusFromBalance({ total: '100', amountPaid: '0', dueDate: new Date('2026-06-20T00:00:00Z'), now }),
    ).toBe('issued');
  });

  it('enforces invoice state transitions', () => {
    expect(canTransitionInvoice('draft', 'issued')).toBe(true);
    expect(canTransitionInvoice('issued', 'partially_paid')).toBe(true);
    expect(canTransitionInvoice('paid', 'void')).toBe(false);
    expect(canTransitionInvoice('cancelled', 'draft')).toBe(false);
  });

  it('computes aging buckets by days overdue', () => {
    const asOf = new Date('2026-06-15T00:00:00Z');
    expect(daysOverdue(new Date('2026-06-20T00:00:00Z'), asOf)).toBe(-5);
    expect(agingBucketKey(new Date('2026-06-20T00:00:00Z'), asOf)).toBe('current');
    expect(agingBucketKey(new Date('2026-06-14T00:00:00Z'), asOf)).toBe('1-30');
    expect(agingBucketKey(new Date('2026-04-01T00:00:00Z'), asOf)).toBe('61-90');
    expect(agingBucketKey(new Date('2025-01-01T00:00:00Z'), asOf)).toBe('90+');
    expect(parseAgingBuckets(null).length).toBeGreaterThan(0);
    expect(parseAgingBuckets([{ key: 'x', label: 'X', minDays: 0, maxDays: null }])).toEqual([
      { key: 'x', label: 'X', minDays: 0, maxDays: null },
    ]);
  });

  it('formats document numbers and recurring dates', () => {
    expect(financialYearLabel(new Date('2026-03-31T00:00:00Z'), 4)).toBe('2025-26');
    expect(financialYearLabel(new Date('2026-04-01T00:00:00Z'), 4)).toBe('2026-27');
    expect(
      formatDocumentNumber({
        prefix: 'INV',
        format: '{prefix}/{fy}/{seq:4}',
        sequence: 7,
        date: new Date('2026-05-01T00:00:00Z'),
        financialYearStartMonth: 4,
      }),
    ).toBe('INV/2026-27/0007');
    expect(computeDueDate(new Date('2026-01-01T00:00:00Z'), 15).toISOString().slice(0, 10)).toBe('2026-01-16');
    expect(() => computeDueDate(new Date(), 400)).toThrow('Payment terms');
    expect(nextRecurringDate(new Date('2026-01-31T00:00:00Z'), 'monthly').getUTCMonth()).toBe(2);
    expect(nextRecurringDate(new Date('2026-01-01T00:00:00Z'), 'custom', 10).toISOString().slice(0, 10)).toBe('2026-01-11');
    expect(() => nextRecurringDate(new Date(), 'custom', 0)).toThrow('Custom recurring');
  });

  it('enforces expense workflow and approval policy levels', () => {
    expect(expenseStatusAfterAction('draft', 'submit')).toBe('submitted');
    expect(expenseStatusAfterAction('submitted', 'approve')).toBe('approved');
    expect(expenseStatusAfterAction('approved', 'reimburse')).toBe('reimbursed');
    expect(() => expenseStatusAfterAction('approved', 'submit')).toThrow('Cannot submit');
    const policies = [
      { workflowType: 'expense', isActive: true, minAmount: null, maxAmount: '10000', levels: 1 },
      { workflowType: 'expense', isActive: true, minAmount: '10000.01', maxAmount: null, levels: 2 },
      { workflowType: 'expense', isActive: false, minAmount: null, maxAmount: null, levels: 5 },
    ];
    expect(requiredApprovalLevels(policies, 'expense', '5000')).toBe(1);
    expect(requiredApprovalLevels(policies, 'expense', '20000')).toBe(2);
    expect(requiredApprovalLevels(policies, 'invoice', '20000')).toBe(1);
  });

  it('verifies gateway webhook HMAC signatures with timestamp tolerance', () => {
    const secret = 'whsec_test';
    const payload = '{"event":"payment.captured"}';
    const timestamp = '1767225600';
    const signature = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
    const now = new Date(Number(timestamp) * 1000);
    expect(
      verifyGatewayWebhookSignature({ secret, payload, signature, timestamp, toleranceSeconds: 300, now }),
    ).toBe(true);
    expect(
      verifyGatewayWebhookSignature({ secret, payload, signature: 'deadbeef', timestamp, toleranceSeconds: 300, now }),
    ).toBe(false);
    expect(
      verifyGatewayWebhookSignature({ secret, payload, signature, timestamp, toleranceSeconds: 60, now: new Date(now.getTime() + 120_000) }),
    ).toBe(false);
    expect(verifyGatewayWebhookSignature({ secret: '', payload, signature })).toBe(false);
  });
});

describe('analytics calculations', () => {
  it('resolves periods and previous windows', () => {
    const now = new Date('2026-06-15T12:34:56Z');
    const month = resolvePeriod({ preset: 'month' }, now);
    expect(month.from.toISOString().slice(0, 10)).toBe('2026-06-01');
    expect(month.to.toISOString().slice(0, 10)).toBe('2026-06-15');
    const custom = resolvePeriod({ preset: 'custom', from: '2026-01-01', to: '2026-01-10' }, now);
    const previous = previousPeriod(custom);
    expect(previous.to.getTime()).toBe(custom.from.getTime() - 1);
    expect(() => resolvePeriod({ preset: 'custom', from: '2026-01-10', to: '2026-01-01' }, now)).toThrow(
      'Period end cannot be before start',
    );
    expect(() => resolvePeriod({ preset: 'custom' }, now)).toThrow('Custom period');
  });

  it('computes growth, rates and forecasts', () => {
    expect(growthPercent('120', '100')).toBe(20);
    expect(growthPercent('80', '100')).toBe(-20);
    expect(growthPercent('0', '0')).toBe(0);
    expect(growthPercent('50', '0')).toBeNull();
    expect(conversionRate(1, 4)).toBe(25);
    expect(conversionRate(1, 0)).toBe(0);
    expect(collectionRate('100', '75')).toBe(75);
    expect(collectionRate('0', '75')).toBe(0);
    expect(churnRate(20, 5)).toBe(25);
    expect(churnRate(0, 5)).toBe(0);
    expect(movingAverageForecast([])).toBe('0.00');
    expect(movingAverageForecast(['100', '200', '300', '400'], 3)).toBe('300.00');
  });

  it('compares series trends and builds month keys', () => {
    expect(compareSeries('100', '100')).toEqual({ direction: 'flat', changePercent: 0 });
    expect(compareSeries('120', '100')).toEqual({ direction: 'up', changePercent: 20 });
    expect(compareSeries('50', '100')).toEqual({ direction: 'down', changePercent: -50 });
    expect(compareSeries('10', '0')).toEqual({ direction: 'up', changePercent: 100 });
    expect(lastNMonthKeys(new Date('2026-02-10T00:00:00Z'), 3)).toEqual(['2025-12', '2026-01', '2026-02']);
    expect(() => lastNMonthKeys(new Date(), 0)).toThrow('count');
  });
});

describe('AI assistant logic', () => {
  it('authorises tools by risk-aware permission checks', () => {
    expect(AI_TOOLS.every((tool) => tool.riskLevel === 'read' && !tool.requiresConfirmation)).toBe(true);
    expect(hasPermission(['finance.reports.read'], 'finance.reports.read')).toBe(true);
    expect(hasPermission(['finance.*'], 'finance.invoices.read')).toBe(true);
    expect(hasPermission(['*'], 'anything.at.all')).toBe(true);
    expect(hasPermission(['finance.reports.read'], 'finance.invoices.read')).toBe(false);
    expect(authorizeTool('finance_overview', ['finance.reports.read']).allowed).toBe(true);
    expect(authorizeTool('finance_overview', ['crm.leads.read'])).toMatchObject({
      allowed: false,
      reason: 'missing_permission',
    });
    expect(authorizeTool('drop_database', ['*'])).toEqual({ allowed: false, reason: 'unknown_tool' });
  });

  it('routes intents and extracts periods', () => {
    expect(matchIntent('')).toBeNull();
    expect(matchIntent('What is our outstanding receivables?')).toMatchObject({
      toolName: 'outstanding_invoices',
      period: { preset: 'month' },
    });
    expect(matchIntent('Show expenses for today')).toMatchObject({
      toolName: 'expense_summary',
      period: { preset: 'today' },
    });
    expect(matchIntent('Revenue this quarter')).toMatchObject({
      toolName: 'finance_overview',
      period: { preset: 'quarter' },
    });
    expect(extractPeriod('revenue 2026-01-01 to 2026-03-31')).toEqual({
      preset: 'custom',
      from: '2026-01-01',
      to: '2026-03-31',
    });
    expect(extractPeriod('no period mentioned')).toEqual({ preset: 'month' });
  });

  it('detects language and renders deterministic summaries', () => {
    expect(detectLanguage('Kitna revenue hai?')).toBe('hi-IN');
    expect(detectLanguage('Show revenue this month')).toBe('en-IN');
    const answer = buildDeterministicAnswer('outstanding_invoices', {
      total: '1500.00',
      invoiceCount: 3,
      overdue: '500.00',
    });
    expect(answer).toContain('1500.00');
    expect(answer).toContain('3 invoices');
    expect(buildDeterministicAnswer('unknown_tool', {})).toBe('I could not summarise this result.');
  });
});
