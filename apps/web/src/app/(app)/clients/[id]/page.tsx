'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { buttonClassName } from '@scaleos/ui';
import { FollowUpPanel } from '@/components/flow/FollowUpPanel';
import { useAccess } from '@/components/flow/access';
import { ClientFields, validateClient, type ClientValues } from '@/components/flow/ClientForm';
import {
  Amount,
  ConfirmAction,
  DialogForm,
  Facts,
  Gate,
  Muted,
  Opener,
  Panel,
  Prose,
  RecordPage,
  Row,
  Rows,
  TextLink,
  joined,
} from '@/components/flow/kit';
import { Icon } from '@/components/icons';
import { PageHeader, StatTile, StatusBadge, Tabs } from '@/components/ui';
import { fetchAll, optional, patch, post } from '@/lib/flow';
import type { Client, InvoiceRow, ProjectRow, ProposalRow } from '@/lib/flow-types';
import { initials } from '@/lib/format';
import { clientMoney, invoiceDisplayStatus } from '@/lib/money-path';
import { useApi, useResource } from '@/lib/use-resource';

const BACK = { href: '/clients', label: 'All clients' };

function EditClient({ client, onSaved }: { client: Client; onSaved: (client: Client) => void }) {
  return (
    <Opener label="Edit" icon="note">
      {(close) => <EditClientForm client={client} onSaved={onSaved} onClose={close} />}
    </Opener>
  );
}

function EditClientForm({
  client,
  onSaved,
  onClose,
}: {
  client: Client;
  onSaved: (client: Client) => void;
  onClose: () => void;
}) {
  const initial: ClientValues = {
    name: client.name,
    contactName: client.contactName ?? '',
    email: client.email ?? '',
    phone: client.phone ?? '',
    website: client.website ?? '',
    industry: client.industry ?? '',
    address: client.address ?? '',
    notes: client.notes ?? '',
    status: client.status === 'archived' ? 'active' : client.status,
    gstin: client.gstin ?? '',
    stateCode: client.stateCode ?? '',
  };
  const [values, setValues] = useState(initial);
  const [isExport, setIsExport] = useState(client.isExport);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bind = (key: keyof ClientValues & string) => ({
    value: values[key] ?? '',
    error: errors[key],
    onChange: (event: { target: { value: string } }) =>
      setValues((prev) => ({ ...prev, [key]: event.target.value })),
  });
  return (
    <DialogForm
      title="Edit client"
      wide
      onClose={onClose}
      error={formError}
      busy={busy}
      submitLabel="Save changes"
      onSubmit={(event) => {
        event.preventDefault();
        const next = validateClient(values);
        setErrors(next);
        if (Object.keys(next).length > 0) return setFormError('Check the highlighted fields.');
        setBusy(true);
        patch<Client>(`/clients/${client.id}`, {
          name: values.name.trim(),
          contactName: values.contactName.trim() || null,
          email: values.email.trim() || null,
          phone: values.phone.trim() || null,
          website: values.website.trim() || null,
          industry: values.industry.trim() || null,
          address: values.address.trim() || null,
          notes: values.notes.trim() || null,
          status: values.status,
          gstin: values.gstin.trim() || null,
          stateCode: values.stateCode.trim() || null,
          isExport,
        })
          .then((saved) => {
            onSaved(saved);
            onClose();
          })
          .catch((error: unknown) =>
            setFormError(error instanceof Error ? error.message : 'Could not save.'),
          )
          .finally(() => setBusy(false));
      }}
    >
      <ClientFields bind={bind} isExport={isExport} onExport={setIsExport} withStatus />
    </DialogForm>
  );
}

function ClientDetail({
  client,
  reload,
  setData,
}: {
  client: Client;
  reload: () => void;
  setData: (client: Client) => void;
}) {
  const { sees, may, currency, day } = useAccess();
  const [now] = useState(() => new Date());
  const related = useResource(`related-${client.id}`, async (signal) => {
    const [invoices, proposals, projects] = await Promise.all([
      optional(sees('invoices'), () =>
        fetchAll<InvoiceRow>(
          '/finance/invoices',
          { clientId: client.id },
          { signal, pageSize: 200 },
        ),
      ),
      optional(sees('proposals'), () =>
        fetchAll<ProposalRow>('/proposals', { clientId: client.id }, { signal }),
      ),
      optional(sees('projects'), () =>
        fetchAll<ProjectRow>('/projects', { clientId: client.id }, { signal }),
      ),
    ]);
    return { invoices, proposals, projects };
  });
  const invoices = related.data?.invoices ?? null;
  const money = invoices ? clientMoney(invoices, client.id, currency, now) : null;
  const openProjects = related.data?.projects?.filter(
    (project) => !['completed', 'cancelled', 'archived'].includes(project.status),
  );
  const firstName = client.contactName?.split(' ')[0];

  const overview = (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="space-y-6 lg:col-span-3">
        <Panel title="Contact">
          {client.contactName || client.email || client.phone ? (
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-bold text-primary"
              >
                {initials(client.contactName ?? client.name)}
              </span>
              <div className="min-w-0 space-y-1">
                <p className="font-semibold text-text">{client.contactName ?? 'Main contact'}</p>
                {client.email ? (
                  <a
                    href={`mailto:${client.email}`}
                    className="flex min-h-11 items-center gap-1.5 break-all text-sm font-medium text-primary hover:underline sm:min-h-0"
                  >
                    <Icon name="mail" className="h-4 w-4 shrink-0" />
                    {client.email}
                  </a>
                ) : null}
                {client.phone ? (
                  <a
                    href={`tel:${client.phone.replace(/\s+/g, '')}`}
                    className="flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary hover:underline sm:min-h-0"
                  >
                    <Icon name="phone" className="h-4 w-4 shrink-0" />
                    {client.phone}
                  </a>
                ) : null}
              </div>
            </div>
          ) : (
            <Muted>No contact details yet.</Muted>
          )}
        </Panel>
        <Panel title="Billing details">
          <Facts
            items={[
              ['Address', client.address ?? '—'],
              ['GSTIN', client.gstin ?? '—'],
              ['State code', client.stateCode ?? '—'],
              ['Export client', client.isExport ? 'Yes' : 'No'],
              ['Website', client.website ?? '—'],
              ['Client since', day(client.createdAt)],
            ]}
          />
        </Panel>
      </div>
      <div className="lg:col-span-2">
        <FollowUpPanel
          kind="client"
          id={client.id}
          assignedToUserId={client.assignedToUserId}
          nextFollowUpAt={client.nextFollowUpAt}
          note={client.followUpNote}
          status={client.status}
          canEdit={may('clients', 'crm.companies.update')}
          onSaved={reload}
        />
        <Panel title="Notes">
          {client.notes ? <Prose>{client.notes}</Prose> : <Muted>No notes yet.</Muted>}
        </Panel>
      </div>
    </div>
  );

  const moneyTab = (
    <div className="space-y-6">
      <Panel title="Invoices" flush>
        {!invoices ? (
          <div className="p-4">
            <Muted>Invoices aren’t available to you.</Muted>
          </div>
        ) : invoices.length === 0 ? (
          <div className="p-4">
            <Muted>No invoices for this client yet.</Muted>
          </div>
        ) : (
          <Rows label={`Invoices for ${client.name}`}>
            {invoices.map((invoice) => (
              <Row
                key={invoice.id}
                title={invoice.invoiceNumber}
                href={`/money/${invoice.id}`}
                meta={joined(`Issued ${day(invoice.issueDate)}`, `Due ${day(invoice.dueDate)}`)}
                aside={
                  <>
                    <Amount
                      value={invoice.total}
                      currency={invoice.currency}
                      className="font-semibold text-text"
                    />
                    <StatusBadge status={invoiceDisplayStatus(invoice, now)} />
                  </>
                }
              />
            ))}
          </Rows>
        )}
      </Panel>
      <Panel title="Proposals" flush>
        {!related.data?.proposals ? (
          <div className="p-4">
            <Muted>Proposals aren’t available to you.</Muted>
          </div>
        ) : related.data.proposals.length === 0 ? (
          <div className="p-4">
            <Muted>No proposals for this client yet.</Muted>
          </div>
        ) : (
          <Rows label="Proposals">
            {related.data.proposals.map((proposal) => (
              <Row
                key={proposal.id}
                title={proposal.title}
                href={`/proposals/${proposal.id}`}
                meta={joined(
                  proposal.number,
                  proposal.acceptedAt
                    ? `Signed ${day(proposal.acceptedAt)}`
                    : proposal.sentAt
                      ? `Sent ${day(proposal.sentAt)}`
                      : null,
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
            ))}
          </Rows>
        )}
      </Panel>
    </div>
  );

  const work = (
    <Panel title="Projects" flush>
      {!related.data?.projects ? (
        <div className="p-4">
          <Muted>Projects aren’t available to you.</Muted>
        </div>
      ) : related.data.projects.length === 0 ? (
        <div className="p-4">
          <Muted>No projects for this client yet.</Muted>
        </div>
      ) : (
        <Rows label="Projects">
          {related.data.projects.map((project) => (
            <Row
              key={project.id}
              title={project.name}
              href={`/projects/${project.id}`}
              meta={joined(
                project.code,
                `${project.progress.completedTasks} of ${project.progress.totalTasks} tasks done`,
              )}
              aside={<StatusBadge status={project.status} />}
            />
          ))}
        </Rows>
      )}
    </Panel>
  );

  return (
    <div className="space-y-8">
      <PageHeader
        back={BACK}
        title={client.name}
        meta={<StatusBadge status={client.archivedAt ? 'archived' : client.status} />}
        description={joined(client.industry, `Client since ${day(client.createdAt)}`)}
        actions={
          <>
            {client.email ? (
              <a href={`mailto:${client.email}`} className={buttonClassName()}>
                <Icon name="mail" className="h-4 w-4" />
                Email {firstName ?? 'client'}
              </a>
            ) : null}
            {may('clients', 'crm.companies.update') && !client.archivedAt ? (
              <EditClient client={client} onSaved={setData} />
            ) : null}
            {may('clients', 'crm.companies.delete') ? (
              client.archivedAt ? (
                <ConfirmAction
                  label="Restore"
                  title="Restore this client?"
                  message="They’ll show up in your client list again."
                  onConfirm={async () => {
                    await post(`/clients/${client.id}/restore`);
                    reload();
                  }}
                />
              ) : (
                <ConfirmAction
                  label="Archive"
                  title="Archive this client?"
                  message="Archived clients are hidden from lists and can’t receive new work. You can restore them later."
                  danger
                  onConfirm={async () => {
                    await post(`/clients/${client.id}/archive`);
                    reload();
                  }}
                />
              )
            ) : null}
          </>
        }
      />

      {client.archivedAt ? (
        <p
          role="status"
          className="rounded-md border border-border bg-surface-subtle px-4 py-3 text-sm text-text-muted"
        >
          This client is archived.
        </p>
      ) : null}

      <section aria-label="Summary" className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        <StatTile
          label="Owes you"
          tone={
            money && money.overdue > 0n ? 'overdue' : money && money.owed > 0n ? 'due' : 'neutral'
          }
          value={money ? <Amount value={money.owed} /> : '—'}
          hint={
            money && money.overdue > 0n ? (
              <span className="font-semibold text-overdue">
                Includes <Amount value={money.overdue} /> overdue
              </span>
            ) : money ? (
              'Nothing overdue'
            ) : (
              'Invoices aren’t available to you'
            )
          }
        />
        <StatTile
          label="Paid in the last 12 months"
          tone="paid"
          value={money ? <Amount value={money.paidLast12Months} /> : '—'}
        />
        <div className="col-span-2 sm:col-span-1">
          <StatTile
            label="Open projects"
            tone="primary"
            value={<span className="tabular-nums">{openProjects ? openProjects.length : '—'}</span>}
            hint={
              related.data?.proposals ? `${related.data.proposals.length} proposals` : undefined
            }
          />
        </div>
      </section>

      {client.sourceLeadId ? (
        <p className="text-sm text-text-muted">
          Came from a <TextLink href="/leads">lead</TextLink>.
        </p>
      ) : null}

      <Tabs
        label="Client details"
        tabs={[
          { id: 'overview', label: 'Overview', content: overview },
          { id: 'money', label: 'Money', content: moneyTab },
          { id: 'work', label: 'Work', content: work },
        ]}
      />
    </div>
  );
}

export default function ClientDetailPage() {
  const { id } = useParams<{ id: string }>();
  const resource = useApi<Client>(`/clients/${encodeURIComponent(id)}`);
  return (
    <Gate area="clients" title="Client" back={BACK}>
      <RecordPage resource={resource} noun="client" back={BACK}>
        {(client) => (
          <ClientDetail client={client} reload={resource.reload} setData={resource.setData} />
        )}
      </RecordPage>
    </Gate>
  );
}
