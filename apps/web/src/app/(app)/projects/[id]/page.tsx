'use client';

import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@scaleos/ui';
import { useAccess, useClients, useMembers } from '@/components/flow/access';
import { SendAction } from '@/components/flow/documents';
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
  Prose,
  RecordPage,
  Row,
  Rows,
  SelectField,
  TextAreaField,
  TextField,
  TextLink,
  joined,
  statusOptions,
  useForm,
  type Errors,
} from '@/components/flow/kit';
import { ErrorBanner, PageHeader, StatusBadge } from '@/components/ui';
import { TASK_TRANSITIONS, fetchAll, humanize, optional, patch, post } from '@/lib/flow';
import type {
  BillingSettings,
  BillingSummary,
  ChangeOrder,
  Invoice,
  IssuedLink,
  Project,
  Task,
} from '@/lib/flow-types';
import { api } from '@/lib/api';
import { formatMinutes } from '@/lib/format';
import { isAmount } from '@/lib/money';
import { useAction, useApi, useResource } from '@/lib/use-resource';

const BACK = { href: '/projects', label: 'All projects' };
const PROJECT_NEXT: Record<string, string[]> = {
  planning: ['active', 'on_hold', 'cancelled'],
  not_started: ['active', 'on_hold', 'cancelled'],
  active: ['on_hold', 'at_risk', 'completed', 'cancelled'],
  on_hold: ['active', 'cancelled'],
  at_risk: ['active', 'on_hold', 'completed', 'cancelled'],
  completed: ['active'],
  cancelled: ['planning'],
};

function AddTask({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  return (
    <Opener label="Add task" icon="plus">
      {(close) => <AddTaskForm projectId={projectId} onDone={onDone} onClose={close} />}
    </Opener>
  );
}

function AddTaskForm({
  projectId,
  onDone,
  onClose,
}: {
  projectId: string;
  onDone: () => void;
  onClose: () => void;
}) {
  const { mode } = useAccess();
  const members = useMembers();
  const form = useForm({ title: '', assigneeUserId: '' });
  const onSubmit = form.submit(
    (): Errors => (form.values.title.trim() ? {} : { title: 'Give the task a title.' }),
    async () => {
      await post('/tasks', {
        title: form.values.title.trim(),
        projectId,
        assigneeUserId: form.values.assigneeUserId || null,
      });
      onDone();
      onClose();
    },
  );
  return (
    <DialogForm
      title="Add a task"
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Add task"
    >
      <TextField label="Title" required maxLength={240} {...form.bind('title')} />
      {mode === 'agency' && members.allowed ? (
        <SelectField
          label="Assignee (optional)"
          placeholder="Unassigned"
          options={members.options}
          {...form.bind('assigneeUserId')}
        />
      ) : null}
    </DialogForm>
  );
}

function TaskRow({ task, onChanged }: { task: Task; onChanged: () => void }) {
  const { may, mode, day } = useAccess();
  const members = useMembers();
  const action = useAction();
  const next = TASK_TRANSITIONS[task.status] ?? [];
  return (
    <Row
      title={task.title}
      meta={joined(
        members.nameOf(task.assigneeUserId),
        task.dueDate ? `Due ${day(task.dueDate)}` : null,
        task.blockedReason,
      )}
      aside={<StatusBadge status={task.status} />}
    >
      {action.error ? <ErrorBanner message={action.error} /> : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        {may('tasks', 'delivery.tasks.update') && next.length > 0 ? (
          <SelectField
            label={`Status of ${task.title}`}
            options={[{ value: task.status, label: humanize(task.status) }, ...statusOptions(next)]}
            value={task.status}
            onChange={(event) => {
              const status = event.target.value;
              if (status === task.status) return;
              void action.run(async () => {
                await post(`/tasks/${task.id}/status`, { status });
                onChanged();
              });
            }}
          />
        ) : null}
        {mode === 'agency' && members.allowed && may('tasks', 'delivery.tasks.assign') ? (
          <SelectField
            label={`Assignee for ${task.title}`}
            placeholder="Unassigned"
            options={members.options}
            value={task.assigneeUserId ?? ''}
            onChange={(event) => {
              void action.run(async () => {
                await post(`/tasks/${task.id}/assign`, {
                  assigneeUserId: event.target.value || null,
                });
                onChanged();
              });
            }}
          />
        ) : null}
      </div>
    </Row>
  );
}

function NewChange({ project, onDone }: { project: Project; onDone: () => void }) {
  return (
    <Opener label="New change request" icon="plus">
      {(close) => <ChangeForm project={project} onDone={onDone} onClose={close} />}
    </Opener>
  );
}

function ChangeForm({
  project,
  onDone,
  onClose,
}: {
  project: Project;
  onDone: () => void;
  onClose: () => void;
}) {
  const form = useForm({ title: '', description: '', amount: '', timelineDays: '0' });
  const onSubmit = form.submit(
    () => {
      const errors: Record<string, string> = {};
      if (!form.values.title.trim()) errors.title = 'Give the change a title.';
      if (!form.values.description.trim()) errors.description = 'Describe what changes.';
      if (!isAmount(form.values.amount)) errors.amount = 'Enter an amount like 1500.00.';
      if (!/^\d{1,4}$/.test(form.values.timelineDays))
        errors.timelineDays = 'Enter extra days as a whole number.';
      return errors;
    },
    async () => {
      await post('/change-orders', {
        projectId: project.id,
        title: form.values.title.trim(),
        description: form.values.description.trim(),
        amount: form.values.amount.trim(),
        timelineDays: Number(form.values.timelineDays),
      });
      onDone();
      onClose();
    },
  );
  return (
    <DialogForm
      title="New change request"
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Create"
    >
      <TextField label="Title" required maxLength={240} {...form.bind('title')} />
      <TextAreaField
        label="What changes"
        required
        maxLength={10000}
        {...form.bind('description')}
      />
      <TextField
        label={`Amount (${project.budgetCurrency})`}
        required
        inputMode="decimal"
        {...form.bind('amount')}
      />
      <TextField
        label="Extra days"
        inputMode="numeric"
        maxLength={4}
        {...form.bind('timelineDays')}
      />
    </DialogForm>
  );
}

function CreateInvoice({
  project,
  summary,
  onDone,
}: {
  project: Project;
  summary: BillingSummary;
  onDone: (invoice: Invoice) => void;
}) {
  return (
    <Opener label="Create invoice" variant="primary">
      {(close) => (
        <InvoiceForm project={project} summary={summary} onDone={onDone} onClose={close} />
      )}
    </Opener>
  );
}

function InvoiceForm({
  project,
  summary,
  onDone,
  onClose,
}: {
  project: Project;
  summary: BillingSummary;
  onDone: (invoice: Invoice) => void;
  onClose: () => void;
}) {
  const { sees } = useAccess();
  const settings = useResource(sees('tax') ? 'billing-settings' : null, (signal) =>
    optional(true, () => api<BillingSettings>('/billing/settings', { signal })),
  );
  const gstOn = Boolean(settings.data?.gstEnabled && sees('tax'));
  const [includeProposal, setIncludeProposal] = useState(
    Boolean(summary.proposal && !summary.proposal.invoiced),
  );
  const [includeChangeOrders, setIncludeChangeOrders] = useState(summary.changeOrders.length > 0);
  const [includeUnapprovedTime, setIncludeUnapprovedTime] = useState(false);
  const [taxRegime, setTaxRegime] = useState<'gst' | 'non_gst'>('non_gst');
  const form = useForm({ hourlyRate: '', dueDate: '' });
  const onSubmit = form.submit(
    (): Errors =>
      form.values.hourlyRate && !isAmount(form.values.hourlyRate)
        ? { hourlyRate: 'Enter a rate like 1000.00.' }
        : {},
    async () => {
      const invoice = await post<Invoice>(`/billing/projects/${project.id}/invoice`, {
        includeProposal,
        includeChangeOrders,
        includeUnapprovedTime,
        ...(form.values.hourlyRate.trim() ? { hourlyRate: form.values.hourlyRate.trim() } : {}),
        taxRegime: gstOn ? taxRegime : 'non_gst',
        ...(form.values.dueDate ? { dueDate: form.values.dueDate } : {}),
      });
      onDone(invoice);
      onClose();
    },
  );
  return (
    <DialogForm
      title="Create an invoice"
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Create draft"
    >
      {summary.proposal && !summary.proposal.invoiced ? (
        <CheckField
          label={`Include proposal ${summary.proposal.number}`}
          checked={includeProposal}
          onChange={(event) => setIncludeProposal(event.target.checked)}
        />
      ) : null}
      {summary.changeOrders.length > 0 ? (
        <CheckField
          label={`Include ${summary.changeOrders.length} approved change request${summary.changeOrders.length === 1 ? '' : 's'}`}
          checked={includeChangeOrders}
          onChange={(event) => setIncludeChangeOrders(event.target.checked)}
        />
      ) : null}
      <Muted>
        {formatMinutes(summary.approvedMinutes)} approved
        {summary.unapprovedMinutes > 0
          ? ` · ${formatMinutes(summary.unapprovedMinutes)} waiting for approval`
          : ''}
      </Muted>
      <TextField
        label="Hourly rate for time (optional)"
        inputMode="decimal"
        hint="Leave blank to skip time on this invoice."
        {...form.bind('hourlyRate')}
      />
      {summary.unapprovedMinutes > 0 ? (
        <CheckField
          label="Include time that is not approved yet"
          checked={includeUnapprovedTime}
          onChange={(event) => setIncludeUnapprovedTime(event.target.checked)}
        />
      ) : null}
      {gstOn ? (
        <SelectField
          label="Tax"
          options={[
            { value: 'non_gst', label: 'No GST' },
            { value: 'gst', label: 'GST' },
          ]}
          value={gstOn ? taxRegime : 'non_gst'}
          onChange={(event) => setTaxRegime(event.target.value as 'gst' | 'non_gst')}
        />
      ) : null}
      <TextField label="Due date (optional)" type="date" {...form.bind('dueDate')} />
    </DialogForm>
  );
}

function ProjectDetail({ project, reload }: { project: Project; reload: () => void }) {
  const router = useRouter();
  const { may, sees, day, mode } = useAccess();
  const clients = useClients();
  const members = useMembers();
  const action = useAction();
  const changes = useResource(sees('changeOrders') ? `changes-${project.id}` : null, (signal) =>
    fetchAll<ChangeOrder>('/change-orders', { projectId: project.id }, { signal }),
  );
  const billing = useApi<BillingSummary>(
    sees('invoices') ? `/billing/projects/${project.id}` : null,
  );
  const next = PROJECT_NEXT[project.status] ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        back={BACK}
        title={project.name}
        meta={<StatusBadge status={project.status} />}
        description={joined(
          project.code,
          clients.nameOf(project.clientId),
          `${project.progress.percent}% done`,
        )}
        actions={
          billing.data && may('invoices', 'finance.invoices.create') ? (
            <CreateInvoice
              project={project}
              summary={billing.data}
              onDone={(invoice) => router.push(`/money/${invoice.id}`)}
            />
          ) : null
        }
      />
      {action.error ? <ErrorBanner message={action.error} /> : null}
      <Panel title="Details">
        <Facts
          items={[
            project.clientId
              ? [
                  'Client',
                  <TextLink key="c" href={`/clients/${project.clientId}`}>
                    {clients.nameOf(project.clientId) ?? 'Client'}
                  </TextLink>,
                ]
              : ['Client', 'None'],
            ['Starts', project.startDate ? day(project.startDate) : '—'],
            ['Target end', project.targetEndDate ? day(project.targetEndDate) : '—'],
            ['Priority', humanize(project.priority)],
            mode === 'agency'
              ? [
                  'Team',
                  project.members.map((member) => members.nameOf(member.userId)).join(', ') || '—',
                ]
              : null,
          ]}
        />
        {project.description ? <Prose>{project.description}</Prose> : null}
        {may('projects', 'delivery.projects.update') && next.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {next.map((status) => (
              <Button
                key={status}
                variant="secondary"
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    await patch(`/projects/${project.id}`, { status });
                    reload();
                  })
                }
              >
                Mark {humanize(status).toLowerCase()}
              </Button>
            ))}
          </div>
        ) : null}
      </Panel>

      <Panel
        title="Tasks"
        actions={
          may('tasks', 'delivery.tasks.create') ? (
            <AddTask projectId={project.id} onDone={reload} />
          ) : null
        }
        flush
      >
        {project.tasks.length === 0 ? (
          <div className="p-4">
            <Muted>No tasks yet.</Muted>
          </div>
        ) : (
          <Rows label="Tasks">
            {project.tasks.map((task) => (
              <TaskRow key={task.id} task={task} onChanged={reload} />
            ))}
          </Rows>
        )}
      </Panel>

      {sees('changeOrders') ? (
        <Panel
          title="Change requests"
          actions={
            may('changeOrders', 'delivery.projects.update') && project.clientId ? (
              <NewChange project={project} onDone={() => changes.reload()} />
            ) : null
          }
          flush
        >
          {!changes.data ? (
            <div className="p-4">
              <Muted>{changes.error ? 'We couldn’t load change requests.' : 'Loading…'}</Muted>
            </div>
          ) : changes.data.length === 0 ? (
            <div className="p-4">
              <Muted>No change requests yet.</Muted>
            </div>
          ) : (
            <Rows label="Change requests">
              {changes.data.map((change) => (
                <Row
                  key={change.id}
                  title={change.title}
                  meta={joined(
                    change.number,
                    change.timelineDays ? `${change.timelineDays} extra days` : null,
                  )}
                  aside={
                    <>
                      <Amount
                        value={change.amount}
                        currency={change.currency}
                        className="font-semibold text-text"
                      />
                      <StatusBadge status={change.status} />
                    </>
                  }
                >
                  <div className="flex flex-wrap gap-2">
                    {(change.status === 'draft' || change.status === 'sent') &&
                    may('changeOrders', 'delivery.projects.update') ? (
                      <SendAction<{ link: IssuedLink; changeOrder: ChangeOrder }>
                        path={`/change-orders/${change.id}/send`}
                        noun="change request"
                        resend={change.status === 'sent'}
                        small
                        onSent={() => changes.reload()}
                      />
                    ) : null}
                    {(change.status === 'draft' || change.status === 'sent') &&
                    may('changeOrders', 'delivery.projects.update') ? (
                      <ConfirmAction
                        label="Cancel"
                        small
                        danger
                        title="Cancel this change request?"
                        message="The client will no longer be able to sign it."
                        onConfirm={async () => {
                          await post(`/change-orders/${change.id}/cancel`);
                          changes.reload();
                        }}
                      />
                    ) : null}
                  </div>
                </Row>
              ))}
            </Rows>
          )}
        </Panel>
      ) : null}

      {billing.data ? (
        <Panel title="Still to invoice">
          <Facts
            items={[
              billing.data.proposal
                ? [
                    'Proposal',
                    billing.data.proposal.invoiced
                      ? 'Already invoiced'
                      : billing.data.proposal.number,
                  ]
                : null,
              ['Approved time', formatMinutes(billing.data.approvedMinutes)],
              ['Change requests', String(billing.data.changeOrders.length)],
            ]}
          />
        </Panel>
      ) : null}
    </div>
  );
}

export default function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const resource = useApi<Project>(`/projects/${encodeURIComponent(id)}`);
  return (
    <Gate area="projects" title="Project" back={BACK}>
      <RecordPage resource={resource} noun="project" back={BACK}>
        {(project) => <ProjectDetail project={project} reload={resource.reload} />}
      </RecordPage>
    </Gate>
  );
}
