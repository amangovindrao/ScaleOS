// GST and TDS calculations. Integer paise only. Assumptions: docs/TAX_ASSUMPTIONS.md.
import { formatCents, toCents } from './finance-logic';

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_PATTERN = /^\d{2}[A-Z0-9]{10}[A-Z0-9]Z[A-Z0-9]$/;

export const EXPORT_STATE_CODE = '96';

/** Format and check-digit test. It does not confirm that the registration is active. */
export function isValidGstin(value: string): boolean {
  if (!GSTIN_PATTERN.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const product = GSTIN_CHARS.indexOf(value[i] ?? '') * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === value[14];
}

export function roundDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

/** Percent with up to 4 decimals as an integer (18% -> 180000). */
export function pctUnits(value: { toString(): string }): bigint {
  const [whole = '0', frac = ''] = value.toString().split('.');
  return BigInt(whole) * 10_000n + BigInt(frac.slice(0, 4).padEnd(4, '0'));
}

export function percentOf(cents: bigint, percent: { toString(): string }): bigint {
  return roundDiv(cents * pctUnits(percent), 1_000_000n);
}

export type SupplyType = 'intra_state' | 'inter_state' | 'export_lut' | 'export_igst' | 'none';

export function supplyTypeFor(input: {
  gst: boolean;
  supplierState: string | null;
  placeOfSupply: string | null;
  isExport: boolean;
  lutValid: boolean;
}): SupplyType {
  if (!input.gst) return 'none';
  if (input.isExport) return input.lutValid ? 'export_lut' : 'export_igst';
  return input.supplierState === input.placeOfSupply ? 'intra_state' : 'inter_state';
}

export interface GstSplit {
  cgst: bigint;
  sgst: bigint;
  igst: bigint;
}

/** Splits a line's tax. An odd paisa goes to CGST so the parts always add up to the tax. */
export function splitGst(tax: bigint, supply: SupplyType): GstSplit {
  if (supply === 'intra_state') {
    const sgst = tax / 2n;
    return { cgst: tax - sgst, sgst, igst: 0n };
  }
  if (supply === 'inter_state' || supply === 'export_igst')
    return { cgst: 0n, sgst: 0n, igst: tax };
  return { cgst: 0n, sgst: 0n, igst: 0n };
}

export function splitToStrings(split: GstSplit) {
  return {
    cgst: formatCents(split.cgst),
    sgst: formatCents(split.sgst),
    igst: formatCents(split.igst),
  };
}

/** An advance is treated as tax-inclusive. */
export function splitInclusive(gross: bigint, percent: { toString(): string }) {
  const rate = pctUnits(percent);
  const tax = roundDiv(gross * rate, 1_000_000n + rate);
  return { taxable: gross - tax, tax };
}

export function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Today's calendar date in a time zone, as UTC midnight. */
export function todayIn(timeZone: string, now = new Date()): Date {
  let key: string;
  try {
    key = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    key = dateKey(now);
  }
  return new Date(`${key}T00:00:00.000Z`);
}

export function fiscalYear(date: Date, startMonth = 4): { label: string; short: string } {
  const year =
    date.getUTCMonth() + 1 >= startMonth ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  const next = String((year + 1) % 100).padStart(2, '0');
  return { label: `${year}-${next}`, short: `${String(year % 100).padStart(2, '0')}${next}` };
}

/** GST documents: at most 16 characters, letters, digits, "-" and "/" only. */
export function gstNumber(prefix: string, shortYear: string, sequence: number): string {
  const clean =
    prefix
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 4)
      .toUpperCase() || 'INV';
  const value = `${clean}/${shortYear}/${String(sequence).padStart(4, '0')}`;
  if (value.length > 16) throw new Error('Document series is exhausted for this financial year');
  return value;
}

export function isEffective(
  rule: { effectiveFrom: Date; effectiveTo: Date | null },
  on: Date,
): boolean {
  const day = dateKey(on);
  return (
    dateKey(rule.effectiveFrom) <= day && (!rule.effectiveTo || day <= dateKey(rule.effectiveTo))
  );
}

export function rangesOverlap(
  a: { effectiveFrom: Date; effectiveTo: Date | null },
  b: { effectiveFrom: Date; effectiveTo: Date | null },
): boolean {
  const end = (d: Date | null) => (d ? dateKey(d) : '9999-12-31');
  return (
    dateKey(a.effectiveFrom) <= end(b.effectiveTo) && dateKey(b.effectiveFrom) <= end(a.effectiveTo)
  );
}

export const money = (value: { toString(): string }): string => formatCents(toCents(value));
