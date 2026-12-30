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
import { CONTRACT_STATUSES, type ContractRow } from '@/lib/flow-types';

export default function ContractsPage() {
  const { may, day } = useAccess();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Contracts"
        description="Agreements with clients, signed through a private link."
        actions={
          may('contracts', 'crm.contracts.create') ? (
            <LinkButton href="/contracts/new" icon="plus">
              New contract
            </LinkButton>
          ) : null
        }
      />
      <SectionNav section="proposals" />
      <Gate area="contracts" title="Contracts">
        <ListView<ContractRow>
          path="/contracts"
          noun="contract"
          label="Contracts"
          searchLabel="Search by title"
          filter={{ options: statusOptions(CONTRACT_STATUSES) }}
          empty={{
            icon: 'contracts',
            title: 'No contracts yet',
            description:
              'Write a contract, or let one be created when a client signs a proposal that includes agreement text.',
          }}
          render={(contract) => (
            <Row
              title={contract.title}
              href={`/contracts/${contract.id}`}
              meta={joined(
                contract.number,
                contract.client.name,
                contract.signedAt ? `Signed ${day(contract.signedAt)}` : null,
              )}
              aside={
                <>
                  <Amount
                    value={contract.value}
                    currency={contract.currency}
                    className="font-semibold text-text"
                  />
                  <StatusBadge status={contract.status} />
                </>
              }
            />
          )}
        />
      </Gate>
    </div>
  );
}
