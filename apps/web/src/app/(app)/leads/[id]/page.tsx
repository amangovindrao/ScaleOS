'use client';

import { useParams, useRouter } from 'next/navigation';
import { useAccess } from '@/components/flow/access';
import { FollowUpPanel } from '@/components/flow/FollowUpPanel';
import { Facts, Gate, Muted, Panel, Prose, RecordPage, TextLink } from '@/components/flow/kit';
import { LinkButton, PageHeader, StatusBadge } from '@/components/ui';
import { post } from '@/lib/flow';
import type { Client, Lead } from '@/lib/flow-types';
import { useAction, useApi } from '@/lib/use-resource';
import { Button } from '@scaleos/ui';

const BACK = { href: '/leads', label: 'All leads' };

function LeadDetail({ lead }: { lead: Lead }) {
  const router = useRouter();
  const { may, day } = useAccess();
  const action = useAction();
  const canPropose =
    may('proposals', 'crm.quotations.create') &&
    may('leads', 'crm.leads.read') &&
    may('clients', 'crm.companies.create');
  const converted = Boolean(lead.convertedClientId);

  return (
    <div className="space-y-6">
      <PageHeader
        back={BACK}
        title={lead.companyName || lead.name}
        meta={
          lead.convertedAt ? (
            <StatusBadge status="converted" />
          ) : (
            <StatusBadge status={lead.priority} />
          )
        }
        description={lead.companyName ? lead.name : undefined}
        actions={
          <>
            {canPropose && !lead.convertedAt ? (
              <LinkButton href={`/proposals/new?leadId=${lead.id}`} icon="proposals">
                Create proposal
              </LinkButton>
            ) : null}
            {converted ? (
              <LinkButton href={`/clients/${lead.convertedClientId}`} variant="secondary">
                Open client
              </LinkButton>
            ) : may('clients', 'crm.companies.create') ? (
              <Button
                variant="secondary"
                loading={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    const client = await post<Client>(`/clients/from-lead/${lead.id}`);
                    router.push(`/clients/${client.id}`);
                  })
                }
              >
                Make a client
              </Button>
            ) : null}
          </>
        }
      />
      {action.error ? (
        <p role="alert" className="text-sm text-danger">
          {action.error}
        </p>
      ) : null}
      <Panel title="Details">
        <Facts
          items={[
            ['Email', lead.email ?? '—'],
            ['Phone', lead.phone ?? '—'],
            ['Industry', lead.industry ?? '—'],
            ['Stage', lead.stage?.name ?? '—'],
            ['Added', day(lead.createdAt)],
            lead.convertedAt ? ['Converted', day(lead.convertedAt)] : null,
          ]}
        />
      </Panel>
      <FollowUpPanel
        kind="lead"
        id={lead.id}
        assignedToUserId={lead.assignedToUserId}
        nextFollowUpAt={lead.nextFollowUpAt}
        note={lead.notes}
        stageId={lead.stage?.id}
        canEdit={may('leads', 'crm.leads.update')}
        onSaved={() => router.refresh()}
      />
      <Panel title="Notes">
        {lead.notes ? <Prose>{lead.notes}</Prose> : <Muted>No notes yet.</Muted>}
      </Panel>
      {!lead.email && canPropose ? (
        <p className="text-sm text-text-muted">
          Add an email to this lead before you send a proposal.{' '}
          <TextLink href="/leads">Back to leads</TextLink>
        </p>
      ) : null}
    </div>
  );
}

export default function LeadDetailPage() {
  const { id } = useParams<{ id: string }>();
  const resource = useApi<Lead>(`/crm/leads/${encodeURIComponent(id)}`);
  return (
    <Gate area="leads" title="Lead" back={BACK}>
      <RecordPage resource={resource} noun="lead" back={BACK}>
        {(lead) => <LeadDetail lead={lead} />}
      </RecordPage>
    </Gate>
  );
}
