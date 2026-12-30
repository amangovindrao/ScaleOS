'use client';

import { Button } from '@scaleos/ui';
import { fetchAll } from '@/lib/flow';
import type { Service, TaxRule } from '@/lib/flow-types';
import {
  amountInput,
  decimalInput,
  documentTotals,
  isAmount,
  isPercent,
  isQuantity,
  lineTotals,
  type LineTotals,
} from '@/lib/money';
import { useResource } from '@/lib/use-resource';
import { Icon } from '../icons';
import { useAccess } from './access';
import { Amount, DecimalField, SelectField, TextField, Totals, type Errors } from './kit';

export interface Line {
  key: number;
  serviceId: string;
  name: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRate: string;
  taxRuleKey: string;
}

let nextKey = 1;
export function newLine(values: Partial<Line> = {}): Line {
  nextKey += 1;
  return {
    key: nextKey,
    serviceId: '',
    name: '',
    description: '',
    quantity: '1',
    unitPrice: '',
    discountPercent: '',
    taxRate: '',
    taxRuleKey: '',
    ...values,
  };
}

/** How tax is chosen per line. */
export type TaxMode =
  | { kind: 'rate' }
  | { kind: 'none' }
  | { kind: 'rules'; rules: TaxRule[]; defaultKey: string | null; zeroRated: boolean };

function ruleFor(line: Line, mode: Extract<TaxMode, { kind: 'rules' }>) {
  const key = line.taxRuleKey || mode.defaultKey;
  return mode.rules.find((rule) => rule.ruleKey === key);
}

function priced(line: Line, mode: TaxMode) {
  const taxRate =
    mode.kind === 'rate'
      ? line.taxRate
      : mode.kind === 'rules' && !mode.zeroRated
        ? (ruleFor(line, mode)?.ratePercent ?? '0')
        : '0';
  return { ...line, taxRate };
}

export const previewTotals = (lines: Line[], mode: TaxMode) =>
  documentTotals(lines.map((line) => priced(line, mode)));

export function validateLines(lines: Line[], mode: TaxMode): Errors {
  const errors: Errors = {};
  for (const line of lines) {
    const fail = (field: string, message: string) => {
      errors[`${line.key}.${field}`] = message;
    };
    if (!line.name.trim()) fail('name', 'Describe this item.');
    if (!isQuantity(line.quantity)) fail('quantity', 'Enter a quantity above 0.');
    if (!isAmount(line.unitPrice)) fail('unitPrice', 'Enter a price like 1500.00.');
    if (line.discountPercent.trim() && !isPercent(line.discountPercent))
      fail('discountPercent', 'Use 0 to 100.');
    if (mode.kind === 'rate' && line.taxRate.trim() && !isPercent(line.taxRate))
      fail('taxRate', 'Use 0 to 100.');
    if (mode.kind === 'rules' && !ruleFor(line, mode)) fail('taxRuleKey', 'Choose a GST rate.');
  }
  return errors;
}

export function useServices() {
  const { sees } = useAccess();
  return (
    useResource(sees('services') ? 'services' : null, (signal) =>
      fetchAll<Service>('/services', {}, { signal }),
    ).data ?? []
  );
}

export function LineEditor({
  lines,
  onChange,
  errors,
  currency,
  mode,
  withDescription,
}: {
  lines: Line[];
  onChange: (lines: Line[]) => void;
  errors: Errors;
  currency: string;
  mode: TaxMode;
  withDescription?: boolean;
}) {
  const { money } = useAccess();
  const services = useServices().filter((service) => service.currency === currency);
  const update = (key: number, patch: Partial<Line>) =>
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  const pick = (id: string) => {
    const service = services.find((item) => item.id === id);
    if (!service) return;
    const line = newLine({
      serviceId: service.id,
      name: service.name,
      description: withDescription ? (service.description ?? '').slice(0, 2000) : '',
      unitPrice: amountInput(service.sellingPrice),
      taxRate: decimalInput(service.taxRate, 2),
    });
    const blank = lines.length === 1 && !lines[0]!.name && !lines[0]!.unitPrice;
    onChange(blank ? [line] : [...lines, line]);
  };

  return (
    <div className="space-y-4">
      {services.length > 0 ? (
        <SelectField
          label="Add from your services"
          placeholder="Choose a service"
          value=""
          onChange={(event) => pick(event.target.value)}
          options={services.map((service) => ({
            value: service.id,
            label: `${service.name} (${money(service.sellingPrice, service.currency)})`,
          }))}
        />
      ) : null}
      {lines.map((line, index) => {
        const bind = (field: Exclude<keyof Line, 'key'>) => ({
          value: line[field],
          error: errors[`${line.key}.${field}`],
          onChange: (event: { target: { value: string } }) =>
            update(line.key, { [field]: event.target.value }),
        });
        return (
          <fieldset
            key={line.key}
            className="min-w-0 space-y-3 rounded-lg border border-border p-3 sm:p-4"
          >
            <legend className="px-1 text-sm font-semibold text-text-muted">Item {index + 1}</legend>
            <TextField label="Item" required maxLength={240} {...bind('name')} />
            {withDescription ? (
              <TextField label="Details (optional)" maxLength={2000} {...bind('description')} />
            ) : null}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <DecimalField label="Quantity" required {...bind('quantity')} />
              <DecimalField label={`Price (${currency})`} required {...bind('unitPrice')} />
              <DecimalField label="Discount %" placeholder="0" {...bind('discountPercent')} />
              {mode.kind === 'rate' ? (
                <DecimalField label="Tax %" placeholder="0" {...bind('taxRate')} />
              ) : null}
              {mode.kind === 'rules' ? (
                <SelectField
                  label="GST rate"
                  placeholder={mode.defaultKey ? 'Default rate' : 'Choose a rate'}
                  options={mode.rules.map((rule) => ({
                    value: rule.ruleKey,
                    label: `${rule.label} (${decimalInput(rule.ratePercent, 2)}%)`,
                  }))}
                  {...bind('taxRuleKey')}
                />
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-text-muted">
                Line total{' '}
                <Amount
                  value={lineTotals(priced(line, mode)).total}
                  currency={currency}
                  className="font-semibold text-text"
                />
              </p>
              {lines.length > 1 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove item ${index + 1}`}
                  onClick={() => onChange(lines.filter((item) => item.key !== line.key))}
                >
                  <Icon name="trash" className="h-4 w-4" />
                  Remove
                </Button>
              ) : null}
            </div>
          </fieldset>
        );
      })}
      <Button
        variant="secondary"
        onClick={() => onChange([...lines, newLine()])}
        disabled={lines.length >= 100}
      >
        <Icon name="plus" className="h-4 w-4" />
        Add item
      </Button>
    </div>
  );
}

export function PreviewTotals({
  totals,
  currency,
  extra,
}: {
  totals: LineTotals;
  currency: string;
  extra?: [string, bigint] | null;
}) {
  const show = (value: bigint) => <Amount value={value} currency={currency} />;
  return (
    <div className="space-y-2 border-t border-border pt-4">
      <Totals
        rows={[
          ['Subtotal', show(totals.gross)],
          totals.discount > 0n && ['Discount', show(totals.discount)],
          totals.tax > 0n && ['Tax', show(totals.tax)],
          ['Estimated total', show(totals.total), true],
          extra ? [extra[0], show(extra[1])] : null,
        ]}
      />
      <p className="text-right text-xs text-text-muted">
        This is a preview. The final total is calculated when you save.
      </p>
    </div>
  );
}

/** Saved line items, as returned by the API. */
export function SavedLines({
  currency,
  lines,
}: {
  currency: string;
  lines: Array<{
    id: string;
    name: string;
    description?: string | null;
    quantity: string;
    unitPrice: string;
    discount: string;
    tax: string;
    total: string;
  }>;
}) {
  const { money } = useAccess();
  return (
    <ul aria-label="Line items" className="divide-y divide-border">
      {lines.map((line) => {
        const discount = decimalInput(line.discount, 2);
        const tax = decimalInput(line.tax, 2);
        return (
          <li
            key={line.id}
            className="flex flex-col gap-1 py-3 first:pt-0 sm:flex-row sm:justify-between sm:gap-4"
          >
            <div className="min-w-0">
              <p className="break-words text-sm font-semibold text-text">{line.name}</p>
              {line.description ? (
                <p className="break-words text-sm text-text-muted">{line.description}</p>
              ) : null}
              <p className="text-xs text-text-muted">
                {decimalInput(line.quantity, 3)} × {money(line.unitPrice, currency)}
                {discount !== '0' ? ` · ${discount}% off` : ''}
                {tax !== '0' ? ` · ${tax}% tax` : ''}
              </p>
            </div>
            <Amount
              value={line.total}
              currency={currency}
              className="text-sm font-semibold text-text"
            />
          </li>
        );
      })}
    </ul>
  );
}
