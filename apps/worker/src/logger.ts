import pino, { type Logger } from 'pino';

export function createLogger(level: string, name = 'scaleos-worker'): Logger {
  return pino({
    name,
    level,
    redact: {
      paths: ['password', 'passwordHash', 'token', 'secret', 'apiKey', 'credentials'],
      censor: '[redacted]',
    },
    base: undefined,
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
