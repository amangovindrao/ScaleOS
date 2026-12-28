export interface PasswordPolicy {
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumber: boolean;
  requireSymbol: boolean;
}

export const DEFAULT_PASSWORD_POLICY: PasswordPolicy = {
  minLength: 10,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSymbol: false,
};

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function readNumber(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback;
}

export function resolvePasswordPolicy(securitySettings: unknown): PasswordPolicy {
  if (!securitySettings || typeof securitySettings !== 'object') {
    return DEFAULT_PASSWORD_POLICY;
  }
  const record = securitySettings as Record<string, unknown>;
  const policy =
    record.passwordPolicy && typeof record.passwordPolicy === 'object'
      ? (record.passwordPolicy as Record<string, unknown>)
      : record;
  return {
    minLength: readNumber(policy.minLength, DEFAULT_PASSWORD_POLICY.minLength, 8, 128),
    requireUppercase: readBoolean(
      policy.requireUppercase,
      DEFAULT_PASSWORD_POLICY.requireUppercase,
    ),
    requireLowercase: readBoolean(
      policy.requireLowercase,
      DEFAULT_PASSWORD_POLICY.requireLowercase,
    ),
    requireNumber: readBoolean(policy.requireNumber, DEFAULT_PASSWORD_POLICY.requireNumber),
    requireSymbol: readBoolean(policy.requireSymbol, DEFAULT_PASSWORD_POLICY.requireSymbol),
  };
}

export function validatePasswordStrength(
  password: string,
  policy: PasswordPolicy = DEFAULT_PASSWORD_POLICY,
): string[] {
  const violations: string[] = [];
  if (password.length < policy.minLength) {
    violations.push(`Password must be at least ${policy.minLength} characters long`);
  }
  if (password.length > 128) {
    violations.push('Password must be at most 128 characters long');
  }
  if (policy.requireUppercase && !/[A-Z]/.test(password)) {
    violations.push('Password must include an uppercase letter');
  }
  if (policy.requireLowercase && !/[a-z]/.test(password)) {
    violations.push('Password must include a lowercase letter');
  }
  if (policy.requireNumber && !/[0-9]/.test(password)) {
    violations.push('Password must include a number');
  }
  if (policy.requireSymbol && !/[^A-Za-z0-9]/.test(password)) {
    violations.push('Password must include a symbol');
  }
  if (/^\s|\s$/.test(password)) {
    violations.push('Password must not start or end with a space');
  }
  return violations;
}
