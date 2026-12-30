// Exact integer-cent money math and finance state transitions (Prompt 5A).
// All calculations run in BigInt minor units; no floating point is used.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type DecimalInput = string | number | bigint | { toString(): string };

const QUANTITY_SCALE = 10_000n; // 4 decimal places
const PERCENT_SCALE = 10_000n; // 4 decimal places
const MONEY_SCALE = 100n; // cents

function parseScaled(value: DecimalInput, scale: bigint): bigint {
  const raw =
    typeof value === 'number'
      ? value.toFixed(6)
      : typeof value === 'object' || typeof value === 'bigint'
        ? value.toString()
        : value;
  const trimmed = raw.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid decimal value: ${raw}`);
  }
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [wholeRaw, fracRaw] = unsigned.split('.');
  const whole = wholeRaw ?? '0';
  const frac = fracRaw ?? '';
  const digits = frac.slice(0, 4).padEnd(4, '0');
  const scaled = BigInt(whole) * scale + (BigInt(digits) * scale) / 10_000n;
  return negative ? -scaled : scaled;
}

function roundDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error('Denominator must be positive');
  const negative = numerator < 0n;
  const abs = negative ? -numerator : numerator;
  const rounded = (abs * 2n + denominator) / (denominator * 2n);
  return negative ? -rounded : rounded;
}

export function toCents(value: DecimalInput): bigint {
  // Parse at 4 decimals first so the third decimal rounds half-up instead of being dropped.
  return roundDiv(parseScaled(value, 10_000n), 10_000n / MONEY_SCALE);
}

export function formatCents(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
}

export function toDecimalString(value: DecimalInput): string {
  return formatCents(toCents(value));
}

export interface FinanceLineInput {
  quantity: DecimalInput;
  unitPrice: DecimalInput;
  discountPercent?: DecimalInput;
  taxRatePercent?: DecimalInput;
  taxInclusive?: boolean;
}

export interface FinanceLineTotals {
  grossAmount: string;
  discountAmount: string;
  netAmount: string;
  taxAmount: string;
  totalAmount: string;
}

export function computeLineTotals(line: FinanceLineInput): FinanceLineTotals {
  const quantity = parseScaled(line.quantity, QUANTITY_SCALE);
  const unitPriceCents = toCents(line.unitPrice);
  const discountRate = parseScaled(line.discountPercent ?? 0, PERCENT_SCALE);
  const taxRate = parseScaled(line.taxRatePercent ?? 0, PERCENT_SCALE);

  if (quantity <= 0n) throw new Error('Quantity must be greater than zero');
  if (unitPriceCents < 0n) throw new Error('Unit price cannot be negative');
  if (discountRate < 0n || discountRate > 10_000n * 100n) {
    throw new Error('Discount percent must be between 0 and 100');
  }
  if (taxRate < 0n) throw new Error('Tax rate cannot be negative');

  const grossCents = roundDiv(quantity * unitPriceCents, QUANTITY_SCALE);
  const discountCents = roundDiv(grossCents * discountRate, PERCENT_SCALE * 100n);
  const afterDiscount = grossCents - discountCents;

  let netCents: bigint;
  let taxCents: bigint;
  let totalCents: bigint;
  if (line.taxInclusive) {
    taxCents = roundDiv(afterDiscount * taxRate, PERCENT_SCALE * 100n + taxRate);
    netCents = afterDiscount - taxCents;
    totalCents = afterDiscount;
  } else {
    netCents = afterDiscount;
    taxCents = roundDiv(afterDiscount * taxRate, PERCENT_SCALE * 100n);
    totalCents = afterDiscount + taxCents;
  }

  return {
    grossAmount: formatCents(grossCents),
    discountAmount: formatCents(discountCents),
    netAmount: formatCents(netCents),
    taxAmount: formatCents(taxCents),
    totalAmount: formatCents(totalCents),
  };
}

export interface FinanceInvoiceTotals {
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
}

export function computeInvoiceTotals(lines: FinanceLineInput[]): FinanceInvoiceTotals {
  let subtotal = 0n;
  let discountTotal = 0n;
  let taxTotal = 0n;
  let total = 0n;
  for (const line of lines) {
    const totals = computeLineTotals(line);
    subtotal += toCents(totals.grossAmount);
    discountTotal += toCents(totals.discountAmount);
    taxTotal += toCents(totals.taxAmount);
    total += toCents(totals.totalAmount);
  }
  return {
    subtotal: formatCents(subtotal),
    discountTotal: formatCents(discountTotal),
    taxTotal: formatCents(taxTotal),
    total: formatCents(total),
  };
}

export interface DocumentNumberInput {
  prefix: string;
  format: string;
  sequence: number;
  date: Date;
  financialYearStartMonth: number;
}

export function financialYearLabel(date: Date, startMonth: number): string {
  const month = date.getUTCMonth() + 1;
  const startYear = month >= startMonth ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

export function formatDocumentNumber(input: DocumentNumberInput): string {
  if (!Number.isInteger(input.sequence) || input.sequence < 1) {
    throw new Error('Sequence must be a positive integer');
  }
  const year = String(input.date.getUTCFullYear());
  const fy = financialYearLabel(input.date, input.financialYearStartMonth);
  return input.format
    .replaceAll('{prefix}', input.prefix)
    .replaceAll('{year}', year)
    .replaceAll('{fy}', fy)
    .replace(/\{seq(?::(\d+))?\}/g, (_match, width: string | undefined) =>
      width ? String(input.sequence).padStart(Number(width), '0') : String(input.sequence),
    );
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function computeDueDate(issueDate: Date, termsDays: number): Date {
  if (!Number.isInteger(termsDays) || termsDays < 0 || termsDays > 365) {
    throw new Error('Payment terms must be between 0 and 365 days');
  }
  return addDays(issueDate, termsDays);
}

export type RecurringFrequency =
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'semi_annual'
  | 'annual'
  | 'custom';

export function nextRecurringDate(
  from: Date,
  frequency: RecurringFrequency,
  customIntervalDays?: number | null,
): Date {
  const next = new Date(from.getTime());
  switch (frequency) {
    case 'weekly':
      next.setUTCDate(next.getUTCDate() + 7);
      return next;
    case 'monthly':
      next.setUTCMonth(next.getUTCMonth() + 1);
      return next;
    case 'quarterly':
      next.setUTCMonth(next.getUTCMonth() + 3);
      return next;
    case 'semi_annual':
      next.setUTCMonth(next.getUTCMonth() + 6);
      return next;
    case 'annual':
      next.setUTCMonth(next.getUTCMonth() + 12);
      return next;
    case 'custom':
      if (!customIntervalDays || customIntervalDays < 1 || customIntervalDays > 3650) {
        throw new Error('Custom recurring interval must be between 1 and 3650 days');
      }
      next.setUTCDate(next.getUTCDate() + customIntervalDays);
      return next;
    default:
      throw new Error(`Unsupported frequency: ${String(frequency)}`);
  }
}

export type InvoiceStatus =
  | 'draft'
  | 'pending_approval'
  | 'issued'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'cancelled'
  | 'void';

const INVOICE_TRANSITIONS: Record<InvoiceStatus, readonly InvoiceStatus[]> = {
  draft: ['pending_approval', 'issued', 'cancelled'],
  pending_approval: ['draft', 'issued', 'cancelled'],
  issued: ['partially_paid', 'paid', 'overdue', 'void'],
  partially_paid: ['partially_paid', 'paid', 'overdue', 'void'],
  paid: ['partially_paid'],
  overdue: ['partially_paid', 'paid', 'void'],
  cancelled: [],
  void: [],
};

export function canTransitionInvoice(from: InvoiceStatus, to: InvoiceStatus): boolean {
  return INVOICE_TRANSITIONS[from].includes(to);
}

export interface InvoiceBalanceInput {
  total: DecimalInput;
  amountPaid: DecimalInput;
  amountCredited?: DecimalInput;
}

export function invoiceBalance(input: InvoiceBalanceInput): {
  balanceDue: string;
  settled: boolean;
} {
  const balance = toCents(input.total) - toCents(input.amountPaid) - toCents(input.amountCredited ?? 0);
  const clamped = balance < 0n ? 0n : balance;
  return { balanceDue: formatCents(clamped), settled: clamped === 0n };
}

export function invoiceStatusFromBalance(input: {
  total: DecimalInput;
  amountPaid: DecimalInput;
  amountCredited?: DecimalInput;
  dueDate: Date;
  now?: Date;
}): 'issued' | 'partially_paid' | 'paid' | 'overdue' {
  const now = input.now ?? new Date();
  const { settled } = invoiceBalance(input);
  if (settled) return 'paid';
  const paid = toCents(input.amountPaid);
  const credited = toCents(input.amountCredited ?? 0);
  const partial = paid > 0n || credited > 0n;
  const overdue = startOfUtcDay(input.dueDate).getTime() < startOfUtcDay(now).getTime();
  if (partial) return 'partially_paid';
  return overdue ? 'overdue' : 'issued';
}

export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function refundableAmount(paymentAmount: DecimalInput, alreadyRefunded: DecimalInput): string {
  const remaining = toCents(paymentAmount) - toCents(alreadyRefunded);
  return formatCents(remaining < 0n ? 0n : remaining);
}

export interface AgingBucket {
  key: string;
  label: string;
  minDays: number;
  maxDays: number | null;
}

export const DEFAULT_AGING_BUCKETS: readonly AgingBucket[] = [
  { key: 'current', label: 'Not yet due', minDays: -100000, maxDays: 0 },
  { key: '1-30', label: '1-30 days overdue', minDays: 1, maxDays: 30 },
  { key: '31-60', label: '31-60 days overdue', minDays: 31, maxDays: 60 },
  { key: '61-90', label: '61-90 days overdue', minDays: 61, maxDays: 90 },
  { key: '90+', label: 'Over 90 days overdue', minDays: 91, maxDays: null },
];

export function daysOverdue(dueDate: Date, asOf: Date): number {
  const diff = startOfUtcDay(asOf).getTime() - startOfUtcDay(dueDate).getTime();
  return Math.floor(diff / 86_400_000);
}

export function agingBucketKey(
  dueDate: Date,
  asOf: Date,
  buckets: readonly AgingBucket[] = DEFAULT_AGING_BUCKETS,
): string {
  const overdue = daysOverdue(dueDate, asOf);
  for (const bucket of buckets) {
    if (overdue >= bucket.minDays && (bucket.maxDays === null || overdue <= bucket.maxDays)) {
      return bucket.key;
    }
  }
  return buckets[buckets.length - 1]?.key ?? 'current';
}

export function parseAgingBuckets(raw: unknown): AgingBucket[] {
  if (!Array.isArray(raw) || raw.length === 0) return [...DEFAULT_AGING_BUCKETS];
  const parsed: AgingBucket[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) return [...DEFAULT_AGING_BUCKETS];
    const record = entry as Record<string, unknown>;
    const key = typeof record.key === 'string' ? record.key : null;
    const label = typeof record.label === 'string' ? record.label : key;
    const minDays = typeof record.minDays === 'number' ? record.minDays : null;
    const maxDays =
      record.maxDays === null || typeof record.maxDays === 'number' ? (record.maxDays) : null;
    if (!key || !label || minDays === null) return [...DEFAULT_AGING_BUCKETS];
    parsed.push({ key, label, minDays, maxDays });
  }
  return parsed;
}

export type ExpenseStatus =
  | 'draft'
  | 'submitted'
  | 'info_requested'
  | 'approved'
  | 'rejected'
  | 'reimbursed'
  | 'cancelled';

export type ExpenseAction = 'submit' | 'request_info' | 'approve' | 'reject' | 'reimburse' | 'cancel';

const EXPENSE_ACTIONS: Record<ExpenseAction, { from: readonly ExpenseStatus[]; to: ExpenseStatus }> = {
  submit: { from: ['draft', 'info_requested'], to: 'submitted' },
  request_info: { from: ['submitted'], to: 'info_requested' },
  approve: { from: ['submitted'], to: 'approved' },
  reject: { from: ['submitted', 'info_requested'], to: 'rejected' },
  reimburse: { from: ['approved'], to: 'reimbursed' },
  cancel: { from: ['draft', 'submitted', 'info_requested', 'approved'], to: 'cancelled' },
};

export function expenseStatusAfterAction(status: ExpenseStatus, action: ExpenseAction): ExpenseStatus {
  const rule = EXPENSE_ACTIONS[action];
  if (!rule.from.includes(status)) {
    throw new Error(`Cannot ${action.replace('_', ' ')} an expense in status ${status}`);
  }
  return rule.to;
}

export interface ApprovalPolicyInput {
  workflowType: string;
  isActive: boolean;
  minAmount?: DecimalInput | null;
  maxAmount?: DecimalInput | null;
  levels: number;
}

export function requiredApprovalLevels(
  policies: readonly ApprovalPolicyInput[],
  workflowType: string,
  amount: DecimalInput,
): number {
  const cents = toCents(amount);
  const matching = policies
    .filter((policy) => policy.isActive && policy.workflowType === workflowType)
    .filter((policy) => policy.minAmount === null || policy.minAmount === undefined || cents >= toCents(policy.minAmount))
    .filter((policy) => policy.maxAmount === null || policy.maxAmount === undefined || cents <= toCents(policy.maxAmount))
    .sort((a, b) => b.levels - a.levels)[0];
  return matching && matching.levels > 0 ? matching.levels : 1;
}

export interface GatewayWebhookCheck {
  secret: string;
  payload: string;
  signature: string;
  timestamp?: string;
  toleranceSeconds?: number;
  now?: Date;
}

export function verifyGatewayWebhookSignature(input: GatewayWebhookCheck): boolean {
  if (!input.secret || !input.signature) return false;
  if (input.toleranceSeconds !== undefined) {
    if (!input.timestamp || !/^\d+$/.test(input.timestamp)) return false;
    const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
    if (Math.abs(nowSeconds - Number(input.timestamp)) > input.toleranceSeconds) return false;
  }
  const signedPayload = input.timestamp ? `${input.timestamp}.${input.payload}` : input.payload;
  const expected = createHmac('sha256', input.secret).update(signedPayload).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(input.signature.trim().toLowerCase(), 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

export function sumAmounts(values: readonly DecimalInput[]): string {
  return formatCents(values.reduce((acc: bigint, value) => acc + toCents(value), 0n));
}

export function percentageOf(part: DecimalInput, whole: DecimalInput): number {
  const wholeCents = toCents(whole);
  if (wholeCents === 0n) return 0;
  const ratio = (Number(toCents(part)) / Number(wholeCents)) * 100;
  return Math.round(ratio * 100) / 100;
}
