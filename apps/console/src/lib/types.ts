export interface Session {
  owner: { email: string; displayName: string };
  csrfToken: string;
  expiresAt: string;
  idleTimeoutMs?: number;
  reverifiedUntil?: string | null;
}

export type FeatureKind = 'flag' | 'limit';

export interface Feature {
  id: string;
  key: string;
  name: string;
  description: string | null;
  category: string;
  kind: FeatureKind;
  globalEnabled: boolean;
  globalChangedAt: string | null;
  globalChangeReason: string | null;
}

export interface Setting {
  enabled: boolean;
  limitValue: number | null;
}

interface FeatureRef {
  key: string;
  name: string;
  category: string;
  kind: FeatureKind;
}

export interface PlanFeature extends FeatureRef, Setting {
  globalEnabled: boolean;
  configured: boolean;
}

export interface PlanRef {
  id: string;
  key: string;
  name: string;
}

export interface Plan extends PlanRef {
  description: string | null;
  priceMonthly: string;
  currency: string;
  isActive: boolean;
  audience: string;
  workspaces: number;
  features: PlanFeature[];
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  status: 'pending' | 'active' | 'suspended' | 'archived';
  workspaceType: string;
  createdAt: string;
}

export interface WorkspaceListItem extends Workspace {
  plan: PlanRef | null;
  subscriptionStatus: string | null;
  activeMembers: number;
}

export interface WorkspaceFeature extends FeatureRef {
  effective: {
    enabled: boolean;
    limit: number | null;
    source: 'global_off' | 'workspace' | 'plan' | 'default';
  };
  plan: Setting | null;
  override: (Setting & { expiresAt: string | null; expired: boolean }) | null;
}

export interface WorkspaceDetail {
  workspace: Workspace;
  subscription: {
    status: string;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
    plan: PlanRef | null;
  } | null;
  usage: { activeMembers: number; activeProjects: number; activeClients: number };
  features: WorkspaceFeature[];
}

export interface AuditEvent {
  seq: string;
  id: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  hash: string;
}

export interface SecurityKey {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface OwnerSession {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}
