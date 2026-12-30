'use client';

import { useSearchParams } from 'next/navigation';
import { useAccess } from '@/components/flow/access';
import { Gate } from '@/components/flow/kit';
import { ProposalEditor } from '@/components/flow/ProposalEditor';
import { PageHeader } from '@/components/ui';

const BACK = { href: '/proposals', label: 'All proposals' };

export default function NewProposalPage() {
  const params = useSearchParams();
  const { may } = useAccess();
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="New proposal"
        back={BACK}
        description="Add the work, the price and anything the client should agree to."
      />
      {may('proposals', 'crm.quotations.create') ? (
        <ProposalEditor
          clientId={params.get('clientId') ?? undefined}
          leadId={params.get('leadId') ?? undefined}
        />
      ) : (
        <Gate
          area="proposals"
          permission="crm.quotations.create"
          what="creating proposals"
          title="New proposal"
          back={BACK}
        >
          {null}
        </Gate>
      )}
    </div>
  );
}
