import { UnrecoverableError } from 'bullmq';
import { isRetryableError } from '@scaleon/shared';

export interface JobContext {
  queueName: string;
  jobName: string;
  jobId: string | undefined;
  attempt: number;
}

export type JobHandler<TData, TResult> = (data: TData, context: JobContext) => Promise<TResult>;

export interface JobProcessor<TData, TResult> {
  (data: TData, context: JobContext): Promise<TResult>;
}

/**
 * Wraps a job handler so that permanent failures (validation errors, not found,
 * forbidden, ...) are thrown as BullMQ UnrecoverableError and are not retried.
 * Retryable failures keep their original error so BullMQ applies backoff.
 */
export function createJobProcessor<TData, TResult>(
  handler: JobHandler<TData, TResult>,
): JobProcessor<TData, TResult> {
  return async (data: TData, context: JobContext): Promise<TResult> => {
    try {
      return await handler(data, context);
    } catch (error) {
      if (isRetryableError(error)) {
        throw error;
      }
      const message = error instanceof Error ? error.message : 'Permanent job failure';
      throw new UnrecoverableError(message);
    }
  };
}
