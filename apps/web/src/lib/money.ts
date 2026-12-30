/**
 * Exact money maths for previews. Amounts are integer paise (minor units) held in bigint;
 * quantities and percentages are scaled by 10 000. The rounding matches the API, but the
 * total the API returns after saving is always the one that counts.
 */

const SCALE = 10_000n;
const DECIMAL = /^-?\d+(\.\d+)?$/;

/** A decimal string from the API ("10000", "250.5") or an amount already in paise. */
export type MoneyValue = string | bigint;

function scaled(value: string | null | undefined): bigint {
  const raw = (value ?? '').trim();
  if (!DECIMAL.test(raw)) return 0n;
  const negative = raw.startsWith('-');
  const [whole = '0', frac = ''] = (negative ? raw.slice(1) : raw).split('.');
  const units = BigInt(whole) * SCALE + BigInt(frac.slice(0, 4).padEnd(4, '0'));
  return negative ? -units : units;
}

/** Division rounded half away from zero. */
export function roundDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) return 0n;
  const negative = numerator < 0n;
  const abs = negative ? -numerator : numerator;
  const rounded = (abs * 2n + denominator) / (denominator * 2n);
  return negative ? -rounded : rounded;
}

/** "250.5" -> 25050n. Blank or malformed input counts as zero. */
export function toPaise(value: MoneyValue | null | undefined): bigint {
  if (typeof value === 'bigint') return value;
  return roundDiv(scaled(value), 100n);
}

/** 25050n -> "250.50". */
export function fromPaise(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  return `${negative ? '-' : ''}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, '0')}`;
}

export function sumPaise(values: Iterable<MoneyValue | null | undefined>): bigint {
  let total = 0n;
  for (const value of values) total += toPaise(value);
  return total;
}

export function percentOf(paise: bigint, percent: string | null | undefined): bigint {
  return roundDiv(paise * scaled(percent), SCALE * 100n);
}

/** Price of `minutes` at an hourly rate, from exact minutes like the API. */
export function priceOfMinutes(hourlyRate: string, minutes: number): bigint {
  return roundDiv(toPaise(hourlyRate) * BigInt(Math.max(0, Math.trunc(minutes))), 60n);
}

export function comparePaise(a: bigint, b: bigint): number {
  return a === b ? 0 : a < b ? -1 : 1;
}

export interface LineInput {
  quantity: string;
  unitPrice: string;
  discountPercent?: string;
  taxRate?: string;
}

export interface LineTotals {
  gross: bigint;
  discount: bigint;
  net: bigint;
  tax: bigint;
  total: bigint;
}

export function lineTotals(line: LineInput): LineTotals {
  const gross = roundDiv(scaled(line.quantity) * toPaise(line.unitPrice), SCALE);
  const discount = percentOf(gross, line.discountPercent);
  const net = gross - discount;
  const tax = percentOf(net, line.taxRate);
  return { gross, discount, net, tax, total: net + tax };
}

export function documentTotals(lines: readonly LineInput[]): LineTotals {
  const sum: LineTotals = { gross: 0n, discount: 0n, net: 0n, tax: 0n, total: 0n };
  for (const line of lines) {
    const t = lineTotals(line);
    sum.gross += t.gross;
    sum.discount += t.discount;
    sum.net += t.net;
    sum.tax += t.tax;
    sum.total += t.total;
  }
  return sum;
}

/* Input checks, matching the API's validation. */

export const isAmount = (value: string) => /^\d{1,10}(\.\d{1,2})?$/.test(value.trim());
export const isPositiveAmount = (value: string) => isAmount(value) && toPaise(value) > 0n;
export const isQuantity = (value: string) =>
  /^\d{1,6}(\.\d{1,3})?$/.test(value.trim()) && /[1-9]/.test(value);
export const isPercent = (value: string) =>
  /^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/.test(value.trim());

/** Normalises a stored decimal for an input that accepts at most two decimals. */
export function amountInput(value: string | null | undefined): string {
  return value === null || value === undefined || value === '' ? '' : fromPaise(toPaise(value));
}

/** Trims a stored quantity or percentage to what the API accepts back. */
export function decimalInput(value: string | null | undefined, places: number): string {
  const [whole = '0', frac = ''] = (value ?? '0').split('.');
  const kept = frac.slice(0, places).replace(/0+$/, '');
  return kept ? `${whole}.${kept}` : whole;
}
