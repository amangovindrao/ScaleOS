import type { Prisma, PrismaClient } from './generated/prisma/client';

export type TenantTransaction = Prisma.TransactionClient;

export interface TenantContextClient {
  $transaction<T>(
    callback: (tx: TenantTransaction) => Promise<T>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<T>;
}

/**
 * Runs `fn` inside an interactive transaction scoped to one organization.
 * `set_config(..., true)` is local to the transaction, so pooled connections
 * never leak tenant context to the next checkout.
 */
export async function withTenant<T>(
  client: TenantContextClient,
  organizationId: string,
  fn: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  return client.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_org_id', ${organizationId}, true)`;
      return fn(tx);
    },
    { maxWait: 5000, timeout: 10_000 },
  );
}

/**
 * A client connected as a login that belongs to `scaleos_rls_bypass`. Only this client can use
 * `withPlatformAccess`; the request client (app login) is blocked by the bypass-guard policies.
 */
export type PlatformClient = TenantContextClient & { readonly __platformAccess: true };

/** Marks a client as the platform client. Call only where the platform login is configured. */
export function asPlatformClient<T extends TenantContextClient>(client: T): T & PlatformClient {
  return client as T & PlatformClient;
}

/**
 * Runs `fn` with RLS bypassed. Only for platform-level operations (seeds, login, invitation
 * tokens, webhooks resolved by connection id). Never call it with a tenant request context.
 */
export async function withPlatformAccess<T>(
  client: PlatformClient,
  fn: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  return client.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
      return fn(tx);
    },
    { maxWait: 5000, timeout: 15_000 },
  );
}

export interface DatabaseHealth {
  status: 'up' | 'down';
  latencyMs: number;
  message?: string;
}

export async function checkDatabaseHealth(
  client: Pick<PrismaClient, '$queryRaw'>,
): Promise<DatabaseHealth> {
  const startedAt = Date.now();
  try {
    await client.$queryRaw`SELECT 1`;
    return { status: 'up', latencyMs: Date.now() - startedAt };
  } catch (error) {
    return {
      status: 'down',
      latencyMs: Date.now() - startedAt,
      message: error instanceof Error ? error.message : 'Database health check failed',
    };
  }
}
