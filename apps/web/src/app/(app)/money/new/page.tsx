'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useAccess, useClients } from '@/components/flow/access';
import {
  FormPage,
  Gate,
  Grid,
  Panel,
  SelectField,
  TextAreaField,
  TextField,
  useForm,
  type Errors,
} from '@/components/flow/kit';
import {
  LineEditor,
  PreviewTotals,
  newLine,
  previewTotals,
  validateLines,
  type Line,
  type TaxMode,
} from '@/components/flow/lines';
import { PageHeader } from '@/components/ui';
import { effectiveRules, optional, post } from '@/lib/flow';
import type { BillingSettings, Invoice, TaxRule } from '@/lib/flow-types';
import { localDayKey } from '@/lib/format';
import { api } from '@/lib/api';
import { useResource } from '@/lib/use-resource';

const BACK = { href: '/money', label: 'All invoices' };

function NewInvoice({ clientId }: { clientId?: string }) {
  const router = useRouter();
  const { currency, sees } = useAccess();
  const clients = useClients();
  const today = localDayKey(new Date());
  const settings = useResource('billing-settings', (signal) =>
    optional(true, () => api<BillingSettings>('/billing/settings', { signal })),
  );
  const rules = useResource(sees('tax') ? 'tax-rules' : null, (signal) =>
    optional(true, () => api<{ items: TaxRule[] }>('/billing/tax-rules', { signal })),
  );
  const gstOn = Boolean(settings.data?.gstEnabled && sees('tax'));
  const [regime, setRegime] = useState<'gst' | 'non_gst'>('non_gst');
  const gst = gstOn && regime === 'gst';
  const gstRules = effectiveRules(rules.data?.items ?? [], 'gst', today);
  const mode: TaxMode = gst
    ? {
        kind: 'rules',
        rules: gstRules,
        defaultKey: settings.data?.defaultGstRuleKey ?? null,
        zeroRated: false,
      }
    : { kind: 'rate' };
  const form = useForm({
    clientId: clientId ?? '',
    dueDate: '',
    notes: '',
    terms: '',
  });
  const [lines, setLines] = useState<Line[]>([newLine()]);
  const [lineErrors, setLineErrors] = useState<Errors>({});
  const onSubmit = form.submit(
    () => {
      const errors: Errors = {};
      if (!form.values.clientId) errors.clientId = 'Choose a client.';
      const nextLines = validateLines(lines, mode);
      setLineErrors(nextLines);
      return { ...errors, ...nextLines };
    },
    async () => {
      const invoice = await post<Invoice>('/finance/invoices', {
        clientId: form.values.clientId,
        currency,
        taxRegime: gst ? 'gst' : 'non_gst',
        dueDate: form.values.dueDate || undefined,
        notes: form.values.notes.trim() || null,
        terms: form.values.terms.trim() || null,
        lines: lines.map((line) => ({
          serviceId: line.serviceId || null,
          description: line.name.trim(),
          quantity: line.quantity.trim(),
          unitPrice: line.unitPrice.trim(),
          discountPercent: line.discountPercent.trim() || undefined,
          ...(gst
            ? { taxRuleKey: line.taxRuleKey || settings.data?.defaultGstRuleKey || undefined }
            : { taxRatePercent: line.taxRate.trim() || '0' }),
        })),
      });
      router.push(`/money/${invoice.id}`);
    },
  );
  return (
    <FormPage
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Create invoice"
      cancelHref="/money"
    >
      <Panel title="Invoice">
        <Grid>
          <SelectField
            label="Client"
            required
            placeholder="Choose a client"
            options={clients.options}
            {...form.bind('clientId')}
          />
          <TextField label="Due date (optional)" type="date" {...form.bind('dueDate')} />
          {gstOn ? (
            <SelectField
              label="Tax"
              options={[
                { value: 'non_gst', label: 'No GST' },
                { value: 'gst', label: 'GST' },
              ]}
              value={regime}
              onChange={(event) => setRegime(event.target.value as 'gst' | 'non_gst')}
            />
          ) : null}
        </Grid>
        <TextAreaField label="Notes (optional)" maxLength={5000} {...form.bind('notes')} />
        <TextAreaField label="Terms (optional)" maxLength={5000} {...form.bind('terms')} />
      </Panel>
      <Panel title="Items">
        <LineEditor
          lines={lines}
          onChange={setLines}
          errors={lineErrors}
          currency={currency}
          mode={mode}
        />
        <PreviewTotals totals={previewTotals(lines, mode)} currency={currency} />
      </Panel>
    </FormPage>
  );
}

export default function NewInvoicePage() {
  const params = useSearchParams();
  const { may } = useAccess();
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="New invoice" back={BACK} />
      {may('invoices', 'finance.invoices.create') ? (
        <NewInvoice clientId={params.get('clientId') ?? undefined} />
      ) : (
        <Gate
          area="invoices"
          permission="finance.invoices.create"
          what="creating invoices"
          title="New invoice"
          back={BACK}
        >
          {null}
        </Gate>
      )}
    </div>
  );
}
