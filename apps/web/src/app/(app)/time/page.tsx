'use client';

import { useState } from 'react';
import { Button } from '@scaleos/ui';
import { useAccess } from '@/components/flow/access';
import {
  ConfirmAction,
  Gate,
  ListView,
  Panel,
  Row,
  SelectField,
  TextField,
  joined,
  statusOptions,
} from '@/components/flow/kit';
import { ErrorBanner, LinkButton, PageHeader, StatusBadge } from '@/components/ui';
import { fetchAll, isRunningTimer, post } from '@/lib/flow';
import { TIME_STATUSES, type ProjectRow, type TimeEntry, type TimeSummary } from '@/lib/flow-types';
import { formatMinutes } from '@/lib/format';
import { useAction, useApi, useResource } from '@/lib/use-resource';

function TimerPanel({ onChanged }: { onChanged: () => void }) {
  const { may } = useAccess();
  const action = useAction();
  const running = useResource('running-timer', async (signal) => {
    const entries = await fetchAll<TimeEntry>(
      '/time-entries',
      { running: 'true' },
      { signal, pageSize: 100 },
    );
    return entries.find((entry) => isRunningTimer(entry)) ?? null;
  });
  const projects = useResource(
    may('time', 'delivery.time.create') ? 'timer-projects' : null,
    (signal) => fetchAll<ProjectRow>('/projects', {}, { signal }),
  );
  const [projectId, setProjectId] = useState('');
  const [description, setDescription] = useState('');
  if (!may('time', 'delivery.time.create')) return null;
  const current = running.data;
  return (
    <Panel title="Timer">
      {action.error ? <ErrorBanner message={action.error} /> : null}
      {current ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-text">
            Running{current.description ? `: ${current.description}` : ''}. Started{' '}
            {new Date(current.startedAt ?? '').toLocaleTimeString()}.
          </p>
          <Button
            variant="danger"
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                await post(`/time-entries/${current.id}/timer/stop`, {});
                running.reload();
                onChanged();
              })
            }
          >
            Stop timer
          </Button>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <SelectField
            label="Project"
            placeholder="Choose a project"
            options={(projects.data ?? []).map((project) => ({
              value: project.id,
              label: project.name,
            }))}
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
          />
          <TextField
            label="What you’re doing (optional)"
            maxLength={2000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <Button
            disabled={!projectId || action.busy}
            onClick={() =>
              void action.run(async () => {
                await post('/time-entries/timer/start', {
                  projectId,
                  description: description.trim() || null,
                });
                running.reload();
                onChanged();
              })
            }
          >
            Start timer
          </Button>
        </div>
      )}
    </Panel>
  );
}

export default function TimePage() {
  const { may, day, userId } = useAccess();
  const summary = useApi<TimeSummary>('/time-entries/summary');
  const [tick, setTick] = useState(0);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Time"
        description="Track hours, then submit them for approval."
        actions={
          may('time', 'delivery.time.create') ? (
            <LinkButton href="/time/new" icon="plus">
              Log time
            </LinkButton>
          ) : null
        }
      />
      <Gate area="time" title="Time">
        <TimerPanel onChanged={() => setTick((value) => value + 1)} />
        {summary.data ? (
          <p className="text-sm text-text-muted">
            {formatMinutes(summary.data.totalMinutes)} logged ·{' '}
            {formatMinutes(summary.data.billableMinutes)} billable ·{' '}
            {formatMinutes(summary.data.pendingMinutes)} waiting for approval
          </p>
        ) : null}
        <ListView<TimeEntry>
          key={tick}
          path="/time-entries"
          noun="entry"
          label="Time entries"
          filter={{ options: statusOptions(TIME_STATUSES) }}
          empty={{
            icon: 'time',
            title: 'No time logged yet',
            description: 'Start the timer or add a manual entry.',
          }}
          render={(entry) => (
            <Row
              title={entry.description || 'Time entry'}
              meta={joined(
                day(entry.workDate),
                formatMinutes(entry.durationMinutes),
                entry.billable ? 'Billable' : 'Not billable',
              )}
              aside={<StatusBadge status={isRunningTimer(entry) ? 'in_progress' : entry.status} />}
            >
              <div className="flex flex-wrap gap-2">
                {entry.status === 'draft' &&
                !isRunningTimer(entry) &&
                entry.userId === userId &&
                may('time', 'delivery.time.create') ? (
                  <ConfirmAction
                    label="Submit"
                    small
                    title="Submit this time?"
                    message="It goes to whoever approves time in this workspace."
                    onConfirm={async () => {
                      await post(`/time-entries/${entry.id}/submit`);
                      setTick((value) => value + 1);
                    }}
                  />
                ) : null}
                {entry.status === 'submitted' && may('time', 'delivery.time.approve') ? (
                  <>
                    <ConfirmAction
                      label="Approve"
                      small
                      title="Approve this time?"
                      message="Approved time can go on an invoice."
                      onConfirm={async () => {
                        await post(`/time-entries/${entry.id}/approve`);
                        setTick((value) => value + 1);
                      }}
                    />
                    <ConfirmAction
                      label="Reject"
                      small
                      danger
                      reason={2000}
                      title="Reject this time?"
                      message="The person who logged it can see your reason."
                      onConfirm={async (reason) => {
                        await post(`/time-entries/${entry.id}/reject`, { reason });
                        setTick((value) => value + 1);
                      }}
                    />
                  </>
                ) : null}
              </div>
              {entry.rejectionReason ? (
                <p className="text-sm text-text-muted">{entry.rejectionReason}</p>
              ) : null}
            </Row>
          )}
        />
      </Gate>
    </div>
  );
}
