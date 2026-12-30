'use client';

import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAccess, useClients, useMembers } from '@/components/flow/access';
import { SendAction, SignaturesPanel, VersionsPanel } from '@/components/flow/documents';
import {
  Amount,
  CheckField,
  ConfirmAction,
  DialogForm,
  Facts,
  Gate,
  Muted,
  Opener,
  Panel,
  PdfLink,
  Prose,
  RecordPage,
  SelectField,
  TextField,
  TextLink,
  Totals,
  joined,
  useForm,
} from '@/components/flow/kit';
import { SavedLines } from '@/components/flow/lines';
import { LinkButton, PageHeader, StatusBadge } from '@/components/ui';
import { PAYMENT_METHODS, post } from '@/lib/flow';
import type { Deposit, IssuedLink, Proposal } from '@/lib/flow-types';
import { decimalInput } from '@/lib/money';
import { useApi } from '@/lib/use-resource';

const BACK = { href: '/proposals', label: 'All proposals' };

function RecordDeposit({ deposit, onDone }: { deposit: Deposit; onDone: () => void }) {
  return (
    <Opener label="Record deposit" variant="primary">
      {(close) => <DepositForm deposit={deposit} onDone={onDone} onClose={close} />}
    </Opener>
  );
}

function DepositForm({
  deposit,
  onDone,
  onClose,
}: {
  deposit: Deposit;
  onDone: () => void;
  onClose: () => void;
}) {
  const form = useForm({ method: 'bank_transfer', referenceNumber: '', receivedOn: '' });
  const onSubmit = form.submit(
    () => ({}),
    async () => {
      await post(`/billing/deposits/${deposit.id}/payment`, {
        method: form.values.method,
        referenceNumber: form.values.referenceNumber.trim() || null,
        ...(form.values.receivedOn ? { receivedOn: form.values.receivedOn } : {}),
      });
      onDone();
      onClose();
    },
  );
  return (
    <DialogForm
      title="Record the deposit"
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Record payment"
    >
      <Muted>
        The client paid <Amount value={deposit.amount} currency={deposit.currency} />. A receipt
        voucher is created.
      </Muted>
      <SelectField label="How they paid" options={PAYMENT_METHODS} {...form.bind('method')} />
      <TextField label="Reference (optional)" maxLength={160} {...form.bind('referenceNumber')} />
      <TextField
        label="Received on (optional)"
        type="date"
        hint="Leave blank for today."
        {...form.bind('receivedOn')}
      />
    </DialogForm>
  );
}

function StartProject({ proposal, onDone }: { proposal: Proposal; onDone: () => void }) {
  return (
    <Opener label="Start project" variant="primary">
      {(close) => <StartProjectForm proposal={proposal} onDone={onDone} onClose={close} />}
    </Opener>
  );
}

function StartProjectForm({
  proposal,
  onDone,
  onClose,
}: {
  proposal: Proposal;
  onDone: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const { mode } = useAccess();
  const members = useMembers();
  const [name, setName] = useState(proposal.title);
  const [tasks, setTasks] = useState(
    proposal.items.map((item) => ({ title: item.name, assigneeUserId: '', include: true })),
  );
  const [team, setTeam] = useState<string[]>([]);
  const form = useForm({});
  const onSubmit = form.submit(
    () => ({}),
    async () => {
      const result = await post<{ project: { id: string } }>(
        `/proposals/${proposal.id}/start-project`,
        {
          ...(name.trim() ? { name: name.trim() } : {}),
          memberUserIds: team,
          tasks: tasks
            .filter((task) => task.include && task.title.trim())
            .map((task) => ({
              title: task.title.trim(),
              assigneeUserId: task.assigneeUserId || null,
            })),
        },
      );
      onDone();
      router.push(`/projects/${result.project.id}`);
    },
  );
  return (
    <DialogForm
      title="Start the project"
      wide
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Start project"
    >
      <TextField
        label="Project name"
        maxLength={200}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <div className="space-y-2">
        <p className="text-sm font-semibold text-text">Tasks</p>
        {tasks.map((task, index) => (
          <div key={index} className="grid gap-2 sm:grid-cols-[1fr_14rem]">
            <CheckField
              label={task.title}
              checked={task.include}
              onChange={(event) =>
                setTasks((prev) =>
                  prev.map((item, i) =>
                    i === index ? { ...item, include: event.target.checked } : item,
                  ),
                )
              }
            />
            {mode === 'agency' && members.allowed ? (
              <SelectField
                label={`Assignee for task ${index + 1}`}
                placeholder="Unassigned"
                options={members.options}
                value={task.assigneeUserId}
                onChange={(event) =>
                  setTasks((prev) =>
                    prev.map((item, i) =>
                      i === index ? { ...item, assigneeUserId: event.target.value } : item,
                    ),
                  )
                }
              />
            ) : null}
          </div>
        ))}
      </div>
      {mode === 'agency' && members.allowed ? (
        <div className="space-y-1">
          <p className="text-sm font-semibold text-text">Also add to the project</p>
          {members.options.map((member) => (
            <CheckField
              key={member.value}
              label={member.label}
              checked={team.includes(member.value)}
              onChange={(event) =>
                setTeam((prev) =>
                  event.target.checked
                    ? [...prev, member.value]
                    : prev.filter((id) => id !== member.value),
                )
              }
            />
          ))}
        </div>
      ) : null}
    </DialogForm>
  );
}

function ProposalDetail({
  proposal,
  reload,
  setData,
}: {
  proposal: Proposal;
  reload: () => void;
  setData: (p: Proposal) => void;
}) {
  const { may, day } = useAccess();
  const clients = useClients();
  const client = clients.clients.find((item) => item.id === proposal.clientId);
  const canEdit = may('proposals', 'crm.quotations.update');
  const canSend = may('proposals', 'crm.quotations.share');
  const deposit = proposal.deposit;
  const depositPending = deposit?.status === 'pending';

  return (
    <div className="space-y-6">
      <PageHeader
        back={BACK}
        title={proposal.title}
        meta={<StatusBadge status={proposal.status} />}
        description={joined(
          proposal.number,
          `Version ${proposal.currentVersion}`,
          proposal.client.name,
        )}
        actions={
          <>
            {proposal.status === 'draft' && canEdit ? (
              <LinkButton href={`/proposals/${proposal.id}/edit`}>Edit</LinkButton>
            ) : null}
            {['draft', 'sent', 'viewed'].includes(proposal.status) && canSend ? (
              <SendAction<{ link: IssuedLink; proposal: Proposal }>
                path={`/proposals/${proposal.id}/send`}
                noun="proposal"
                email={client?.email ?? proposal.client.email}
                resend={proposal.status !== 'draft'}
                onSent={(result) => setData(result.proposal)}
              />
            ) : null}
            <PdfLink path={`/proposals/${proposal.id}/pdf`} />
          </>
        }
      />

      <div className="flex flex-wrap gap-2">
        {canEdit &&
        ['sent', 'viewed', 'rejected', 'expired', 'withdrawn'].includes(proposal.status) ? (
          <ConfirmAction
            label="Revise"
            title="Revise this proposal?"
            message="It goes back to a draft. Earlier links stop working, and the signed versions stay on record."
            onConfirm={async () =>
              setData(await post<Proposal>(`/proposals/${proposal.id}/revise`))
            }
          />
        ) : null}
        {canEdit && ['draft', 'sent', 'viewed'].includes(proposal.status) ? (
          <ConfirmAction
            label="Withdraw"
            title="Withdraw this proposal?"
            message="The client can no longer sign it. You can revise it later."
            danger
            onConfirm={async () =>
              setData(await post<Proposal>(`/proposals/${proposal.id}/withdraw`))
            }
          />
        ) : null}
      </div>

      {proposal.rejectedReason ? (
        <Panel title="Why the client declined">
          <Prose>{proposal.rejectedReason}</Prose>
        </Panel>
      ) : null}

      <Panel title="Details">
        <Facts
          items={[
            [
              'Client',
              <TextLink key="c" href={`/clients/${proposal.clientId}`}>
                {proposal.client.name}
              </TextLink>,
            ],
            ['Issued', day(proposal.issueDate)],
            ['Valid until', proposal.expiryDate ? day(proposal.expiryDate) : '—'],
            ['Sent', proposal.sentAt ? day(proposal.sentAt) : 'Not sent'],
            ['Signed', proposal.acceptedAt ? day(proposal.acceptedAt) : '—'],
            proposal.contractId
              ? [
                  'Contract',
                  <TextLink key="k" href={`/contracts/${proposal.contractId}`}>
                    Open contract
                  </TextLink>,
                ]
              : null,
            proposal.projectId
              ? [
                  'Project',
                  <TextLink key="p" href={`/projects/${proposal.projectId}`}>
                    Open project
                  </TextLink>,
                ]
              : null,
          ]}
        />
      </Panel>

      <Panel title="Items">
        <SavedLines
          currency={proposal.currency}
          lines={proposal.items.map((item) => ({
            id: item.id,
            name: item.name,
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discount: item.discountPercent,
            tax: item.taxRate,
            total: item.totalAmount,
          }))}
        />
        <Totals
          rows={[
            ['Subtotal', <Amount key="s" value={proposal.subtotal} currency={proposal.currency} />],
            proposal.discountTotal !== '0' && [
              'Discount',
              <Amount key="d" value={proposal.discountTotal} currency={proposal.currency} />,
            ],
            proposal.taxTotal !== '0' && [
              'Tax',
              <Amount key="t" value={proposal.taxTotal} currency={proposal.currency} />,
            ],
            ['Total', <Amount key="a" value={proposal.total} currency={proposal.currency} />, true],
            decimalInput(proposal.depositPercent, 2) !== '0' && [
              `Deposit (${decimalInput(proposal.depositPercent, 2)}%)`,
              deposit ? (
                <Amount key="dp" value={deposit.amount} currency={deposit.currency} />
              ) : (
                '—'
              ),
            ],
          ]}
        />
      </Panel>

      {deposit ? (
        <Panel
          title="Deposit"
          actions={
            <>
              {depositPending && may('invoices', 'finance.payments.create') ? (
                <RecordDeposit deposit={deposit} onDone={reload} />
              ) : null}
              {deposit.voucher && may('invoices', 'finance.payments.read') ? (
                <PdfLink
                  path={`/billing/receipt-vouchers/${deposit.voucher.id}/pdf`}
                  label="Receipt voucher"
                />
              ) : null}
            </>
          }
        >
          <Facts
            items={[
              ['Amount', <Amount key="a" value={deposit.amount} currency={deposit.currency} />],
              ['Status', <StatusBadge key="s" status={deposit.status} />],
              deposit.paidAt ? ['Paid', day(deposit.paidAt)] : null,
              deposit.voucher ? ['Voucher', deposit.voucher.number] : null,
            ]}
          />
          {depositPending ? (
            <Muted>The project can start once the deposit is recorded.</Muted>
          ) : null}
        </Panel>
      ) : null}

      {proposal.status === 'accepted' &&
      !proposal.projectId &&
      may('projects', 'delivery.projects.create', 'delivery.tasks.create') ? (
        <Panel title="Next step">
          {depositPending ? (
            <Muted>Record the deposit before starting the project.</Muted>
          ) : (
            <StartProject proposal={proposal} onDone={reload} />
          )}
        </Panel>
      ) : null}

      {[
        ['Scope', proposal.scope],
        ['Deliverables', proposal.deliverables],
        ['Not included', proposal.exclusions],
        ['Timeline', proposal.timeline],
        ['Terms', proposal.terms],
        ['Agreement', proposal.contractBody],
      ].map(([heading, body]) =>
        body ? (
          <Panel key={heading} title={heading!}>
            <Prose>{body}</Prose>
          </Panel>
        ) : null,
      )}

      <SignaturesPanel signatures={proposal.signatures} />
      <VersionsPanel versions={proposal.versions} />
    </div>
  );
}

export default function ProposalDetailPage() {
  const { id } = useParams<{ id: string }>();
  const resource = useApi<Proposal>(`/proposals/${encodeURIComponent(id)}`);
  return (
    <Gate area="proposals" title="Proposal" back={BACK}>
      <RecordPage resource={resource} noun="proposal" back={BACK}>
        {(proposal) => (
          <ProposalDetail proposal={proposal} reload={resource.reload} setData={resource.setData} />
        )}
      </RecordPage>
    </Gate>
  );
}
