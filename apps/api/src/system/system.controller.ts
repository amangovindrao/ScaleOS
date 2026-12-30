import { Controller, Get, Inject } from '@nestjs/common';
import type { SystemInfoResponse } from '@scaleos/types';
import { API_RELEASE, API_VERSION } from '../common/constants';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { Public } from '../auth/auth.types';

@Public()
@Controller('system')
export class SystemController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Get('info')
  info(): SystemInfoResponse {
    return {
      productName: this.config.PLATFORM_PRODUCT_NAME,
      apiVersion: API_VERSION,
      release: API_RELEASE,
      environment: this.config.NODE_ENV,
      defaults: {
        locale: this.config.DEFAULT_LOCALE,
        timezone: this.config.DEFAULT_TIMEZONE,
        currency: this.config.DEFAULT_CURRENCY,
      },
      capabilities: {
        queueConfigured: Boolean(this.config.REDIS_URL),
      },
    };
  }
}
