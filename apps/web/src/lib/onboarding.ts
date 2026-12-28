/** Helpers for the two-step onboarding. Pure so they can be unit-tested. */

export const CURRENCIES: Array<{ code: string; label: string }> = [
  { code: 'INR', label: 'Indian rupee (₹)' },
  { code: 'USD', label: 'US dollar ($)' },
  { code: 'EUR', label: 'Euro (€)' },
  { code: 'GBP', label: 'British pound (£)' },
  { code: 'AUD', label: 'Australian dollar (A$)' },
  { code: 'CAD', label: 'Canadian dollar (C$)' },
  { code: 'SGD', label: 'Singapore dollar (S$)' },
  { code: 'AED', label: 'UAE dirham (AED)' },
];

const REGION_CURRENCY: Record<string, string> = {
  IN: 'INR',
  US: 'USD',
  GB: 'GBP',
  AU: 'AUD',
  CA: 'CAD',
  SG: 'SGD',
  AE: 'AED',
  DE: 'EUR',
  FR: 'EUR',
  ES: 'EUR',
  IT: 'EUR',
  NL: 'EUR',
  IE: 'EUR',
  PT: 'EUR',
  BE: 'EUR',
  AT: 'EUR',
  FI: 'EUR',
};

/** Guesses a currency from a BCP 47 locale such as "en-GB". Defaults to INR, the API default. */
export function guessCurrency(locale: string | undefined): string {
  const region = locale?.split(/[-_]/)[1]?.toUpperCase();
  return (region && REGION_CURRENCY[region]) || 'INR';
}

/** Legacy IANA names some browsers still report, mapped to the names people recognise. */
const ZONE_ALIASES: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Rangoon': 'Asia/Yangon',
  'Europe/Kiev': 'Europe/Kyiv',
};

export function canonicalTimeZone(zone: string): string {
  return ZONE_ALIASES[zone] ?? zone;
}

export function detectTimeZone(): string {
  try {
    return canonicalTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata');
  } catch {
    return 'Asia/Kolkata';
  }
}

export function timeZoneOptions(current: string): string[] {
  let zones: string[];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = [];
  }
  return zones.includes(current) ? zones : [current, ...zones];
}

export function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export interface RoleOption {
  id: string;
  key: string;
  isAssignable: boolean;
}

/** Role for a teammate invited during onboarding: "Team Member", else the first assignable non-owner role. */
export function pickInviteRole(roles: RoleOption[]): RoleOption | null {
  const assignable = roles.filter((role) => role.isAssignable && role.key !== 'org_owner');
  return assignable.find((role) => role.key === 'employee') ?? assignable[0] ?? null;
}
