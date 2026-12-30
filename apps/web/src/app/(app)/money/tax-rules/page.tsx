'use client';

import { useState } from 'react';
import { useAccess } from '@/components/flow/access';
import {
  DialogForm,
  Gate,
  Grid,
  Loaded,
  Opener,
  Panel,
  Row,
  Rows,
  SectionNav,
  SelectField,
  TextField,
  joined,
  useForm,
  type Errors,
} from '@/components/flow/kit';
import { Button } from '@scaleos/ui';
import { EmptyState, PageHeader, StatusBadge } from '@/components/ui';
import { post } from '@/lib/flow';
import type { TaxRule } from '@/lib/flow-types';
import { decimalInput, isPercent } from '@/lib/money';
import { useApi } from '@/lib/use-resource';

function AddRule({ onSaved }: { onSaved: () => void }) {
  return (
    <Opener label="Add rule" icon="plus" variant="primary">
      {(close) => <RuleForm onSaved={onSaved} onClose={close} />}
    </Opener>
  );
}

function RuleForm({ onSaved, onClose }: { onSaved: () => void; onClose: () => void }) {
  const form = useForm({
    kind: 'gst',
    ruleKey: '',
    label: '',
    sectionCode: '',
    sacCode: '',
    ratePercent: '',
    effectiveFrom: '',
    effectiveTo: '',
  });
  const onSubmit = form.submit(
    () => {
      const errors: Record<string, string> = {};
      if (!form.values.ruleKey.trim()) errors.ruleKey = 'Give the rule a short key.';
      if (!form.values.label.trim()) errors.label = 'Give the rule a name.';
      if (!isPercent(form.values.ratePercent)) errors.ratePercent = 'Enter a rate from 0 to 100.';
      if (!form.values.effectiveFrom) errors.effectiveFrom = 'Choose the date this rate starts.';
      if (form.values.kind === 'tds' && !form.values.sectionCode.trim())
        errors.sectionCode = 'Enter the TDS section.';
      return errors;
    },
    async () => {
      await post('/billing/tax-rules', {
        kind: form.values.kind,
        ruleKey: form.values.ruleKey.trim().toLowerCase(),
        label: form.values.label.trim(),
        sectionCode: form.values.sectionCode.trim() || null,
        sacCode: form.values.sacCode.trim() || null,
        ratePercent: form.values.ratePercent.trim(),
        effectiveFrom: form.values.effectiveFrom,
        effectiveTo: form.values.effectiveTo || null,
      });
      onSaved();
      onClose();
    },
  );
  return (
    <DialogForm
      title="Add a tax rule"
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Add rule"
    >
      <SelectField
        label="Kind"
        options={[
          { value: 'gst', label: 'GST' },
          { value: 'tds', label: 'TDS' },
        ]}
        {...form.bind('kind')}
      />
      <Grid>
        <TextField
          label="Key"
          required
          maxLength={40}
          hint="Letters, digits, dots or dashes."
          {...form.bind('ruleKey')}
        />
        <TextField label="Name" required maxLength={120} {...form.bind('label')} />
        <TextField label="Rate %" required inputMode="decimal" {...form.bind('ratePercent')} />
        <TextField label="Starts" type="date" required {...form.bind('effectiveFrom')} />
        <TextField label="Ends (optional)" type="date" {...form.bind('effectiveTo')} />
        {form.values.kind === 'tds' ? (
          <TextField label="Section" required maxLength={40} {...form.bind('sectionCode')} />
        ) : (
          <TextField label="SAC (optional)" maxLength={8} {...form.bind('sacCode')} />
        )}
      </Grid>
    </DialogForm>
  );
}

function CloseRule({ rule, onSaved }: { rule: TaxRule; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const form = useForm({ effectiveTo: '' });
  const onSubmit = form.submit(
    (): Errors =>
      form.values.effectiveTo ? {} : { effectiveTo: 'Choose the last day this rate applies.' },
    async () => {
      await post(`/billing/tax-rules/${rule.id}/close`, { effectiveTo: form.values.effectiveTo });
      onSaved();
      setOpen(false);
    },
  );
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Close
      </Button>
      {open ? (
        <DialogForm
          title={`Close ${rule.label}`}
          onClose={() => setOpen(false)}
          onSubmit={onSubmit}
          error={form.formError}
          busy={form.busy}
          submitLabel="Close rule"
        >
          <TextField label="Last day" type="date" required {...form.bind('effectiveTo')} />
        </DialogForm>
      ) : null}
    </>
  );
}

export default function TaxRulesPage() {
  const { may, day } = useAccess();
  const resource = useApi<{ items: TaxRule[] }>('/billing/tax-rules');
  return (
    <div className="space-y-6">
      <PageHeader
        title="Tax rules"
        description="GST and TDS rates, each with the dates they apply."
        actions={
          may('tax', 'finance.settings.manage') ? (
            <AddRule onSaved={() => resource.reload()} />
          ) : null
        }
      />
      <SectionNav section="money" />
      <Gate area="tax" title="Tax rules">
        <Loaded resource={resource} title="We couldn’t load tax rules">
          {(data) =>
            data.items.length === 0 ? (
              <EmptyState
                icon="money"
                title="No tax rules yet"
                description="Add a GST rate before you issue GST invoices."
              />
            ) : (
              <Panel title="Rules" flush>
                <Rows label="Tax rules">
                  {data.items.map((rule) => (
                    <Row
                      key={rule.id}
                      title={rule.label}
                      meta={joined(
                        rule.kind.toUpperCase(),
                        rule.ruleKey,
                        `${decimalInput(rule.ratePercent, 2)}%`,
                        `From ${day(rule.effectiveFrom)}`,
                        rule.effectiveTo ? `to ${day(rule.effectiveTo)}` : 'open',
                      )}
                      aside={<StatusBadge status={rule.kind} />}
                    >
                      {!rule.effectiveTo && may('tax', 'finance.settings.manage') ? (
                        <CloseRule rule={rule} onSaved={() => resource.reload()} />
                      ) : null}
                    </Row>
                  ))}
                </Rows>
              </Panel>
            )
          }
        </Loaded>
      </Gate>
    </div>
  );
}
