'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ImportExportBar } from '@/components/ImportExportBar';
import { useAccess } from '@/components/flow/access';
import {
  Amount,
  Gate,
  ListView,
  Row,
  SectionNav,
  joined,
  statusOptions,
} from '@/components/flow/kit';
import { LinkButton, PageHeader, StatusBadge } from '@/components/ui';
import { fetchAll, optional } from '@/lib/flow';
import { CLIENT_STATUSES, type Client, type InvoiceRow } from '@/lib/flow-types';
import { clientMoney, clientMoneyStatus } from '@/lib/money-path';
import { useResource } from '@/lib/use-resource';

function ClientsList() {
  const { sees, currency } = useAccess();
  const [now] = useState(() => new Date());
  const invoices = useResource(sees('invoices') ? 'client-invoices' : null, (signal) =>
    optional(true, () => fetchAll<InvoiceRow>('/finance/invoices', {}, { signal, pageSize: 200 })),
  );
  const owed = (client: Client) => {
    if (!invoices.data) return null;
    const money = clientMoney(invoices.data, client.id, currency, now);
    const status = clientMoneyStatus(money);
    return (
      <>
        {status ? <StatusBadge status={status} /> : null}
        <Amount value={money.owed} className="font-semibold text-text" />
      </>
    );
  };

  return (
    <ListView<Client>
      path="/clients"
      noun="client"
      label="Clients"
      searchLabel="Search by name or email"
      filter={{
        options: [...statusOptions(CLIENT_STATUSES), { value: 'archived', label: 'Archived' }],
      }}
      empty={{
        icon: 'clients',
        title: 'No clients yet',
        description:
          'Add the people and companies you work for. Their proposals, projects and invoices gather here.',
      }}
      render={(client) => (
        <Row
          title={client.name}
          href={`/clients/${client.id}`}
          meta={joined(
            client.contactName,
            client.email,
            client.phone,
            client.industry,
            client.website,
            client.nextFollowUpAt ? `Connect ${client.nextFollowUpAt.slice(0, 10)}` : null,
            client.followUpNote,
          )}
          aside={
            <>
              {owed(client)}
              <StatusBadge status={client.archivedAt ? 'archived' : client.status} />
            </>
          }
        />
      )}
    />
  );
}

export default function ClientsPage() {
  const { may } = useAccess();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Clients"
        description="Everyone you work for, and what they owe you."
        actions={
          may('clients', 'crm.companies.create') ? (
            <LinkButton href="/clients/new" icon="plus">
              Add client
            </LinkButton>
          ) : null
        }
      />
      <SectionNav section="clients" />
      {may('clients', 'crm.companies.create') ? (
        <ImportExportBar
          exportPath="/clients/export"
          importPath="/clients/import"
          exportName="clients.csv"
          onImported={() => window.location.reload()}
        />
      ) : null}
      <Gate area="clients" title="Clients">
        <ClientsList />
      </Gate>
    </div>
  );
}

export function ClientLink({ id, name }: { id: string; name: string }) {
  return (
    <Link href={`/clients/${id}`} className="font-semibold text-primary hover:underline">
      {name}
    </Link>
  );
}
