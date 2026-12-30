'use client';

import { useParams } from 'next/navigation';
import { useAccess, useClients } from '@/components/flow/access';
import { SendAction, SignaturesPanel, VersionsPanel } from '@/components/flow/documents';
import {
  Amount,
  ConfirmAction,
  Facts,
  Gate,
  Panel,
  PdfLink,
  Prose,
  RecordPage,
  TextLink,
  joined,
} from '@/components/flow/kit';
import { LinkButton, PageHeader, StatusBadge } from '@/components/ui';
import { post } from '@/lib/flow';
import type { Contract, IssuedLink } from '@/lib/flow-types';
import { useApi } from '@/lib/use-resource';

const BACK = { href: '/contracts', label: 'All contracts' };

function ContractDetail({
  contract,
  setData,
}: {
  contract: Contract;
  setData: (contract: Contract) => void;
}) {
  const { may, day } = useAccess();
  const clients = useClients();
  const client = clients.clients.find((item) => item.id === contract.clientId);
  const canUpdate = may('contracts', 'crm.contracts.update');

  return (
    <div className="space-y-6">
      <PageHeader
        back={BACK}
        title={contract.title}
        meta={<StatusBadge status={contract.status} />}
        description={joined(
          contract.number,
          `Version ${contract.currentVersion}`,
          contract.client.name,
        )}
        actions={
          <>
            {contract.status === 'draft' && canUpdate ? (
              <LinkButton href={`/contracts/${contract.id}/edit`}>Edit</LinkButton>
            ) : null}
            {(contract.status === 'draft' || contract.status === 'sent') && canUpdate ? (
              <SendAction<{ link: IssuedLink; contract: Contract }>
                path={`/contracts/${contract.id}/send`}
                noun="contract"
                email={contract.signatoryEmail ?? client?.email}
                resend={contract.status === 'sent'}
                onSent={(result) => setData(result.contract)}
              />
            ) : null}
            <PdfLink path={`/contracts/${contract.id}/pdf`} />
          </>
        }
      />
      <div className="flex flex-wrap gap-2">
        {canUpdate && ['sent', 'active', 'cancelled'].includes(contract.status) ? (
          <ConfirmAction
            label="Revise"
            title="Revise this contract?"
            message="It goes back to a draft. The client will need to sign the new version."
            onConfirm={async () =>
              setData(await post<Contract>(`/contracts/${contract.id}/revise`))
            }
          />
        ) : null}
        {canUpdate && !['terminated', 'cancelled', 'expired'].includes(contract.status) ? (
          <ConfirmAction
            label="End contract"
            title="End this contract?"
            message="The contract closes and its links stop working."
            reason={300}
            danger
            onConfirm={async (reason) =>
              setData(await post<Contract>(`/contracts/${contract.id}/end`, { reason }))
            }
          />
        ) : null}
      </div>
      <Panel title="Details">
        <Facts
          items={[
            [
              'Client',
              <TextLink key="c" href={`/clients/${contract.clientId}`}>
                {contract.client.name}
              </TextLink>,
            ],
            ['Value', <Amount key="v" value={contract.value} currency={contract.currency} />],
            ['Starts', contract.startDate ? day(contract.startDate) : '—'],
            ['Ends', contract.endDate ? day(contract.endDate) : '—'],
            ['Signatory', contract.signatoryName ?? '—'],
            ['Signed', contract.signedAt ? day(contract.signedAt) : '—'],
            contract.proposalId
              ? [
                  'Proposal',
                  <TextLink key="p" href={`/proposals/${contract.proposalId}`}>
                    Open proposal
                  </TextLink>,
                ]
              : null,
            contract.terminationReason ? ['Ended because', contract.terminationReason] : null,
          ]}
        />
      </Panel>
      <Panel title="Agreement">
        <Prose>{contract.body}</Prose>
      </Panel>
      {contract.terms ? (
        <Panel title="Terms">
          <Prose>{contract.terms}</Prose>
        </Panel>
      ) : null}
      <SignaturesPanel signatures={contract.signatures} />
      <VersionsPanel versions={contract.versions} />
    </div>
  );
}

export default function ContractDetailPage() {
  const { id } = useParams<{ id: string }>();
  const resource = useApi<Contract>(`/contracts/${encodeURIComponent(id)}`);
  return (
    <Gate area="contracts" title="Contract" back={BACK}>
      <RecordPage resource={resource} noun="contract" back={BACK}>
        {(contract) => <ContractDetail contract={contract} setData={resource.setData} />}
      </RecordPage>
    </Gate>
  );
}
