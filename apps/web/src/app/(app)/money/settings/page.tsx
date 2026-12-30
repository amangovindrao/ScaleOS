'use client';

import { useState } from 'react';
import { Button } from '@scaleos/ui';
import { useAccess } from '@/components/flow/access';
import {
  CheckField,
  ConfirmAction,
  DialogForm,
  Gate,
  Grid,
  Loaded,
  Panel,
  Row,
  Rows,
  SectionNav,
  SelectField,
  TextAreaField,
  TextField,
  useForm,
  type Errors,
} from '@/components/flow/kit';
import { ErrorBanner, PageHeader, StatusBadge } from '@/components/ui';
import { parseOffsets, patch, post, remove } from '@/lib/flow';
import type { BillingSettings, Gateway } from '@/lib/flow-types';
import { useAction, useApi } from '@/lib/use-resource';

function TaxSettings({
  settings,
  onSaved,
}: {
  settings: BillingSettings;
  onSaved: (next: BillingSettings) => void;
}) {
  const { may, sees } = useAccess();
  const [gstEnabled, setGstEnabled] = useState(settings.gstEnabled);
  const form = useForm({
    gstin: settings.gstin ?? '',
    legalName: settings.legalName ?? '',
    invoicePrefix: settings.invoicePrefix,
    supplierAddress: settings.supplierAddress ?? '',
    lutNumber: settings.lutNumber ?? '',
    lutValidFrom: settings.lutValidFrom ?? '',
    lutValidUntil: settings.lutValidUntil ?? '',
    defaultGstRuleKey: settings.defaultGstRuleKey ?? '',
  });
  if (!sees('tax') || !may('invoices', 'finance.settings.manage')) return null;
  const onSubmit = form.submit(
    () => ({}),
    async () => {
      onSaved(
        await patch<BillingSettings>('/billing/settings/tax', {
          gstEnabled,
          gstin: form.values.gstin.trim() || null,
          legalName: form.values.legalName.trim() || null,
          invoicePrefix: form.values.invoicePrefix.trim() || undefined,
          supplierAddress: form.values.supplierAddress.trim() || null,
          lutNumber: form.values.lutNumber.trim() || null,
          lutValidFrom: form.values.lutValidFrom || null,
          lutValidUntil: form.values.lutValidUntil || null,
          defaultGstRuleKey: form.values.defaultGstRuleKey.trim() || null,
        }),
      );
    },
  );
  return (
    <Panel title="Tax">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <CheckField
          label="Charge GST on invoices"
          checked={gstEnabled}
          onChange={(event) => setGstEnabled(event.target.checked)}
        />
        <Grid>
          <TextField label="GSTIN" maxLength={15} {...form.bind('gstin')} />
          <TextField label="Legal name" maxLength={200} {...form.bind('legalName')} />
          <TextField label="Invoice prefix" maxLength={4} {...form.bind('invoicePrefix')} />
          <TextField
            label="Default GST rule key"
            maxLength={40}
            {...form.bind('defaultGstRuleKey')}
          />
          <TextField label="LUT number (optional)" maxLength={40} {...form.bind('lutNumber')} />
          <TextField label="LUT valid from" type="date" {...form.bind('lutValidFrom')} />
          <TextField label="LUT valid until" type="date" {...form.bind('lutValidUntil')} />
        </Grid>
        <TextAreaField label="Supplier address" maxLength={500} {...form.bind('supplierAddress')} />
        {form.formError ? <ErrorBanner message={form.formError} /> : null}
        <Button type="submit" loading={form.busy}>
          Save tax settings
        </Button>
      </form>
    </Panel>
  );
}

function ReminderSettings({
  settings,
  onSaved,
}: {
  settings: BillingSettings;
  onSaved: (next: BillingSettings) => void;
}) {
  const { may } = useAccess();
  const [enabled, setEnabled] = useState(settings.remindersEnabled);
  const form = useForm({
    offsets: settings.reminderOffsets.join(', '),
    paymentInstructions: settings.paymentInstructions ?? '',
  });
  if (!may('invoices', 'finance.settings.manage')) return null;
  const onSubmit = form.submit(
    (): Errors =>
      parseOffsets(form.values.offsets)
        ? {}
        : { offsets: 'Use up to 8 whole days between -30 and 90, such as -3, 0, 7.' },
    async () => {
      onSaved(
        await patch<BillingSettings>('/billing/settings/reminders', {
          remindersEnabled: enabled,
          reminderOffsets: parseOffsets(form.values.offsets),
          paymentInstructions: form.values.paymentInstructions.trim() || null,
        }),
      );
    },
  );
  return (
    <Panel title="Reminders and payment instructions">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <CheckField
          label="Send automatic reminders"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        <TextField
          label="Reminder days"
          hint="Days from the due date. Negative means before it is due."
          {...form.bind('offsets')}
        />
        <TextAreaField
          label="Payment instructions"
          maxLength={1000}
          hint="Shown to the client when they open an invoice link."
          {...form.bind('paymentInstructions')}
        />
        {form.formError ? <ErrorBanner message={form.formError} /> : null}
        <Button type="submit" loading={form.busy}>
          Save reminder settings
        </Button>
      </form>
    </Panel>
  );
}

function GatewayForm({ onSaved, onClose }: { onSaved: () => void; onClose: () => void }) {
  const form = useForm({
    provider: 'razorpay',
    displayName: 'Razorpay test',
    keyId: '',
    keySecret: '',
    webhookSecret: '',
  });
  const onSubmit = form.submit(
    () => {
      const errors: Record<string, string> = {};
      if (!form.values.displayName.trim()) errors.displayName = 'Give this connection a name.';
      if (!form.values.keyId.trim()) errors.keyId = 'Enter the key id.';
      if (!form.values.keySecret.trim()) errors.keySecret = 'Enter the key secret.';
      if (!form.values.webhookSecret.trim()) errors.webhookSecret = 'Enter the webhook secret.';
      return errors;
    },
    async () => {
      await post('/finance/gateways', {
        provider: form.values.provider,
        displayName: form.values.displayName.trim(),
        mode: 'test',
        isEnabled: true,
        credentials: {
          keyId: form.values.keyId.trim(),
          keySecret: form.values.keySecret.trim(),
          webhookSecret: form.values.webhookSecret.trim(),
        },
      });
      onSaved();
      onClose();
    },
  );
  return (
    <DialogForm
      title="Connect a test gateway"
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Connect"
    >
      <SelectField
        label="Provider"
        options={[
          { value: 'razorpay', label: 'Razorpay' },
          { value: 'stripe', label: 'Stripe' },
        ]}
        {...form.bind('provider')}
      />
      <TextField label="Name" required maxLength={120} {...form.bind('displayName')} />
      <TextField label="Key id" required maxLength={120} {...form.bind('keyId')} />
      <TextField
        label="Key secret"
        required
        maxLength={200}
        type="password"
        {...form.bind('keySecret')}
      />
      <TextField
        label="Webhook secret"
        required
        maxLength={200}
        type="password"
        {...form.bind('webhookSecret')}
      />
    </DialogForm>
  );
}

function Gateways() {
  const { may, sees } = useAccess();
  const resource = useApi<Gateway[]>(sees('gateways') ? '/finance/gateways' : null);
  const action = useAction();
  const [open, setOpen] = useState(false);
  if (!sees('gateways')) return null;
  return (
    <Panel
      title="Payment gateway"
      description="Test mode only. Live keys are refused unless the server allows them."
      actions={
        may('gateways', 'finance.gateways.manage') ? (
          <Button variant="secondary" onClick={() => setOpen(true)}>
            Connect test gateway
          </Button>
        ) : null
      }
      flush
    >
      {action.error ? (
        <div className="p-4">
          <ErrorBanner message={action.error} />
        </div>
      ) : null}
      <Loaded resource={resource} title="We couldn’t load gateways">
        {(rows) =>
          rows.length === 0 ? (
            <div className="p-4 text-sm text-text-muted">
              No gateway connected. Clients can still pay using your payment instructions.
            </div>
          ) : (
            <Rows label="Gateways">
              {rows.map((gateway) => (
                <Row
                  key={gateway.id}
                  title={gateway.displayName}
                  meta={`${gateway.provider} · ${gateway.mode} mode`}
                  aside={<StatusBadge status={gateway.status} />}
                >
                  {may('gateways', 'finance.gateways.manage') ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={action.busy}
                        onClick={() =>
                          void action.run(async () => {
                            await post(`/finance/gateways/${gateway.id}/verify`);
                            resource.reload();
                          })
                        }
                      >
                        Verify
                      </Button>
                      <ConfirmAction
                        label="Remove"
                        small
                        danger
                        title="Remove this gateway?"
                        message="Clients will no longer be able to pay online with it."
                        onConfirm={async () => {
                          await remove(`/finance/gateways/${gateway.id}`);
                          resource.reload();
                        }}
                      />
                    </div>
                  ) : null}
                </Row>
              ))}
            </Rows>
          )
        }
      </Loaded>
      {open ? (
        <GatewayForm onSaved={() => resource.reload()} onClose={() => setOpen(false)} />
      ) : null}
    </Panel>
  );
}

export default function BillingSettingsPage() {
  const resource = useApi<BillingSettings>('/billing/settings');
  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing settings"
        description="Tax, reminders, payment instructions and online payments."
      />
      <SectionNav section="money" />
      <Gate area="invoices" title="Billing settings">
        <Loaded resource={resource} title="We couldn’t load billing settings">
          {(settings) => (
            <div className="space-y-6">
              <TaxSettings settings={settings} onSaved={resource.setData} />
              <ReminderSettings settings={settings} onSaved={resource.setData} />
              <Gateways />
            </div>
          )}
        </Loaded>
      </Gate>
    </div>
  );
}
