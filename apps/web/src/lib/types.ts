export interface OrganizationSummary {
  organizationId: string;
  name: string;
  slug: string;
  status: string;
  membershipStatus: string;
}

export interface SessionUser {
  id: string;
  email: string;
  status: string;
  emailVerifiedAt: string | null;
  firstName: string;
  lastName: string;
  phone: string | null;
  jobTitle: string | null;
  locale: string;
  timezone: string;
  avatarUrl: string | null;
  preferences: Record<string, unknown>;
}

export interface MeResponse {
  user: SessionUser;
  organizations: OrganizationSummary[];
  activeOrganizationId: string | null;
  roleKeys: string[];
  permissions: string[];
  platformPermissions: string[];
  isPlatformAdmin: boolean;
  flags: { emailDeliveryConfigured: boolean };
  csrfToken?: string;
}

export interface OrganizationProfile {
  description: string | null;
  businessType: string | null;
  website: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  logoUrl: string | null;
  workingDays: string[] | null;
}

export interface OrganizationDetail {
  id: string;
  workspaceType?: 'freelancer' | 'agency';
  name: string;
  slug: string;
  status: string;
  ownerUserId: string;
  createdAt: string;
  profile: OrganizationProfile;
  settings: {
    timezone: string;
    locale: string;
    currency: string;
    dateFormat: string;
    timeFormat: string;
    brandName: string | null;
    brandPrimaryColor: string | null;
    brandSecondaryColor: string | null;
    defaultRoleKey: string | null;
    workingHours: unknown;
    notificationDefaults: unknown;
  };
}

export interface DashboardResponse {
  organization: OrganizationDetail;
  counts: {
    members: number;
    departments: number;
    teams: number;
    pendingInvitations: number | null;
    activeTeams: number;
  };
  checklist: Array<{ key: string; label: string; done: boolean }>;
  recentActivity: Array<{
    id: string;
    action: string;
    resourceType: string;
    resourceId: string | null;
    actorUserId: string | null;
    createdAt: string;
  }>;
  subscription: {
    planKey: string;
    planName: string;
    status: string;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
  } | null;
}

export interface MemberView {
  membershipId: string;
  userId: string;
  email: string;
  status: string;
  userStatus: string;
  memberType: string;
  firstName: string;
  lastName: string;
  jobTitle: string | null;
  phone: string | null;
  avatarUrl: string | null;
  joinedAt: string | null;
  lastActiveAt: string | null;
  roles: Array<{ id: string; key: string; name: string }>;
  departments: Array<{ id: string; name: string }>;
  teams: Array<{ id: string; name: string }>;
}

export interface InvitationView {
  id: string;
  email: string;
  roleId: string | null;
  roleName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  status: string;
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
}

export interface RoleView {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isAssignable: boolean;
  permissionKeys: string[];
  memberCount: number;
}

export interface PermissionView {
  key: string;
  domain: string;
  resource: string;
  action: string;
  description: string | null;
  scope: string;
}

export interface DepartmentView {
  id: string;
  name: string;
  description: string | null;
  code: string;
  parentDepartmentId: string | null;
  managerUserId: string | null;
  managerName: string | null;
  status: string;
  sortOrder: number;
  memberCount: number;
  teamCount: number;
  childCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TeamView {
  id: string;
  name: string;
  description: string | null;
  objectives: string | null;
  status: string;
  visibility: string;
  departmentId: string | null;
  departmentName: string | null;
  leadUserId: string | null;
  leadName: string | null;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEventView {
  id: string;
  organizationId: string | null;
  actorType: string;
  actorUserId: string | null;
  actorIp?: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata?: unknown;
  requestId?: string | null;
  createdAt: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
