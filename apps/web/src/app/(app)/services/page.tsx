'use client';

import { useEffect, useState } from 'react';
import { useAccess } from '@/components/flow/access';
import {
  Amount,
  ConfirmAction,
  DialogForm,
  DecimalField,
  Gate,
  Grid,
  ListView,
  Opener,
  Row,
  SectionNav,
  SelectField,
  TextAreaField,
  TextField,
  joined,
  useForm,
} from '@/components/flow/kit';
import { PageHeader, StatusBadge } from '@/components/ui';
import { humanize, patch, post, remove } from '@/lib/flow';
import { PRICING_MODELS, type Service } from '@/lib/flow-types';
import { amountInput, decimalInput, isAmount, isPercent } from '@/lib/money';

function ServiceForm({
  service,
  onSaved,
  onClose,
}: {
  service?: Service;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { currency, can } = useAccess();
  const form = useForm({
    name: service?.name ?? '',
    code: service?.code ?? '',
    description: service?.description ?? '',
    sellingPrice: amountInput(service?.sellingPrice),
    internalCost: amountInput(service?.internalCost),
    pricingModel: service?.pricingModel ?? 'project',
    taxRate: service ? decimalInput(service.taxRate, 2) : '',
  });
  const onSubmit = form.submit(
    () => {
      const errors: Record<string, string> = {};
      if (!form.values.name.trim()) errors.name = 'Enter a service name.';
      if (!isAmount(form.values.sellingPrice)) errors.sellingPrice = 'Enter a price like 1500.00.';
      if (form.values.internalCost && !isAmount(form.values.internalCost))
        errors.internalCost = 'Enter a cost like 500.00.';
      if (form.values.taxRate && !isPercent(form.values.taxRate)) errors.taxRate = 'Use 0 to 100.';
      return errors;
    },
    async () => {
      const v = form.values;
      const body = {
        name: v.name.trim(),
        code: v.code.trim() || null,
        description: v.description.trim() || null,
        sellingPrice: v.sellingPrice.trim(),
        ...(can('crm.services.costs.read') && v.internalCost
          ? { internalCost: v.internalCost.trim() }
          : {}),
        pricingModel: v.pricingModel,
        taxRate: v.taxRate.trim() || '0',
        currency,
      };
      if (service) await patch(`/services/${service.id}`, body);
      else await post('/services', body);
      onSaved();
      onClose();
    },
  );
  return (
    <DialogForm
      title={service ? 'Edit service' : 'Add a service'}
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel={service ? 'Save' : 'Add service'}
    >
      <TextField label="Name" required maxLength={200} {...form.bind('name')} />
      <Grid>
        <TextField label="Code (optional)" maxLength={40} {...form.bind('code')} />
        <SelectField
          label="Priced"
          options={PRICING_MODELS.map((value) => ({ value, label: humanize(value) }))}
          {...form.bind('pricingModel')}
        />
        <DecimalField label={`Price (${currency})`} required {...form.bind('sellingPrice')} />
        <DecimalField label="Tax % (optional)" {...form.bind('taxRate')} />
        {can('crm.services.costs.read') ? (
          <DecimalField label="Your cost (optional)" {...form.bind('internalCost')} />
        ) : null}
      </Grid>
      <TextAreaField
        label="Description (optional)"
        maxLength={5000}
        {...form.bind('description')}
      />
    </DialogForm>
  );
}

function ServicesList() {
  const { may, currency } = useAccess();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const refresh = () => setVersion((v) => v + 1);
    window.addEventListener('services-changed', refresh);
    return () => window.removeEventListener('services-changed', refresh);
  }, []);
  return (
    <ListView<Service>
      key={version}
      path="/services"
      noun="service"
      label="Services"
      searchLabel="Search services"
      filter={{ options: [{ value: 'all', label: 'Including inactive' }] }}
      empty={{
        icon: 'services',
        title: 'No services yet',
        description: 'Save what you sell, with prices, so proposals start from your catalogue.',
      }}
      render={(service) => (
        <Row
          title={service.name}
          meta={joined(
            service.code,
            humanize(service.pricingModel),
            service.taxRate !== '0' ? `${decimalInput(service.taxRate, 2)}% tax` : null,
          )}
          aside={
            <>
              <Amount
                value={service.sellingPrice}
                currency={service.currency || currency}
                className="font-semibold text-text"
              />
              <StatusBadge status={service.isActive ? 'active' : 'inactive'} />
              {may('services', 'crm.services.update') ? (
                <Opener label="Edit" small ariaLabel={`Edit ${service.name}`}>
                  {(close) => (
                    <ServiceForm
                      service={service}
                      onSaved={() => window.dispatchEvent(new Event('services-changed'))}
                      onClose={close}
                    />
                  )}
                </Opener>
              ) : null}
              {may('services', 'crm.services.delete') ? (
                <ConfirmAction
                  label="Delete"
                  small
                  danger
                  ariaLabel={`Delete ${service.name}`}
                  title={`Delete ${service.name}?`}
                  message="It leaves your catalogue. Existing proposals keep the price they were given."
                  onConfirm={async () => {
                    await remove(`/services/${service.id}`);
                    window.dispatchEvent(new Event('services-changed'));
                  }}
                />
              ) : null}
            </>
          }
        />
      )}
    />
  );
}

export default function ServicesPage() {
  const { may } = useAccess();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Services"
        description="What you sell, with prices you can drop into a proposal."
        actions={
          may('services', 'crm.services.create') ? (
            <Opener label="Add service" icon="plus" variant="primary">
              {(close) => (
                <ServiceForm
                  onSaved={() => window.dispatchEvent(new Event('services-changed'))}
                  onClose={close}
                />
              )}
            </Opener>
          ) : null
        }
      />
      <SectionNav section="proposals" />
      <Gate area="services" title="Services">
        <ServicesList />
      </Gate>
    </div>
  );
}
