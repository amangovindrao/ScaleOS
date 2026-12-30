import './load-env';
import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { parseWorkerEnv, type WorkerEnv } from '@scaleos/validation';
import { createJobProcessor, type JobContext } from './processor';
import { createLogger } from './logger';
import { handleSystemPing } from './system-handler';
import { startFlowJobs } from './flow-jobs';

const SYSTEM_QUEUE = 'system';

function main(): void {
  let config: WorkerEnv;
  try {
    config = parseWorkerEnv(process.env);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : 'Invalid worker environment configuration'}\n`,
    );
    process.exit(1);
  }

  const logger = createLogger(config.LOG_LEVEL);
  const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  connection.on('error', (error) => {
    logger.error({ err: error }, 'redis_connection_error');
  });

  const pingProcessor = createJobProcessor(handleSystemPing);

  const worker = new Worker(
    SYSTEM_QUEUE,
    async (job: Job) => {
      const context: JobContext = {
        queueName: SYSTEM_QUEUE,
        jobName: job.name,
        jobId: job.id,
        attempt: job.attemptsMade + 1,
      };
      if (job.name === 'system.ping') {
        return pingProcessor(job.data as Record<string, unknown>, context);
      }
      throw new Error(`No handler registered for job ${SYSTEM_QUEUE}/${job.name}`);
    },
    { connection, concurrency: config.WORKER_CONCURRENCY },
  );

  worker.on('completed', (job) => {
    logger.info({ queue: SYSTEM_QUEUE, jobName: job.name, jobId: job.id }, 'job_completed');
  });
  worker.on('failed', (job, error) => {
    logger.error(
      { queue: SYSTEM_QUEUE, jobName: job?.name, jobId: job?.id, err: error },
      'job_failed',
    );
  });

  logger.info(
    { queue: SYSTEM_QUEUE, concurrency: config.WORKER_CONCURRENCY, environment: config.NODE_ENV },
    'worker_started',
  );

  const stopFlowJobs = startFlowJobs({
    databaseUrl: config.DATABASE_URL,
    production: config.NODE_ENV === 'production',
    pollMs: config.OUTBOX_POLL_INTERVAL_MS,
    batch: config.WORKER_CONCURRENCY,
    logger,
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'worker_stopping');
    await stopFlowJobs();
    await worker.close();
    connection.disconnect();
    logger.info('worker_stopped');
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

try {
  main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Worker failed to start'}\n`);
  process.exitCode = 1;
}
