'use client';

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
import { PROPOSAL_STATUSES, type ProposalRow } from '@/lib/flow-types';

export default function ProposalsPage() {
  const { may, day } = useAccess();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Proposals"
        description="Prices you send clients, and where each one stands."
        actions={
          may('proposals', 'crm.quotations.create') ? (
            <LinkButton href="/proposals/new" icon="plus">
              New proposal
            </LinkButton>
          ) : null
        }
      />
      <SectionNav section="proposals" />
      <Gate area="proposals" title="Proposals">
        <ListView<ProposalRow>
          path="/proposals"
          noun="proposal"
          label="Proposals"
          searchLabel="Search by title"
          filter={{ options: statusOptions(PROPOSAL_STATUSES) }}
          empty={{
            icon: 'proposals',
            title: 'No proposals yet',
            description:
              'Write a proposal for a client or a lead, then send them a link to sign it.',
          }}
          render={(proposal) => (
            <Row
              title={proposal.title}
              href={`/proposals/${proposal.id}`}
              meta={joined(
                proposal.number,
                proposal.client.name,
                proposal.expiryDate ? `Valid until ${day(proposal.expiryDate)}` : null,
                proposal.sentAt
                  ? `Sent ${day(proposal.sentAt)}`
                  : `Created ${day(proposal.createdAt)}`,
              )}
              aside={
                <>
                  <Amount
                    value={proposal.total}
                    currency={proposal.currency}
                    className="font-semibold text-text"
                  />
                  <StatusBadge status={proposal.status} />
                </>
              }
            />
          )}
        />
      </Gate>
    </div>
  );
}
