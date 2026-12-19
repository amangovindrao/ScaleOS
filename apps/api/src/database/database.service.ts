import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { createPrismaClient, type DatabaseClient } from '@scaleon/database';
import { APP_CONFIG, type AppConfig } from '../config/app-config';

export const DB_CLIENT = Symbol('DB_CLIENT');

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  readonly client: DatabaseClient;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = createPrismaClient({ connectionString: config.DATABASE_URL });
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
  }
}
