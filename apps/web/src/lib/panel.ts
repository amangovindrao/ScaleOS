/**
 * Which panel a workspace uses. Stored in the organization profile's `businessType` field
 * (agreed with the product owner, no backend change). Anything other than "freelancer",
 * including older free-text values like "Marketing agency", opens the Agency panel.
 */
export type PanelMode = 'freelancer' | 'agency';

export const BUSINESS_TYPE_FREELANCER = 'freelancer';
export const BUSINESS_TYPE_AGENCY = 'agency';

export function panelModeFromBusinessType(businessType: string | null | undefined): PanelMode {
  return businessType?.trim().toLowerCase() === BUSINESS_TYPE_FREELANCER ? 'freelancer' : 'agency';
}

/** The API's workspaceType decides the panel; older responses fall back to businessType. */
export function panelModeFromOrganization(
  organization:
    | { workspaceType?: string | null; profile?: { businessType?: string | null } }
    | null
    | undefined,
): PanelMode {
  if (organization?.workspaceType === 'freelancer' || organization?.workspaceType === 'agency')
    return organization.workspaceType;
  return panelModeFromBusinessType(organization?.profile?.businessType);
}

export function businessTypeForMode(mode: PanelMode): string {
  return mode === 'freelancer' ? BUSINESS_TYPE_FREELANCER : BUSINESS_TYPE_AGENCY;
}

export function homePathForMode(mode: PanelMode): string {
  return mode === 'freelancer' ? '/today' : '/dashboard';
}

export const PANEL_LABELS: Record<PanelMode, string> = {
  freelancer: 'Solo freelancer',
  agency: 'Agency',
};
