export const PlatformSettingKeys = {
  productName: 'product_name',
  supportEmail: 'support_email',
  defaultLocale: 'default_locale',
  defaultTimezone: 'default_timezone',
  defaultCurrency: 'default_currency',
} as const;

export type PlatformSettingKey = (typeof PlatformSettingKeys)[keyof typeof PlatformSettingKeys];

export const FeatureKeys = {
  aiAssistant: 'ai.assistant',
  aiVoice: 'ai.voice',
  automationWorkflows: 'automation.workflows',
  clientPortal: 'client_portal',
  customRoles: 'custom_roles',
  advancedAnalytics: 'advanced_analytics',
  apiAccess: 'api_access',
  storageGb: 'storage.gb',
} as const;

export type FeatureKey = (typeof FeatureKeys)[keyof typeof FeatureKeys];

export interface FeatureSeed {
  key: string;
  name: string;
  description: string;
  category: string;
  defaultEnabled: boolean;
}

export const SystemCatalog = {
  platformSettings: [
    {
      key: PlatformSettingKeys.productName,
      value: 'ScaleOn OS',
      description: 'Product name shown in the API system info and UI shell',
    },
    {
      key: PlatformSettingKeys.supportEmail,
      value: 'support@example.com',
      description: 'Support contact shown to organization members',
    },
    {
      key: PlatformSettingKeys.defaultLocale,
      value: 'en-IN',
      description: 'Default locale for new organizations and users',
    },
    {
      key: PlatformSettingKeys.defaultTimezone,
      value: 'Asia/Kolkata',
      description: 'Default timezone for new organizations',
    },
    {
      key: PlatformSettingKeys.defaultCurrency,
      value: 'INR',
      description: 'Default ISO 4217 currency for new organizations',
    },
  ],
  features: [
    {
      key: FeatureKeys.aiAssistant,
      name: 'AI Assistant',
      description: 'Text assistant with permission-aware tool execution',
      category: 'ai',
      defaultEnabled: false,
    },
    {
      key: FeatureKeys.aiVoice,
      name: 'AI Voice',
      description: 'Voice sessions over the AI orchestrator with transcript storage',
      category: 'ai',
      defaultEnabled: false,
    },
    {
      key: FeatureKeys.automationWorkflows,
      name: 'Automation Workflows',
      description: 'Event-driven workflow automation across modules',
      category: 'automation',
      defaultEnabled: false,
    },
    {
      key: FeatureKeys.clientPortal,
      name: 'Client Portal',
      description: 'External client collaboration portal',
      category: 'delivery',
      defaultEnabled: false,
    },
    {
      key: FeatureKeys.customRoles,
      name: 'Custom Roles',
      description: 'Organization-defined custom roles and permission overrides',
      category: 'platform',
      defaultEnabled: false,
    },
    {
      key: FeatureKeys.advancedAnalytics,
      name: 'Advanced Analytics',
      description: 'Cross-module dashboards and scheduled report exports',
      category: 'analytics',
      defaultEnabled: false,
    },
    {
      key: FeatureKeys.apiAccess,
      name: 'API Access',
      description: 'Programmatic API access with scoped API clients',
      category: 'platform',
      defaultEnabled: false,
    },
    {
      key: FeatureKeys.storageGb,
      name: 'File Storage (GB)',
      description: 'Total storage allowance for organization files',
      category: 'storage',
      defaultEnabled: false,
    },
  ] satisfies FeatureSeed[],
  defaultPlan: {
    key: 'free',
    name: 'Free',
    description: 'Default plan assigned to new organizations on a trial',
    priceMonthly: '0',
    currency: 'INR',
    trialDays: 14,
    sortOrder: 0,
    features: [
      { key: FeatureKeys.automationWorkflows, enabled: false, limitValue: null },
      { key: FeatureKeys.clientPortal, enabled: false, limitValue: null },
      { key: FeatureKeys.storageGb, enabled: true, limitValue: 5 },
    ],
  },
} as const;
