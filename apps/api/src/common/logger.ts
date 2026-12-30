import pino, { type Logger } from 'pino';

export const APP_LOGGER = Symbol('APP_LOGGER');

export type AppLogger = Logger;

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'headers.authorization',
  'headers.cookie',
  'password',
  'passwordHash',
  'token',
  'secret',
  'apiKey',
  'credentials',
  'headers["x-csrf-token"]',
  'headers["x-client-link"]',
  'req.headers["x-csrf-token"]',
  'req.headers["x-client-link"]',
  'csrfToken',
  'otp',
  'email',
  'phone',
  '*.password',
  '*.token',
  '*.secret',
  '*.email',
];

export function createLogger(level: string, name = 'scaleos-api'): AppLogger {
  return pino({
    name,
    level,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    base: undefined,
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
