'use client';

import { useState } from 'react';
import { useAccess, useClients } from '@/components/flow/access';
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
import { INVOICE_STATUSES, type InvoiceRow } from '@/lib/flow-types';
import { invoiceDisplayStatus } from '@/lib/money-path';

export default function MoneyPage() {
  const { may, day } = useAccess();
  const clients = useClients();
  const [now] = useState(() => new Date());
  return (
    <div className="space-y-6">
      <PageHeader
        title="Money"
        description="Invoices, payments and who still owes you."
        actions={
          may('invoices', 'finance.invoices.create') ? (
            <LinkButton href="/money/new" icon="plus">
              New invoice
            </LinkButton>
          ) : null
        }
      />
      <SectionNav section="money" />
      <Gate area="invoices" title="Money">
        <ListView<InvoiceRow>
          path="/finance/invoices"
          noun="invoice"
          label="Invoices"
          searchLabel="Search by invoice number"
          filter={{ options: statusOptions(INVOICE_STATUSES) }}
          empty={{
            icon: 'money',
            title: 'No invoices yet',
            description: 'Create an invoice, or bill a project from its page.',
          }}
          render={(invoice) => (
            <Row
              title={invoice.invoiceNumber}
              href={`/money/${invoice.id}`}
              meta={joined(clients.nameOf(invoice.clientId), `Due ${day(invoice.dueDate)}`)}
              aside={
                <>
                  <Amount
                    value={invoice.balanceDue}
                    currency={invoice.currency}
                    className="font-semibold text-text"
                  />
                  <StatusBadge status={invoiceDisplayStatus(invoice, now)} />
                </>
              }
            />
          )}
        />
      </Gate>
    </div>
  );
}
