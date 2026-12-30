'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useAccess, useClients, useMembers } from '@/components/flow/access';
import {
  CheckField,
  FormPage,
  Gate,
  Grid,
  Panel,
  SelectField,
  TextAreaField,
  TextField,
  statusOptions,
  useForm,
  type Errors,
} from '@/components/flow/kit';
import { PageHeader } from '@/components/ui';
import { post } from '@/lib/flow';
import { PRIORITIES, type Project } from '@/lib/flow-types';

const BACK = { href: '/projects', label: 'All projects' };

function NewProject() {
  const router = useRouter();
  const params = useSearchParams();
  const { currency, mode } = useAccess();
  const clients = useClients();
  const members = useMembers();
  const [team, setTeam] = useState<string[]>([]);
  const form = useForm({
    name: '',
    clientId: params.get('clientId') ?? '',
    description: '',
    priority: 'medium',
    startDate: '',
    targetEndDate: '',
  });
  const onSubmit = form.submit(
    () => {
      const errors: Errors = {};
      if (!form.values.name.trim()) errors.name = 'Give the project a name.';
      return errors;
    },
    async () => {
      const v = form.values;
      const project = await post<Project>('/projects', {
        name: v.name.trim(),
        clientId: v.clientId || null,
        description: v.description.trim() || null,
        priority: v.priority,
        startDate: v.startDate || null,
        targetEndDate: v.targetEndDate || null,
        budgetCurrency: currency,
        memberUserIds: team,
      });
      router.push(`/projects/${project.id}`);
    },
  );
  return (
    <FormPage
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Create project"
      cancelHref="/projects"
    >
      <Panel title="Project">
        <TextField label="Name" required maxLength={200} {...form.bind('name')} />
        <Grid>
          <SelectField
            label="Client (optional)"
            placeholder="No client"
            options={clients.options}
            {...form.bind('clientId')}
          />
          <SelectField
            label="Priority"
            options={statusOptions(PRIORITIES)}
            {...form.bind('priority')}
          />
          <TextField label="Starts (optional)" type="date" {...form.bind('startDate')} />
          <TextField label="Target end (optional)" type="date" {...form.bind('targetEndDate')} />
        </Grid>
        <TextAreaField
          label="Description (optional)"
          maxLength={10000}
          {...form.bind('description')}
        />
        {mode === 'agency' && members.allowed ? (
          <div>
            <p className="text-sm font-semibold text-text">Team</p>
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
      </Panel>
    </FormPage>
  );
}

export default function NewProjectPage() {
  const { may } = useAccess();
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="New project" back={BACK} />
      {may('projects', 'delivery.projects.create') ? (
        <NewProject />
      ) : (
        <Gate
          area="projects"
          permission="delivery.projects.create"
          what="creating projects"
          title="New project"
          back={BACK}
        >
          {null}
        </Gate>
      )}
    </div>
  );
}
