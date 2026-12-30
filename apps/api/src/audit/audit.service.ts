import { Injectable } from '@nestjs/common';
import { withPlatformAccess, type PlatformClient, type TenantTransaction } from '@scaleos/database';

export type AuditActorType = 'user' | 'platform_admin' | 'system' | 'ai' | 'integration';

export interface AuditEntryInput {
  organizationId: string | null;
  actorType: AuditActorType;
  actorUserId?: string | null;
  actorIp?: string | null;
  actorUserAgent?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  metadata?: unknown;
  requestId?: string | null;
}

export function jsonValue(value: unknown): never | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return JSON.parse(JSON.stringify(value)) as never;
}

@Injectable()
export class AuditService {
  async record(tx: TenantTransaction, input: AuditEntryInput): Promise<void> {
    await tx.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorType: input.actorType,
        actorUserId: input.actorUserId ?? null,
        actorIp: input.actorIp ?? null,
        actorUserAgent: input.actorUserAgent ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        beforeState: jsonValue(redactSecrets(jsonValue(input.beforeState))),
        afterState: jsonValue(redactSecrets(jsonValue(input.afterState))),
        metadata: jsonValue(redactSecrets(jsonValue(input.metadata))),
        requestId: input.requestId ?? null,
      },
    });
  }

  async recordInPlatformScope(client: PlatformClient, input: AuditEntryInput): Promise<void> {
    await withPlatformAccess(client, async (tx) => {
      await this.record(tx, input);
    });
  }
}

export const AUDIT_REDACTED_KEYS = [
  'password',
  'passwordHash',
  'token',
  'tokenHash',
  'secret',
  'authorization',
  'cookie',
];

const SECRET_KEY =
  /(password|passwd|secret|token|tokenhash|keyhash|codehash|otphash|apikey|credentialsencrypted|authorization|cookie)$/i;

function isSecretKey(key: string): boolean {
  const normalized = key.replace(/[_-]/g, '');
  return SECRET_KEY.test(normalized) || /^(otp|credentials)$/i.test(normalized);
}

/** Removes secret-bearing keys at any depth before a snapshot reaches the append-only log. */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value === null || typeof value !== 'object') return value;
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (isSecretKey(key) && typeof entry !== 'boolean') continue;
    result[key] = redactSecrets(entry);
  }
  return result;
}

export function redactMetadata(value: Record<string, unknown>): Record<string, unknown> {
  return redactSecrets(value) as Record<string, unknown>;
}


