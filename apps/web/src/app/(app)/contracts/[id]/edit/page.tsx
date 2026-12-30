'use client';

import { useParams } from 'next/navigation';
import { ContractEditor } from '@/components/flow/ContractEditor';
import { Gate, RecordPage } from '@/components/flow/kit';
import { EmptyState, LinkButton, PageHeader } from '@/components/ui';
import type { Contract } from '@/lib/flow-types';
import { useApi } from '@/lib/use-resource';

export default function EditContractPage() {
  const { id } = useParams<{ id: string }>();
  const back = { href: `/contracts/${id}`, label: 'Back to contract' };
  const resource = useApi<Contract>(`/contracts/${encodeURIComponent(id)}`);
  return (
    <div className="max-w-3xl space-y-6">
      <Gate
        area="contracts"
        permission="crm.contracts.update"
        what="editing contracts"
        title="Edit contract"
        back={back}
      >
        <RecordPage resource={resource} noun="contract" back={back}>
          {(contract) =>
            contract.status === 'draft' ? (
              <>
                <PageHeader title={`Edit ${contract.number}`} back={back} />
                <ContractEditor contract={contract} />
              </>
            ) : (
              <>
                <PageHeader title="This contract can’t be edited" back={back} />
                <EmptyState
                  icon="contracts"
                  title="Only drafts can be edited"
                  description="Revise the contract first. The client will sign the new version."
                  action={<LinkButton href={back.href}>Back to contract</LinkButton>}
                />
              </>
            )
          }
        </RecordPage>
      </Gate>
    </div>
  );
}
