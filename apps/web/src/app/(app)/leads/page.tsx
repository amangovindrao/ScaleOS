'use client';

import { ImportExportBar } from '@/components/ImportExportBar';
import { useAccess } from '@/components/flow/access';
import { Gate, ListView, Row, SectionNav, joined, statusOptions } from '@/components/flow/kit';
import { LinkButton, PageHeader, StatusBadge } from '@/components/ui';
import { PRIORITIES, type Lead } from '@/lib/flow-types';

export default function LeadsPage() {
  const { may, day } = useAccess();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Leads"
        description="People who might become clients. Turn a lead into a proposal when they’re ready."
        actions={
          may('leads', 'crm.leads.create') ? (
            <LinkButton href="/leads/new" icon="plus">
              Add lead
            </LinkButton>
          ) : null
        }
      />
      <SectionNav section="clients" />
      {may('leads', 'crm.leads.import') || may('leads', 'crm.leads.export') ? (
        <ImportExportBar
          exportPath="/crm/leads/export"
          importPath="/crm/leads/import"
          exportName="leads.csv"
        />
      ) : null}
      <Gate area="leads" title="Leads">
        <ListView<Lead>
          path="/crm/leads"
          noun="lead"
          label="Leads"
          searchLabel="Search leads"
          filter={{
            label: 'Priority',
            param: 'priority',
            all: 'All priorities',
            options: statusOptions(PRIORITIES),
          }}
          empty={{
            icon: 'leads',
            title: 'No leads yet',
            description: 'Add enquiries here, then create a proposal straight from a lead.',
          }}
          render={(lead) => (
            <Row
              title={lead.companyName || lead.name}
              href={`/leads/${lead.id}`}
              meta={joined(
                lead.companyName ? lead.name : null,
                lead.email,
                lead.phone,
                lead.whatsapp ? `WhatsApp ${lead.whatsapp}` : null,
                lead.industry,
                lead.source ? `Source ${lead.source}` : null,
                lead.assignedToName ? `Assigned ${lead.assignedToName}` : 'Unassigned',
                lead.nextFollowUpAt ? `Connect ${day(lead.nextFollowUpAt)}` : 'No connect time',
                lead.notes ? lead.notes.slice(0, 90) : null,
                `Added ${day(lead.createdAt)}`,
              )}
              aside={
                <>
                  {lead.convertedAt ? (
                    <StatusBadge status="converted" />
                  ) : lead.stage ? (
                    <StatusBadge status={lead.stage.name.toLowerCase().replace(/\s+/g, '_')} />
                  ) : null}
                  <StatusBadge status={lead.priority} />
                </>
              }
            />
          )}
        />
      </Gate>
    </div>
  );
}
