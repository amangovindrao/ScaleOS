'use client';

import { useAccess } from '@/components/flow/access';
import { Gate, Loaded, Panel, Row, Rows, SectionNav, joined } from '@/components/flow/kit';
import { EmptyState, PageHeader, StatusBadge } from '@/components/ui';
import type { Reminder } from '@/lib/flow-types';
import { useApi } from '@/lib/use-resource';

export default function RemindersPage() {
  const { day } = useAccess();
  const resource = useApi<{ items: Reminder[] }>('/billing/reminders');
  return (
    <div className="space-y-6">
      <PageHeader
        title="Reminders"
        description="Invoice reminders that have been queued or sent."
      />
      <SectionNav section="money" />
      <Gate area="invoices" title="Reminders">
        <Loaded resource={resource} title="We couldn’t load reminders">
          {(data) =>
            data.items.length === 0 ? (
              <EmptyState
                icon="money"
                title="No reminders yet"
                description="Send a reminder from an unpaid invoice, or turn on automatic reminders in billing settings."
              />
            ) : (
              <Panel title="History" flush>
                <Rows label="Reminders">
                  {data.items.map((item) => (
                    <Row
                      key={item.id}
                      title={item.invoiceNumber || 'Invoice'}
                      href={`/money/${item.invoiceId}`}
                      meta={joined(
                        item.kind,
                        item.sentAt ? `Sent ${day(item.sentAt)}` : `Queued ${day(item.createdAt)}`,
                      )}
                      aside={<StatusBadge status={item.status} />}
                    />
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
