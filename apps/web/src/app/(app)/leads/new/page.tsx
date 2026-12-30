'use client';

import { useRouter } from 'next/navigation';
import { useAccess } from '@/components/flow/access';
import {
  FormPage,
  Gate,
  Grid,
  Panel,
  SelectField,
  TextAreaField,
  TextField,
  statusOptions,
  useForm,
} from '@/components/flow/kit';
import { PageHeader } from '@/components/ui';
import { post } from '@/lib/flow';
import { PRIORITIES, type Lead } from '@/lib/flow-types';
import { isEmail } from '@/lib/onboarding';

const BACK = { href: '/leads', label: 'All leads' };

function NewLead() {
  const router = useRouter();
  const form = useForm({
    name: '',
    companyName: '',
    email: '',
    phone: '',
    industry: '',
    priority: 'medium',
    notes: '',
  });
  const onSubmit = form.submit(
    () => {
      const errors: Record<string, string> = {};
      if (!form.values.name.trim()) errors.name = 'Enter the person’s name.';
      if (form.values.email.trim() && !isEmail(form.values.email))
        errors.email = 'Enter a full email address.';
      return errors;
    },
    async () => {
      const v = form.values;
      const lead = await post<Lead>('/crm/leads', {
        name: v.name.trim(),
        companyName: v.companyName.trim() || null,
        email: v.email.trim() || null,
        phone: v.phone.trim() || null,
        industry: v.industry.trim() || null,
        priority: v.priority,
        notes: v.notes.trim() || null,
      });
      router.push(`/leads/${lead.id}`);
    },
  );
  return (
    <FormPage
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Add lead"
      cancelHref="/leads"
    >
      <Panel title="Lead details">
        <Grid>
          <TextField label="Contact name" required maxLength={200} {...form.bind('name')} />
          <TextField label="Company (optional)" maxLength={200} {...form.bind('companyName')} />
          <TextField
            label="Email (optional)"
            type="email"
            maxLength={320}
            {...form.bind('email')}
          />
          <TextField label="Phone (optional)" type="tel" maxLength={40} {...form.bind('phone')} />
          <TextField label="Industry (optional)" maxLength={120} {...form.bind('industry')} />
          <SelectField
            label="Priority"
            options={statusOptions(PRIORITIES)}
            {...form.bind('priority')}
          />
        </Grid>
        <TextAreaField label="Notes (optional)" maxLength={10000} {...form.bind('notes')} />
      </Panel>
    </FormPage>
  );
}

export default function NewLeadPage() {
  const { may } = useAccess();
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="Add a lead" back={BACK} />
      {may('leads', 'crm.leads.create') ? (
        <NewLead />
      ) : (
        <Gate
          area="leads"
          permission="crm.leads.create"
          what="adding leads"
          title="Add a lead"
          back={BACK}
        >
          {null}
        </Gate>
      )}
    </div>
  );
}
