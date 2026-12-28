import { Controller, Get, Inject, Res } from '@nestjs/common';
import { checkDatabaseHealth, type DatabaseClient } from '@scaleon/database';
import type { HealthResponse, ReadinessCheck, ReadinessResponse } from '@scaleon/types';
import type { Response } from 'express';
import { API_RELEASE } from '../common/constants';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { DB_CLIENT } from '../database/database.service';
import { Public } from '../auth/auth.types';

@Public()
@Controller()
export class HealthController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DB_CLIENT) private readonly database: DatabaseClient,
  ) {}

  @Get('healthz')
  health(): HealthResponse {
    return {
      status: 'ok',
      version: API_RELEASE,
      uptimeSeconds: Math.round(process.uptime()),
    };
  }

  @Get('readyz')
  async readiness(@Res({ passthrough: true }) response: Response): Promise<ReadinessResponse> {
    const database = await checkDatabaseHealth(this.database);
    const databaseCheck: ReadinessCheck = {
      status: database.status,
      latencyMs: database.latencyMs,
      ...(database.message ? { message: database.message } : {}),
    };
    const queueCheck: ReadinessCheck = this.config.REDIS_URL
      ? { status: 'configured' }
      : { status: 'not_configured' };

    const ready = databaseCheck.status === 'up';
    if (!ready) {
      response.status(503);
    }

    return {
      status: ready ? 'ok' : 'unavailable',
      checks: { database: databaseCheck, queue: queueCheck },
    };
  }
}
