export const USER_STATUSES = [
  'pending_verification',
  'active',
  'suspended',
  'deactivated',
] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const ORGANIZATION_STATUSES = ['pending', 'active', 'suspended', 'archived'] as const;
export type OrganizationStatus = (typeof ORGANIZATION_STATUSES)[number];

export const MEMBER_TYPES = ['internal', 'client'] as const;
export type MemberType = (typeof MEMBER_TYPES)[number];

export const MEMBERSHIP_STATUSES = ['invited', 'active', 'suspended', 'removed'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const ASSIGNMENT_SCOPE_TYPES = ['organization', 'department', 'team', 'self'] as const;
export type AssignmentScopeType = (typeof ASSIGNMENT_SCOPE_TYPES)[number];

export const PERMISSION_SCOPES = ['organization', 'platform'] as const;
export type PermissionScope = (typeof PERMISSION_SCOPES)[number];

export const AI_RISK_LEVELS = ['read', 'draft', 'write', 'destructive'] as const;
export type AiRiskLevel = (typeof AI_RISK_LEVELS)[number];

export const ACTOR_TYPES = ['user', 'platform_admin', 'system', 'ai', 'integration'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];
