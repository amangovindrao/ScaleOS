import { parseApiEnv, type ApiEnv } from '@scaleos/validation';

export const APP_CONFIG = Symbol('APP_CONFIG');

export interface AppConfig extends Omit<ApiEnv, 'CORS_ORIGINS'> {
  corsOrigins: string[];
}

export function loadAppConfig(source: Record<string, unknown> = process.env): AppConfig {
  const { CORS_ORIGINS, ...env } = parseApiEnv(source);
  return {
    ...env,
    corsOrigins: (CORS_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  };
}
