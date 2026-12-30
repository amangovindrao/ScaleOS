import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  asPlatformClient,
  createPrismaClient,
  withPlatformAccess,
  type DatabaseClient,
  type TenantTransaction,
} from '@scaleos/database';
import { getConsoleConfig } from './console-config';

const afterCommitHooks = new WeakMap<TenantTransaction, Array<() => void>>();

/**
 * The console's own database login (member of scaleos_console_ro and scaleos_rls_bypass). Column
 * grants limit it to account and usage data, so customer content is unreachable even by a bug.
 * Every query must name its columns (`select`), because a full-row read is refused by the grants.
 */
@Injectable()
export class ConsoleDatabase implements OnModuleDestroy {
  readonly client: DatabaseClient;

  constructor() {
    this.client = createPrismaClient({ connectionString: getConsoleConfig().databaseUrl });
  }

  /** Cross-workspace reads need the bypass flag; the console login is allowed to use it. */
  async run<T>(fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    const hooks: Array<() => void> = [];
    const result = await withPlatformAccess(asPlatformClient(this.client), (tx) => {
      afterCommitHooks.set(tx, hooks);
      return fn(tx);
    });
    for (const hook of hooks) hook();
    return result;
  }

  /** Runs `hook` only once the transaction has committed. */
  afterCommit(tx: TenantTransaction, hook: () => void): void {
    const hooks = afterCommitHooks.get(tx);
    if (hooks) hooks.push(hook);
    else hook();
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
  }
}

/** Serialises transactions that share `name` until they commit or roll back. */
export async function lockFor(tx: TenantTransaction, name: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${name}))`;
}
