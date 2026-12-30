import type { PermissionScope } from '@scaleos/types';

export interface PermissionDefinition {
  key: string;
  scope: PermissionScope;
  domain: string;
  resource: string;
  action: string;
  description: string;
  unassignedByDefault?: boolean;
}

interface ResourceSpec {
  resource: string;
  label: string;
  actions: readonly string[];
}

const ACTION_LABELS: Record<string, string> = {
  read: 'View',
  create: 'Create',
  update: 'Edit',
  delete: 'Delete',
  export: 'Export',
  approve: 'Approve',
  manage: 'Manage',
  use: 'Use',
  access: 'Access',
  import: 'Import',
  merge: 'Merge',
  assign: 'Assign',
  submit: 'Submit',
  revoke: 'Revoke',
};

const ORGANIZATION_RESOURCES: Record<string, readonly ResourceSpec[]> = {
  crm: [
    {
      resource: 'leads',
      label: 'leads',
      actions: ['read', 'create', 'update', 'delete', 'export', 'import', 'merge', 'assign', 'manage'],
    },
    { resource: 'pipeline', label: 'CRM pipeline', actions: ['read', 'manage'] },
    { resource: 'custom_fields', label: 'lead custom fields', actions: ['read', 'manage'] },
    { resource: 'prospecting', label: 'prospecting', actions: ['read', 'create', 'update'] },
    {
      resource: 'followups',
      label: 'follow-ups',
      actions: ['read', 'create', 'update', 'delete', 'manage'],
    },
    { resource: 'outreach', label: 'outreach', actions: ['read', 'create', 'update'] },
    {
      resource: 'templates',
      label: 'outreach templates',
      actions: ['read', 'create', 'update', 'delete'],
    },
    { resource: 'reports', label: 'CRM reports', actions: ['read', 'export'] },
    { resource: 'targets', label: 'sales targets', actions: ['read', 'manage'] },
    {
      resource: 'companies',
      label: 'clients & companies',
      actions: ['read', 'create', 'update', 'delete', 'export', 'merge'],
    },
    {
      resource: 'services',
      label: 'service catalogue',
      actions: ['read', 'create', 'update', 'delete'],
    },
    { resource: 'services.costs', label: 'service internal costs', actions: ['read'] },
    {
      resource: 'contracts',
      label: 'contracts',
      actions: ['read', 'create', 'update', 'delete', 'approve'],
    },
    {
      resource: 'contacts',
      label: 'contacts',
      actions: ['read', 'create', 'update', 'delete', 'export'],
    },
    {
      resource: 'deals',
      label: 'deals',
      actions: ['read', 'create', 'update', 'delete', 'export', 'manage'],
    },
    {
      resource: 'quotations',
      label: 'proposals & quotations',
      actions: ['read', 'create', 'update', 'delete', 'approve', 'share'],
    },
    {
      resource: 'activities',
      label: 'activities',
      actions: ['read', 'create', 'update', 'delete'],
    },
    { resource: 'meetings', label: 'meetings', actions: ['read', 'create', 'update', 'delete'] },
  ],
  delivery: [
    { resource: 'projects', label: 'projects', actions: ['read', 'create', 'update', 'delete', 'export'] },
    { resource: 'tasks', label: 'tasks', actions: ['read', 'create', 'update', 'delete', 'assign'] },
    {
      resource: 'milestones',
      label: 'milestones',
      actions: ['read', 'create', 'update', 'delete'],
    },
    {
      resource: 'deliverables',
      label: 'deliverables',
      actions: ['read', 'create', 'update', 'delete', 'approve'],
    },
    {
      resource: 'time',
      label: 'time entries',
      actions: ['read', 'create', 'update', 'delete', 'approve'],
    },
    {
      resource: 'onboarding',
      label: 'client onboarding',
      actions: ['read', 'create', 'update', 'delete'],
    },
    { resource: 'files', label: 'project files', actions: ['read', 'create', 'update', 'delete'] },
    { resource: 'approvals', label: 'approvals', actions: ['read', 'create', 'approve'] },
    {
      resource: 'handoff',
      label: 'sales-to-delivery handoff',
      actions: ['read', 'create', 'update', 'approve'],
    },
  ],
  portal: [
    { resource: 'portal', label: 'client portal', actions: ['access'] },
    {
      resource: 'accounts',
      label: 'client portal accounts',
      actions: ['read', 'invite', 'revoke'],
    },
  ],
  marketing: [
    { resource: 'campaigns', label: 'campaigns', actions: ['read', 'create', 'update', 'delete'] },
    {
      resource: 'content',
      label: 'content',
      actions: ['read', 'create', 'update', 'delete', 'approve'],
    },
    { resource: 'social', label: 'social posts', actions: ['read', 'create', 'update', 'delete'] },
    {
      resource: 'email',
      label: 'email marketing',
      actions: ['read', 'create', 'update', 'delete'],
    },
    {
      resource: 'landing_pages',
      label: 'landing pages',
      actions: ['read', 'create', 'update', 'delete'],
    },
  ],
  hr: [
    { resource: 'employees', label: 'employees', actions: ['read', 'create', 'update', 'delete'] },
    { resource: 'employees.compensation', label: 'employee compensation', actions: ['read'] },
    {
      resource: 'attendance',
      label: 'attendance',
      actions: ['read', 'create', 'update', 'approve'],
    },
    { resource: 'leave', label: 'leave', actions: ['read', 'create', 'update', 'approve'] },
    {
      resource: 'recruitment',
      label: 'recruitment',
      actions: ['read', 'create', 'update', 'delete'],
    },
    { resource: 'interns', label: 'interns', actions: ['read', 'create', 'update', 'delete'] },
    {
      resource: 'internships',
      label: 'internship programmes',
      actions: ['read', 'create', 'update', 'delete', 'manage'],
    },
    {
      resource: 'performance',
      label: 'performance reviews',
      actions: ['read', 'create', 'update', 'submit'],
    },
    { resource: 'training', label: 'training', actions: ['read', 'create', 'update'] },
    {
      resource: 'certificates',
      label: 'certificates',
      actions: ['read', 'create', 'revoke'],
    },
    {
      resource: 'documents',
      label: 'HR documents',
      actions: ['read', 'create', 'update', 'delete'],
    },
    {
      resource: 'announcements',
      label: 'announcements',
      actions: ['read', 'create', 'update', 'delete'],
    },
  ],
  finance: [
    {
      resource: 'invoices',
      label: 'invoices',
      actions: ['read', 'create', 'update', 'delete', 'approve', 'export', 'send'],
    },
    { resource: 'payments', label: 'payments', actions: ['read', 'create', 'update', 'delete'] },
    { resource: 'refunds', label: 'refunds', actions: ['read', 'create', 'approve'] },
    { resource: 'credit_notes', label: 'credit notes', actions: ['read', 'create', 'update', 'approve', 'void'] },
    {
      resource: 'expenses',
      label: 'expenses',
      actions: ['read', 'create', 'update', 'delete', 'approve'],
    },
    { resource: 'reimbursements', label: 'reimbursements', actions: ['read', 'create', 'update', 'approve', 'pay'] },
    { resource: 'vendors', label: 'vendors', actions: ['read', 'create', 'update', 'delete'] },
    { resource: 'vendor_bills', label: 'vendor bills', actions: ['read', 'create', 'update', 'delete', 'approve'] },
    { resource: 'recurring_invoices', label: 'recurring invoices', actions: ['read', 'create', 'update', 'delete'] },
    { resource: 'gateways', label: 'payment gateways', actions: ['read', 'manage'] },
    { resource: 'settings', label: 'finance settings', actions: ['read', 'manage'] },
    { resource: 'reports', label: 'finance reports', actions: ['read', 'export'] },
    { resource: 'budgets', label: 'budgets', actions: ['read', 'create', 'update', 'delete'] },
  ],
  comm: [
    { resource: 'inbox', label: 'inbox', actions: ['read', 'create'] },
    { resource: 'notifications', label: 'notifications', actions: ['read'] },
    { resource: 'calendar', label: 'calendar', actions: ['read', 'create', 'update', 'delete'] },
    {
      resource: 'knowledge',
      label: 'knowledge base',
      actions: ['read', 'create', 'update', 'delete'],
    },
  ],
  analytics: [
    {
      resource: 'reports',
      label: 'reports',
      actions: ['read', 'create', 'update', 'delete', 'export'],
    },
    { resource: 'dashboards', label: 'dashboards', actions: ['read', 'export'] },
  ],
  automation: [
    { resource: 'workflows', label: 'workflows', actions: ['read', 'create', 'update', 'delete', 'manage'] },
  ],
  integrations: [
    {
      resource: 'connections',
      label: 'integrations',
      actions: ['read', 'create', 'update', 'delete'],
    },
  ],
  documents: [
    { resource: 'documents', label: 'documents', actions: ['read', 'create', 'update', 'delete'] },
  ],
  billing: [
    { resource: 'subscription', label: 'subscription and billing', actions: ['read', 'manage'] },
  ],
  platform: [
    { resource: 'organization', label: 'organization settings', actions: ['read', 'manage'] },
    { resource: 'members', label: 'members', actions: ['read', 'create', 'update', 'delete'] },
    { resource: 'roles', label: 'roles and permissions', actions: ['read', 'manage'] },
    { resource: 'departments', label: 'departments', actions: ['read', 'create', 'update', 'delete'] },
    { resource: 'teams', label: 'teams', actions: ['read', 'create', 'update', 'delete'] },
    { resource: 'audit', label: 'audit log', actions: ['read', 'export'] },
    { resource: 'security', label: 'security settings', actions: ['read', 'manage'] },
  ],
  ai: [
    { resource: 'assistant', label: 'AI assistant', actions: ['read', 'use'] },
    { resource: 'voice', label: 'AI voice', actions: ['use'] },
    { resource: 'sessions', label: 'AI sessions', actions: ['read', 'delete'] },
    { resource: 'settings', label: 'AI settings', actions: ['read', 'manage'] },
  ],
};

const PLATFORM_RESOURCES: readonly ResourceSpec[] = [
  { resource: 'tenants', label: 'tenants', actions: ['read', 'manage'] },
  { resource: 'plans', label: 'plans', actions: ['read', 'manage'] },
  { resource: 'support', label: 'support access', actions: ['access'] },
  { resource: 'tenant_audit', label: 'tenant audit log', actions: ['read'] },
  { resource: 'system', label: 'platform system', actions: ['manage'] },
];

function describe(action: string, label: string): string {
  const verb = ACTION_LABELS[action] ?? action;
  return `${verb} ${label}`;
}

function buildPermissions(): readonly PermissionDefinition[] {
  const definitions: PermissionDefinition[] = [];

  for (const [domain, resources] of Object.entries(ORGANIZATION_RESOURCES)) {
    for (const spec of resources) {
      for (const action of spec.actions) {
        const key =
          spec.resource === domain ? `${domain}.${action}` : `${domain}.${spec.resource}.${action}`;
        definitions.push({
          key,
          scope: 'organization',
          domain,
          resource: spec.resource,
          action,
          description: describe(action, spec.label),
        });
      }
    }
  }

  for (const spec of PLATFORM_RESOURCES) {
    for (const action of spec.actions) {
      definitions.push({
        key: `platform.${spec.resource}.${action}`,
        scope: 'platform',
        domain: 'platform',
        resource: spec.resource,
        action,
        description: describe(action, `platform ${spec.label}`),
      });
    }
  }

  return definitions;
}

export const PERMISSIONS: readonly PermissionDefinition[] = buildPermissions();

export const PERMISSION_KEYS: readonly string[] = PERMISSIONS.map((permission) => permission.key);

export const PERMISSION_BY_KEY: ReadonlyMap<string, PermissionDefinition> = new Map(
  PERMISSIONS.map((permission) => [permission.key, permission]),
);

export function isPermissionKey(key: string): boolean {
  return PERMISSION_BY_KEY.has(key);
}
