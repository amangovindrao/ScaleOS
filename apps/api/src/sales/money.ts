// Exact integer-cent money math for proposals and quotations.
// Quantities are held in micro units (1e-6), money in cents, percentages in basis points.

export interface MoneyLineInput {
  quantity: number;
  unitPrice: number;
  discountPercent?: number;
  taxRate?: number;
}

export interface MoneyLineResult {
  grossAmount: string;
  discountAmount: string;
  netAmount: string;
  taxAmount: string;
  totalAmount: string;
}

export interface MoneyTotals {
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
}

function toMicro(value: number): bigint {
  return BigInt(Math.round(value * 1_000_000));
}

function toCents(value: number): bigint {
  return BigInt(Math.round(value * 100));
}

function toBasisPoints(value: number): bigint {
  return BigInt(Math.round(value * 100));
}

function roundMicroToCents(micro: bigint): bigint {
  return (micro + 500_000n) / 1_000_000n;
}

function roundPercentOf(amountCents: bigint, basisPoints: bigint): bigint {
  return (amountCents * basisPoints + 5_000n) / 10_000n;
}

function centsToString(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${fraction}`;
}

export function centsToNumber(cents: bigint): number {
  return Number(centsToString(cents));
}

export function calculateLineCents(input: MoneyLineInput): {
  grossCents: bigint;
  discountCents: bigint;
  netCents: bigint;
  taxCents: bigint;
  totalCents: bigint;
} {
  const quantityMicro = toMicro(input.quantity);
  const unitCents = toCents(input.unitPrice);
  const grossCents = roundMicroToCents(quantityMicro * unitCents);
  const discountCents = roundPercentOf(grossCents, toBasisPoints(input.discountPercent ?? 0));
  const netCents = grossCents - discountCents;
  const taxCents = roundPercentOf(netCents, toBasisPoints(input.taxRate ?? 0));
  return { grossCents, discountCents, netCents, taxCents, totalCents: netCents + taxCents };
}

export function calculateLine(input: MoneyLineInput): MoneyLineResult {
  const line = calculateLineCents(input);
  return {
    grossAmount: centsToString(line.grossCents),
    discountAmount: centsToString(line.discountCents),
    netAmount: centsToString(line.netCents),
    taxAmount: centsToString(line.taxCents),
    totalAmount: centsToString(line.totalCents),
  };
}

export function calculateTotals(lines: readonly MoneyLineInput[]): MoneyTotals {
  let gross = 0n;
  let discount = 0n;
  let tax = 0n;
  let total = 0n;
  for (const line of lines) {
    const result = calculateLineCents(line);
    gross += result.grossCents;
    discount += result.discountCents;
    tax += result.taxCents;
    total += result.totalCents;
  }
  return {
    subtotal: centsToString(gross),
    discountTotal: centsToString(discount),
    taxTotal: centsToString(tax),
    total: centsToString(total),
  };
}

export function sumCalculatedLines(
  lines: ReadonlyArray<{ netAmount: string; taxAmount: string; totalAmount: string; discountAmount: string }>,
): MoneyTotals {
  const sum = (values: string[]) => values.reduce((acc, value) => acc + toCents(Number(value)), 0n);
  const subtotal = sum(lines.map((line) => line.netAmount)) + sum(lines.map((line) => line.discountAmount));
  return {
    subtotal: centsToString(subtotal),
    discountTotal: centsToString(sum(lines.map((line) => line.discountAmount))),
    taxTotal: centsToString(sum(lines.map((line) => line.taxAmount))),
    total: centsToString(sum(lines.map((line) => line.totalAmount))),
  };
}

export function roundMoney(value: number): string {
  return centsToString(toCents(value));
}

export function normalizeCurrency(value: string | null | undefined): string {
  const code = (value ?? '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : 'INR';
}
