'use client';

import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { api, describeError } from './api';

export interface Resource<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
  setData: (data: T) => void;
}

/**
 * Loads data for `key` and again whenever the key changes. A null key loads nothing.
 * Reloading the same key keeps the previous data on screen.
 */
export function useResource<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
): Resource<T> {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{
    key: string;
    version: number;
    data?: T;
    error?: unknown;
  } | null>(null);
  const run = useEffectEvent(load);

  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    run(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ key, version, data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setState({ key, version, error: error ?? new Error('Failed') });
      },
    );
    return () => controller.abort();
  }, [key, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const setData = useCallback(
    (data: T) => {
      if (key !== null) setState({ key, version, data });
    },
    [key, version],
  );

  const current = key !== null && state?.key === key ? state : null;
  const retrying = Boolean(current?.error) && current?.version !== version;
  return {
    data: current?.data,
    error: retrying ? null : (current?.error ?? null),
    loading: key !== null && (!current || retrying),
    reload,
    setData,
  };
}

export function useApi<T>(path: string | null): Resource<T> {
  return useResource<T>(path, (signal) => api<T>(path ?? '', { signal }));
}

/** Runs one action at a time and keeps its error message for display. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError(describeError(err));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return { busy, error, setError, run };
}
