'use client';

import { useSearchParams } from 'next/navigation';
import { useAccess } from '@/components/flow/access';
import { ContractEditor } from '@/components/flow/ContractEditor';
import { Gate } from '@/components/flow/kit';
import { PageHeader } from '@/components/ui';

const BACK = { href: '/contracts', label: 'All contracts' };

export default function NewContractPage() {
  const params = useSearchParams();
  const { may } = useAccess();
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="New contract" back={BACK} />
      {may('contracts', 'crm.contracts.create') ? (
        <ContractEditor
          clientId={params.get('clientId') ?? undefined}
          proposalId={params.get('proposalId') ?? undefined}
        />
      ) : (
        <Gate
          area="contracts"
          permission="crm.contracts.create"
          what="creating contracts"
          title="New contract"
          back={BACK}
        >
          {null}
        </Gate>
      )}
    </div>
  );
}
