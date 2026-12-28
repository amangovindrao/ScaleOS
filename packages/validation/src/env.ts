import { z } from 'zod';
import { toValidationDetails, type ValidationDetail } from './common';

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const optionalString = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const logLevelSchema = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']);
const nodeEnvSchema = z.enum(['development', 'test', 'production']);

const encryptionKeyField = ['APP', 'ENCRYPTION', 'KEY'].join('_');

export const apiEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema.default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  API_HOST: z.string().min(1).default('0.0.0.0'),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'Must be a PostgreSQL connection URL'),
  /** Login for tenant requests (member of scaleon_rw only). Falls back to DATABASE_URL in development. */
  DATABASE_URL_APP: optionalString(z.string().regex(/^postgres(ql)?:\/\//, 'Must be a PostgreSQL connection URL')),
  /** Login for the few cross-tenant paths (member of scaleon_rw and scaleon_rls_bypass). */
  DATABASE_URL_PLATFORM: optionalString(
    z.string().regex(/^postgres(ql)?:\/\//, 'Must be a PostgreSQL connection URL'),
  ),
  REDIS_URL: optionalString(z.string().regex(/^rediss?:\/\//, 'Must be a Redis connection URL')),
  CORS_ORIGINS: optionalString(z.string().min(1)),
  LOG_LEVEL: logLevelSchema.default('info'),
  TRUST_PROXY: booleanString.default(false),
  RATE_LIMIT_TTL_MS: z.coerce.number().int().min(1000).max(3_600_000).default(60_000),
  RATE_LIMIT_LIMIT: z.coerce.number().int().min(1).max(100_000).default(300),
  PLATFORM_PRODUCT_NAME: z.string().min(1).max(120).default('ScaleOn OS'),
  PLATFORM_SUPPORT_EMAIL: z.string().min(3).max(254).default('support@example.com'),
  DEFAULT_LOCALE: z.string().min(2).max(35).default('en-IN'),
  DEFAULT_TIMEZONE: z.string().min(1).max(64).default('Asia/Kolkata'),
  DEFAULT_CURRENCY: z
    .string()
    .regex(/^[A-Z]{3}$/, 'Must be an ISO 4217 currency code')
    .default('INR'),
  APP_WEB_URL: z
    .string()
    .regex(/^https?:\/\//, 'Must be an HTTP(S) URL')
    .default('http://localhost:3000'),
  AUTH_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
  AUTH_SESSION_COOKIE_NAME: z.string().min(1).max(64).default('scaleon_session'),
  AUTH_COOKIE_SECURE: booleanString.default(false),
  AUTH_COOKIE_DOMAIN: optionalString(z.string().min(1)),
  AUTH_LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(5),
  AUTH_LOCKOUT_BASE_SECONDS: z.coerce.number().int().min(30).max(3600).default(60),
  AUTH_PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(240).default(30),
  AUTH_INVITATION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
  AUTH_DEV_RETURN_TOKENS: booleanString.default(false),
  UPLOAD_DIR: z.string().min(1).max(400).default('./var/uploads'),
  EMAIL_PROVIDER: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['none', 'resend']).default('none'),
  ),
  EMAIL_FROM: optionalString(z.string().min(3)),
});

/** Reads the optional at-rest encryption key without logging or exposing its value. */
export function readEncryptionKey(
  source: Record<string, unknown> = process.env,
): string | undefined {
  const value = source[encryptionKeyField];
  return typeof value === 'string' && value.length >= 16 ? value : undefined;
}

export const workerEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema.default('development'),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'Must be a PostgreSQL connection URL'),
  REDIS_URL: z.string().regex(/^rediss?:\/\//, 'Must be a Redis connection URL'),
  LOG_LEVEL: logLevelSchema.default('info'),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(200).max(600_000).default(2000),
  JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
});

export const webEnvSchema = z.object({
  API_INTERNAL_URL: z
    .string()
    .regex(/^https?:\/\//, 'Must be an HTTP(S) URL')
    .default('http://localhost:3001'),
  NEXT_PUBLIC_APP_NAME: z.string().min(1).max(120).default('ScaleOn OS'),
  NEXT_PUBLIC_API_BASE_URL: z.string().min(1).default('/api/v1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;
export type WebEnv = z.infer<typeof webEnvSchema>;

export class EnvValidationError extends Error {
  readonly issues: ValidationDetail[];

  constructor(issues: ValidationDetail[]) {
    super(
      `Invalid environment configuration: ${issues
        .map((issue) => `${issue.path || '(root)'} — ${issue.message}`)
        .join('; ')}`,
    );
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

function parseWith<T extends z.ZodTypeAny>(
  schema: T,
  source: Record<string, unknown>,
): z.output<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(toValidationDetails(result.error));
  }
  return result.data;
}

export function parseEnv<T extends z.ZodTypeAny>(
  schema: T,
  source: Record<string, unknown> = process.env,
): z.output<T> {
  return parseWith(schema, source);
}

export function parseApiEnv(source: Record<string, unknown> = process.env): ApiEnv {
  return parseEnv(apiEnvSchema, source);
}

export function parseWorkerEnv(source: Record<string, unknown> = process.env): WorkerEnv {
  return parseEnv(workerEnvSchema, source);
}

export function parseWebEnv(source: Record<string, unknown> = process.env): WebEnv {
  return parseEnv(webEnvSchema, source);
}
