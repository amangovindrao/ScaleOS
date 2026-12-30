'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { dayKey } from '@/lib/format';
import { patch, post } from '@/lib/flow';
import type { Proposal } from '@/lib/flow-types';
import { amountInput, decimalInput, isPercent, percentOf } from '@/lib/money';
import { useClients, useAccess } from './access';
import {
  FormPage,
  Grid,
  Panel,
  SelectField,
  TextAreaField,
  TextField,
  useForm,
  type Errors,
} from './kit';
import {
  LineEditor,
  PreviewTotals,
  newLine,
  previewTotals,
  validateLines,
  type Line,
} from './lines';

export function ProposalEditor({
  proposal,
  clientId,
  leadId,
}: {
  proposal?: Proposal;
  clientId?: string;
  leadId?: string;
}) {
  const router = useRouter();
  const { currency } = useAccess();
  const clients = useClients();
  const form = useForm({
    title: proposal?.title ?? '',
    clientId: proposal?.clientId ?? clientId ?? '',
    expiryDate: dayKey(proposal?.expiryDate),
    depositPercent: proposal ? decimalInput(proposal.depositPercent, 2) : '',
    scope: proposal?.scope ?? '',
    deliverables: proposal?.deliverables ?? '',
    exclusions: proposal?.exclusions ?? '',
    timeline: proposal?.timeline ?? '',
    terms: proposal?.terms ?? '',
    contractBody: proposal?.contractBody ?? '',
  });
  const [lines, setLines] = useState<Line[]>(
    proposal?.items.map((item) =>
      newLine({
        serviceId: item.serviceId ?? '',
        name: item.name,
        description: item.description ?? '',
        quantity: decimalInput(item.quantity, 3),
        unitPrice: amountInput(item.unitPrice),
        discountPercent: decimalInput(item.discountPercent, 2),
        taxRate: decimalInput(item.taxRate, 2),
      }),
    ) ?? [newLine()],
  );
  const [lineErrors, setLineErrors] = useState<Errors>({});
  const money = proposal?.currency ?? currency;
  const totals = previewTotals(lines, { kind: 'rate' });
  const deposit = isPercent(form.values.depositPercent || '0')
    ? percentOf(totals.total, form.values.depositPercent || '0')
    : 0n;
  const needsClient = !proposal && !leadId;

  const onSubmit = form.submit(
    () => {
      const errors: Errors = {};
      if (!form.values.title.trim()) errors.title = 'Give the proposal a title.';
      if (needsClient && !form.values.clientId) errors.clientId = 'Choose a client.';
      if (form.values.depositPercent && !isPercent(form.values.depositPercent))
        errors.depositPercent = 'Use 0 to 100.';
      const items = validateLines(lines, { kind: 'rate' });
      setLineErrors(items);
      return { ...errors, ...items };
    },
    async () => {
      const v = form.values;
      const body = {
        title: v.title.trim(),
        expiryDate: v.expiryDate || null,
        depositPercent: v.depositPercent.trim() || '0',
        scope: v.scope.trim() || null,
        deliverables: v.deliverables.trim() || null,
        exclusions: v.exclusions.trim() || null,
        timeline: v.timeline.trim() || null,
        terms: v.terms.trim() || null,
        contractBody: v.contractBody.trim() || null,
        items: lines.map((line) => ({
          serviceId: line.serviceId || null,
          name: line.name.trim(),
          description: line.description.trim() || null,
          quantity: line.quantity.trim(),
          unitPrice: line.unitPrice.trim(),
          discountPercent: line.discountPercent.trim() || '0',
          taxRate: line.taxRate.trim() || '0',
        })),
      };
      const saved = proposal
        ? await patch<Proposal>(`/proposals/${proposal.id}`, body)
        : await post<Proposal>('/proposals', {
            ...body,
            ...(leadId ? { leadId } : { clientId: v.clientId }),
          });
      router.push(`/proposals/${saved.id}`);
    },
  );

  return (
    <FormPage
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel={proposal ? 'Save changes' : 'Create proposal'}
      cancelHref={proposal ? `/proposals/${proposal.id}` : '/proposals'}
    >
      <Panel title="Proposal">
        <TextField label="Title" required maxLength={200} {...form.bind('title')} />
        <Grid>
          {needsClient ? (
            <SelectField
              label="Client"
              required
              placeholder="Choose a client"
              options={clients.options}
              {...form.bind('clientId')}
            />
          ) : null}
          <TextField label="Valid until (optional)" type="date" {...form.bind('expiryDate')} />
          <TextField
            label="Deposit %"
            inputMode="decimal"
            hint="Asked for once the client signs. Leave blank for none."
            {...form.bind('depositPercent')}
          />
        </Grid>
        {leadId ? (
          <p className="text-sm text-text-muted">
            This proposal is for the lead. A client record is opened when you save.
          </p>
        ) : null}
      </Panel>
      <Panel title="Items">
        <LineEditor
          lines={lines}
          onChange={setLines}
          errors={lineErrors}
          currency={money}
          mode={{ kind: 'rate' }}
          withDescription
        />
        <PreviewTotals
          totals={totals}
          currency={money}
          extra={deposit > 0n ? [`Deposit (${form.values.depositPercent}%)`, deposit] : null}
        />
      </Panel>
      <Panel title="What the client sees">
        <TextAreaField label="Scope (optional)" maxLength={20000} {...form.bind('scope')} />
        <TextAreaField
          label="Deliverables (optional)"
          maxLength={20000}
          {...form.bind('deliverables')}
        />
        <TextAreaField
          label="Not included (optional)"
          maxLength={10000}
          {...form.bind('exclusions')}
        />
        <TextAreaField label="Timeline (optional)" maxLength={5000} {...form.bind('timeline')} />
        <TextAreaField label="Terms (optional)" maxLength={20000} {...form.bind('terms')} />
        <TextAreaField
          label="Agreement (optional)"
          maxLength={50000}
          rows={6}
          hint="If you add agreement text, signing the proposal also creates and signs a contract."
          {...form.bind('contractBody')}
        />
      </Panel>
    </FormPage>
  );
}
