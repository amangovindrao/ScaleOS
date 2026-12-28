'use client';

import { useParams, useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { buttonClassName } from '@scaleon/ui';
import { Icon, type IconName } from '@/components/icons';
import { useSession } from '@/components/SessionProvider';
import { useWorkspace } from '@/components/WorkspaceProvider';
import {
  EmptyState,
  ErrorState,
  LinkButton,
  Money,
  NoAccess,
  PageHeader,
  SampleDataTag,
  Skeleton,
  StatTile,
  StatusBadge,
  Tabs,
} from '@/components/ui';
import { SampleLoadError, useDemoState } from '@/lib/demo-state';
import { formatShortDate, initials, plural, relativeDay } from '@/lib/format';
import { clientMoney, type SampleActivity } from '@/lib/sample-data';
import { sampleNow, useSampleWorld } from '@/lib/sample-store';

const ACTIVITY_ICONS: Record<SampleActivity['kind'], IconName> = {
  email: 'mail',
  call: 'phone',
  invoice: 'money',
  payment: 'check',
  proposal: 'proposals',
  note: 'note',
};

export default function ClientDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useSession();
  const { currency, locale } = useWorkspace();
  const demo = useDemoState();
  const world = useSampleWorld();
  const now = sampleNow();
  const client = world.clients.find((item) => item.id === params.id) ?? null;

  const data = useMemo(() => {
    if (!client) return null;
    return {
      money: clientMoney(world, client.id, now),
      invoices: world.invoices
        .filter((invoice) => invoice.clientId === client.id)
        .sort((a, b) => b.issuedOn.localeCompare(a.issuedOn)),
      proposals: world.proposals.filter((proposal) => proposal.clientId === client.id),
      activity: world.activities
        .filter((entry) => entry.clientId === client.id)
        .sort((a, b) => b.at.localeCompare(a.at)),
    };
  }, [client, world, now]);

  const back = { href: '/clients', label: 'All clients' };

  if (!can('crm.companies.read')) {
    return (
      <div className="space-y-6">
        <PageHeader title="Client" back={back} />
        <NoAccess what="clients" role="Account & Client Manager" />
      </div>
    );
  }

  if (demo === 'loading') {
    return (
      <div className="space-y-6" role="status" aria-label="Loading client">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-10 w-72" />
        <div className="grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (demo === 'error') {
    return (
      <div className="space-y-6">
        <PageHeader title="Client" back={back} />
        <ErrorState
          title="We couldn’t load this client"
          error={new SampleLoadError()}
          onRetry={() => router.replace(`/clients/${params.id}`)}
        />
      </div>
    );
  }

  if (!client || !data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Client not found" back={back} />
        <EmptyState
          icon="clients"
          title="We couldn’t find that client"
          description="It may have been removed, or the link is wrong. Sample clients you added disappear when the page reloads."
          action={<LinkButton href="/clients">See all clients</LinkButton>}
        />
      </div>
    );
  }

  const contact = client.contacts[0];
  const contactFirstName = contact?.name.split(' ')[0];
  const owedTone = data.money.overdue > 0 ? 'overdue' : data.money.owed > 0 ? 'due' : 'neutral';

  const overview = (
    <div className="grid gap-6 lg:grid-cols-5">
      <section aria-labelledby="contacts-heading" className="lg:col-span-3">
        <h2 id="contacts-heading" className="text-lg font-semibold text-text">
          Contacts
        </h2>
        {client.contacts.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-border-strong/70 px-4 py-6 text-center text-sm text-text-muted">
            No contacts yet.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border rounded-lg border border-border bg-surface">
            {client.contacts.map((person) => (
              <li
                key={person.id}
                className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:gap-3"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-bold text-primary"
                  >
                    {initials(person.name)}
                  </span>
                  <div className="min-w-0">
                    <p className="font-semibold text-text">{person.name}</p>
                    <p className="text-sm text-text-muted">{person.role}</p>
                  </div>
                </div>
                <div className="flex flex-col text-sm sm:flex-row sm:flex-wrap sm:gap-x-4 sm:gap-y-1">
                  {person.email ? (
                    <a
                      href={`mailto:${person.email}`}
                      className="inline-flex min-h-11 items-center gap-1.5 break-all font-medium text-primary hover:underline sm:min-h-0"
                    >
                      <Icon name="mail" className="h-4 w-4 shrink-0" />
                      {person.email}
                    </a>
                  ) : null}
                  {person.phone ? (
                    <a
                      href={`tel:${person.phone.replace(/\s+/g, '')}`}
                      className="inline-flex min-h-11 items-center gap-1.5 font-medium text-primary hover:underline sm:min-h-0"
                    >
                      <Icon name="phone" className="h-4 w-4 shrink-0" />
                      {person.phone}
                    </a>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="notes-heading" className="lg:col-span-2">
        <h2 id="notes-heading" className="text-lg font-semibold text-text">
          Notes
        </h2>
        <p className="mt-3 rounded-lg border border-border bg-surface p-4 text-sm text-text">
          {client.notes ?? 'No notes yet.'}
        </p>
      </section>
    </div>
  );

  const money = (
    <div className="space-y-8">
      <section aria-labelledby="invoices-heading">
        <h2 id="invoices-heading" className="text-lg font-semibold text-text">
          Invoices
        </h2>
        {data.invoices.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-border-strong/70 px-4 py-6 text-center text-sm text-text-muted">
            No invoices for this client yet.
          </p>
        ) : (
          <div className="mt-3 overflow-hidden rounded-lg border border-border bg-surface">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Invoices for {client.name}</caption>
              <thead className="bg-surface-subtle text-xs font-semibold uppercase tracking-wider text-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    Invoice
                  </th>
                  <th scope="col" className="hidden px-4 py-3 sm:table-cell">
                    Sent
                  </th>
                  <th scope="col" className="hidden px-4 py-3 sm:table-cell">
                    Due
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Amount
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="px-4 py-3 font-semibold text-text">{invoice.number}</td>
                    <td className="hidden px-4 py-3 text-text-muted sm:table-cell">
                      {formatShortDate(invoice.issuedOn, locale)}
                    </td>
                    <td className="hidden px-4 py-3 text-text-muted sm:table-cell">
                      {formatShortDate(invoice.dueOn, locale)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Money
                        amount={invoice.amount}
                        currency={currency}
                        locale={locale}
                        className="font-semibold text-text"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={invoice.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section aria-labelledby="proposals-heading">
        <h2 id="proposals-heading" className="text-lg font-semibold text-text">
          Proposals
        </h2>
        {data.proposals.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-border-strong/70 px-4 py-6 text-center text-sm text-text-muted">
            No proposals for this client yet.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border rounded-lg border border-border bg-surface">
            {data.proposals.map((proposal) => (
              <li
                key={proposal.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-text">{proposal.title}</p>
                  <p className="text-xs text-text-muted">
                    {proposal.status === 'signed' && proposal.signedOn
                      ? `Signed ${relativeDay(new Date(proposal.signedOn), now)}`
                      : `Sent ${relativeDay(new Date(proposal.sentOn), now)}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={proposal.status} />
                  <Money
                    amount={proposal.amount}
                    currency={currency}
                    locale={locale}
                    className="font-semibold text-text"
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );

  const activity =
    data.activity.length === 0 ? (
      <p className="rounded-lg border border-dashed border-border-strong/70 px-4 py-6 text-center text-sm text-text-muted">
        Nothing has happened with this client yet.
      </p>
    ) : (
      <ol className="space-y-1">
        {data.activity.map((entry) => (
          <li key={entry.id} className="flex items-start gap-3 rounded-lg px-2 py-2.5">
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-subtle text-text-muted"
            >
              <Icon name={ACTIVITY_ICONS[entry.kind]} className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-sm text-text">{entry.text}</p>
              <p className="text-xs text-text-muted">
                <time dateTime={entry.at}>{relativeDay(new Date(entry.at), now)}</time>
              </p>
            </div>
          </li>
        ))}
      </ol>
    );

  return (
    <div className="space-y-8">
      <PageHeader
        back={back}
        title={client.name}
        meta={
          <>
            <StatusBadge status={client.status} />
            <SampleDataTag />
          </>
        }
        description={`${client.industry} · ${client.city} · Client since ${formatShortDate(client.since, locale)}`}
        actions={
          contact?.email ? (
            <a href={`mailto:${contact.email}`} className={buttonClassName()}>
              <Icon name="mail" className="h-4 w-4" />
              Email {contactFirstName}
            </a>
          ) : null
        }
      />

      <section aria-label="Summary" className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        <StatTile
          label="Owes you"
          tone={owedTone}
          value={<Money amount={data.money.owed} currency={currency} locale={locale} />}
          hint={
            data.money.overdue > 0 ? (
              <span className="font-semibold text-overdue">
                Includes <Money amount={data.money.overdue} currency={currency} locale={locale} />{' '}
                overdue
              </span>
            ) : (
              'Nothing overdue'
            )
          }
        />
        <StatTile
          label="Paid in the last 12 months"
          tone="paid"
          value={<Money amount={data.money.paidLast12Months} currency={currency} locale={locale} />}
        />
        <div className="col-span-2 sm:col-span-1">
          <StatTile
            label="Open projects"
            tone="primary"
            value={<span className="tabular-nums">{client.openProjects}</span>}
            hint={plural(data.proposals.length, 'proposal')}
          />
        </div>
      </section>

      <Tabs
        label="Client details"
        tabs={[
          { id: 'overview', label: 'Overview', content: overview },
          { id: 'money', label: 'Money', content: money },
          { id: 'activity', label: 'Activity', content: activity },
        ]}
      />
    </div>
  );
}
