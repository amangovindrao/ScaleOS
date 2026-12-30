import type { TenantTransaction } from '@scaleos/database';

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

export const EMPTY_ORGANIZATION_PROFILE: OrganizationProfile = {
  description: null,
  businessType: null,
  website: null,
  contactEmail: null,
  contactPhone: null,
  addressLine1: null,
  addressLine2: null,
  city: null,
  state: null,
  postalCode: null,
  country: null,
  logoUrl: null,
  workingDays: null,
};

interface OrganizationProfileRow {
  description: string | null;
  business_type: string | null;
  website: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
  logo_url: string | null;
  working_days: unknown;
}

function parseWorkingDays(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const days = value.filter((item): item is string => typeof item === 'string');
  return days.length > 0 ? days : [];
}

export async function getOrganizationProfile(
  tx: TenantTransaction,
  organizationId: string,
): Promise<OrganizationProfile> {
  const rows = await tx.$queryRaw<OrganizationProfileRow[]>`
    SELECT description, business_type, website, contact_email, contact_phone,
           address_line1, address_line2, city, state, postal_code, country,
           logo_url, working_days
    FROM organizations
    WHERE id = ${organizationId}::uuid
    LIMIT 1`;
  const row = rows[0];
  if (!row) {
    return { ...EMPTY_ORGANIZATION_PROFILE };
  }
  return {
    description: row.description,
    businessType: row.business_type,
    website: row.website,
    contactEmail: row.contact_email,
    contactPhone: row.contact_phone,
    addressLine1: row.address_line1,
    addressLine2: row.address_line2,
    city: row.city,
    state: row.state,
    postalCode: row.postal_code,
    country: row.country,
    logoUrl: row.logo_url,
    workingDays: parseWorkingDays(row.working_days),
  };
}

export async function saveOrganizationProfile(
  tx: TenantTransaction,
  organizationId: string,
  profile: OrganizationProfile,
): Promise<void> {
  const workingDays =
    profile.workingDays === null ? null : JSON.stringify(profile.workingDays);
  await tx.$executeRaw`
    UPDATE organizations SET
      description = ${profile.description},
      business_type = ${profile.businessType},
      website = ${profile.website},
      contact_email = ${profile.contactEmail},
      contact_phone = ${profile.contactPhone},
      address_line1 = ${profile.addressLine1},
      address_line2 = ${profile.addressLine2},
      city = ${profile.city},
      state = ${profile.state},
      postal_code = ${profile.postalCode},
      country = ${profile.country},
      logo_url = ${profile.logoUrl},
      working_days = CASE WHEN ${workingDays}::text IS NULL THEN NULL ELSE ${workingDays}::jsonb END,
      updated_at = NOW()
    WHERE id = ${organizationId}::uuid`;
}

export interface OrganizationSettingExtras {
  timeFormat: string;
  brandSecondaryColor: string | null;
  defaultRoleKey: string | null;
}

interface OrganizationSettingExtrasRow {
  time_format: string | null;
  brand_secondary_color: string | null;
  default_role_key: string | null;
}

export async function getOrganizationSettingExtras(
  tx: TenantTransaction,
  organizationId: string,
): Promise<OrganizationSettingExtras> {
  const rows = await tx.$queryRaw<OrganizationSettingExtrasRow[]>`
    SELECT time_format, brand_secondary_color, default_role_key
    FROM organization_settings
    WHERE organization_id = ${organizationId}::uuid
    LIMIT 1`;
  const row = rows[0];
  return {
    timeFormat: row?.time_format ?? '12h',
    brandSecondaryColor: row?.brand_secondary_color ?? null,
    defaultRoleKey: row?.default_role_key ?? null,
  };
}

export async function saveOrganizationSettingExtras(
  tx: TenantTransaction,
  organizationId: string,
  extras: OrganizationSettingExtras,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE organization_settings SET
      time_format = ${extras.timeFormat},
      brand_secondary_color = ${extras.brandSecondaryColor},
      default_role_key = ${extras.defaultRoleKey},
      updated_at = NOW()
    WHERE organization_id = ${organizationId}::uuid`;
}

export interface DepartmentExtras {
  description: string | null;
}

interface DepartmentExtrasRow {
  id: string;
  description: string | null;
}

export async function getDepartmentExtras(
  tx: TenantTransaction,
  organizationId: string,
): Promise<Map<string, DepartmentExtras>> {
  const rows = await tx.$queryRaw<DepartmentExtrasRow[]>`
    SELECT id::text AS id, description
    FROM departments
    WHERE organization_id = ${organizationId}::uuid`;
  const map = new Map<string, DepartmentExtras>();
  for (const row of rows) {
    map.set(row.id, { description: row.description });
  }
  return map;
}

export async function getDepartmentExtrasFor(
  tx: TenantTransaction,
  organizationId: string,
  departmentId: string,
): Promise<DepartmentExtras> {
  const rows = await tx.$queryRaw<DepartmentExtrasRow[]>`
    SELECT id::text AS id, description
    FROM departments
    WHERE organization_id = ${organizationId}::uuid AND id = ${departmentId}::uuid
    LIMIT 1`;
  return { description: rows[0]?.description ?? null };
}

export async function saveDepartmentExtras(
  tx: TenantTransaction,
  organizationId: string,
  departmentId: string,
  extras: DepartmentExtras,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE departments SET
      description = ${extras.description},
      updated_at = NOW()
    WHERE organization_id = ${organizationId}::uuid AND id = ${departmentId}::uuid`;
}

export interface TeamExtras {
  objectives: string | null;
  status: string;
  visibility: string;
}

interface TeamExtrasRow {
  id: string;
  objectives: string | null;
  status: string | null;
  visibility: string | null;
}

export async function getTeamExtras(
  tx: TenantTransaction,
  organizationId: string,
): Promise<Map<string, TeamExtras>> {
  const rows = await tx.$queryRaw<TeamExtrasRow[]>`
    SELECT id::text AS id, objectives, status, visibility
    FROM teams
    WHERE organization_id = ${organizationId}::uuid`;
  const map = new Map<string, TeamExtras>();
  for (const row of rows) {
    map.set(row.id, {
      objectives: row.objectives,
      status: row.status ?? 'active',
      visibility: row.visibility ?? 'organization',
    });
  }
  return map;
}

export async function getTeamExtrasFor(
  tx: TenantTransaction,
  organizationId: string,
  teamId: string,
): Promise<TeamExtras> {
  const rows = await tx.$queryRaw<TeamExtrasRow[]>`
    SELECT id::text AS id, objectives, status, visibility
    FROM teams
    WHERE organization_id = ${organizationId}::uuid AND id = ${teamId}::uuid
    LIMIT 1`;
  const row = rows[0];
  return {
    objectives: row?.objectives ?? null,
    status: row?.status ?? 'active',
    visibility: row?.visibility ?? 'organization',
  };
}

export async function saveTeamExtras(
  tx: TenantTransaction,
  organizationId: string,
  teamId: string,
  extras: TeamExtras,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE teams SET
      objectives = ${extras.objectives},
      status = ${extras.status},
      visibility = ${extras.visibility},
      updated_at = NOW()
    WHERE organization_id = ${organizationId}::uuid AND id = ${teamId}::uuid`;
}

export async function touchInvitationSent(
  tx: TenantTransaction,
  invitationId: string,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE organization_invitations SET last_sent_at = NOW()
    WHERE id = ${invitationId}::uuid`;
}

export async function markInvitationRevoked(
  tx: TenantTransaction,
  invitationId: string,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE organization_invitations SET revoked_at = NOW()
    WHERE id = ${invitationId}::uuid`;
}
