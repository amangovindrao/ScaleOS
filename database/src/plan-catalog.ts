import {
  FEATURE_CATALOG,
  FEATURES,
  LIMITS,
  type CatalogFeatureKey,
  type FeatureFlagKey,
} from '@scaleos/types';

/**
 * Plans from dual_panel_plan_v2.md section 6A. Feature sets and limits are starting values for the
 * product owner to adjust in the Owner Console; prices are placeholders (0) until billing ships.
 * A limit of null means unlimited.
 */

export interface PlanFeatureSeed {
  key: CatalogFeatureKey;
  enabled: boolean;
  limitValue: number | null;
}

export interface PlanSeed {
  key: string;
  name: string;
  description: string;
  priceMonthly: string;
  currency: string;
  trialDays: number;
  sortOrder: number;
  audience: 'any' | 'freelancer' | 'agency';
  isActive: boolean;
  features: PlanFeatureSeed[];
}

const ALL_FLAGS = FEATURE_CATALOG.filter((feature) => feature.kind === 'flag').map(
  (feature) => feature.key as FeatureFlagKey,
);

/** Brad ships on every plan; the Owner Console decides which of its abilities each plan gets. */
const BRAD: FeatureFlagKey[] = [
  FEATURES.bradAssistant,
  FEATURES.bradVoiceInput,
  FEATURES.bradSpokenReplies,
  FEATURES.bradWakeWord,
  FEATURES.bradClientsLeads,
  FEATURES.bradSales,
  FEATURES.bradProjectsTasks,
  FEATURES.bradTime,
  FEATURES.bradFinance,
  FEATURES.bradReports,
  FEATURES.bradWebSearch,
  FEATURES.bradReadPage,
  FEATURES.bradWeatherNews,
  FEATURES.bradEmailDraft,
  FEATURES.bradEmailSend,
  FEATURES.bradMemory,
  FEATURES.bradHistory,
];

const FREELANCER_FREE: FeatureFlagKey[] = [
  ...BRAD,
  FEATURES.crmBasic,
  FEATURES.salesProposalsContracts,
  FEATURES.salesServiceCatalog,
  FEATURES.deliveryProjects,
  FEATURES.deliveryChangeOrders,
  FEATURES.portalClientHub,
  FEATURES.financeInvoicing,
  FEATURES.financeGstTds,
  FEATURES.financeExpenses,
];

const FREELANCER_PRO: FeatureFlagKey[] = [
  ...FREELANCER_FREE,
  FEATURES.analyticsDashboards,
  FEATURES.aiTextCopilot,
  FEATURES.deliveryRetainersSla,
  FEATURES.integrationsConnectors,
  FEATURES.automationWorkflows,
];

const AGENCY_STARTER: FeatureFlagKey[] = [
  ...FREELANCER_PRO,
  FEATURES.crmTeamSales,
  FEATURES.salesHandoff,
  FEATURES.governanceDepartmentsTeams,
  FEATURES.governanceCustomRbac,
  FEATURES.governanceAuditViewer,
  FEATURES.financeVendorsPo,
  FEATURES.financeApprovalPolicies,
];

const AGENCY_GROWTH: FeatureFlagKey[] = [
  ...AGENCY_STARTER,
  FEATURES.hrFullSuite,
  FEATURES.deliveryResourcePlanner,
  FEATURES.financeProfitability,
  FEATURES.portalWhiteLabel,
];

const AGENCY_SCALE: FeatureFlagKey[] = [...AGENCY_GROWTH, FEATURES.aiVoice];

type Limits = Partial<Record<(typeof LIMITS)[keyof typeof LIMITS], number | null>>;

function planFeatures(flags: FeatureFlagKey[], limits: Limits): PlanFeatureSeed[] {
  const enabled = new Set(flags);
  return [
    ...ALL_FLAGS.map((key) => ({ key, enabled: enabled.has(key), limitValue: null })),
    ...Object.values(LIMITS).map((key) => ({
      key,
      enabled: true,
      limitValue: limits[key] ?? null,
    })),
  ];
}

export const LEGACY_PLAN_KEY = 'free';
export const STARTING_PLAN_BY_WORKSPACE_TYPE = {
  freelancer: 'freelancer_free',
  agency: 'agency_starter',
} as const;

export const PLAN_CATALOG: readonly PlanSeed[] = [
  {
    key: LEGACY_PLAN_KEY,
    name: 'Legacy (all features)',
    description:
      'Workspaces created before plans existed keep every feature they had. Not offered to new workspaces.',
    priceMonthly: '0',
    currency: 'INR',
    trialDays: 14,
    sortOrder: 99,
    audience: 'any',
    isActive: false,
    features: planFeatures(ALL_FLAGS, { [LIMITS.storageMb]: 5120 }),
  },
  {
    key: 'freelancer_free',
    name: 'Freelancer Free',
    description: 'Solo freelancer: clients, proposals, projects, time, invoices and expenses.',
    priceMonthly: '0',
    currency: 'INR',
    trialDays: 0,
    sortOrder: 10,
    audience: 'freelancer',
    isActive: true,
    features: planFeatures(FREELANCER_FREE, {
      [LIMITS.seats]: 1,
      [LIMITS.activeClients]: 10,
      [LIMITS.activeProjects]: 10,
      [LIMITS.storageMb]: 1024,
      [LIMITS.aiRequestsMonthly]: 0,
      [LIMITS.bradRequestsMonthly]: 100,
    }),
  },
  {
    key: 'freelancer_pro',
    name: 'Freelancer Pro',
    description: 'Adds analytics, AI assistant, retainers, integrations and up to 2 guests.',
    priceMonthly: '0',
    currency: 'INR',
    trialDays: 14,
    sortOrder: 20,
    audience: 'freelancer',
    isActive: true,
    features: planFeatures(FREELANCER_PRO, {
      [LIMITS.seats]: 3,
      [LIMITS.storageMb]: 10240,
      [LIMITS.aiRequestsMonthly]: 500,
      [LIMITS.bradRequestsMonthly]: 1000,
    }),
  },
  {
    key: 'agency_starter',
    name: 'Agency Starter',
    description: 'Small teams: departments, teams, custom roles, audit, vendors and approvals.',
    priceMonthly: '0',
    currency: 'INR',
    trialDays: 14,
    sortOrder: 30,
    audience: 'agency',
    isActive: true,
    features: planFeatures(AGENCY_STARTER, {
      [LIMITS.seats]: 10,
      [LIMITS.storageMb]: 51200,
      [LIMITS.aiRequestsMonthly]: 2000,
      [LIMITS.bradRequestsMonthly]: 3000,
    }),
  },
  {
    key: 'agency_growth',
    name: 'Agency Growth',
    description: 'Adds the HR suite, resource planner, profitability and white-label portal.',
    priceMonthly: '0',
    currency: 'INR',
    trialDays: 14,
    sortOrder: 40,
    audience: 'agency',
    isActive: true,
    features: planFeatures(AGENCY_GROWTH, {
      [LIMITS.seats]: 50,
      [LIMITS.storageMb]: 204800,
      [LIMITS.aiRequestsMonthly]: 10000,
      [LIMITS.bradRequestsMonthly]: 10000,
    }),
  },
  {
    key: 'agency_scale',
    name: 'Agency Scale',
    description: 'Everything, including AI voice. Unlimited seats.',
    priceMonthly: '0',
    currency: 'INR',
    trialDays: 14,
    sortOrder: 50,
    audience: 'agency',
    isActive: true,
    features: planFeatures(AGENCY_SCALE, { [LIMITS.storageMb]: 1048576 }),
  },
];
