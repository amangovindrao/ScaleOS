import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  asPlatformClient,
  createPrismaClient,
  type DatabaseClient,
  type PlatformClient,
} from '@scaleos/database';
import { APP_CONFIG, type AppConfig } from '../config/app-config';

/** Request client: the app login. Row-level security applies and cannot be bypassed. */
export const DB_CLIENT = Symbol('DB_CLIENT');
/** Platform client: the only client allowed to call withPlatformAccess. */
export const PLATFORM_DB_CLIENT = Symbol('PLATFORM_DB_CLIENT');

export type PlatformDatabaseClient = DatabaseClient & PlatformClient;

export function resolveDatabaseUrls(
  config: Pick<
    AppConfig,
    'NODE_ENV' | 'DATABASE_URL' | 'DATABASE_URL_APP' | 'DATABASE_URL_PLATFORM'
  >,
): {
  app: string;
  platform: string;
} {
  if (
    config.NODE_ENV === 'production' &&
    (!config.DATABASE_URL_APP || !config.DATABASE_URL_PLATFORM)
  ) {
    throw new Error(
      'DATABASE_URL_APP and DATABASE_URL_PLATFORM are required in production (separate logins; see docs/SECURITY_ARCHITECTURE.md)',
    );
  }
  return {
    app: config.DATABASE_URL_APP ?? config.DATABASE_URL,
    platform: config.DATABASE_URL_PLATFORM ?? config.DATABASE_URL,
  };
}

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  readonly client: DatabaseClient;
  readonly platformClient: PlatformDatabaseClient;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const urls = resolveDatabaseUrls(config);
    this.client = createPrismaClient({ connectionString: urls.app });
    this.platformClient = asPlatformClient(
      urls.platform === urls.app
        ? this.client
        : createPrismaClient({ connectionString: urls.platform }),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
    if (this.platformClient !== this.client) await this.platformClient.$disconnect();
  }
}
