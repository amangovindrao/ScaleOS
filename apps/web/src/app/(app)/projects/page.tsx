'use client';

import { useAccess, useClients } from '@/components/flow/access';
import { Gate, ListView, Row, joined, statusOptions } from '@/components/flow/kit';
import { LinkButton, PageHeader, StatusBadge } from '@/components/ui';
import { PROJECT_STATUSES, type ProjectRow } from '@/lib/flow-types';

export default function ProjectsPage() {
  const { may, day } = useAccess();
  const clients = useClients();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        description="Work in progress, with tasks and anything still to invoice."
        actions={
          may('projects', 'delivery.projects.create') ? (
            <LinkButton href="/projects/new" icon="plus">
              New project
            </LinkButton>
          ) : null
        }
      />
      <Gate area="projects" title="Projects">
        <ListView<ProjectRow>
          path="/projects"
          noun="project"
          label="Projects"
          searchLabel="Search projects"
          filter={{ options: statusOptions(PROJECT_STATUSES) }}
          empty={{
            icon: 'projects',
            title: 'No projects yet',
            description: 'Start a project from a signed proposal, or create one here.',
          }}
          render={(project) => (
            <Row
              title={project.name}
              href={`/projects/${project.id}`}
              meta={joined(
                project.code,
                clients.nameOf(project.clientId),
                `${project.progress.completedTasks} of ${project.progress.totalTasks} tasks done`,
                project.targetEndDate ? `Due ${day(project.targetEndDate)}` : null,
              )}
              aside={<StatusBadge status={project.status} />}
            />
          )}
        />
      </Gate>
    </div>
  );
}
