'use client';

import { useSyncExternalStore } from 'react';

/**
 * Review switch for sample-data screens: add ?demo=loading, ?demo=empty or ?demo=error to the URL
 * to see each state. Off in production builds unless NEXT_PUBLIC_DEMO_STATES is "true" (e2e only).
 */
export type DemoState = 'loading' | 'empty' | 'error' | null;

const ENABLED =
  process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_DEMO_STATES === 'true';

function read(): DemoState {
  if (!ENABLED || typeof window === 'undefined') return null;
  const value = new URLSearchParams(window.location.search).get('demo');
  return value === 'loading' || value === 'empty' || value === 'error' ? value : null;
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}

export function useDemoState(): DemoState {
  return useSyncExternalStore(subscribe, read, () => null);
}

export class SampleLoadError extends Error {
  constructor() {
    super('This is what a failed load looks like. In sample mode, nothing was actually requested.');
    this.name = 'SampleLoadError';
  }
}
