'use client';

import { useRouter } from 'next/navigation';
import { dayKey } from '@/lib/format';
import { patch, post } from '@/lib/flow';
import type { Contract } from '@/lib/flow-types';
import { amountInput, isAmount } from '@/lib/money';
import { isEmail } from '@/lib/onboarding';
import { useClients } from './access';
import {
  DecimalField,
  FormPage,
  Grid,
  Panel,
  SelectField,
  TextAreaField,
  TextField,
  useForm,
  type Errors,
} from './kit';

export function ContractEditor({
  contract,
  clientId,
  proposalId,
}: {
  contract?: Contract;
  clientId?: string;
  proposalId?: string;
}) {
  const router = useRouter();
  const clients = useClients();
  const form = useForm({
    clientId: contract?.clientId ?? clientId ?? '',
    title: contract?.title ?? '',
    body: contract?.body ?? '',
    value: amountInput(contract?.value),
    startDate: dayKey(contract?.startDate),
    endDate: dayKey(contract?.endDate),
    signatoryName: contract?.signatoryName ?? '',
    signatoryEmail: contract?.signatoryEmail ?? '',
  });
  const onSubmit = form.submit(
    () => {
      const errors: Errors = {};
      if (!contract && !form.values.clientId) errors.clientId = 'Choose a client.';
      if (!form.values.title.trim()) errors.title = 'Give the contract a title.';
      if (!form.values.body.trim()) errors.body = 'Write the agreement.';
      if (form.values.value && !isAmount(form.values.value))
        errors.value = 'Enter an amount like 1500.00.';
      if (form.values.signatoryEmail && !isEmail(form.values.signatoryEmail))
        errors.signatoryEmail = 'Enter a full email address.';
      if (
        form.values.startDate &&
        form.values.endDate &&
        form.values.endDate < form.values.startDate
      )
        errors.endDate = 'The end date must be after the start date.';
      return errors;
    },
    async () => {
      const v = form.values;
      const body = {
        title: v.title.trim(),
        body: v.body.trim(),
        value: v.value.trim() || '0',
        startDate: v.startDate || null,
        endDate: v.endDate || null,
        signatoryName: v.signatoryName.trim() || null,
        signatoryEmail: v.signatoryEmail.trim() || null,
      };
      const saved = contract
        ? await patch<Contract>(`/contracts/${contract.id}`, body)
        : await post<Contract>('/contracts', {
            ...body,
            clientId: v.clientId,
            proposalId: proposalId ?? null,
          });
      router.push(`/contracts/${saved.id}`);
    },
  );
  return (
    <FormPage
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel={contract ? 'Save changes' : 'Create contract'}
      cancelHref={contract ? `/contracts/${contract.id}` : '/contracts'}
    >
      <Panel title="Contract">
        {!contract ? (
          <SelectField
            label="Client"
            required
            placeholder="Choose a client"
            options={clients.options}
            {...form.bind('clientId')}
          />
        ) : null}
        <TextField label="Title" required maxLength={240} {...form.bind('title')} />
        <TextAreaField
          label="Agreement"
          required
          rows={10}
          maxLength={50000}
          {...form.bind('body')}
        />
        <Grid>
          <DecimalField label="Value (optional)" {...form.bind('value')} />
          <TextField label="Starts (optional)" type="date" {...form.bind('startDate')} />
          <TextField label="Ends (optional)" type="date" {...form.bind('endDate')} />
          <TextField
            label="Signatory name (optional)"
            maxLength={160}
            {...form.bind('signatoryName')}
          />
          <TextField
            label="Signatory email (optional)"
            type="email"
            maxLength={320}
            hint="Used when you send the contract."
            {...form.bind('signatoryEmail')}
          />
        </Grid>
      </Panel>
    </FormPage>
  );
}
