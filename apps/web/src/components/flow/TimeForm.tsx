'use client';

import { useRouter } from 'next/navigation';
import { fetchAll, parseDuration, post } from '@/lib/flow';
import type { ProjectRow, Task } from '@/lib/flow-types';
import { localDayKey } from '@/lib/format';
import { useResource } from '@/lib/use-resource';
import {
  FormPage,
  Grid,
  Panel,
  SelectField,
  TextAreaField,
  TextField,
  useForm,
  type Errors,
} from './kit';

export function TimeForm({ projectId }: { projectId?: string }) {
  const router = useRouter();
  const projects = useResource('time-projects', (signal) =>
    fetchAll<ProjectRow>('/projects', {}, { signal }),
  );
  const form = useForm({
    projectId: projectId ?? '',
    taskId: '',
    workDate: localDayKey(new Date()),
    hours: '1',
    minutes: '0',
    description: '',
    billable: 'yes',
  });
  const tasks = useResource(
    form.values.projectId ? `tasks-${form.values.projectId}` : null,
    (signal) => fetchAll<Task>('/tasks', { projectId: form.values.projectId }, { signal }),
  );
  const onSubmit = form.submit(
    () => {
      const errors: Errors = {};
      if (!form.values.projectId) errors.projectId = 'Choose a project.';
      if (!form.values.workDate) errors.workDate = 'Choose the day you worked.';
      if (parseDuration(form.values.hours, form.values.minutes) === null) {
        errors.hours = 'Enter between 1 minute and 24 hours.';
      }
      return errors;
    },
    async () => {
      await post('/time-entries', {
        projectId: form.values.projectId,
        taskId: form.values.taskId || null,
        workDate: form.values.workDate,
        durationMinutes: parseDuration(form.values.hours, form.values.minutes),
        description: form.values.description.trim() || null,
        billable: form.values.billable === 'yes',
      });
      router.push('/time');
    },
  );
  return (
    <FormPage
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Save time"
      cancelHref="/time"
    >
      <Panel title="Time entry">
        <Grid>
          <SelectField
            label="Project"
            required
            placeholder="Choose a project"
            options={(projects.data ?? []).map((project) => ({
              value: project.id,
              label: project.name,
            }))}
            {...form.bind('projectId')}
          />
          <SelectField
            label="Task (optional)"
            placeholder="No task"
            options={(tasks.data ?? []).map((task) => ({ value: task.id, label: task.title }))}
            {...form.bind('taskId')}
          />
          <TextField label="Date" type="date" required {...form.bind('workDate')} />
          <TextField label="Hours" inputMode="numeric" maxLength={2} {...form.bind('hours')} />
          <TextField label="Minutes" inputMode="numeric" maxLength={2} {...form.bind('minutes')} />
          <SelectField
            label="Billable"
            options={[
              { value: 'yes', label: 'Yes' },
              { value: 'no', label: 'No' },
            ]}
            {...form.bind('billable')}
          />
        </Grid>
        <TextAreaField
          label="What you did (optional)"
          maxLength={2000}
          {...form.bind('description')}
        />
      </Panel>
    </FormPage>
  );
}
