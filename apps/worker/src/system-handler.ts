import { createJobProcessor } from './processor';

export interface PingPayload {
  requestedBy?: string;
  [key: string]: unknown;
}

export interface PongResult {
  pong: true;
  at: string;
}

export const handleSystemPing = createJobProcessor<PingPayload, PongResult>(() =>
  Promise.resolve({ pong: true, at: new Date().toISOString() }),
);
