import {
  asPlatformClient,
  createPrismaClient,
  resendMailer,
  runDueJobs,
  scheduleReminders,
  type JobDeps,
} from '@scaleos/database';
import type { Logger } from 'pino';

const REMINDER_INTERVAL_MS = 15 * 60_000;

/** Polls the durable job table for email, PDF and reminder work. */
export function startFlowJobs(options: {
  databaseUrl: string;
  production: boolean;
  pollMs: number;
  batch: number;
  logger: Logger;
}): () => Promise<void> {
  const env = process.env;
  if (options.production && (!env.DATABASE_URL_APP || !env.DATABASE_URL_PLATFORM)) {
    throw new Error('DATABASE_URL_APP and DATABASE_URL_PLATFORM are required in production');
  }
  if (options.production && !env.APP_WEB_URL)
    throw new Error('APP_WEB_URL is required in production');
  const app = createPrismaClient({ connectionString: env.DATABASE_URL_APP || options.databaseUrl });
  const platform = asPlatformClient(
    createPrismaClient({ connectionString: env.DATABASE_URL_PLATFORM || options.databaseUrl }),
  );
  const deps: JobDeps = {
    app,
    platform,
    mailer: resendMailer(),
    webUrl: env.APP_WEB_URL || 'http://localhost:3000',
  };
  if (!deps.mailer) options.logger.warn('email_not_configured');

  let stopped = false;
  let lastScan = 0;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();

  const tick = async () => {
    try {
      if (Date.now() - lastScan > REMINDER_INTERVAL_MS) {
        lastScan = Date.now();
        const queued = await scheduleReminders(deps);
        if (queued > 0) options.logger.info({ queued }, 'reminders_queued');
      }
      const result = await runDueJobs(deps, options.batch);
      if (result.completed + result.retried + result.dead > 0) {
        options.logger[result.dead > 0 ? 'error' : 'info'](result, 'flow_jobs_processed');
      }
    } catch (error) {
      options.logger.error(
        { error: error instanceof Error ? error.name : 'unknown' },
        'flow_jobs_poll_failed',
      );
    }
    if (!stopped) {
      timer = setTimeout(() => {
        running = tick();
      }, options.pollMs);
    }
  };
  running = tick();

  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
    await app.$disconnect();
    await platform.$disconnect();
  };
}
