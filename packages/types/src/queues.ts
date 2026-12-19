export const QUEUE_NAMES = [
  'system',
  'default',
  'notifications',
  'emails',
  'documents',
  'integrations',
  'automation',
  'analytics',
  'ai',
] as const;

export type QueueName = (typeof QUEUE_NAMES)[number];
