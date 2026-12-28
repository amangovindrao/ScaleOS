/**
 * Feature keys checked by the API (`@RequireFeature`). Plans and workspace overrides turn them on;
 * code never checks plan names. Source: dual_panel_plan_v2.md section 6A.
 *
 * Resolution order (section 12): global off > workspace override > plan > feature default.
 */

export const FEATURES = {
  crmBasic: 'crm.basic',
  crmTeamSales: 'crm.team_sales',
  salesProposalsContracts: 'sales.proposals_contracts',
  salesServiceCatalog: 'sales.service_catalog',
  salesHandoff: 'sales.handoff',
  deliveryProjects: 'delivery.projects',
  deliveryChangeOrders: 'delivery.change_orders',
  deliveryRetainersSla: 'delivery.retainers_sla',
  deliveryResourcePlanner: 'delivery.resource_planner',
  portalClientHub: 'portal.client_hub',
  portalWhiteLabel: 'portal.white_label',
  financeInvoicing: 'finance.invoicing',
  financeGstTds: 'finance.gst_tds',
  financeExpenses: 'finance.expenses',
  financeVendorsPo: 'finance.vendors_po',
  financeApprovalPolicies: 'finance.approval_policies',
  financeProfitability: 'finance.profitability_wip',
  hrFullSuite: 'hr.full_suite',
  governanceCustomRbac: 'governance.custom_rbac',
  governanceDepartmentsTeams: 'governance.departments_teams',
  governanceAuditViewer: 'governance.audit_viewer',
  analyticsDashboards: 'analytics.dashboards',
  integrationsConnectors: 'integrations.connectors',
  automationWorkflows: 'automation.workflows',
  aiTextCopilot: 'ai.text_copilot',
  aiVoice: 'ai.voice',
} as const;

export const LIMITS = {
  seats: 'limit.seats',
  activeClients: 'limit.active_clients',
  activeProjects: 'limit.active_projects',
  storageMb: 'limit.storage_mb',
  aiRequestsMonthly: 'limit.ai_requests_monthly',
} as const;

export type FeatureFlagKey = (typeof FEATURES)[keyof typeof FEATURES];
export type LimitKey = (typeof LIMITS)[keyof typeof LIMITS];
export type CatalogFeatureKey = FeatureFlagKey | LimitKey;

export interface FeatureDefinition {
  key: CatalogFeatureKey;
  name: string;
  description: string;
  category: string;
  kind: 'flag' | 'limit';
}

export const FEATURE_CATALOG: readonly FeatureDefinition[] = [
  {
    key: FEATURES.crmBasic,
    kind: 'flag',
    category: 'crm',
    name: 'Leads and pipeline',
    description: 'Leads, pipeline stages, follow-ups and custom fields',
  },
  {
    key: FEATURES.crmTeamSales,
    kind: 'flag',
    category: 'crm',
    name: 'Team sales',
    description: 'Sales targets and team pipeline views',
  },
  {
    key: FEATURES.salesProposalsContracts,
    kind: 'flag',
    category: 'sales',
    name: 'Proposals and contracts',
    description: 'Proposals, contracts, versions and client signing',
  },
  {
    key: FEATURES.salesServiceCatalog,
    kind: 'flag',
    category: 'sales',
    name: 'Service catalogue',
    description: 'Services, add-ons and packages',
  },
  {
    key: FEATURES.salesHandoff,
    kind: 'flag',
    category: 'sales',
    name: 'Sales to delivery handoff',
    description: 'Handoff checklists from won deals to delivery',
  },
  {
    key: FEATURES.deliveryProjects,
    kind: 'flag',
    category: 'delivery',
    name: 'Projects, tasks and time',
    description: 'Projects, tasks, milestones and time tracking',
  },
  {
    key: FEATURES.deliveryChangeOrders,
    kind: 'flag',
    category: 'delivery',
    name: 'Change requests',
    description: 'Priced change requests approved by the client',
  },
  {
    key: FEATURES.deliveryRetainersSla,
    kind: 'flag',
    category: 'delivery',
    name: 'Retainers and SLAs',
    description: 'Retainer hour caps, rollover and SLA timers',
  },
  {
    key: FEATURES.deliveryResourcePlanner,
    kind: 'flag',
    category: 'delivery',
    name: 'Resource planner',
    description: 'Capacity planning by person and role',
  },
  {
    key: FEATURES.portalClientHub,
    kind: 'flag',
    category: 'portal',
    name: 'Client Hub',
    description: 'Secure client links for viewing, signing and paying',
  },
  {
    key: FEATURES.portalWhiteLabel,
    kind: 'flag',
    category: 'portal',
    name: 'White-label portal',
    description: 'Custom branding and domain for the client portal',
  },
  {
    key: FEATURES.financeInvoicing,
    kind: 'flag',
    category: 'finance',
    name: 'Invoicing and payments',
    description: 'Invoices, payments, credit notes, gateways and reports',
  },
  {
    key: FEATURES.financeGstTds,
    kind: 'flag',
    category: 'finance',
    name: 'GST and TDS',
    description: 'GST invoices, receipt vouchers and TDS entries',
  },
  {
    key: FEATURES.financeExpenses,
    kind: 'flag',
    category: 'finance',
    name: 'Expenses',
    description: 'Expenses, categories and reimbursements',
  },
  {
    key: FEATURES.financeVendorsPo,
    kind: 'flag',
    category: 'finance',
    name: 'Vendors and bills',
    description: 'Vendors, vendor bills and bill payments',
  },
  {
    key: FEATURES.financeApprovalPolicies,
    kind: 'flag',
    category: 'finance',
    name: 'Approval policies',
    description: 'Multi-step finance approvals',
  },
  {
    key: FEATURES.financeProfitability,
    kind: 'flag',
    category: 'finance',
    name: 'Profitability',
    description: 'Margin and work-in-progress tracking',
  },
  {
    key: FEATURES.hrFullSuite,
    kind: 'flag',
    category: 'hr',
    name: 'HR suite',
    description: 'Employees, attendance, leave, recruitment and performance',
  },
  {
    key: FEATURES.governanceCustomRbac,
    kind: 'flag',
    category: 'governance',
    name: 'Custom roles',
    description: 'Create and edit custom roles',
  },
  {
    key: FEATURES.governanceDepartmentsTeams,
    kind: 'flag',
    category: 'governance',
    name: 'Departments and teams',
    description: 'Departments, teams and structure',
  },
  {
    key: FEATURES.governanceAuditViewer,
    kind: 'flag',
    category: 'governance',
    name: 'Audit viewer',
    description: 'Audit and security log screens',
  },
  {
    key: FEATURES.analyticsDashboards,
    kind: 'flag',
    category: 'analytics',
    name: 'Analytics',
    description: 'Dashboards and reports',
  },
  {
    key: FEATURES.integrationsConnectors,
    kind: 'flag',
    category: 'platform',
    name: 'Integrations',
    description: 'Third-party connections',
  },
  {
    key: FEATURES.automationWorkflows,
    kind: 'flag',
    category: 'automation',
    name: 'Workflow automation',
    description: 'Event-driven workflow rules',
  },
  {
    key: FEATURES.aiTextCopilot,
    kind: 'flag',
    category: 'ai',
    name: 'AI assistant',
    description: 'Text assistant with permission-aware tools',
  },
  {
    key: FEATURES.aiVoice,
    kind: 'flag',
    category: 'ai',
    name: 'AI voice',
    description: 'Voice sessions with the assistant',
  },
  {
    key: LIMITS.seats,
    kind: 'limit',
    category: 'limits',
    name: 'Seats',
    description: 'Active internal members (guests excluded)',
  },
  {
    key: LIMITS.activeClients,
    kind: 'limit',
    category: 'limits',
    name: 'Active clients',
    description: 'Clients that are not archived',
  },
  {
    key: LIMITS.activeProjects,
    kind: 'limit',
    category: 'limits',
    name: 'Active projects',
    description: 'Projects that are not archived',
  },
  {
    key: LIMITS.storageMb,
    kind: 'limit',
    category: 'limits',
    name: 'Storage (MB)',
    description: 'Total stored files',
  },
  {
    key: LIMITS.aiRequestsMonthly,
    kind: 'limit',
    category: 'limits',
    name: 'AI requests per month',
    description: 'Assistant requests per calendar month',
  },
];

export type WorkspaceType = 'freelancer' | 'agency';
