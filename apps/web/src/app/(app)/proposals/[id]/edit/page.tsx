'use client';

import { useParams } from 'next/navigation';
import { Gate, RecordPage } from '@/components/flow/kit';
import { ProposalEditor } from '@/components/flow/ProposalEditor';
import { EmptyState, LinkButton, PageHeader } from '@/components/ui';
import type { Proposal } from '@/lib/flow-types';
import { useApi } from '@/lib/use-resource';

export default function EditProposalPage() {
  const { id } = useParams<{ id: string }>();
  const back = { href: `/proposals/${id}`, label: 'Back to proposal' };
  const resource = useApi<Proposal>(`/proposals/${encodeURIComponent(id)}`);
  return (
    <div className="max-w-3xl space-y-6">
      <Gate
        area="proposals"
        permission="crm.quotations.update"
        what="editing proposals"
        title="Edit proposal"
        back={back}
      >
        <RecordPage resource={resource} noun="proposal" back={back}>
          {(proposal) =>
            proposal.status === 'draft' ? (
              <>
                <PageHeader title={`Edit ${proposal.number}`} back={back} />
                <ProposalEditor proposal={proposal} />
              </>
            ) : (
              <>
                <PageHeader title="This proposal can’t be edited" back={back} />
                <EmptyState
                  icon="proposals"
                  title="Only drafts can be edited"
                  description="Revise the proposal first. That turns it back into a draft and keeps the earlier version."
                  action={<LinkButton href={back.href}>Back to proposal</LinkButton>}
                />
              </>
            )
          }
        </RecordPage>
      </Gate>
    </div>
  );
}
