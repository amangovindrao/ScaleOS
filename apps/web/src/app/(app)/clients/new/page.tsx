'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAccess } from '@/components/flow/access';
import { ClientFields, EMPTY_CLIENT, validateClient } from '@/components/flow/ClientForm';
import { FormPage, Gate, Panel, useForm } from '@/components/flow/kit';
import { PageHeader } from '@/components/ui';
import { post } from '@/lib/flow';
import type { Client } from '@/lib/flow-types';

const BACK = { href: '/clients', label: 'All clients' };

function NewClient() {
  const router = useRouter();
  const form = useForm(EMPTY_CLIENT);
  const [isExport, setIsExport] = useState(false);
  const onSubmit = form.submit(
    () => validateClient(form.values),
    async () => {
      const v = form.values;
      const client = await post<Client>('/clients', {
        name: v.name.trim(),
        contactName: v.contactName.trim() || null,
        email: v.email.trim() || null,
        phone: v.phone.trim() || null,
        website: v.website.trim() || null,
        industry: v.industry.trim() || null,
        address: v.address.trim() || null,
        notes: v.notes.trim() || null,
        gstin: v.gstin.trim() || null,
        stateCode: v.stateCode.trim() || null,
        isExport,
      });
      router.push(`/clients/${client.id}`);
    },
  );
  return (
    <FormPage
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Add client"
      cancelHref="/clients"
    >
      <Panel title="Client details">
        <ClientFields bind={form.bind} isExport={isExport} onExport={setIsExport} />
      </Panel>
    </FormPage>
  );
}

export default function NewClientPage() {
  const { may } = useAccess();
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title="Add a client"
        back={BACK}
        description="Just the basics for now. You can add more later."
      />
      {may('clients', 'crm.companies.create') ? (
        <NewClient />
      ) : (
        <Gate
          area="clients"
          permission="crm.companies.create"
          what="adding clients"
          title="Add a client"
          back={BACK}
        >
          {null}
        </Gate>
      )}
    </div>
  );
}
