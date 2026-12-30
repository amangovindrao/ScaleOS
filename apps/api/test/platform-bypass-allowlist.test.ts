import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every use of the RLS bypass (withPlatformAccess / recordInPlatformScope) is listed here with its
 * reason. Adding one fails this test until it is reviewed and added to the list.
 * See docs/SECURITY_ARCHITECTURE.md, "Cross-tenant code paths".
 */
const ALLOWLIST: Record<string, { calls: number; reason: string }> = {
  'auth/auth.guard.ts': {
    calls: 1,
    reason: 'Resolve the signed-in user’s memberships before a workspace is known',
  },
  'auth/auth.service.ts': {
    calls: 15,
    reason:
      'Register, login, lockout check, sessions, password reset, workspace switch (user-level, not workspace-level)',
  },
  'auth/mfa-security.service.ts': {
    calls: 1,
    reason: 'Audit MFA and passkey changes, which belong to the user and have no workspace',
  },
  'audit/audit.service.ts': {
    calls: 1,
    reason: 'Write audit events that have no workspace (login, logout)',
  },
  'members/members.service.ts': {
    calls: 2,
    reason:
      'Look up and accept an invitation by its token before the invitee belongs to the workspace',
  },
  'organizations/organizations.service.ts': {
    calls: 2,
    reason: 'Create a workspace and list the caller’s workspaces',
  },
  'platform/platform.service.ts': {
    calls: 6,
    reason: 'In-app platform admin (read-only; to be retired for the Owner Console)',
  },
  'subscriptions/subscriptions.service.ts': {
    calls: 3,
    reason: 'Plan catalogue and platform-admin plan assignment',
  },
  'users/users.service.ts': {
    calls: 5,
    reason: 'The signed-in user’s own profile and avatar across workspaces',
  },
  'finance/gateways.service.ts': {
    calls: 1,
    reason: 'Payment webhook: resolve the workspace from the connection id in the URL',
  },
  'console/console-db.ts': {
    calls: 1,
    reason: 'Owner Console: separate process and login, limited by column grants to account and usage data',
  },
  'hr/recruitment.service.ts': {
    calls: 1,
    reason: 'Public career portal: resolve the workspace from a portal key',
  },
};

const SRC = path.resolve(__dirname, '../src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : full.endsWith('.ts') ? [full] : [];
  });
}

describe('RLS bypass allowlist', () => {
  it('only reviewed files use the platform client, and no more often than reviewed', () => {
    const found: Record<string, number> = {};
    for (const file of files(SRC)) {
      const text = readFileSync(file, 'utf8');
      const count = (text.match(/withPlatformAccess\(|recordInPlatformScope\(this\./g) ?? [])
        .length;
      if (count > 0) found[path.relative(SRC, file).replaceAll('\\', '/')] = count;
    }
    const expected = Object.fromEntries(
      Object.entries(ALLOWLIST).map(([file, entry]) => [file, entry.calls]),
    );
    expect(found).toEqual(expected);
  });

  it('request services never import withPlatformAccess with the request client', () => {
    const offenders = files(SRC).filter((file) =>
      /withPlatformAccess\(this\.(db|database),/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders.map((file) => path.relative(SRC, file))).toEqual([]);
  });
});
